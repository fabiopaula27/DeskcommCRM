---
impacto: capacidade_nova
secao: adicionado
titulo: Proposta com parcelamento, seções à escolha, modo Contrato e novos visuais de PDF
---

A proposta comercial ganhou quatro recursos, todos no editor da proposta.

- **Parcelar:** o valor pode ser dividido em parcelas, com data de vencimento e
  forma de pagamento (boleto, Pix, cartão, transferência, dinheiro ou outro).
  Quando a divisão não é exata, o resto fica na primeira parcela, e vencimento
  no dia 31 cai no último dia dos meses mais curtos.
- **Seções à escolha:** um painel lateral deixa marcar quais seções entram no
  documento — as 17 seções-padrão, OBSERVAÇÕES e seções personalizadas com título
  e texto próprios. Proposta antiga, que nunca usou o painel, abre e gera o PDF
  exatamente como antes.
- **Proposta ou Contrato:** o documento pode ser um contrato, com as partes
  (Contratante e Contratada), datas de início e fim, cláusulas numeradas e
  campos de assinatura. O contrato só pode ser enviado com o nome e o CNPJ ou CPF
  do Contratante preenchidos; a proposta comum não muda.
- **Visuais de PDF:** além do visual atual, há cinco novos — clássico, moderno,
  corporativo, elegante e contrato verde.

Quem atualiza o banco por migrations precisa aplicar a migration `9125` (cinco colunas novas em
`crm_proposals`). O `update.sh` já aplica o `baseline.sql`; por
migrations, basta rodá-la.
