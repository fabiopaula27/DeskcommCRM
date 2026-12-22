# Agente de atendimento (Fase 1) — design

Fonte: `documento/agente de atendimento.pdf` ("Auditor Inteligente de Atendimento e Performance Comercial").

## Intenção
O gestor quer saber, sem ler conversa por conversa, **como a equipe atende e vende**. Um agente de IA lê as
conversas já encerradas (paradas), dá nota por critério com evidência e aponta falhas graves. Ele nunca
fala com o cliente e nunca altera o lead.

## Fases
- **Fase 1 (este doc):** escolha Padrão/Atendimento no Agente do sistema, configuração do avaliador,
  tabela de avaliações, avaliação visível na conversa e no lead, aba "Avaliações" no agente, aviso na Central.
- Fase 2: aba "Atendimento" em Relatórios (painel individual/equipe, comparativo, tempos, treinamento, auditoria, PDF).
- Fase 3: inteligência gerencial (motivos de contato, objeções, problemas recorrentes).

## Objetivos / não-objetivos / anti-objetivos
- Objetivos: nota 0–100 por perfil, notas por critério com pesos editáveis, classificação, evidências
  (trechos reais), pontos +/−, recomendações, confiança, falhas graves.
- Não-objetivos: relatórios agregados (Fase 2); revisão humana editando a nota (só status "revisada" fica previsto).
- Anti-objetivos: o agente de atendimento enviar mensagem, mover etapa, preencher campo ou tag; a IA
  "estimar" tempo de resposta (tempos vêm dos horários reais); evidência inventada (trecho que não
  existe na conversa é descartado).

## Abordagens
- **A (escolhida):** coluna `kind` em `system_agents` (`padrao` | `atendimento`) + `evaluation_settings jsonb` +
  tabela nova `service_evaluations`. Reaproveita IA, funis, limite diário e leitura da conversa.
- B: página separada — duplica configuração; contraria o pedido.
- C: guardar em `system_agent_runs` — não comporta notas por critério/evidência; relatórios frágeis.

## Configuração (modo Atendimento)
Mantém: nome, ativo, Empresa de IA/Modelo/Chave, instruções extras, funis, limite diário.
Esconde: permissões do modo padrão e Foto/Documento.
Mostra:
- **Perfis:** Atendimento ao cliente, Comercial e vendas (≥1 marcado). Quando os dois, a IA identifica o
  tipo da conversa e aplica o perfil (ou os dois, com notas separadas).
- **Critérios e pesos** (editáveis, cada perfil soma 100; a tela mostra a soma e bloqueia salvar se ≠100):
  - Atendimento: Comunicação 15, Agilidade 10, Entendimento 15, Resolução 20, Empatia 15, Proatividade 10,
    Conhecimento 5, Organização 5, Conflitos 3, Encerramento 2.
  - Comercial: Oportunidade 15, Qualificação 15, Apresentação 15, Argumentação 15, Objeções 15,
    Negociação 10, Fechamento 10, Follow-up 5.
  - Peso 0 desliga o critério.
- **Avaliar após** X horas sem mensagem nova (padrão 2, faixa 1–72).
- **Avisar na Central** falha grave (padrão ligado) e **nota mínima** para aviso (padrão 60).

Classificação: 90–100 Excelente, 80–89 Muito bom, 70–79 Bom, 60–69 Precisa melhorar, <60 Crítico.

## Quando avalia
Cron `avaliar-atendimento` (a cada 10 min, no scheduler como os demais): para cada agente `kind=atendimento`
ativo, pega conversas não-grupo de leads nos funis do agente cuja última mensagem tem mais de X horas, que
têm pelo menos uma mensagem da equipe (humano) e uma do cliente, e que não têm avaliação cobrindo a
última mensagem. Enfileira `system_agent_turn` com `payload.modo='avaliacao'` (reuso da fila e do limite
diário). Lote por rodada limitado (50). Cron sem efeito não audita.

## A avaliação
- Entrada da IA: transcrição com horário e autor (Cliente / nome do funcionário / Agente de IA), até as
  últimas 200 mensagens, tempos já calculados pelo servidor (1ª resposta, média, maior espera) respeitando
  horário de funcionamento quando configurado; critérios e pesos; instruções extras.
- Saída estruturada (Zod): `tipo_atendimento`, `perfis[]` com `notas_por_criterio` (0–10 cada),
  `pontos_positivos[]`, `pontos_negativos[]`, `evidencias[]` (`{mensagem_id, trecho, criterio, fato|interpretacao}`),
  `falhas[]` (`{tipo, descricao, mensagem_id}`), `recomendacoes[]`, `confianca` (0–1).
- Nota do perfil = Σ(nota_criterio/10 × peso) calculada **no servidor**. Nota geral = média dos perfis aplicados.
- Evidência cujo `mensagem_id` não pertence à conversa é descartada.
- Funcionário avaliado = o usuário humano com mais mensagens enviadas na janela (guardado em `user_id`).
- Falha grave ou nota < mínimo → `agent_inbox_items` kind `service_evaluation_alert` (1 por avaliação).
- Custo/tokens registrados como hoje (`system_agent_runs` outcome novo `avaliou`).

## Dados
Migration 9135 + apêndice no baseline:
- `system_agents.kind text not null default 'padrao' check in ('padrao','atendimento')`
- `system_agents.evaluation_settings jsonb not null default '{}'` (objeto)
- `system_agent_runs` outcome passa a aceitar `avaliou`
- Tabela `service_evaluations`: id, organization_id (cascade), system_agent_id (set null), conversation_id,
  lead_id, contact_id, user_id, tipo_atendimento, perfis jsonb, nota_geral numeric(5,2),
  classificacao text check, notas jsonb, pontos_positivos jsonb, pontos_negativos jsonb, evidencias jsonb,
  falhas jsonb, recomendacoes jsonb, tempos jsonb, confianca numeric(3,2), status text
  ('concluida','pendente','revisada') default 'concluida', ultima_mensagem_em timestamptz, modelo text,
  created_at. Índices (org, conversation_id, created_at desc), (org, user_id, created_at desc),
  (org, system_agent_id, created_at desc). RLS `tenant_isolation_service_evaluations_all`.
  Sem UPDATE pela API na Fase 1. Retenção: segue a do histórico da conversa (cascata LGPD apaga evidências do contato).

## Telas
- Agente do sistema (form): seletor **Padrão / Atendimento** no topo; muda a seção Permissões. Trocar tipo
  de agente existente pede confirmação.
- Aba **Avaliações** na página do agente: lista (data, funcionário, contato, nota, classificação) com filtro de período; clique abre o detalhe.
- **Conversa (inbox) e lead:** cartão "Avaliação do atendimento" com a última avaliação (nota, classificação,
  barras por critério, falhas) e "ver detalhes" (evidências clicáveis rolando até a mensagem quando na inbox).
- API: `GET /api/v1/service-evaluations?conversation_id|lead_id|system_agent_id|from|to` (viewer+), `GET /api/v1/service-evaluations/[id]`.

## Restrições
RLS + filtro manual de organization_id no admin client; Zod em toda entrada; audit em mutações de config;
i18n `t()`; migration versionada com `-- manifest:` + apêndice idempotente; o agente de atendimento nunca
chama ferramentas de mutação de lead.

## Fica para o construtor
Layout exato dos cartões, textos de ajuda, tamanho de lote, prompt do avaliador.
