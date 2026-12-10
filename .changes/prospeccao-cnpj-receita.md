---
impacto: capacidade_nova
secao: adicionado
titulo: Nova página Prospecção CNPJ Receita, com busca agendada de empresas pelo CNPJ
---
Há uma página nova, **Prospecção CNPJ Receita**, ao lado da Prospecção. Nela a empresa monta uma busca de empresas por filtros da Receita (atividade, cidade, estado, porte e outros), escolhe os dias e horários em que a busca roda e por quanto tempo, e as empresas encontradas entram na mesma fila de abordagem pelo WhatsApp da Prospecção. A empresa só vira contato e negócio no CRM quando a mensagem dela sai. Quando o prazo da busca acaba, ela para de buscar empresas novas, termina de abordar quem já estava na fila e conclui sozinha. Só uma campanha roda por vez; se outra estiver rodando, a tela diz qual é e em que página ela está.

Para usar, o banco precisa receber a migration SQL 9124 (`supabase/migrations/20261210120000_9124_prospeccao_receita.sql`). A busca também depende de uma chave do Sistema Receita, preenchida em Configurar integração na própria página. Quem não usar a página não precisa fazer nada.
