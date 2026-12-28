---
impacto: capacidade_nova
secao: alterado
titulo: Rastreador envia o evento de etapa também quando o negócio nasce nela, e mostra os envios pulados
---

Antes, o evento de uma etapa com regra só saía quando o negócio era MOVIDO para
ela. Um negócio que já nascia numa etapa com regra (criado direto nela, por
exemplo) nunca disparava o evento. Agora ele também é enviado no nascimento —
com a mesma checagem de sempre: uma vez só por negócio, só com a regra ligada e
só para negócios que chegaram de anúncio daquela plataforma. Vale daqui para a
frente: negócios que nasceram antes desta versão não são reenviados.

Além disso, quando o sistema NÃO envia o evento de uma etapa por um motivo do
negócio, isso agora aparece em Relatórios › Rastreador, no cartão novo
"Pulados" e na lista "Por que não foi enviado", com o motivo em português: "Sem
identificador do anúncio", "Sem contato", "Plataforma desconhecida" ou "Antes da
regra ser ligada". Se o negócio depois ganhar o dado que faltava e mudar de
etapa, o envio acontece e a linha deixa de contar como pulada.
