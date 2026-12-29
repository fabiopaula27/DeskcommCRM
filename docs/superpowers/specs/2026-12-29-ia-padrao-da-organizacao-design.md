# IA padrão da organização (parte 2 de 3 — cobrança do revendedor)

## Porquê
O revendedor fornece a IA aos clientes e cobra por tokens (parte 1, `planos-em-tokens`). Hoje o
cliente precisa escolher empresa de IA, modelo e credencial ("a chave desta instalação") — confuso
para leigo e deixa o cliente escolher modelo caro. O revendedor quer escolher UM modelo para todos.

## Decidido com o usuário
- O MODELO é escolhido pelo revendedor no painel admin, não pelo cliente.
- Lugar: painel admin › Cobrança, aba nova **"IA"** (entre Planos e Clientes):
  "IA padrão das empresas" — Empresa de IA (só provedores com chave na instalação) + Modelo.
  Texto: "Usada pelos agentes marcados como 'Padrão da organização' e paga pelos tokens do plano."
- No agente de atendimento (app/app/ai/agents/[id]/_components/AgentForm.tsx) e no agente do
  sistema (app/app/ai/system-agents), o campo "Empresa de inteligência artificial" ganha como
  PRIMEIRA opção **"Padrão da organização"**, com a linha "IA fornecida pelo seu plano:
  <Provedor> · <modelo>". Selecionada: campos de modelo e credencial somem.
- Agente novo nasce em "Padrão da organização" quando a IA padrão está configurada.
- Outras opções continuam (BYOK não gasta tokens do plano; "chave desta instalação" continua
  existindo e contando tokens, como na parte 1).
- Sem IA padrão configurada: a opção não aparece.
- IA padrão apagada depois: agentes no padrão NÃO caem para outro modelo; o turno é recusado e
  abre aviso na Central da organização (dedupe: um aberto por org).
- Troca do modelo padrão vale na hora para todos os agentes no padrão (resolvido em tempo de
  execução, nunca copiado para o agente).
- Fora: roteadores e follow-ups (seletor próprio) — próxima etapa.

## Restrições
- Migration 9139 + apêndice idempotente no baseline + `-- manifest:`; checar colisão.
- Configuração da INSTALAÇÃO (sem organization_id) — reusar a tabela/padrão de configuração da
  instalação que já existe (ex.: onde o "Molde de IA" (migration 9096) ou `platform_branding` guardam
  config) se couber; senão tabela singleton service_role-only.
- No agente: flag explícita (ex.: `usa_ia_padrao boolean not null default false`) nas tabelas de
  agente (ai_agents / system_agents ou equivalentes — conferir nomes). Publicação do agente
  (versões publicadas: o motor lê a versão publicada) deve carregar a flag; o bloqueio de
  publicação que exige credencial validada deve aceitar o padrão quando configurado.
- Execução: com a flag, provider/model = os do padrão, credencial = chave da instalação ⇒
  `llm_calls.chave_da_instalacao = true` e o gate de tokens da parte 1 se aplica.
- Rota admin: mesmo guard/MFA/audit/Zod/requireSupportWrite das rotas irmãs de /api/v1/admin/cobranca.
- i18n como o repo exige; sem console.log; multi-tenant; fragmento `.changes/`.
