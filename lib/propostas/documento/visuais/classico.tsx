// classico (modelo 01): cabeçalho com logo, tabela com bordas, faixa preta de
// total com destaque amarelo e rodapé escuro.
import { Document, type DocumentProps, Page, Text, View } from "@react-pdf/renderer";
import React from "react";

import { CorpoDoDocumento, MarcaDaOrganizacao, corDeDestaque, linhaDoNumero, tituloDoDocumento, type DocumentoPdfInput } from "./blocos";

export function VisualClassico(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const cor = corDeDestaque(d, "#F5B731");
  const numero = linhaDoNumero(d);
  return (
    <Document>
      <Page size="A4" style={{ paddingTop: 36, paddingBottom: 64, paddingHorizontal: 0, fontSize: 10, color: "#1a1a1a" }}>
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 8, backgroundColor: cor }} fixed />
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 36, marginTop: -8, paddingBottom: 14 }}>
          <MarcaDaOrganizacao d={d} corDoNome="#111111" tamanho={16} />
          <View style={{ alignItems: "flex-end" }}>
            <Text style={{ fontSize: 20, fontWeight: 700 }}>{tituloDoDocumento(d)}</Text>
            {numero ? <Text style={{ fontSize: 9, color: "#555" }}>{numero}</Text> : null}
          </View>
        </View>
        <View style={{ marginHorizontal: 36, borderBottomWidth: 2, borderColor: "#111", marginBottom: 6 }} />
        <View style={{ paddingHorizontal: 36 }}>
          <Text style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>{d.titulo}</Text>
          <CorpoDoDocumento
            d={d}
            tema={{
              cor: "#111111",
              total: { fundo: "#111111", texto: cor },
              TituloDeSecao: ({ texto }) => (
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 12, marginBottom: 4 }}>
                  <View style={{ width: 4, height: 12, backgroundColor: cor, marginRight: 6 }} />
                  <Text style={{ fontSize: 12, fontWeight: 700 }}>{texto}</Text>
                </View>
              ),
            }}
          />
        </View>
        <View
          fixed
          style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 36, backgroundColor: "#111", flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 36 }}
        >
          <Text style={{ color: cor, fontSize: 9, fontWeight: 700 }}>{d.marca.app_name ?? ""}</Text>
          <Text style={{ color: "#fff", fontSize: 8 }} render={({ pageNumber, totalPages }) => `página ${pageNumber} de ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
