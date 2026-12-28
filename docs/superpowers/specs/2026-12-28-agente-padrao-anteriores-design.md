# Agente padrão — "Verificar negócios anteriores" — design curto

**Por quê:** aplicar o agente padrão (ex.: ler propostas em PDF já enviadas pela equipe e preencher produtos/valor) a conversas que aconteceram antes de ele ser configurado.

**Tela (agente `padrao`, sempre visível, independente de "Preencher produtos"):** botão **"Verificar negócios anteriores agora"** abre janela:
- "Conversas dos últimos [N] dias" (7–90, padrão 30) → prévia: total (teto 200), quantas cabem hoje no limite diário.
- "O que o agente pode fazer nessas conversas:" — checkboxes só das permissões LIGADAS no agente. Marcadas por padrão: `produtos`, `etiquetas`, `campos`, `nota`. Desmarcadas por padrão: `mover_etapa`, `ganho_perda`, `responsavel`, `tarefa`, `central`.
- Nenhuma marcada → "Verificar agora" desabilitado. Resultado: "X enfileiradas, Y já na fila".

**Runtime:** job `system_agent_turn` com `payload.modo = "retroativo"` e `payload.acoes: string[]`; a rodada usa permissões = ligadas no agente ∩ `acoes` (permissão desligada nunca liga). Resto da rodada igual à normal (lê mensagens recentes + mídia conforme "De quem ler"; `produtos_fonte` vale). Agente `atendimento` não tem botão nem aceita o modo.

**Regras:** manager+ (mesmo papel que edita agente), org da sessão; só conversas dos funis do agente com mensagem nos últimos N dias; dedupe por conversa+agente+dia (mesmo esquema `source_event_id` de `lib/avaliacao-atendimento/enfileirar.ts`); respeita limite diário (só enfileira o que cabe); requireSupportWrite no POST; audit `system_agent.retroativo_enfileirado` com contagens; rate limit como `avaliar-anteriores`.

**Abordagens:** (A, escolhida) espelhar o botão "Avaliar conversas antigas" do atendimento (rota GET prévia + POST enfileira, componente de janela). (B, descartada) reprocessar via cron — sem controle do operador sobre o que roda.

**Sem migration.**
