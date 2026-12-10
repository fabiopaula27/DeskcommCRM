# Prospecção CNPJ Receita — design

Data: 2026-12-10 · Status: abordagem A aprovada em conversa; aguardando revisão deste documento

## Por quê

O dono do CRM mantém um sistema próprio de busca de empresas na base pública de CNPJ
(repositório `fabiopaula27/Sistema-Receita`, API FastAPI com chave `Authorization: Bearer`).
Quer prospectar essas empresas de dentro do CRM, como já faz pelo Google Maps na tela
Prospecção, sem que as empresas virem contato antes de alguém de fato falar com elas.

## Objetivos

1. Página nova **"Prospecção CNPJ Receita"** (`/app/prospecting-receita`), com porta no hub
   do CRM (seção "O dia a dia da venda"), no estilo da tela Prospecção.
2. Formulário **"Nova busca na Receita"** com 4 abas, no estilo das telas de referência:
   - **Informações:** nome da busca, tipo de fonte (fixo "Receita Federal"), blacklist
     opcional (lista de CNPJs que não entram). **Sem URL de webhook.**
   - **Filtros:** CNAEs (múltiplos, com busca), incluir CNAEs secundários, estado, cidade,
     situação cadastral, porte, apenas Simples, apenas MEI, matriz/filial, tem e-mail,
     tem telefone; botão **"Pré-visualizar (amostra + contagem)"**.
   - **Agendamento:** limite diário de empresas (máx. 1000), intervalo em segundos, hora de
     início e de término, fuso, dias da semana, duração (1–12 semanas) e a estimativa
     "~N empresas".
   - **Enriquecimento:** **Dados da empresa e sócios**, **Apenas sócio administrador**,
     **Verificar WhatsApp**, e **Permitir duplicados entre buscas** (desligado = cada CNPJ
     entra uma vez só na organização).
3. As empresas encontradas ficam guardadas **só nesta página** (candidatas). **Viram contato
   e lead apenas no primeiro envio de mensagem** — o mesmo comportamento da Prospecção atual.
4. A abordagem (agente de IA, ritmo do número, opt-out, acompanhamento) é a da Prospecção.
5. Configuração da integração: URL base da API e chave, por organização, guardadas
   cifradas; tela de configuração com "Testar conexão".

## Não-objetivos

- Alterar o Sistema Receita neste projeto.
- Mostrar na tela os filtros **Capital social** (mín./máx. em centavos), **Idade da
  empresa** (anos mín./máx.) e **Score** (mín./máx.). Eles **existem no CRM** — no schema
  Zod central de filtros, no `search` salvo da busca, no cliente da API (enviados como
  `capital_social_min/max`, `idade_min/max`, `score_min/max` quando preenchidos) e nos
  componentes da aba Filtros —, mas ficam **escondidos** atrás da constante
  `FILTROS_RECEITA_OCULTOS` em `lib/prospecting/receita/filtros.ts`. Ligar = remover da
  constante, sem migration. (Pedido do dono.) Os nomes dos parâmetros são proposta do CRM e
  devem ser confirmados quando o Sistema Receita os implementar.
- Webhook de entrega de leads para fora.
- Mudar a Prospecção pelo Google Maps.

## Anti-objetivos

- Empresa virar contato sem que uma mensagem tenha sido enviada.
- Ultrapassar o ritmo/janela do número conectado (a abordagem segue os portões do canal).
- Mandar mensagem para número sem WhatsApp quando "Verificar WhatsApp" estiver ligado.
- Chave da API em texto aberto no banco, em log ou em query string.

## Abordagens

- **A (escolhida): página nova sobre o motor da Prospecção.** As empresas entram em
  `prospecting_candidates` de uma `prospecting_campaigns` com `search.source = 'receita'`,
  identificadas por `place_id = 'cnpj:<14 dígitos>'`. Envio, abordagem pela IA, conversão em
  contato no primeiro envio, opt-out e acompanhamento são os existentes.
- **B: página e motor separados.** Rejeitada: refaz ritmo anti-banimento, opt-out e
  conversão em contato — mais trabalho e mais pontos de erro em envio.

