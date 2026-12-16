# Logo da organização no PDF — design curto

**Intenção.** Colar a URL da logo em Configurações › Organização (como no Perfil) e vê-la no cabeçalho do PDF de proposta e contrato.

- Campo "URL da logo (propostas e contratos)", só https; mora em `organizations.settings.documentos.logo_url` (sem SQL).
- PDF (Executivo, Minimalista, Padrão): URL desta tela → logo da Marca → quadro "SUA LOGO".
- A imagem é baixada pelo servidor com as guardas anti-SSRF do webhook (`assertSafeOutboundUrl` + `assertDestinoResolvidoSeguro`), sem redirect, 5 s, até 2 MB, só PNG/JPG; qualquer falha cai no quadro, sem quebrar.

**Abordagens.** Uma sensata: campo novo na tela Organização. A tela Marca tem upload, mas o pedido foi URL; coluna nova exigiria SQL sem ganho.
