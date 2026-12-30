---
impacto: capacidade_nova
secao: adicionado
titulo: Busca na Receita mostra quantas empresas os filtros alcançam
---

Ao salvar uma busca na Prospecção CNPJ Receita, o CRM pergunta à API do Sistema
Receita quantas empresas os filtros alcançam e mostra no cartão e no cabeçalho
da busca: «≈ 3.420 empresas com esses filtros». O botão **Atualizar contagem**
pergunta de novo. A contagem não consome créditos e é aproximada: filtro que a
API não conhece é ignorado por ela.

Filtro largo demora: salvar não espera, o cartão mostra «contando…» e o número
aparece quando a API responder.

Precisa do Sistema Receita com a rota `GET /v1/empresas/contagem`. Com uma
versão anterior da API nada aparece, e salvar a busca continua funcionando.
Nenhuma migration: a contagem mora no `search` da própria campanha.

Destino: núcleo (a prospecção pela Receita já é do núcleo; sem a integração
configurada, nada muda).
