import { db } from "@/lib/db";
import { closeEarlierBatches, currentBatch, occupiedCount } from "@/lib/batches";
import { femalePrice, SERVICE_FEE_CENTS } from "@/lib/format";
import { orderCode } from "@/lib/tokens";
import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

// 15 min: dá tempo de abrir o app do banco para o Pix ou digitar o cartão no Mercado Pago.
export const RESERVATION_MINUTES = 15;

export class SaleError extends Error {}

// Pico de vendas (abertura de lote): os compradores do mesmo setor esperam na fila do FOR UPDATE.
// Espera até 20 s por uma conexão/transação em vez dos 2 s padrão, senão a venda falha com ingresso sobrando.
const TX = { maxWait: 20_000, timeout: 20_000 } as const;

export type ReservationInput = {
  eventId: string;
  buyerName: string;
  email: string;
  phone: string;
  cpf: string;
  items: { ticketTypeId: string; masc: number; fem: number }[];
};

/**
 * Reserva os ingressos e trava o preço do lote atual por RESERVATION_MINUTES.
 * O `FOR UPDATE` na linha do tipo de ingresso enfileira compradores simultâneos:
 * dois clientes nunca levam o último ingresso do lote ao mesmo tempo.
 */
export async function createReservation(input: ReservationInput) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + RESERVATION_MINUTES * 60_000);

  // defesa extra: soma itens repetidos do mesmo setor (estoque e máximo por pedido valem para o total)
  const merged = new Map<string, { ticketTypeId: string; masc: number; fem: number }>();
  for (const it of input.items) {
    const m = merged.get(it.ticketTypeId) ?? { ticketTypeId: it.ticketTypeId, masc: 0, fem: 0 };
    m.masc += it.masc;
    m.fem += it.fem;
    merged.set(it.ticketTypeId, m);
  }

  return db.$transaction(async (tx) => {
    const tickets: { ticketTypeId: string; batchId: string; priceCents: number; gender: "MASCULINO" | "FEMININO"; holderName: string }[] = [];

    for (const item of merged.values()) {
      const qty = item.masc + item.fem;
      if (qty <= 0) continue;

      await tx.$queryRaw`SELECT id FROM "TicketType" WHERE id = ${item.ticketTypeId} FOR UPDATE`;
      const type = await tx.ticketType.findFirst({ where: { id: item.ticketTypeId, eventId: input.eventId } });
      if (!type) throw new SaleError("Tipo de ingresso inválido.");
      if (qty > type.maxPerOrder) throw new SaleError(`Máximo de ${type.maxPerOrder} ingressos de ${type.name} por pedido.`);

      const current = await currentBatch(tx, type, now, true);
      if (current.state !== "open") throw new SaleError(`${type.name}: vendas indisponíveis no momento.`);
      if (qty > current.remaining) {
        throw new SaleError(`${type.name}: restam só ${current.remaining} ingresso(s) no ${current.batch.name}.`);
      }
      await closeEarlierBatches(tx, current.batch, now);

      for (let i = 0; i < qty; i++) {
        const fem = i < item.fem;
        tickets.push({
          ticketTypeId: type.id,
          batchId: current.batch.id,
          priceCents: fem ? femalePrice(current.batch) : current.batch.priceCents,
          gender: fem ? "FEMININO" : "MASCULINO",
          holderName: input.buyerName,
        });
      }
    }

    if (tickets.length === 0) throw new SaleError("Escolha pelo menos um ingresso.");
    const feeCents = tickets.length * SERVICE_FEE_CENTS;

    return tx.order.create({
      data: {
        code: orderCode(),
        eventId: input.eventId,
        buyerName: input.buyerName,
        email: input.email,
        phone: input.phone,
        cpf: input.cpf,
        totalCents: tickets.reduce((s, t) => s + t.priceCents, 0) + feeCents,
        feeCents,
        expiresAt,
        tickets: { create: tickets },
      },
    });
  }, TX);
}

/**
 * Chamado pelo webhook do gateway (ou pelo botão de simulação em dev). Idempotente:
 * o gateway pode reenviar o mesmo aviso várias vezes, e só a primeira emite os ingressos.
 * Retorna true se esta chamada foi a que confirmou o pedido.
 */
