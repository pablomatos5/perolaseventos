import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { activeEvent } from "@/lib/admin-data";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { formatBRL, formatDateTime } from "@/lib/format";
import { extensionBlocker } from "@/lib/orders";
import { MANUAL_NOTICE_TAG } from "@/lib/delivery";
import { NOTICE_WINDOW_DAYS } from "@/lib/reminders";
import { ExtendAllForm, ExtendForm, NoticeForm } from "../../forms";

const NOTICE_FORM = "aviso-2a-parcela";

const DAY = 86_400_000;
/** Data em Belém no formato do <input type="date"> (AAAA-MM-DD). */
const ymdBelem = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
const waLink = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits.length <= 11 ? `55${digits}` : digits}` : null;
};

/**
 * Pix em 2x com a 2ª parcela vencida: a reserva caiu e os ingressos voltaram para a venda. Aqui os donos do
 * evento decidem dar mais prazo (24 h ou até um dia) para um cliente ou para todos de uma vez.
 */
export default async function ParcelasPage() {
  await connection();
  await requireAdmin();
  const event = await activeEvent();
  if (!event) return <p className="text-fg-muted">Nenhum evento publicado.</p>;

  const now = new Date();
  const include = {
    _count: { select: { tickets: true } },
    // último e-mail da 2ª parcela (aviso do painel ou lembrete automático), para não mandar repetido sem querer
    deliveries: {
      where: { ok: true, OR: [{ detail: { startsWith: MANUAL_NOTICE_TAG } }, { detail: { startsWith: "lembrete 2ª parcela" } }] },
      orderBy: { createdAt: "desc" },
      take: 1,
      select: { createdAt: true, detail: true },
    },
  } satisfies Prisma.OrderInclude;
  const [overdue, soon, history] = await Promise.all([
    db.order.findMany({ where: { eventId: event.id, status: "PARTIAL", expiresAt: { lte: now } }, orderBy: { expiresAt: "desc" }, include }),
    db.order.findMany({
      where: { eventId: event.id, status: "PARTIAL", expiresAt: { gt: now, lte: new Date(now.getTime() + NOTICE_WINDOW_DAYS * DAY) } },
      orderBy: { expiresAt: "asc" },
      include,
    }),
    db.auditLog.findMany({ where: { action: "deu mais prazo na 2ª parcela" }, orderBy: { at: "desc" }, take: 30 }),
  ]);
  // vaga de cada vencido: o lote pode ter vendido os ingressos que eram dele
  const blockers = new Map(await Promise.all(overdue.map(async (o) => [o.id, await extensionBlocker(db, o.id, now)] as const)));
  const min = ymdBelem(new Date(now.getTime() + DAY));
  const max = ymdBelem(event.startsAt);

  const Row = ({ o, late }: { o: (typeof overdue)[number]; late: boolean }) => {
    const wa = waLink(o.phone);
    const last = o.deliveries[0];
    return (
      <li className="glass-card grid gap-4 p-5 md:grid-cols-[1fr_auto] md:items-center">
        <div className="grid gap-1 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {!late && (
              <input
                type="checkbox"
                name="ids"
                value={o.id}
                form={NOTICE_FORM}
                aria-label={`Marcar ${o.buyerName} (pedido ${o.code}) para o aviso`}
                className="size-5 accent-[var(--accent)]"
              />
            )}
            <span className="font-mono text-accent">{o.code}</span>
            <span className="font-medium">{o.buyerName}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs ${late ? "bg-danger/15 text-danger" : "bg-accent/15 text-accent"}`}>
              {late ? "venceu em" : "vence em"} {formatDateTime(o.expiresAt)}
            </span>
          </div>
          <div className="text-fg-muted">
            {o._count.tickets} ingresso(s) · 1ª paga {formatBRL(o.firstPaidCents)} · falta {formatBRL(o.totalCents - o.firstPaidCents)}
          </div>
          <div className="min-w-0 break-all text-fg-muted">
            {o.email}
            {o.phone && (
              <>
                {" · "}
                {wa ? (
                  <a href={wa} target="_blank" rel="noopener noreferrer" className="text-accent underline-offset-4 hover:underline">
                    {o.phone}
                  </a>
                ) : (
                  o.phone
                )}
              </>
            )}
          </div>
          {!late && (
            <div className="text-xs text-fg-faint">
              {last
                ? `Último e-mail: ${last.detail.startsWith(MANUAL_NOTICE_TAG) ? "aviso do painel" : "lembrete automático"} em ${formatDateTime(last.createdAt)}`
                : "Nenhum aviso enviado ainda."}
            </div>
          )}
        </div>
        <ExtendForm orderId={o.id} code={o.code} buyer={o.buyerName} min={min} max={max} blocked={late ? blockers.get(o.id) : null} />
      </li>
    );
  };

  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      <div>
        <span className="eyebrow rule">Pix em 2x</span>
        <h1 className="display mt-3 text-[clamp(2rem,4vw,3rem)]!">
          <em>2ª parcela</em>
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-fg-muted">
          Quando o prazo da 2ª parcela passa, a reserva cai e os ingressos voltam para a venda. Aqui vocês podem dar mais prazo: 24 horas ou até um
          dia escolhido, para um cliente ou para todos. O cliente recebe o novo prazo por e-mail e paga pelo link do pedido. Só dá para liberar se o
          lote ainda tiver vaga para os ingressos do pedido.
        </p>
      </div>

      <section className="grid gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="eyebrow rule">Vencidos ({overdue.length})</h2>
          {overdue.length > 0 && <ExtendAllForm count={overdue.length} />}
        </div>
        <ul className="grid gap-3">
          {overdue.map((o) => (
            <Row key={o.id} o={o} late />
          ))}
          {overdue.length === 0 && <li className="text-sm text-fg-faint">Nenhum pedido com a 2ª parcela vencida.</li>}
        </ul>
      </section>

      <section className="grid gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="eyebrow rule">
            Vencem nos próximos {NOTICE_WINDOW_DAYS} dias ({soon.length})
          </h2>
          {soon.length > 0 && <NoticeForm id={NOTICE_FORM} count={soon.length} />}
        </div>
        <p className="-mt-2 text-xs text-fg-faint">
          Recebem lembrete automático por e-mail 3 dias antes e no último dia. Para avisar antes disso, marque os clientes e clique em “Enviar
          aviso aos marcados”, ou envie para todos da lista. Se quiser, já dá para estender.
        </p>
        <ul className="grid gap-3">
          {soon.map((o) => (
            <Row key={o.id} o={o} late={false} />
          ))}
          {soon.length === 0 && <li className="text-sm text-fg-faint">Nenhum vencimento nos próximos 3 dias.</li>}
        </ul>
      </section>

      <section>
        <h2 className="eyebrow rule">Prazos já estendidos</h2>
        <ul className="mt-5 divide-y divide-line-soft border-y border-line-soft text-sm">
          {history.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3">
              <span className="flex-1">{h.detail}</span>
              <span className="text-xs text-fg-faint">
                {h.actor === "dev" ? "desenvolvedor" : "equipe"} · {formatDateTime(h.at)}
              </span>
            </li>
          ))}
          {history.length === 0 && <li className="py-4 text-fg-faint">Nenhum prazo estendido ainda.</li>}
        </ul>
      </section>
    </div>
  );
}
