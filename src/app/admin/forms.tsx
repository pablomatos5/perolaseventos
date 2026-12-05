"use client";

import { useActionState } from "react";
import { createCourtesyAction, createDeviceAction, extendAllOverdueAction, extendOrderAction, loginAction, sendInstallmentNoticeAction, updateCardFeeAction, updatePriceAction, updateQuantityAction, updateSplitPixAction, type FormState } from "./actions";

function Feedback({ state }: { state: FormState }) {
  if (!state) return null;
  return (
    <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm ${state.error ? "bg-danger/15 text-danger" : "bg-ok/15 text-ok"}`}>
      {state.error ?? state.ok}
    </p>
  );
}

const input = "rounded-xl border border-line bg-bg/60 px-4 py-3 text-base text-fg outline-none focus:border-accent";

export function LoginForm({ next = "" }: { next?: string }) {
  const [state, action, pending] = useActionState(loginAction, undefined);
  return (
    <form action={action} className="glass-card grid w-full max-w-sm gap-4 p-8">
      <span className="eyebrow rule">Painel Pérolas</span>
      {next === "/api/mercadopago/conectar" && (
        <p className="text-sm text-fg-muted">Digite a senha do painel. Em seguida você vai para o Mercado Pago para conectar a conta do evento.</p>
      )}
      <input type="hidden" name="next" value={next} />
      <input name="password" type="password" placeholder="Senha" required autoFocus className={input} autoComplete="current-password" />
      <button className="btn solid" disabled={pending}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
      <Feedback state={state} />
    </form>
  );
}

export function QuantityForm({ batchId, quantity }: { batchId: string; quantity: number }) {
  const [state, action, pending] = useActionState(updateQuantityAction.bind(null, batchId), undefined);
  return (
    <form action={action} className="flex items-center gap-2">
      <input name="quantity" type="number" min={0} defaultValue={quantity} className="w-20 rounded-lg border border-line bg-bg/60 px-2 py-1 text-sm" aria-label="Quantidade do lote" />
      <button className="text-xs text-accent underline-offset-4 hover:underline disabled:opacity-50" disabled={pending}>
        salvar
      </button>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

const reais = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2).replace(".", ","));

/** Preço masculino e feminino do lote (feminino vazio = igual ao masculino). */
export function PriceForm({ batchId, priceCents, femalePriceCents }: { batchId: string; priceCents: number; femalePriceCents: number | null }) {
  const [state, action, pending] = useActionState(updatePriceAction.bind(null, batchId), undefined);
  return (
    <form action={action} className="price-form">
      <label>
        <span>Masc.</span>
        <input name="masc" inputMode="decimal" defaultValue={reais(priceCents)} aria-label="Preço masculino (R$)" />
      </label>
      <label>
        <span>Fem.</span>
        <input name="fem" inputMode="decimal" defaultValue={reais(femalePriceCents)} placeholder={reais(priceCents)} aria-label="Preço feminino (R$); vazio = igual ao masculino" />
      </label>
      <button className="text-xs font-semibold text-accent underline-offset-4 hover:underline disabled:opacity-50" disabled={pending}>
        {pending ? "…" : "salvar"}
      </button>
      {state?.ok && <span className="text-xs text-ok">{state.ok}</span>}
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

export function CourtesyForm({ batches }: { batches: { id: string; label: string; remaining: number }[] }) {
  const [state, action, pending] = useActionState(createCourtesyAction, undefined);
  return (
    <form action={action} className="glass-card grid min-w-0 gap-4 p-6 md:grid-cols-2 md:p-8 [&>*]:min-w-0">
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint md:col-span-2">
        Lote de cortesia
        <select name="batchId" required className={`${input} w-full min-w-0 truncate`}>
          {batches.map((b) => (
            <option key={b.id} value={b.id} disabled={b.remaining === 0}>
              {b.label} · {b.remaining} disponíveis
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint">
        Nome do convidado
        <input name="name" required className={input} />
      </label>
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint">
        E-mail
        <input name="email" type="email" required className={input} />
      </label>
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint">
        Celular (opcional)
        <input name="phone" type="tel" inputMode="numeric" className={input} />
      </label>
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint">
        Quantidade
        <input name="qty" type="number" min={1} max={20} defaultValue={1} required className={input} />
      </label>
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint md:col-span-2">
        Observação (ex.: patrocinador, imprensa, artista)
        <input name="note" maxLength={80} className={input} />
      </label>
      <div className="md:col-span-2">
        <button className="btn solid" disabled={pending}>
          {pending ? "Emitindo…" : "Emitir e enviar cortesia"}
        </button>
        <Feedback state={state} />
      </div>
    </form>
  );
}

/** Autorizar aparelho da portaria: mostra o QR/link de ativação uma única vez. */
export function DeviceForm() {
  const [state, action, pending] = useActionState(createDeviceAction, undefined);
  return (
    <div className="glass-card grid gap-6 p-6 md:grid-cols-[1fr_auto] md:p-8">
      <form action={action} className="grid content-start gap-4">
        <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint">
          Nome do aparelho
          <input name="name" required maxLength={40} placeholder="Portão 1, Portão 2, Maquininha..." className={input} />
        </label>
        <button className="btn solid w-fit" disabled={pending}>
          {pending ? "Gerando…" : "Autorizar novo aparelho"}
        </button>
        {state?.error && <Feedback state={state} />}
        {state?.link && (
          <div className="grid gap-2 text-sm text-fg-muted">
            <p>
              <strong className="text-fg">{state.name}</strong>: no celular do porteiro, leia o QR ao lado com a câmera (ou abra o link). O
              aparelho fica autorizado até ser desautorizado aqui.
            </p>
            <p className="text-xs text-danger">Este QR aparece uma vez só e funciona como chave: não mande em grupo nem poste.</p>
            <input readOnly value={state.link} onFocus={(e) => e.currentTarget.select()} className={`${input} font-mono text-xs`} aria-label="Link de ativação" />
          </div>
        )}
      </form>
      {state?.qr && (
        // eslint-disable-next-line @next/next/no-img-element -- data URL gerada no servidor
        <img src={state.qr} alt="QR de ativação do aparelho" className="size-56 rounded-xl bg-white p-2" />
      )}
    </div>
  );
}

/** Botão que pede confirmação antes de enviar (ações difíceis de desfazer). */
export function ConfirmButton({
  message,
  children,
  ...rest
}: { message: string; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children">) {
  return (
    <button
      {...rest}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}

/** Pix em 2x: ligar/desligar e prazo (dias depois da 1ª parcela) para a 2ª. */
export function SplitPixForm({ eventId, enabled, days }: { eventId: string; enabled: boolean; days: number }) {
  const [state, action, pending] = useActionState(updateSplitPixAction.bind(null, eventId), undefined);
  return (
    <form action={action} className="glass-card grid gap-4 p-6 md:grid-cols-[auto_auto_1fr] md:items-end md:p-8">
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={enabled} className="size-5 accent-[var(--accent)]" />
        Oferecer Pix em 2x
      </label>
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint">
        Prazo da 2ª parcela (dias)
        <input name="days" type="number" min={1} max={90} defaultValue={days} className="w-28 rounded-lg border border-line bg-bg/60 px-3 py-2 text-base normal-case tracking-normal text-fg" />
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <button className="btn solid" disabled={pending}>Salvar</button>
        {state?.ok && <span className="text-sm text-ok">{state.ok}</span>}
        {state?.error && <span className="text-sm text-danger">{state.error}</span>}
      </div>
      <p className="text-xs text-fg-faint md:col-span-3">
        O prazo conta a partir do pagamento da 1ª parcela e nunca passa de 4 dias antes da festa (27/12); perto disso, vai encolhendo. Os ingressos ficam reservados até o prazo e só são entregues depois da 2ª parcela; sem a 2ª, voltam para a venda.
      </p>
    </form>
  );
}

export function CardFeeForm({ eventId, bps }: { eventId: string; bps: number }) {
  const [state, action, pending] = useActionState(updateCardFeeAction.bind(null, eventId), undefined);
  return (
    <form action={action} className="grid gap-4 md:grid-cols-[auto_1fr] md:items-end">
      <label className="grid gap-1.5 text-xs uppercase tracking-widest text-fg-faint">
        Taxa do cartão repassada (%)
        <input name="percent" inputMode="decimal" defaultValue={(bps / 100).toFixed(2).replace(".", ",")} className="w-32 rounded-lg border border-line bg-bg/60 px-3 py-2 text-base normal-case tracking-normal text-fg" />
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <button className="btn solid" disabled={pending}>Salvar</button>
        {state?.ok && <span className="text-sm text-ok">{state.ok}</span>}
        {state?.error && <span className="text-sm text-danger">{state.error}</span>}
      </div>
      <p className="text-xs text-fg-faint md:col-span-2">
        Use a taxa do Mercado Pago para cartão no seu plano. Quem escolhe cartão paga o acréscimo (mostrado antes de pagar) e o evento recebe o
        mesmo valor do Pix. 0 = cartão pelo mesmo preço do Pix.
      </p>
    </form>
  );
}

/**
 * Mais prazo para a 2ª parcela de um pedido: +24 horas a partir de agora ou até o fim de um dia escolhido.
 * `min`/`max` limitam o calendário (amanhã até o dia da festa); o servidor confere de novo.
 */
export function ExtendForm({ orderId, code, buyer, min, max, blocked }: { orderId: string; code: string; buyer: string; min: string; max: string; blocked?: string | null }) {
  const [state, action, pending] = useActionState(extendOrderAction.bind(null, orderId), undefined);
  if (blocked && !state?.ok) return <p className="text-sm text-danger">{blocked}</p>;
  return (
    <form action={action} className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ConfirmButton
          name="modo"
          value="24h"
          disabled={pending}
          className="btn solid px-4! py-2!"
          message={`Liberar mais 24 horas para ${buyer} (pedido ${code}) pagar a 2ª parcela? Os ingressos voltam a ficar reservados e o cliente recebe o aviso por e-mail.`}
        >
          {pending ? "Liberando…" : "Liberar 24h"}
        </ConfirmButton>
        <span className="text-xs text-fg-faint">ou até</span>
        <input type="date" name="data" min={min} max={max} aria-label={`Novo prazo do pedido ${code}`} className="rounded-lg border border-line bg-bg/60 px-2 py-1.5 text-sm" />
        <ConfirmButton
          name="modo"
          value="data"
          disabled={pending}
          className="btn px-4! py-2!"
          message={`Dar novo prazo (até 23h59 do dia escolhido) para ${buyer} (pedido ${code})? O cliente recebe o aviso por e-mail.`}
        >
          Dar prazo
        </ConfirmButton>
      </div>
      <Feedback state={state} />
    </form>
  );
}

/** Todos os vencidos de uma vez: +24 horas para cada um (os que perderam a vaga ficam de fora). */
export function ExtendAllForm({ count }: { count: number }) {
  const [state, action, pending] = useActionState(extendAllOverdueAction, undefined);
  return (
    <form action={action} className="grid gap-2">
      <ConfirmButton
        disabled={pending || count === 0}
        className="btn solid w-fit"
        message={`Liberar mais 24 horas para todos os ${count} pedido(s) com a 2ª parcela vencida? Cada cliente recebe o aviso por e-mail. Pedidos cujo lote não tem mais vaga ficam de fora.`}
      >
        {pending ? "Liberando…" : `Liberar todos por 24h (${count})`}
      </ConfirmButton>
      <Feedback state={state} />
    </form>
  );
}

/**
 * Aviso da 2ª parcela por e-mail para os clientes marcados na lista ou para todos que estão perto de vencer.
 * As caixinhas ficam em cada linha (fora deste form, ao lado do ExtendForm) e entram pelo atributo form={id}.
 */
export function NoticeForm({ id, count }: { id: string; count: number }) {
  const [state, action, pending] = useActionState(sendInstallmentNoticeAction, undefined);
  return (
    <form id={id} action={action} className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ConfirmButton
          name="modo"
          value="selecionados"
          disabled={pending || count === 0}
          className="btn px-4! py-2!"
          message="Enviar o aviso da 2ª parcela por e-mail para os clientes marcados?"
        >
          {pending ? "Enviando…" : "Enviar aviso aos marcados"}
        </ConfirmButton>
        <ConfirmButton
          name="modo"
          value="todos"
          disabled={pending || count === 0}
          className="btn solid px-4! py-2!"
          message={`Enviar o aviso da 2ª parcela por e-mail para todos os ${count} cliente(s) que estão perto de vencer?`}
        >
          {pending ? "Enviando…" : `Enviar aviso a todos (${count})`}
        </ConfirmButton>
      </div>
      <Feedback state={state} />
    </form>
  );
}
