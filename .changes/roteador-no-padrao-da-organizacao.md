---
impacto: capacidade_nova
secao: adicionado
titulo: Roteador de IA pode usar o "Padrão da organização" no modelo que identifica a intenção
---

O seletor "Modelo do classificador" do roteador ganhou a opção **Padrão da
organização**, a mesma dos agentes: provedor e modelo vêm da IA padrão da
instalação, lidos a cada mensagem, com a chave da instalação — então o limite
de tokens do plano vale e o consumo conta como chave da instalação. Sem a IA
padrão configurada, a opção não pode ser gravada e, se ela for desligada depois,
a classificação é recusada, o aviso abre na Central e o roteador cai no agente
reserva, como em qualquer falha do classificador. Fica em `ai_routers.config`
(`classifier_ia_padrao`); nenhuma migration.
