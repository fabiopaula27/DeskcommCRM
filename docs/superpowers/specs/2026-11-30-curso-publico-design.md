# Curso público em /curso — design (curto)

**Intenção:** publicar o curso pronto da pasta `treinamento/app/dist` em
`https://solutcrm.gestordaweb.com.br/curso`, aberto a qualquer pessoa (como
privacidade e termos), com a marca do CRM: nome, logo do login e cor da marca.

**Abordagens:** (1, escolhida) o CRM serve o HTML do curso e aplica a marca a
cada abertura — muda junto quando Admin › Marca muda; (2) cópia fixa com a marca
de hoje — descartada, envelhece.

**Como:**
- Arquivos do curso (HTML pt/en/es + `assets/`) entram no repositório; os
  estáticos em `public/curso/assets/`. Caminhos `/assets/…` viram `/curso/assets/…`,
  links "/" viram `/curso`, `/en/course/` → `/curso/en`, `/es/curso/` → `/curso/es`.
- Rotas públicas `/curso`, `/curso/en`, `/curso/es` (route handlers) leem o
  HTML, trocam "AtendeMax"/"DeskComm" pelo nome da marca, põem a logo do login
  (`logoDoLogin`, senão logo da marca, senão o nome) no lugar do selo "A", e
  injetam a cor da marca (`marcaDaSaida(null).accent`) nas variáveis de cor do
  curso (destaque e verde). Falha ao ler a marca → curso com a marca padrão do
  produto, nunca erro.
- Caminhos públicos no `lib/auth/public-paths.ts`, como os das páginas legais.

**Fora:** editar o conteúdo das aulas; imagens que tragam o nome antigo dentro
da captura.
