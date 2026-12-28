# PDF do Relatório de atendimento — design curto

**Por quê:** o gestor precisa entregar/arquivar o relatório de atendimento como documento, igual ao de Relatórios.

**Objetivo:** botão "Baixar PDF" no Relatório de atendimento, com a mesma janela de escolha de abas (Todas trava as demais) e o mesmo visual Executivo do PDF de Relatórios (`lib/relatorios/pdf.tsx`).

**Abas do PDF:** `visao_geral` (8 KPIs com variação vs período anterior, qualidade em estrelas, gráfico Por dia, rosca Por canal), `atendentes` (tabela, incluindo linha "Celular (sem atendente)"), `canais` (tabela), `sugestoes` (última sugestão GUARDADA em `service_report_suggestions` para o mesmo período+filtros; sem chamar IA; sem nenhuma → "Ainda não geradas para este período").

**Filtros:** os aplicados na tela (from, to, canal, user_id, setor_id), mesmos de `lerContextoV2`.

**Fora:** chat com IA. Sem migration.

**Abordagens:** (A, escolhida) PDF no servidor com `@react-pdf/renderer`, reaproveitando estilo/gráficos de `lib/relatorios/pdf.tsx`/`pdf-graficos.tsx`. (B, descartada) imprimir a tela pelo navegador — sai com menu, chat e quebras ruins, não fica igual ao de Relatórios.

**Regras:** manager+ (via `lerContextoV2`), org da sessão; logo = mesma do PDF de Relatórios (logo de documentos → logo da marca; falha → nome da empresa); sem audit nem rate limit, igual ao `/api/v1/reports/pdf` (GET de leitura, não é mutação); `content-type: application/pdf` + `content-disposition: attachment; filename="...pdf"`.

**Ao construtor:** nomes de arquivos, layout fino, textos.
