---
impacto: capacidade_nova
secao: adicionado
titulo: "Menu Serviços: o cliente contrata tokens, usuários adicionais e serviços do revendedor pelo CRM"
---

Quem revende o CRM cadastra serviços em Cobrança › Serviços — pacote de
tokens de IA, usuário adicional ou um serviço com entrega manual —, com
cobrança única (no Asaas, parcelável em até 12x no cartão; o serviço é
entregue com a confirmação da 1ª parcela) ou mensal, para
todas as empresas ou só uma. O administrador da empresa contrata em
Configurações › Serviços e paga por cobrança avulsa na Stripe ou no Asaas; o
efeito é aplicado uma vez quando o pagamento é confirmado pela releitura no
provedor. A mensalidade do serviço é gerada 3 dias antes do vencimento e,
sem pagamento 7 dias depois, a contratação é suspensa (sem expulsar ninguém);
se o link de pagamento expirar, a rodada gera outro para o mesmo vencimento.
A mensagem de limite de usuários passa a apontar para Serviços.

Migration 9141 (três tabelas novas e `fn_limite_do_plano`, que soma os
usuários adicionais ativos). Nada muda para quem não cadastrar serviço.
