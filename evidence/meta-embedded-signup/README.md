# Evidência — Conectar o canal oficial pela janela da Meta (Embedded Signup)

## Estado (2026-12-18)

**Nenhum screenshot nesta pasta ainda.** A spec
`tests/e2e/canal-oficial-janela-da-meta.spec.ts` foi escrita e registrada na
`SPECS_PARTE_5` do `.github/workflows/e2e.yml`, mas NÃO foi executada na sessão
que a escreveu: a máquina não tinha Docker, então não havia Supabase local nem
app de pé. Não há print fabricado aqui — os PNGs aparecem quando a spec roda.

## Como produzir os screenshots (dublês)

```bash
pnpm local:up                 # ou o Supabase local + baseline, como no CI
pnpm e2e:env                  # gera .env.e2e — inclui META_GRAPH_BASE_URL=http://127.0.0.1:3994
pnpm e2e:build
pnpm playwright test tests/e2e/canal-oficial-janela-da-meta.spec.ts
```

A spec grava aqui:

| Arquivo | O que mostra |
|---|---|
| `01-sem-configuracao.png` | Aba API Oficial sem App ID/config_id: aviso, nenhum botão |
| `02-admin-cadastrado.png` | `/admin/meta` com App ID e config_id gravados |
| `03-botao.png` | Botão "Conectar com a Meta" na aba |
| `04-conectado-registro-pendente.png` | Canal conectado com número, cartão do webhook e registro recusado com "Tentar de novo" |
| `05-pin.png` | "Ver PIN" mostrando 6 dígitos |

O SDK do Facebook é servido por `page.route("https://connect.facebook.net/**")`;
a "janela" é um iframe em `https://www.facebook.com/__duble-cadastro-incorporado`
(também interceptado) que emite `WA_EMBEDDED_SIGNUP`/`FINISH`. A Graph é um
receptor HTTP da própria spec na porta 3994; o `/register` é recusado de propósito.

## Prova real com a Meta (Step 3 — manual, pendente)

Prints em `evidence/meta-embedded-signup/real/`. Precisa de domínio público HTTPS.

1. [ ] No painel da Meta (developers.facebook.com), app do tipo Business com o produto
       WhatsApp e o **Facebook Login for Business**.
2. [ ] Facebook Login for Business › Configurações: o domínio do CRM em
       **Allowed domains** e **Valid OAuth redirect URIs** (`https://<domínio>/`).
3. [ ] Facebook Login for Business › Configurations: criar uma configuração de
       **WhatsApp Embedded Signup**, com **coexistência** (WhatsApp Business app
       onboarding) habilitada; copiar o **config_id**.
4. [ ] No CRM, Admin › API Oficial da Meta: chave secreta do app, **App ID** e
       **config_id** salvos. Print.
5. [ ] Conexões › API Oficial (Meta) como admin da organização: botão visível. Print.
6. [ ] **Número novo**: concluir a janela → "Conectado", número correto, webhook
       "registrado pela instalação", registro OK (ou erro legível + "Tentar de novo").
       Print. Mandar e receber uma mensagem de teste.
7. [ ] **Coexistência**: número já usado no app WhatsApp Business → conecta sem
       `/register`; mensagens chegam no CRM e o app do celular continua funcionando. Print.
8. [ ] Fechar a janela no meio → "Conexão cancelada", nada gravado. Print.
9. [ ] O mesmo número em outra organização → recusa 409 com mensagem clara. Print.
10. [ ] "Ver PIN" mostra 6 dígitos (só para número novo). Print.

Registre data, SHA e resultado de cada item aqui embaixo.
