# Rastreador — nascimento e pulados — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.

**Goal:** evento de etapa também ao nascer na etapa; envios pulados por motivo do lead registrados e mostrados no Rastreador.
**Spec:** docs/superpowers/specs/2026-12-28-rastreador-nascimento-e-pulados-design.md

## Global Constraints
- Sem migration. `ad_conversion_dispatches` único por (organization_id, lead_id, event_name): o `skipped` é sobrescrito por `sent`/`error` posterior; um `sent` NUNCA vira `skipped`.
- Travas inalteradas e na mesma ordem dos handlers (`ja_enviada`, `anterior_a_configuracao`, etapa aberta e da org, origem da plataforma). `lead.created` usa a etapa do payload do evento (confira o payload real emitido no baseline — última definição) ou a `stage_id` do lead, e `created_at` do evento como momento.
- Registrar `skipped` apenas para motivos do lead: `sem_atribuicao`, `sem_contato`, `plataforma_desconhecida`, `anterior_a_configuracao`. Demais pulos continuam sem linha.
- Relatório: `ResumoDaPlataforma` ganha `pulados: number`; `pendentes` não conta `skipped`; `motivos` inclui os pulados com rótulo PT legível (mapa central com fallback ao código). Tela (AbaRastreador) e PDF (lib/relatorios/pdf.tsx, seção Rastreador) mostram "Pulados". Textos via `t()` + `es`.
- Org sempre do evento/da sessão; sem console.log; `.changes/rastreador-nascimento-e-pulados.md` (capacidade_nova).

## Review Focus
- Lead criado em etapa com regra e DEPOIS movido para a mesma etapa → um envio só.
- Lead pulado `sem_atribuicao` que depois recebe clique e muda de etapa → vira `sent`, linha única.
- `lead.created` numa etapa sem regra / ganho / perda → nada.
- Reprocessamento (`ad_conversion.retry_requested`) continua funcionando para linhas `skipped`? (não deve reenviar pulado sem atribuição sem novidade).
- Lead do Google nascido em etapa com regra Meta → não envia para a Meta.

### Task 1: Handlers (nascimento + pulados registrados)
**Files:** `lib/conversoes/etapa-meta.handler.ts`, `lib/conversoes/qualificacao.handler.ts`, `lib/conversoes/envio.handler.ts` (onde `temAtribuicao=false` sai sem registrar), `lib/conversoes/registro-de-envio.ts` se precisar de "não rebaixar sent"; testes ao lado.
- [ ] Testes primeiro (veja falhar) para cada Review Focus aplicável + nascimento em etapa com regra envia; pulado sem atribuição grava `skipped/sem_atribuicao`.
- [ ] Implementar; `pnpm vitest run lib/conversoes` verde; tsc 0; commit.

### Task 2: Relatório (tela + PDF)
**Files:** `lib/relatorios/rastreador.ts` (+test), `lib/relatorios/rastreador-rotulos.ts`, `app/app/relatorios/_components/AbaRastreador.tsx` (+test), `lib/relatorios/pdf.tsx` (seção do rastreador), i18n, `.changes/`.
- [ ] Testes primeiro: soma `pulados`; pendentes sem skipped; motivo com rótulo PT; tela mostra "Pulados" e motivos.
- [ ] Implementar; `pnpm vitest run lib/relatorios app/app/relatorios`; tsc 0; commit.
