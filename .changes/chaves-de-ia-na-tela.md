---
impacto: capacidade_nova
secao: adicionado
titulo: Chaves de IA da instalação cadastradas pela tela, sem reimplantar
---

Na aba **Cobrança › IA** do painel do dono há agora o bloco
**Chaves de IA da instalação**: uma linha para OpenAI, Anthropic e OpenRouter, com um campo para
colar a chave. Ao salvar, a chave é testada no próprio provedor (uma chamada
mínima) e só é guardada se ele aceitar — cifrada no banco, como a senha do SMTP.
Depois a tela mostra apenas os 4 últimos caracteres, com
**Trocar** e **Remover**; a chave inteira nunca volta para o navegador.

A chave colada vale na hora para tudo que usa a chave da instalação — agentes,
IA padrão das empresas, base de conhecimento, transcrição de áudio e a lista de
provedores com chave —, e vence a variável de ambiente do mesmo provedor. As
variáveis `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` e `OPENROUTER_API_KEY` continuam
funcionando como antes: quem não colar nada não percebe diferença. O worker
passa a usar a chave nova em até um minuto.

Atualização traz a migration 9140 (tabela `platform_ai_keys`), aplicada pelo
`update.sh` junto com o baseline.
