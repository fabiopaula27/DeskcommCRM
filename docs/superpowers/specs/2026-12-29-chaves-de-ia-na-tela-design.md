# Chaves de IA da instalação cadastradas pela tela

## Porquê
O revendedor só consegue cadastrar a chave de IA da instalação por variável de ambiente
(`OPENAI_API_KEY`/`ANTHROPIC_API_KEY`/`OPENROUTER_API_KEY`, lidas em lib/instalacao/ambiente.ts,
lib/agent-engine/edge/llm/credentials.ts, lib/ai/agents.ts, lib/ai/embeddings/chave.ts…). Isso
exige mexer no Easypanel e reimplantar, e a aba Cobrança › IA manda "cadastrar em Configuração",
onde não há campo. Ele quer colar a chave na própria aba IA.

## Decidido com o usuário
- Na aba admin › Cobrança › IA, acima da escolha do padrão, bloco "Chaves de IA da instalação":
  uma linha por provedor com chave de plataforma possível (OpenAI, Anthropic, OpenRouter — o
  Google não tem chave de plataforma, ver comentário em lib/instalacao/ambiente.ts). Estados:
  sem chave → campo "colar a chave…" + [Salvar]; com chave → "sk-••••3f9a" (só os 4 últimos) +
  [Trocar] [Remover]. Chave da tela nunca é devolvida inteira por API nenhuma.
- Guardada criptografada no banco, mesmo mecanismo da senha SMTP (lib/email/config.ts usa
  `encryptWebhookSecret`/`decryptWebhookSecret` de lib/webhooks/secrets).
- Ao salvar: teste da chave com chamada mínima ao provedor (ex.: listar modelos); recusada →
  erro claro, não salva. Timeout curto; o teste nunca loga a chave.
- Só administrador da plataforma, com o mesmo guard/MFA/requireSupportWrite/Zod/audit das rotas
  irmãs de /api/v1/admin/cobranca (audit sem a chave, só "chave da OpenAI trocada").
- Vale para TUDO que hoje usa a chave da instalação (env), sem reimplantar: resolução de
  credencial do motor (credentials.ts / gateway-binding), "a chave desta instalação" no agente,
  IA padrão (parte 2), embeddings e transcrição de áudio quando OpenAI, e a lista
  `lerAmbiente().chavesDeProvedor` que diz quais provedores têm chave (aba IA, seletor de
  credencial). Precedência: chave da tela > variável de ambiente. Env continua funcionando.
- Cache em memória curto (ex.: 60 s) da chave decifrada por processo; salvar/remover invalida no
  processo atual; outros processos (worker) pegam em até 60 s.
- Remover a chave do provedor que é a IA padrão: permitido, com aviso na tela ("os agentes no
  padrão vão parar se não houver chave no servidor").
- Tirar da aba IA o texto "Cadastre a chave em Configuração".

## Restrições
Migration 9140 (checar colisão) + apêndice idempotente no baseline + `-- manifest:`; tabela/colunas
da INSTALAÇÃO só service_role (RLS ligada sem policy, revoke de anon/authenticated) — ou reusar
`platform_config` se ela comportar segredo cifrado com o mesmo cuidado; nunca devolver o segredo
ao browser; sem console.log; i18n; fragmento `.changes/` (capacidade_nova). Nada pode lançar no
caminho de resolução de credencial: falha ao ler/decifrar → cai para a env (e loga).
