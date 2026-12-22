# Proposta puxa os dados do contato

## Intenção
Gerar o contrato sem redigitar o que já está na ficha do contato do lead.

## Decisões do usuário
- Dois campos novos no Contratante: **Nome do representante** e **CPF do representante**.
- Mapeamento contato → contratante:
  Nome/Razão social ← campo personalizado Razão social (fallback: nome do contato);
  CNPJ/CPF ← campo personalizado CNPJ; Representante nome ← nome do contato;
  Representante CPF ← campo personalizado CPF (criado pelo usuário); Endereço ←
  logradouro, número, complemento, bairro; Cidade/UF ← "cidade/UF"; CEP ← CEP;
  Telefone ← telefone; E-mail ← e-mail.
- **Abordagem B (escolhida):** puxa ao criar o contrato da proposta e com um botão
  **"Puxar dados do contato"** no bloco Contratante, que **preenche só os campos
  vazios**. (A — só ao criar — descartada: não atende propostas existentes.)

## Regras
- Campo personalizado achado pela chave (`razao_social`, `cnpj`, `cpf`) e, se não,
  pelo rótulo nas definições dos funis da organização (sem acento/maiúscula).
- CPF de `contacts.cpf_hash` NÃO é legível (LGPD) — só o campo personalizado.
- Sem migration: os dados vivem no jsonb `contrato` da proposta; campos novos com
  default "" (propostas antigas continuam válidas).
- PDF: "Representante: Nome, CPF x" abaixo do contratante nos 4 visuais, só quando
  preenchido. Variáveis `{{contratante.representante_nome}}` e
  `{{contratante.representante_cpf}}`.
- Botão: mesma autorização da edição da proposta; lê o contato filtrando
  `organization_id` da sessão.