## Como (decidido)

### Integração com a API

- Chamadas só do servidor: `GET {base}/v1/empresas` (filtros + paginação por cursor) para
  busca e prévia; `GET {base}/v1/empresas/{cnpj}` quando "Dados da empresa e sócios" está
  ligado (traz `socios`).
- **Apenas sócio administrador:** filtrado no CRM pelos códigos de qualificação
  `5, 10, 16, 49` (Administrador, Diretor, Presidente, Sócio-Administrador), os mesmos do
  Sistema Receita.
- **Verificar WhatsApp:** feito pelo CRM no **telefone da empresa** (a Receita não tem
  telefone de sócio), usando o `check-exists` do canal WhatsApp conectado
  (`lib/channels/adapters/waha.ts`). Sem WhatsApp → candidata marcada `skipped` com motivo
  `sem_whatsapp`. *(Chamada minha: verificação só no momento de entrar na fila, para gastar
  o mínimo de consultas ao número.)*
- Erros da API (401, 403, 429, 5xx) viram mensagens claras na tela e no histórico da busca;
  429 respeita `Retry-After`.

### Dados (migration versionada + apêndice no baseline)

- `prospecting_receita_settings` (org, `base_url`, `api_key_ciphertext`, `last_check_at`,
  `last_check_error`), RLS por org; chave cifrada com o mesmo mecanismo de segredos de
  integração já usado no projeto.
- `prospecting_campaigns` ganha uso de `search.source='receita'` e `config.agendamento`
  (sem coluna nova quando couber em `search`/`config` jsonb com schema Zod central).
- **Limite atual:** existe no máximo **uma** campanha de prospecção `running` por
  organização (índice `prospecting_one_running_org`). Vale para Google Maps e Receita
  juntos. *(Mantido; a tela avisa quando já há outra rodando.)*

### Agendamento

- Um cron (reaproveitando o de prospecção, `app/api/v1/cron/prospecting`) busca na API, a
  cada janela/dia permitido, até o **limite diário**, respeitando o **intervalo**, e põe as
  empresas como candidatas. A abordagem segue o ritmo do canal; o agendamento só limita
  quantas empresas entram por dia e quando.
- Ao fim da **duração**, a campanha vai para `completed`.

### Tela

- Coluna esquerda: botão "Nova busca na Receita" + lista "Suas buscas" (como a Prospecção).
- Centro: resumo da busca (Encontrados, Na fila, Responderam, Pediram para parar,
  Qualificados), "Preparar abordagem" e "Acompanhar resultados" — os mesmos componentes da
  Prospecção, mostrando CNPJ, razão social, sócio administrador e status do WhatsApp.
- Botão "Configurar integração" no topo (URL + chave + Testar conexão; só admin).

## Restrições

- Multi-tenancy, RLS, admin client filtrando `organization_id`; Zod em todo input; audit em
  mutação; `requireSupportWrite(`; sem `console.log`; chave nunca em query string.
- Tela nova com porta em `lib/navigation/catalogo.ts`.
- SQL rodado à mão no Studio (Supabase self-hosted).

## Deixado para quem constrói

- Nomes de arquivos e componentes; quanto da tela Prospecção é extraído em componentes
  compartilhados versus reaproveitado como está.
- Lista de CNAEs e municípios: vir da API do Sistema Receita se ela tiver rota de busca;
  senão, lista estática de CNAEs e municípios do IBGE no CRM.
- Decidido: as listas vêm da API do Sistema Receita — `GET /v1/municipios?uf=` e
  `GET /v1/cnaes?q=` (via `/api/v1/prospecting/receita/{municipios,cnaes}`). Os códigos de
  município são os da própria Receita (São Paulo = 7107), não os do IBGE.

## Ordem de entrega

1. Configuração da integração + cliente da API + prévia.
2. Página e formulário de 4 abas criando a busca.
3. Cron de importação com agendamento e enriquecimento (sócio admin, WhatsApp).
4. Abordagem e acompanhamento reaproveitados.
