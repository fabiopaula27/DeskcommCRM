# Relatório de atendimento (Fase 1) — design

Fonte: `documento/especificacao_modulo_relatorios_atendimento_crm.pdf`.

## Intenção
O gestor entende a operação de atendimento sem montar planilha: um painel confiável (números auditáveis, sem
dupla contagem) e um chat com IA que responde perguntas sobre o atendimento e sugere melhorias, sempre com o
número que prova o que diz.

## Fases (decisão do dono: opção A)
- **Fase 1 (este doc):** página nova com chat + Visão geral, Atendentes, Canais + "Sugestões para melhorar o atendimento".
- Fase 2: Vendas e conversão, Produtividade (tempos, pendências, horários de pico, transferências).
- Fase 3: Metas por atendente/equipe/fila e exportação XLSX/CSV/PDF.

## Objetivos / não-objetivos / anti-objetivos
- Objetivos: conversas únicas (cada conversation_id 1×), recebidas, concluídas, pendentes agora, 1ª resposta
  HUMANA (média e mediana), distribuição por canal e por atendente com recebidos/assumidos/participações/
  concluídos/transferências, comparação com o período anterior equivalente; chat que responde só sobre
  atendimento; sugestões geradas pela IA sob demanda e guardadas.
- Não-objetivos (Fase 1): vendas/faturamento, metas, exportação, horário comercial/feriados (tempo corrido; a
  tela diz isso).
- Anti-objetivos: IA calcular número; IA ler o banco livre (SQL); contar mensagem como atendimento; contar
  resposta de IA/automação como 1ª resposta humana; mostrar texto integral de mensagens no painel; misturar
  empresas.

## Abordagens
- **A (escolhida):** chat com ferramentas SÓ DE LEITURA que chamam as mesmas consultas do painel; a IA só explica.
- B: resumo grande no prompt a cada pergunta — caro e não responde fora do resumo.
- C: IA escrevendo SQL — risco de vazamento entre empresas e de conta errada. Descartada.

## Fonte dos dados (reaproveitar, não duplicar)
- Conversas: `conversations` (canal, status, created_at, closed/encerramento conforme o schema atual).
- Responsáveis/transferências: `conversation_assignment_events` (claim/transfer/release/routing/handoff, from/to/changed_by).
- Participação e 1ª resposta humana: `messages` de saída enviadas por usuário humano (excluir IA/automação/
  campanha) — regra única num só lugar.
- Filas = "departamentos": `attendant_sectors` / `attendant_sector_members`.
- Qualidade: `service_evaluations` (nota média por atendente) quando existir.
- O construtor audita o schema real e documenta no topo do módulo a definição exata de cada indicador.

## Indicadores (Fase 1)
Definições do PDF §7: conversas únicas, recebidas (entrada no período), concluídas (evento/estado de
encerramento no período), pendentes (estoque agora), taxa de conclusão (concluídas ÷ recebidas, mesma janela),
transferências e taxa de transferência, 1ª resposta humana (média e mediana), participações (atendentes
distintos que enviaram mensagem humana), assumidos (claim/routing/handoff/transfer para o atendente).
Exemplo §6.2 é caso de teste obrigatório: A recebe e transfere, B conclui → equipe 1 conversa; A recebido 1,
assumido 1, participação 1, concluído 0; B recebido 0, assumido 1, participação 1, concluído 1.

## Camada de dados
Funções SQL `security definer` (padrão `fn_relatorio_*`), filtradas por `p_org`, com revoke de public/anon,
uma por bloco: `fn_rel_atend_visao_geral`, `fn_rel_atend_atendentes`, `fn_rel_atend_canais`. Mesmas funções
servem painel e chat. Sem tabelas de agregação na Fase 1 (medir antes, PDF §9). Migration nova + apêndice no baseline.
Sugestões guardadas em tabela `service_report_suggestions` (org, período, filtros, conteúdo jsonb, modelo,
custo, created_by, created_at), RLS por org.

## API
- `GET /api/v1/reports/atendimento-v2/{visao-geral|atendentes|canais}?from&to&channel&user_id&setor_id` —
  manager+, resposta com período, fuso, filtros aplicados e `atualizado_em`.
- `POST /api/v1/reports/atendimento-v2/chat` — manager+, corpo `{mensagens[], filtros}`, resposta em streaming;
  rate limit por usuário; audit `report.chat_asked` (sem o texto da conversa).
- `POST /api/v1/reports/atendimento-v2/sugestoes` (gera, audita, guarda) e `GET` (última do período).

## Chat
- Moldura fixa: só responde sobre atendimento desta empresa; recusa outros assuntos com uma frase; nunca inventa
  número; cita o número e o período de onde veio; português simples.
- Ferramentas (só leitura, org vem da sessão, nunca do modelo): `visao_geral(periodo, filtros)`,
  `comparar_atendentes(...)`, `comparar_canais(...)`, `detalhe_atendente(user_id, ...)`,
  `avaliacoes_do_atendimento(...)`, `periodo_anterior(...)`. Máx. 6 passos por resposta.
- Modelo/credencial: o padrão da organização para auxiliares (mesmo resolvedor dos resumos de IA:
  `resolverModeloDoPonto`), sem seletor na Fase 1. Sem credencial → o chat mostra como configurar; o painel funciona.
- Histórico do chat só na tela (não grava conversa na Fase 1).
- Sugestões de perguntas prontas como atalhos.

## Sugestões para melhorar o atendimento
Botão "Gerar sugestões" no período/filtros atuais. A IA recebe os números das 3 funções, o período anterior e o
resumo das avaliações (notas médias, falhas mais comuns) e devolve 3–7 itens `{titulo, problema, prova (número +
período), acao, prioridade alta|media|baixa}`; o servidor valida (Zod) e descarta item sem prova numérica.
Guardadas e reabertas sem custo; "Gerar de novo" substitui.

## Tela
Menu "Relatório de atendimento" logo abaixo de "Relatórios" (catálogo de navegação, manager+).
Layout: topo com período (hoje/ontem/7/30 dias/mês/personalizado) e filtros (canal, atendente, fila). Corpo em
duas colunas no desktop: à esquerda o relatório com abas Visão geral · Atendentes · Canais e o bloco Sugestões;
à direita o painel do chat, fixo, recolhível. No celular o chat vira botão flutuante que abre em tela cheia.
KPIs clicáveis mostram a definição do indicador (tooltip) — o detalhamento por conversa fica para a Fase 2.
Design segue o sistema visual do app (tokens do `globals.css`), direção definida no plano com o frontend-design.

## Restrições
RLS/escopo por org em tudo; o chat e as funções nunca expõem texto de mensagem; Zod em toda entrada; i18n `t()` +
es; migration versionada + baseline; audit nas mutações (gerar sugestões) e nas perguntas.

## Fica para o construtor
Prompt exato, cores dos gráficos, textos de ajuda, nomes finais das funções.
