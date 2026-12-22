---
impacto: capacidade_nova
secao: adicionado
titulo: Contrato puxa os dados do contato e mostra o representante do contratante
---

No formulário do contrato, o bloco Contratante ganhou o botão **Puxar dados do
contato**: ele preenche, a partir do contato vinculado à proposta, só os campos
que ainda estão vazios — nada do que foi digitado à mão é sobrescrito. Razão
social, CNPJ e CPF vêm dos campos personalizados do contato; endereço,
cidade/UF, CEP, telefone e e-mail vêm do cadastro. Proposta sem contato avisa
"Esta proposta não tem contato vinculado" e não muda nada.

O contratante também ganhou **Representante — Nome** e **Representante — CPF**,
que aparecem no PDF dos quatro visuais como "Representante: Nome, CPF ..." e
estão disponíveis como `{{contratante.representante_nome}}` e
`{{contratante.representante_cpf}}`. Sem migration: propostas antigas abrem com
os campos em branco.
