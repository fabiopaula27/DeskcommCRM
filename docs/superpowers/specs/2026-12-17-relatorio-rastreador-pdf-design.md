# Relatório: tipos de conversão no Rastreador + PDF Executivo — desenho curto

**Intenção.** Mostrar o que cada plataforma de anúncio recebeu, separado por tipo de conversão, e entregar um PDF apresentável do período, para mandar ao cliente ou ao dono.

**Metas (decididas pelo dono)**
- **Aba Rastreador.** Cada quadro (Meta e Google) ganha a lista "Enviados por tipo de conversão":
  - mostra só a quantidade enviada (`status = 'sent'`), em ordem decrescente, com barra de proporção;
  - tipo sem envio no período não aparece.
- **Rótulos legíveis.**

  | Evento | Rótulo |
  |---|---|
  | `Lead` | "Lead" |
  | `LeadSubmitted` | "Lead enviado" |
  | `QualifiedLead` | "Lead qualificado" |
  | `Purchase` | "Purchase (venda)" |
  | `PurchaseOutraOrigem` | "Venda de outra origem" |
  | `PurchaseSemCliqueGoogle` | "Venda sem clique (telefone)" |
  | `MetaEtapa:<uuid>` | "Etapa: <nome da etapa>", ou "Etapa removida" se ela não existe mais |
  | Google | o `label` da regra em `google_ads_conversion_rules` com o mesmo `event_name` |

  Sem regra correspondente, o rótulo é o próprio nome do evento.
- **Aba selecionada.** Texto branco; o fundo azul continua.
- **PDF Executivo, aplicado a TODAS as seções** (Atendimento, Leads e Vendas, Funil, Metas e Produtos, Rastreador):
  - topo com faixa azul-escura: marca, "Relatório · <empresa>" e o período em destaque;
  - números em cartões;
  - cada seção com uma barra de cor à esquerda;
  - seção nova "Rastreador": leads, com rastreio, vendas e conversão, mais Meta e Google lado a lado, cada um com seus tipos e quantidades;
  - tema sempre claro, nome do arquivo igual ao de hoje, e o envio agendado usa o mesmo PDF.
- **Baixar PDF.** Usa as datas que estão nos campos, mesmo sem clicar em Aplicar, desde que o período seja válido.

**Não-metas.** Não entram pendentes nem recusados por tipo, filtros novos ou mudança de banco.

**Abordagem.** Uma só faz sentido. O gerador de PDF no servidor (`lib/relatorios/pdf.tsx`, react-pdf) é mantido e ganha o visual novo. A separação por tipo é calculada em `lib/relatorios/rastreador.ts`, a partir de `ad_conversion_dispatches`, que já existe. Descartado: impressão pelo navegador, porque o envio agendado precisa do arquivo gerado no servidor.

**Restrições**
- Toda leitura filtra `organization_id`.
- Textos novos têm entrada em espanhol.
- O PDF não leva marca de revenda além da que já leva hoje (`marcaDaSaida`).
- Nada de `console.log`.

**Fica com quem constrói.** Medidas, cores exatas e tipografia do PDF. Partir do navy `#0b1638` e do azul `#1d4ed8` (Meta) / verde `#16a34a` (Google) do modelo aprovado.
