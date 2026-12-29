---
impacto: capacidade_nova
secao: adicionado
titulo: IA padrão das empresas — o revendedor escolhe o modelo e os agentes usam a IA do plano
---

Quem revende o sistema agora escolhe, em Cobrança › IA, a empresa de IA e o
modelo que as empresas-clientes usam ("IA padrão das empresas"). Só aparecem as
empresas de IA que têm chave nesta instalação, e os modelos são os mesmos do
seletor do agente.

No agente de atendimento e no agente do sistema, o campo "Empresa de
inteligência artificial" ganha como primeira opção **Padrão da organização**,
com a linha "IA fornecida pelo seu plano: <empresa> · <modelo>". Escolhida, os
campos de modelo e de chave somem: o agente usa a chave da instalação e gasta os
tokens do plano. Agente novo já nasce nessa opção quando a IA padrão está
configurada. Trocar o modelo padrão vale na hora para todos os agentes nela.

Se a IA padrão for removida, os agentes nessa opção não passam a usar outro
modelo: a conversa vai para a equipe, sem mensagem ao cliente, e a empresa
recebe um aviso na Central (um só, enquanto estiver aberto). Sem IA padrão
configurada a opção não aparece; agentes com chave própria seguem como antes e
não gastam tokens do plano.

A atualização aplica a migration 9139 (coluna nova nos agentes, desligada para
todos os que já existem); nada muda para quem não configurar a IA padrão.
