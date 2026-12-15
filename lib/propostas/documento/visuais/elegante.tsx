// elegante (modelo 04): bloco escuro com o nome da empresa, títulos em caixa
// alta espaçada, tipografia serifada.
import { Document, type DocumentProps, Page, Text, View } from "@react-pdf/renderer";
import React from "react";

import { CorpoDoDocumento, MarcaDaOrganizacao, corDeDestaque, linhaDoNumero, tituloDoDocumento, type DocumentoPdfInput } from "./blocos";

export function VisualElegante(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const cor = corDeDestaque(d, "#231F20");
  const numero = linhaDoNumero(d);
  return (
    <Document>
      <Page size="A4" style={{ paddingTop: 36, paddingBottom: 52, paddingHorizontal: 0, fontSize: 10, color: "#231F20", fontFamily: "Times-Roman" }}>
        <View style={{ marginTop: -36, backgroundColor: cor, paddingHorizontal: 40, paddingVertical: 26, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
          <View>
            <MarcaDaOrganizacao d={d} corDoNome="#ffffff" tamanho={18} />
            <Text style={{ color: "#ffffff", fontSize: 22, letterSpacing: 3, marginTop: 10 }}>{tituloDoDocumento(d)}</Text>
          </View>
          {numero ? <Text style={{ color: "#d9d4cf", fontSize: 9 }}>{numero}</Text> : null}
        </View>
        <View style={{ paddingHorizontal: 40, paddingTop: 16 }}>
          <Text style={{ fontSize: 13, letterSpacing: 1, marginBottom: 6 }}>{d.titulo.toUpperCase()}</Text>
          <CorpoDoDocumento
            d={d}
            tema={{
              cor,
              total: { fundo: cor, texto: "#ffffff" },
              fonteDoCorpo: "Times-Roman",
              TituloDeSecao: ({ texto }) => (
                <Text style={{ fontSize: 11, letterSpacing: 2, marginTop: 16, marginBottom: 4, color: cor, fontWeight: 700 }}>
                  {texto.toUpperCase()}
                </Text>
              ),
            }}
          />
        </View>
        <View fixed style={{ position: "absolute", bottom: 20, left: 40, right: 40, flexDirection: "row", justifyContent: "space-between", borderTopWidth: 0.5, borderColor: cor, paddingTop: 4 }}>
          <Text style={{ fontSize: 8, letterSpacing: 1 }}>{(d.marca.app_name ?? "").toUpperCase()}</Text>
          <Text style={{ fontSize: 8 }} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