export async function markOrderPaid(orderId: string, paymentRef: string) {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) return false;

    const updated = await tx.order.updateMany({
      where: { id: orderId, status: { in: ["PENDING", "EXPIRED", "PARTIAL"] } },
      // Pix que cai depois da reserva expirar: o cliente pagou, então o ingresso sai mesmo assim
      // e fica marcado para conferência no painel.
      // Pagamento à vista num pedido que tinha escolhido Pix 2x (sem parcela paga) vira à vista.
      data: {
        status: "PAID",
        paidAt: now,
        paymentRef,
        paidLate: order.expiresAt < now,
        ...(order.status !== "PARTIAL" && { paymentPlan: "FULL" as const }),
      },
    });
    if (updated.count === 0) return false;

    await tx.ticket.updateMany({ where: { orderId, status: "RESERVED" }, data: { status: "VALID" } });

    // Lote que esgotou com pagamentos confirmados fecha de vez.
    const batchIds = await tx.ticket.findMany({ where: { orderId }, select: { batchId: true }, distinct: ["batchId"] });
    for (const { batchId } of batchIds) {
      const batch = await tx.batch.findUniqueOrThrow({ where: { id: batchId } });
      const sold = await tx.ticket.count({ where: { batchId, status: "VALID" } });
      if (sold + batch.soldOffline >= batch.quantity && !batch.closedAt) {
        await tx.batch.update({ where: { id: batchId }, data: { closedAt: now } });
      }
    }
    return true;
  }, TX);
}

/**
 * Cortesia/lista emitida pelo painel: pedido já PAGO, total zero, ingressos válidos num lote oculto.
 * Mesma trava da venda (FOR UPDATE no setor) para não estourar a quantidade do lote de cortesia.
 */
export async function createCourtesy(input: {
  eventId: string;
  batchId: string;
  name: string;
  email: string;
  phone: string;
  qty: number;
  note: string;
}) {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({ where: { id: input.batchId }, include: { ticketType: true } });
    if (!batch || batch.ticketType.eventId !== input.eventId) throw new SaleError("Lote de cortesia inválido.");
    await tx.$queryRaw`SELECT id FROM "TicketType" WHERE id = ${batch.ticketTypeId} FOR UPDATE`;
    const used = (await occupiedCount(tx, batch.id, now)) + batch.soldOffline;
    if (used + input.qty > batch.quantity) {
      throw new SaleError(`Restam só ${Math.max(0, batch.quantity - used)} cortesia(s) no lote "${batch.name}".`);
    }
    return tx.order.create({
      data: {
        code: orderCode(),
        eventId: input.eventId,
        buyerName: input.name,
        email: input.email,
        phone: input.phone,
        cpf: "",
        status: "PAID",
        totalCents: 0,
        expiresAt: now,
        paidAt: now,
        paymentRef: `cortesia${input.note ? `: ${input.note}` : ""}`.slice(0, 120),
        tickets: {
          create: Array.from({ length: input.qty }, () => ({
            ticketTypeId: batch.ticketTypeId,
            batchId: batch.id,
            priceCents: 0,
            holderName: input.name,
            status: "VALID" as const,
          })),
        },
      },
    });
  }, TX);
}

/** Estorno ou chargeback: o pedido sai de PAID e os QR codes deixam de passar na portaria. */
export async function refundOrder(orderId: string) {
  await db.$transaction([
    db.order.updateMany({ where: { id: orderId, status: { in: ["PAID", "PARTIAL"] } }, data: { status: "REFUNDED" } }),
    db.ticket.updateMany({ where: { orderId }, data: { status: "CANCELED" } }),
  ]);
}

// ───────── Pix em 2x ─────────

/** 1ª parcela do Pix em 2x: metade do total, arredondada para cima (a 2ª é o que falta). */
export const firstInstallmentCents = (totalCents: number) => Math.ceil(totalCents / 2);
/** Parte da taxa de serviço que vai na 1ª parcela (metade, para baixo); a 2ª leva o resto. */
export const firstInstallmentFeeCents = (feeCents: number) => Math.floor(feeCents / 2);

const DAY = 86_400_000;
/** A 2ª parcela do Pix em 2x vence no máximo este número de dias antes da festa. */
export const SPLIT_PIX_CUTOFF_DAYS = 4;
/** Fim do dia (23h59 em Belém, UTC−3) da data `d`. */
const endOfDayBelem = (d: Date) => {
  const local = new Date(d.getTime() - 3 * 3_600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 23 + 3, 59, 59));
};

/**
 * Prazo da 2ª parcela para quem paga a 1ª em `paidAt`: `splitPixDays` dias depois (até 23h59),
 * mas nunca depois de 4 dias antes da festa (Réveillon: 27/12). Perto disso o prazo vai encolhendo
 * (quem paga dia 17 tem 10 dias, dia 18 tem 9...). Null = já não dá tempo de parcelar.
 */
export function secondInstallmentDue(event: { startsAt: Date; splitPixDays: number }, paidAt = new Date()) {
  const limit = endOfDayBelem(new Date(event.startsAt.getTime() - SPLIT_PIX_CUTOFF_DAYS * DAY));
  const due = endOfDayBelem(new Date(paidAt.getTime() + Math.max(1, event.splitPixDays) * DAY));
  const d = due < limit ? due : limit;
  return d.getTime() - paidAt.getTime() >= DAY ? d : null; // pelo menos 1 dia para pagar a 2ª
}

