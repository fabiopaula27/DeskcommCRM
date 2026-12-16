# Proposta: inserir campos (variáveis) no texto das seções — design curto

**Intenção.** Não redigitar no texto das seções (ex.: OBSERVAÇÕES) dados já preenchidos na proposta, como o CNPJ do contratante. O texto guarda a variável; o PDF e o "Ver como cliente" mostram o valor e acompanham correções.

**Objetivos**
1. Variáveis novas em `montarDadosDoDocumento` (lidas de `crm_proposals.contrato`): `contratante.nome|documento|endereco|cidade_uf|cep|telefone|email`, os mesmos para `contratado.*`, e `contrato.inicio` / `contrato.termino` (DD/MM/AAAA). Rótulos legíveis em `ROTULO_DA_VARIAVEL`; `ondePreencher` devolve `"contrato"` para elas (dica: "Preencha nos dados do contrato, acima.").
2. Botão "Inserir campo" em cada seção do editor: lista agrupada (Contratante, Contratado, Contrato, Proposta: `client.name`, `investment.total_formatted`, `schedule.estimated_days`, `commercial_terms.validity_days`) e insere `{{caminho}}` na posição do cursor.
3. O editor de seção livre mostra e salva o texto **bruto** (com `{{…}}`), não o renderizado — senão o primeiro "Salvar seção" grava o valor e apaga a variável.
4. Campo vazio vira pendência, igual às variáveis existentes (decisão minha).

**Não-objetivos:** variáveis em propostas de modelo antigo (só seções livres ganham o botão), SQL, editor rico.

**Abordagens.** Uma sensata: estender a troca de variáveis que já existe. Copiar o valor como texto fixo não acompanha correções, que é o motivo do pedido.
