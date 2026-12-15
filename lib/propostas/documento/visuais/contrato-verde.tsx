// contrato_verde (modelos 05/06/07): faixa curva no topo, etiquetas sólidas
// para Contratante/Contratado, títulos de cláusula com marcador e faixa no
// rodapé.
import { Document, type DocumentProps, Page, Text, View } from "@react-pdf/renderer";
import React from "react";

import { CorpoDoDocumento, MarcaDaOrganizacao, corDeDestaque, linhaDoNumero, tituloDoDocumento, type DocumentoPdfInput } from "./blocos";

export function VisualContratoVerde(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const cor = corDeDestaque(d, "#13695E");
  const numero = linhaDoNumero(d);
  return (
    <Document>
      <Page size="A4" style={{ paddingTop: 36, paddingBottom: 56, paddingHorizontal: 0, fontSize: 10, color: "#1f2b2a" }}>
        <View style={{ marginTop: -36, backgroundColor: cor, paddingHorizontal: 40, paddingTop: 24, paddingBottom: 30, borderBottomRightRadius: 120 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View style={{ backgroundColor: "#ffffff", borderRadius: 6, padding: 5 }}>
              <MarcaDaOrganizacao d={d} corDoNome={cor} />
            </View>
            {numero ? <Text style={{ color: "#e6f2f0", fontSize: 9 }}>{numero}</Text> : null}
          </View>
          <Text style={{ color: "#ffffff", fontSize: 22, fontWeight: 700, marginTop: 14 }}>{tituloDoDocumento(d)}</Text>
          <Text style={{ color: "#e6f2f0", fontSize: 11 }}>{d.titulo}</Text>
        </View>
        <View style={{ paddingHorizontal: 40, paddingTop: 8 }}>
          <CorpoDoDocumento
            d={d}
            tema={{
              cor,
              total: { fundo: cor, texto: "#ffffff" },
              TituloDeSecao: ({ texto }) => (
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 14, marginBottom: 4 }}>
                  <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: cor, marginRight: 6 }} />
                  <Text style={{ fontSize: 12, fontWeight: 700, color: cor }}>{texto}</Text>
                </View>
              ),
            }}
          />
        </View>
        <View fixed style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 30, backgroundColor: cor, borderTopLeftRadius: 60, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 40 }}>
          <Text style={{ color: "#ffffff", fontSize: 8 }}>{d.marca.app_name ?? ""}</Text>
          <Text style={{ color: "#ffffff", fontSize: 8 }} render={({ pageNumber, totalPages }) => `página ${pageNumber} de ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
