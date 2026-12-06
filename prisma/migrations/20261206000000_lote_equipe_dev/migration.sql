-- Lote interno da equipe de desenvolvimento: ingressos autorizados pelo cliente que não são cortesia
-- nem venda. Fica fora do painel (lotes, cortesias, pedidos e números); só o Registro mostra a emissão.
ALTER TABLE "Batch" ADD COLUMN "staff" BOOLEAN NOT NULL DEFAULT false;
