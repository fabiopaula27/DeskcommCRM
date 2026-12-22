# Dados da contratada na Organização — design curto

**Por quê:** a empresa que emite propostas/contratos não quer redigitar seus próprios dados em cada documento.

**O quê:**
- Configurações › Organização ganha 6 campos: Nome fantasia, E-mail da empresa, Telefone, Endereço, CEP, Cidade/UF. Todos opcionais.
- Ao virar contrato (snapshot já existente), o bloco Contratado vem preenchido com razão social, CNPJ **e** os 6 campos. Continua editável por proposta.
- Botão "Puxar dados da empresa" no bloco Contratado: preenche só os campos vazios (para propostas antigas).

**Abordagens:** (A) guardar em `organizations.settings` — sem SQL; (B) colunas novas em `organizations` — migration + apêndice no baseline + SQL rodado à mão. **Escolhida: B** (pedido do dono).

**Como:** colunas `trade_name`, `company_email`, `company_phone`, `company_address`, `company_zip`, `company_city_uf` (text, nullable), `add column if not exists`; mesmo bloco no apêndice do baseline. `tenantSchema` aceita os campos (vazio → null). Rota GET `/api/v1/proposals/[id]/dados-da-empresa` (agent+, filtrada pela org da sessão) devolve o contratado montado; o mesmo montador serve o snapshot.

**Não-objetivos:** não sobrescrever propostas existentes; não mudar o PDF além do que já lê do contratado.
