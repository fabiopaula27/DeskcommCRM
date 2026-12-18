# Upload da logo da empresa e da foto do perfil — design curto

## Intenção
Trocar os campos de URL por "Escolher arquivo" em dois lugares:
- **Organização:** a logo da empresa, usada em propostas, contratos e no círculo da Home (parte 2).
- **Perfil:** a foto do atendente.

Quem não sabe hospedar imagem hoje não consegue usar nenhum dos dois.

## Metas
- **Organização:** o campo "URL da logo (propostas e contratos)" vira o upload "Logo da empresa".
  - Prévia, "Escolher arquivo" e "Remover".
  - PNG ou JPG de até 512 KB.
  - O ajuste no navegador reaproveita `ajustarLogo`, que recorta a margem e reduz o tamanho quando o arquivo passa do limite.
  - Grava `organizations.settings.documentos.logo_url`, o mesmo campo que o PDF já lê.
- **Perfil:** "Avatar URL" vira o upload "Foto do perfil", com prévia redonda, "Escolher arquivo" e "Remover".
  - Grava `user_metadata.avatar_url`, o mesmo campo que o avatar do topo já lê.
- **Envio imediato:** o upload acontece ao escolher o arquivo, sem esperar o "Salvar", como o `CampoDeLogo` da Marca. O "Salvar" do formulário deixa de mexer nesses dois campos.
- A marca do sistema (Configurações › Marca e a barra lateral) não muda.

## Fora do escopo
- O círculo da Home (parte 2).
- Os ícones de canais (parte 3).
- As Novidades (parte 4).
- Apagar arquivos órfãos no storage. Fica como a mesma dívida que a Marca já declara.

## Abordagens
- **B (escolhida):** a logo da empresa fica separada da marca do sistema. Uma rota própria grava em `settings.documentos.logo_url`, e a barra lateral continua com o SOLUTCRM.
- A: uma logo só, a da Marca. Descartada, porque trocaria o SOLUTCRM na barra lateral de cada cliente.

## Como
- **Storage:** reaproveita o bucket público `brand-logos` (o limite de 512 KB e os tipos PNG/JPEG já valem no bucket). Os prefixos ficam fixos no servidor:
  - logo da empresa em `org/<orgId>/documentos/`;
  - foto em `usuarios/<userId>/avatar/`.
  - O nome sai de `caminhoNovoDoLogo`.
- **Rotas novas:**
  - `POST/DELETE /api/v1/organizacao/logo`: papel `admin` na organização ativa e `requireSupportWrite` antes do efeito. Lê o caminho anterior do banco, sobe o arquivo novo, grava a URL pública com o filtro `organization_id` vindo da sessão, apaga o arquivo anterior e audita `organization.documents_logo_updated`.
  - `POST/DELETE /api/v1/me/avatar`: o próprio usuário, via `getUser()`. Grava o `avatar_url` com o cliente admin em `auth.admin.updateUserById` e audita `user.avatar_updated`.
  - As duas validam os bytes (assinatura PNG/JPEG, como a rota da Marca), recusam SVG e qualquer outro tipo, e respondem `{ data: { url } }`.
- **Componente:** um `CampoDeImagem` genérico com prévia, escolha, remoção, ajuste e o envio para a rota informada. Pode ser extraído do `CampoDeLogo`, mas sem mudar o comportamento da Marca.
- **Sem SQL:** só usa `settings` (jsonb), `user_metadata` e um bucket que já existe.

## Fica para quem constrói
- O layout fino da prévia.
- Se o componente é extraído do `CampoDeLogo` ou escrito à parte.
