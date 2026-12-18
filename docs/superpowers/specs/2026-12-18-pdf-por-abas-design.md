# PDF do Relatório por abas — design

## Intenção
Hoje o "Baixar PDF" de Relatórios gera um PDF fixo com todas as seções. O dono quer:
- escolher quais abas entram no arquivo;
- um documento gerencial profissional com a identidade SOLUTCRM;
- poder escolher as abas também no relatório agendado (e-mail/WhatsApp).

Os números do PDF têm de bater com os da tela, no mesmo período.

## Metas
- O botão **Baixar PDF** abre uma janela com uma caixa por aba e a opção **"Todas as abas"**.
  - Com "Todas as abas" marcada, as caixas das outras abas ficam desabilitadas.
  - Desmarcando, a pessoa marca uma ou mais abas.
  - Sem nenhuma marcada, o botão de gerar fica desabilitado.
  - A janela abre com "Todas" marcada.
- Abas que podem ser escolhidas: Atendimento, Templates Oficiais, Leads & Vendas, Metas & Produtos, Funil, Rastreador, Consumo de IA. "Envio agendado" fica fora porque é configuração e não tem dados.
- O PDF usa o período dos campos De/Até (já funciona assim) e só traz as seções escolhidas, na ordem das abas.
- Cabeçalho:
  - logo da marca (`marcaDaSaida().logoUrl`, baixada por `baixarLogoParaPdf`). Sem logo, sai o nome da marca em texto;
  - título "Relatório Gerencial";
  - período analisado;
  - "Gerado em dd/mm/aaaa às hh:mm", no fuso da organização.
- Resumo no topo, com cartões de Conversas, Leads, Vendas e Receita, cada um comparado ao período anterior do mesmo tamanho:
  - formato "▲ 12% vs período anterior", ou "sem base" quando o anterior for 0;
  - o resumo aparece sempre, independentemente das abas escolhidas.
- Gráficos desenhados no próprio PDF, com SVG do @react-pdf, sem biblioteca nova:
  - linha de conversas por dia (Atendimento);
  - rosca "Por canal" (Atendimento);
  - linha de leads por dia (Leads & Vendas);
  - barra de meta x realizado (Metas);
  - as barras de tipo do Rastreador, que já existem.
  - Consumo de IA e Templates ficam em cartões e tabelas.
- Período sem nenhum dado:
  - o PDF ainda sai, com a frase "Nenhum dado no período" em cada seção vazia;
  - a tela mostra um aviso curto antes do download quando o resumo tem tudo zerado. A tela já tem esses números, então é um aviso que não bloqueia: sem esse aviso, o arquivo baixado ficaria sem explicação para quem o recebe.
- O botão mostra "Gerando…" e fica desabilitado até o arquivo chegar:
  - o download é feito por `fetch` e blob, em vez de `<a href>`;
  - se a rota responder com erro, aparece a mensagem dela num aviso, e não um arquivo `.json`.
- Nome do arquivo: `SOLUTCRM_Relatorio_01-12-2026_a_18-12-2026.pdf`, com o nome da marca (`marcaDaSaida().nome`) sem espaços no lugar de SOLUTCRM.
- Rodapé em toda página: nome da marca, "Relatório gerado automaticamente pelo sistema", "página X de Y" e a data de geração.
- **Envio agendado**:
  - a aba ganha a mesma escolha ("Todas as abas" e as caixas);
  - fica gravada numa coluna nova, `report_schedules.abas text[] null`, onde null quer dizer "todas". Quem já tem agendamento continua recebendo tudo;
  - o PDF agendado usa a mesma função geradora com essa lista.

## Fora do escopo / não-metas
- Os filtros internos de cada aba (pessoa, fila, funil, template) **não** entram no PDF: as seções sempre saem sem esses filtros, como já acontece hoje. Os números batem com a tela quando ela também está sem filtro.
- Não instalar navegador headless nem biblioteca de gráfico.
- Não mexer no funcionamento das abas da tela.

## Anti-metas
- Um PDF com números diferentes da tela no mesmo período e sem filtro.
- Um download que salva `.json` ou falha sem nenhuma mensagem.
- Quebrar o agendamento de quem já tinha um configurado.

