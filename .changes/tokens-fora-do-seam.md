---
impacto: capacidade_nova
secao: corrigido
titulo: O limite de tokens do plano agora vale também para resumos, rascunho por áudio, chat do relatório, clima, imagens e embeddings
---

O gate da cota de tokens do plano e a contagem em `llm_calls` só existiam no
caminho dos agentes. Resumo do lead, resumo da conversa, rascunho por áudio,
chat do relatório de atendimento, quadro do onboarding, medidor de clima e
embeddings (base de conhecimento e busca) chamavam o provedor direto: com a
chave da instalação, não contavam para a cota nem eram recusados quando ela
acabava. Agora passam por `lib/ai/chamada-medida.ts`, com a mesma régua do
seam: chave da instalação e cobrança ligada consultam o saldo antes de sair
(esgotado = recusa com aviso na Central; erro ao ler o saldo deixa seguir),
chave própria da empresa nunca é bloqueada, e toda chamada grava os tokens e
`chave_da_instalacao`. A leitura de imagens já respeitava o teto, mas gravava a
linha sem marcar a chave da instalação — agora conta para a cota. As telas que
recusam respondem 402 `tokens_esgotados`. Nenhuma migration.
