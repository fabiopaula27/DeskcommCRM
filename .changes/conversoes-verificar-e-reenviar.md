---
impacto: capacidade_nova
secao: adicionado
titulo: Conversões ganham "Verificar envio", filtros do Histórico que funcionam, (i) nos números e reenvio em lote
---

Em Configurações › Conversões, a aba **Diagnóstico** ganhou o botão
**Verificar envio**: para o período padrão do Rastreador, ele pega os leads
rastreados da Meta e do Google — exatamente o mesmo número de "Leads do
anúncio" em Relatórios › Rastreador — e reparte cada um em um motivo que soma
o total: enviados, aguardando ou com erro, pulados (sem identificador do
anúncio, sem contato, plataforma desconhecida, antes da regra ser ligada) e os
que nunca passaram por etapa com regra. Cada motivo abre a lista de negócios.
Assim fica visível por que 70 leads rastreados viram 40 envios.

O filtro **Evento** do Histórico de envios agora lista só os eventos que já
tiveram envio aceito, com o nome legível do Rastreador ("Etapa: Novo contato
(Meta)", "Compra"). Antes a lista era fixa e misturava eventos que nunca
saíram, e os de "outra origem" e "sem clique" eram descartados pelo filtro.

O Histórico ganhou **Reenviar não enviados**: reenvia, pelo mesmo caminho do
reenvio por linha, as linhas da lista filtrada que falharam ou foram puladas
já com o momento registrado — até 200 por clique, mostrando antes quantos
eventos serão reenviados. Nunca cria evento para quem não tem linha.

Os números do Rastreador e os cartões do Diagnóstico ganharam o círculo (i)
com uma frase explicando o que cada número conta. Nenhuma migration.