/** O evento oferece Pix em 2x agora? */
export const splitPixAvailable = (event: { startsAt: Date; splitPixDays: number; splitPixEnabled: boolean }) =>
  event.splitPixEnabled && secondInstallmentDue(event) !== null;

/**
 * 1ª parcela do Pix em 2x confirmada: o pedido passa a PARTIAL e a reserva vai até o prazo da 2ª.
 * Os ingressos continuam RESERVED (sem QR válido, sem entrega). Idempotente como markOrderPaid.
 * Retorna true se esta chamada foi a que confirmou a parcela.
 */
export async function markFirstInstallmentPaid(orderId: string, paymentRef: string, paidCents: number) {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { event: true } });
    if (!order || order.status !== "PENDING" && order.status !== "EXPIRED") return false;
    // se a parcela cair quando já não dá mais tempo, o prazo vira o limite (4 dias antes da festa) ou amanhã
    const due = secondInstallmentDue(order.event, now) ?? new Date(now.getTime() + DAY);
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: { in: ["PENDING", "EXPIRED"] } },
      data: { status: "PARTIAL", paymentPlan: "PIX_2X", firstPaidCents: paidCents, firstPaidAt: now, firstPaymentRef: paymentRef, expiresAt: due },
    });
    return updated.count > 0;
  }, TX);
}

/**
 * Pix em 2x com a 2ª parcela vencida: a vaga já voltou para a venda (holdingOrder só segura reserva no prazo).
 * Antes de dar mais prazo, confere se os ingressos do pedido ainda cabem no lote. Lote encerrado ou oculto não
 * vende mais, então sempre cabe. Retorna o motivo do bloqueio, ou null se pode estender.
 */
export async function extensionBlocker(tx: Tx, orderId: string, now: Date): Promise<string | null> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { status: true, expiresAt: true, tickets: { where: { status: "RESERVED" }, select: { batchId: true } } },
  });
  if (!order || order.status !== "PARTIAL") return "O pedido não está esperando a 2ª parcela.";
  if (order.expiresAt > now) return null; // ainda no prazo: a vaga continua segura

  const perBatch = new Map<string, number>();
  for (const t of order.tickets) perBatch.set(t.batchId, (perBatch.get(t.batchId) ?? 0) + 1);
  for (const [batchId, mine] of perBatch) {
    const b = await tx.batch.findUniqueOrThrow({ where: { id: batchId }, include: { ticketType: true } });
    if (b.closedAt || b.hidden) continue;
    const occupied = (await occupiedCount(tx, b.id, now)) + b.soldOffline; // este pedido vencido já não conta
    if (occupied + mine > b.quantity) {
      const free = Math.max(0, b.quantity - occupied);
      return `Sem vaga: ${b.ticketType.name} · ${b.name} tem ${free} livre(s) e o pedido precisa de ${mine}.`;
    }
  }
  return null;
}

/**
 * Mais prazo para a 2ª parcela (decisão dos donos do evento, pelo painel). Só pedido PARTIAL, só para frente;
 * um prazo depois do início da festa vira o horário de início. Usa a mesma trava da venda (FOR UPDATE no setor) para a vaga devolvida
 * não ser vendida a outra pessoa no mesmo instante.
 */
export async function extendSecondInstallment(orderId: string, until: Date, now = new Date()) {
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { event: true, tickets: { select: { batch: { select: { ticketTypeId: true } } } } },
    });
    if (!order || order.status !== "PARTIAL") throw new SaleError("O pedido não está esperando a 2ª parcela.");
    if (until > order.event.startsAt) until = order.event.startsAt; // "até 31/12" = até a festa começar
    if (until.getTime() - now.getTime() < 60 * 60_000) throw new SaleError("O novo prazo precisa ser pelo menos 1 hora a partir de agora.");
    if (until <= order.expiresAt) throw new SaleError("O novo prazo precisa ser depois do prazo atual.");

    const types = [...new Set(order.tickets.map((t) => t.batch.ticketTypeId))].sort();
    for (const id of types) await tx.$queryRaw`SELECT id FROM "TicketType" WHERE id = ${id} FOR UPDATE`;

    const blocker = await extensionBlocker(tx, orderId, now);
    if (blocker) throw new SaleError(blocker);

    const updated = await tx.order.updateMany({ where: { id: orderId, status: "PARTIAL", expiresAt: order.expiresAt }, data: { expiresAt: until } });
    if (updated.count === 0) throw new SaleError("O pedido mudou agora há pouco. Atualize a página e tente de novo.");
    return { code: order.code, buyerName: order.buyerName, previous: order.expiresAt, until };
  }, TX);
}
