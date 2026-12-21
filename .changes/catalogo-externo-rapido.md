---
impacto: nada_mudou
secao: corrigido
titulo: Dados externos listam as tabelas de banco grande
---
Em Dados externos, um banco com centenas de tabelas (um ERP, por exemplo) mostrava "Não foi possível ler o catálogo": a leitura da lista de tabelas passava do limite de 10 segundos. Agora ela lê direto o catálogo do Postgres e termina em menos de um segundo, mostrando as mesmas tabelas e colunas, só as que o usuário do banco pode ler.
