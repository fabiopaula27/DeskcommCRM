# Novidades — design curto

## Intenção
O dono da plataforma publica novidades do CRM (novas funções e correções) num lugar só,
e todo usuário de toda empresa as vê numa janela aberta pelo botão "Novidades" no topo,
com contador de não lidas. Aprovado pelo usuário em 2026-12-18.

## Metas
- Página `/admin/novidades`, no menu do painel logo abaixo de "Inbox": listar, criar, editar, apagar.
- Campos: tipo (`funcao` | `correcao`), título (1–120), resumo (1–280), itens (0–20 linhas, cada 1–200).
- Publicar = visível na hora para todas as organizações (sem rascunho, sem agendamento).
- Botão "Novidades" no topo do CRM com contador de não lidas do usuário.
- Janela: abas Novas funções / Correções; filtro Todas / Não lidas; lista à esquerda,
  detalhe à direita com tópicos; "Marcar como visto"; "Marcar tudo como visto"; "Carregar mais" (10 por vez).
- "Visto" é **por usuário** (decisão do usuário).

## Não-metas
Imagem, link, rascunho, agendamento, segmentar por empresa, e-mail/WhatsApp de aviso.

## Restrições
- Só platform admin com escrita (`requirePlatformAdminEscrita`) cria/edita/apaga; auditado
  (`platform_admin.novidade_criada|editada|apagada`).
- Novidade é dado de PLATAFORMA (como `platform_branding`): tabela sem `organization_id`.
  RLS ligada sem policy; acesso só por rota do servidor com admin client.
- Leitura marcada por `user_id` do `getUser()`; nunca do body.
- Migration versionada 9129 + apêndice no baseline + `-- manifest:`; revogar anon/authenticated.

## Abordagens
1. **Tabela própria + rotas (escolhida):** `platform_news` + `platform_news_reads`; contador
   e lista vêm de uma rota. Simples, auditável, paginável.
2. Ler do `CHANGELOG.md`: sem tela de admin, não atende "disparar pelo painel".
3. Usar avisos da Central (`agent_inbox_items`): é por organização e tem outro propósito.

## Fica com o construtor
Visual da janela seguindo o print do usuário e os componentes `components/ui`.
