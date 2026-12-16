# Proposta: Aprovação opcional, nova ordem do PDF e logo fictícia — design curto

**Intenção.** O documento deve seguir o modelo do contrato nº 18 do usuário: produtos e pagamento primeiro, texto livre depois; e nada fixo que o usuário não escolheu.

**Objetivos**
1. **Aprovação opcional.** O bloco `approval` ("Aprovação") continua nos 8 modelos antigos (só propostas antigas usam modelo; removê-lo apagaria o bloco delas sem aviso — achado da revisão final). Proposta nova nasce sem modelo e sem seções, então não recebe a Aprovação fixa. Entra em `SECOES_PADRAO` (`id: "aprovacao"`, título "Aprovação"), adicionável pelo painel lateral. Ao adicionar, o corpo padrão é o texto atual: "Ao aprovar esta proposta, o cliente declara concordância com escopo, investimento e condições. Cliente: {{client.name}} | Empresa: {{client.company}} | Data: {{approval.date}} | Assinatura: ____________________". Propostas existentes que já têm o bloco ficam como estão (removíveis pelo painel).
2. **Ordem nos visuais Executivo e Minimalista:** cabeçalho → título → partes → SERVIÇOS (itens + total) → DADOS DO PAGAMENTO (parcelas) → condições/validade → seções preenchidas, na ordem do usuário → assinaturas (só contrato). O "Padrão (atual)" não muda (continua usando `blocosDoDocumento`).
3. **Logo fictícia:** nos dois visuais, o cabeçalho mostra um quadro cinza com o texto "SUA LOGO" no lugar da logo — sempre, mesmo com logo cadastrada (decisão do usuário: logo real fica para depois).

**Não-objetivos:** logo real; mudar o "Padrão"; SQL; link para o cliente.

**Abordagens.** Só uma sensata: ajustar catálogo, lista do painel e os dois visuais existentes. Criar visual novo ou mexer no banco não acrescenta nada.

**Decisões do construtor (minhas):** a tabela de itens deixa de ser intercalada nas seções nos dois visuais; numeração das seções segue a nova ordem; o placeholder do corpo da Aprovação usa as variáveis já suportadas.