## Abordagens
- **A (escolhida):** um gerador no servidor, montado por seção, com gráficos em SVG do @react-pdf. Botão e agendamento usam o mesmo código, e o banco ganha uma coluna.
- B: um navegador headless imprimindo a página. Fica idêntico ao pixel, mas são cerca de 300 MB na imagem, cada PDF é lento e o agendamento precisaria de login. Descartada.
- C: gerar o PDF no navegador de quem clica. Não serve para o agendamento e sai como imagem. Descartada.

## Restrições
- Contrato: `GET /api/v1/reports/pdf?from&to&abas=atendimento,leads,...`. Sem `abas`, ou com `abas=todas`, saem todas as seções.
  - As chaves são `atendimento|templates|leads|metas|funil|rastreador|ia`.
  - O valor passa por Zod: chave desconhecida dá 422, e lista vazia dá 422.
  - O papel mínimo e o filtro por organização continuam os de hoje.
- A coleta só chama as consultas das seções pedidas, mais as do resumo. O resumo do período anterior reaproveita `fn_relatorio_atendimento` e `fn_relatorio_leads` com o intervalo anterior.
- A falha de uma seção vira null e ela é omitida com "Não foi possível carregar esta seção". Isso já é o comportamento de hoje.
- Migration `9128` com `alter table report_schedules add column if not exists abas text[]` e um CHECK nos valores.
  - A tabela é nova e só vale `null` ou valores conhecidos. Uma linha legada tem a coluna null, então o CHECK é seguro.
  - Acompanha o apêndice no `baseline.sql` e a linha `-- manifest:`.
- O PUT `/api/v1/reports/schedule` aceita `abas: string[] | null` (validado), e o GET devolve esse campo.
- PDF claro (fundo branco). O tema "Executivo" com a faixa azul-marinho fica como está: foi escolha do dono.
- i18n: os textos novos da tela entram com chaves `t()` e a entrada em espanhol, como o resto da tela.
- Fragmento em `.changes/`.

## Fica para quem constrói
- A disposição exata dos gráficos e o tamanho dos cartões.
- A cor da linha e da rosca, dentro da paleta Executivo que já existe (`COR`).
- Como compartilhar o componente da janela de abas entre o botão e a aba Envio agendado.

## Decisões tomadas após a revisão (escolhas do builder; o dono pode trocar)
- **Cabeçalho:** a faixa azul-marinho "Executivo" continua, e a logo vai sobre ela.
  - Usa `logoDarkUrl` (a variante para fundo escuro) quando houver e, senão, `logoUrl`. A logo do SOLUTCRM tem letras claras, como mostra o menu lateral.
  - "PDF claro" quer dizer que o corpo da página é branco.
- **Marca:** "SOLUTCRM" é `marcaDaSaida().nome`, nunca um texto fixo.
  - O nome da empresa (`dadosDaEmpresa().empresa`) continua no cabeçalho, como subtítulo: "Relatório Gerencial · <empresa>".
- **Resumo:** quando a consulta de atendimento ou de leads falha, o cartão mostra "indisponível". O resumo nunca some.
- **Agendado:** cobre o período do próprio agendamento (dia, semana ou mês), e o comparativo é com o período anterior do mesmo tamanho.
  - `rodada.ts` passa a ler `abas` da linha do agendamento e a repassar a `gerarPdf`.
  - `coletarDadosDoPdf` e `gerarPdfDoRelatorio` ganham o parâmetro `abas`.
  - Uma ajuda única de nome de arquivo serve à rota e ao agendado.
- **`abas` null quer dizer "todas"**, e isso inclui seções que vierem a existir no futuro. É de propósito.
- **Validação:**
  - na rota, `abas=todas` combinado com outras chaves dá 422;
  - no banco, o CHECK é `abas is null or (cardinality(abas) > 0 and abas <@ array[...])`.
- **Agendamento:** o GET passa a incluir `abas` na lista de colunas, o PUT aceita o campo e o grava, e a auditoria registra `abas` nos metadados.
