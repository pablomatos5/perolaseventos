import type { Prisma } from "@/generated/prisma/client";

// Ingressos da equipe de desenvolvimento (autorizados pelo cliente): iguais aos dos clientes (mesmo nome de lote,
// preço e gênero, para a portaria não estranhar), mas num lote `staff` oculto.
// Não são venda nem cortesia, então ficam fora de todas as telas e números do painel; a emissão fica só
// no Registro (auditoria). Na portaria valem como qualquer ingresso.
export const STAFF_REF = "equipe-dev";
/** Ingresso que não é da equipe dev. */
export const NOT_STAFF_BATCH = { staff: false } satisfies Prisma.BatchWhereInput;
/** Pedido sem ingressos da equipe dev. */
export const NOT_STAFF_ORDER = { tickets: { none: { batch: { staff: true } } } } satisfies Prisma.OrderWhereInput;
