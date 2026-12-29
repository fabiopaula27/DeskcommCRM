---
impacto: capacidade_nova
secao: corrigido
titulo: "Reenviar não enviados" agora também envia o negócio que nasceu numa etapa com regra e nunca foi enviado
---

Até o conserto que passou a enviar o evento de etapa quando o negócio NASCE
numa etapa com regra (Meta ou Google), esses negócios não deixavam linha no
histórico de envios — e o "Reenviar não enviados" só reenvia linha existente.
Agora, no mesmo clique, entram os negócios de contatos rastreados do período
(a mesma conta do Rastreador) que nasceram numa etapa com regra ligada, depois
da regra, e nunca tiveram envio desse evento. O evento sai com o momento do
nascimento e o mesmo identificador de sempre, então a plataforma deduplica o
que já tiver; dentro do mesmo teto de 200 por clique, só para administrador,
auditado (`ad_conversion.birth_backfill_requested`). Nenhuma migration.
