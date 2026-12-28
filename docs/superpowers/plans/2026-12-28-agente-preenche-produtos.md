# Agente padrão preenche produtos e valor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.

**Goal:** permissão "Preencher produtos e serviços" + fonte no agente padrão; ação que vincula produtos do catálogo e atualiza o valor do negócio.
**Architecture:** nova ferramenta local em `lib/agent-engine/agent/system-agent-tools.ts` (padrão de `registrar_nota`), liberada por `ferramentasPermitidas` quando `permissions.produtos`; porta implementada em `system-agent-turn.ts`; UI no `_form.tsx`.
**Spec:** docs/superpowers/specs/2026-12-28-agente-preenche-produtos-design.md

## Global Constraints
- Sem migration. Chaves no jsonb `permissions`: `produtos` (boolean, padrão `false`) e `produtos_fonte` (`"conversa"|"midia"|"ambos"`, padrão `"conversa"`). Agentes existentes sem as chaves continuam válidos (normalização tolera ausência e lixo).
- Só para `kind === "padrao"`; agente `atendimento` não ganha nada.
- Toda query filtra `organization_id` da org do job. Produto precisa ser da mesma org e ativo; `product_id` desconhecido → item ignorado e citado no retorno da ação.
- Item novo nasce com `precoInicial(produto, pedido)`; `pedido` só quando a IA informa valor fechado explícito. Não duplica `product_id` já presente no negócio; nunca remove.
- `value_cents` do lead = `totalDosItens(itens)` (lib/negocios/produtos-do-negocio.ts) e só é gravado se o valor atual for `null`/`0` OU igual ao total dos itens antes da ação.
- Fonte `midia`: ação recusada (retorno `{ ok:false, motivo }`, sem escrita) se a rodada não leu documento/foto. Fonte reflete-se também na instrução da ferramenta.
- UI: textos via `t()` + `es` em `lib/i18n/dicionario.ts`; aviso "Ligue *Ler foto e documento* para usar esta opção." quando fonte ≠ conversa e leitura de mídia desligada. Sem `console.log`. `.changes/agente-preenche-produtos.md` (capacidade_nova).

## Review Focus
- Agente antigo sem `produtos`/`produtos_fonte` no jsonb → carrega com padrão, sem erro na tela e no runtime.
- Mesmo produto citado duas vezes / ação chamada em duas rodadas → um item só.
- Vendedor digitou valor R$ 5.000 e produtos somam R$ 900 → valor fica R$ 5.000.
- Produto "sob orçamento" sem preço → item "a definir", total ignora.
- Produto de outra org ou inativo → nunca vinculado.

### Task 1: Permissão, fonte e ação no runtime
**Files:** `lib/agente-do-sistema/config.ts` (+test), `lib/agente-do-sistema/regras.ts` se for onde `ferramentasPermitidas` mora, `lib/agent-engine/agent/system-agent-tools.ts` (+test), `lib/agent-engine/agent/system-agent-turn.ts` (porta: ler catálogo, inserir itens, recalcular/gravar valor; saber se a rodada leu mídia).
**Produces:** tipos `FonteDeProdutos`, schema aceitando as chaves; ferramenta `preencher_produtos` com input `{ itens: [{ product_id: uuid, quantidade?: number>0, preco_unit_cents?: int>=0 }] (1..20) }`; e para a UI a lista de produtos ativos (se a IA precisa ver o catálogo, inclua no contexto/descrição da ferramenta nome+id+tipo de preço, no máx. 200).
- [ ] Testes primeiro (veja falhar): normalização com/sem chaves; ferramenta ausente com `produtos:false` e presente com `true` (padrão); não duplica; não sobrescreve valor manual; atualiza quando valor = total anterior ou nulo; fonte `midia` sem mídia → recusa sem escrita; produto desconhecido ignorado.
- [ ] Implementar; `pnpm vitest run lib/agente-do-sistema lib/agent-engine/agent` verde; `pnpm exec tsc --noEmit -p tsconfig.json` 0; commit.

### Task 2: Tela
**Files:** `app/app/ai/system-agents/_form.tsx` (+ testes ao lado), i18n, `.changes/agente-preenche-produtos.md`.
**Consumes:** chaves `produtos` / `produtos_fonte` da Task 1.
- [ ] Testes RTL primeiro: toggle aparece só no agente padrão; fonte aparece só com toggle ligado, padrão "Da conversa"; aviso aparece com fonte midia/ambos e leitura de mídia desligada; salvar envia as chaves.
- [ ] Implementar; `pnpm vitest run app/app/ai/system-agents` verde; tsc 0; commit.
