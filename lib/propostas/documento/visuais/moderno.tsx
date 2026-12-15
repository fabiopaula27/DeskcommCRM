// moderno (modelo 02): faixas arredondadas no topo e no rodapé, bloco
// Investimento / Forma de pagamento lado a lado.
import { Document, type DocumentProps, Page, Text, View } from "@react-pdf/renderer";
import React from "react";

import { formatarMoeda } from "../../moeda";
import { CorpoDoDocumento, MarcaDaOrganizacao, corDeDestaque, linhaDoNumero, rotuloDaForma, tituloDoDocumento, type DocumentoPdfInput } from "./blocos";

export function VisualModerno(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const cor = corDeDestaque(d, "#5B2A86");
  const numero = linhaDoNumero(d);
  const formas = [...new Set((d.parcelas ?? []).map((p) => rotuloDaForma(p.forma)))];
  return (
    <Document>
      <Page size="A4" style={{ paddingTop: 32, paddingBottom: 70, paddingHorizontal: 32, fontSize: 10, color: "#222" }}>
        <View style={{ backgroundColor: cor, borderRadius: 14, padding: 18, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View>
            <Text style={{ color: "#fff", fontSize: 20, fontWeight: 700 }}>{tituloDoDocumento(d)}</Text>
            {numero ? <Text style={{ color: "#fff", fontSize: 9, marginTop: 2 }}>{numero}</Text> : null}
          </View>
          <View style={{ backgroundColor: "#fff", borderRadius: 8, padding: 6 }}>
            <MarcaDaOrganizacao d={d} corDoNome={cor} />
          </View>
        </View>
        <Text style={{ fontSize: 13, fontWeight: 700, color: cor, marginTop: 14, marginBottom: 6 }}>{d.titulo}</Text>
        <CorpoDoDocumento
          d={d}
          tema={{
            cor,
            total: { fundo: cor, texto: "#ffffff" },
            TituloDeSecao: ({ texto }) => (
              <Text style={{ fontSize: 12, fontWeight: 700, color: cor, marginTop: 14, marginBottom: 4 }}>{texto}</Text>
            ),
          }}
          antesDasAssinaturas={
            <View wrap={false} style={{ flexDirection: "row", marginTop: 14 }}>
              <View style={{ flex: 1, borderRadius: 10, backgroundColor: cor, padding: 10, marginRight: 8 }}>
                <Text style={{ color: "#fff", fontSize: 9 }}>Investimento</Text>
                <Text style={{ color: "#fff", fontSize: 14, fontWeight: 700 }}>{formatarMoeda(d.totalCents, d.moeda)}</Text>
              </View>
              <View style={{ flex: 1, borderRadius: 10, borderWidth: 1, borderColor: cor, padding: 10 }}>
                <Text style={{ color: cor, fontSize: 9 }}>Forma de pagamento</Text>
                <Text style={{ fontSize: 11, fontWeight: 700 }}>
                  {formas.length > 0 ? `${formas.join(", ")} — ${d.parcelas?.length ?? 0}x` : "A combinar"}
                </Text>
              </View>
            </View>
          }
        />
        <View
          fixed
          style={{ position: "absolute", bottom: 18, left: 32, right: 32, height: 28, borderRadius: 14, backgroundColor: cor, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 14 }}
        >
          <Text style={{ color: "#fff", fontSize: 8 }}>{d.marca.app_name ?? ""}</Text>
          <Text style={{ color: "#fff", fontSize: 8 }} render={({ pageNumber, totalPages }) => `${pageNumber}/${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
