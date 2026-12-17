# Task 1 report
Status: DONE. Added TipoDeConversao, rotuloDoEvento, `tipos` in DadosDoRastreador, optional ctx arg in resumirRastreador, rastreador-rotulos.ts (crm_stages + google_ads_conversion_rules, both filtered by organization_id), route wired. The route select already had event_name.
Verify: vitest lib/relatorios + app/api/v1/reports 14 files / 78 tests pass (exit 0); eslint 0; tsc 0.
Note: rotulos read failures degrade to default labels (no throw). AbaRastreador.tsx consumes DadosDoRastreador; tsc is clean.
