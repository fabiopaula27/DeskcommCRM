// corporativo (modelo 03): barra de cor no topo, bloco assunto/cliente com
// linhas finas e seções com título colorido sublinhado.
import { Document, type DocumentProps, Page, Text, View } from "@react-pdf/renderer";
import React from "react";

import { CorpoDoDocumento, MarcaDaOrganizacao, corDeDestaque, dataBR, linhaDoNumero, tituloDoDocumento, type DocumentoPdfInput } from "./blocos";

function Linha({ rotulo, valor }: { rotulo: string; valor: string }): React.ReactElement {
  return (
    <View style={{ flexDirection: "row", borderBottomWidth: 0.5, borderColor: "#c8c8c8", paddingVertical: 3 }}>
      <Text style={{ width: 90, fontSize: 9, color: "#666" }}>{rotulo}</Text>
      <Text style={{ flex: 1, fontSize: 10 }}>{valor}</Text>
    </View>
  );
}

export function VisualCorporativo(d: DocumentoPdfInput): React.ReactElement<DocumentProps> {
  const cor = corDeDestaque(d, "#3B47A8");
  const numero = linhaDoNumero(d);
  return (
    <Document>
      <Page size="A4" style={{ paddingTop: 34, paddingBottom: 48, paddingHorizontal: 40, fontSize: 10, color: "#222" }}>
        <View fixed style={{ position: "absolute", top: 0, left: 0, right: 0, height: 14, backgroundColor: cor }} />
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <MarcaDaOrganizacao d={d} corDoNome={cor} tamanho={15} />
          <Text style={{ fontSize: 18, fontWeight: 700, color: cor }}>{tituloDoDocumento(d)}</Text>
        </View>
        <View style={{ marginTop: 14, marginBottom: 8 }}>
          <Linha rotulo="Assunto" valor={d.titulo} />
          {d.tipoDocumento !== "contrato" ? <Linha rotulo="Cliente" valor={d.destinatario.nome} /> : null}
          {numero ? <Linha rotulo="Referência" valor={numero} /> : null}
          {d.validUntil && d.tipoDocumento !== "contrato" ? <Linha rotulo="Validade" valor={dataBR(d.validUntil)} /> : null}
        </View>
        <CorpoDoDocumento
          d={d}
          tema={{
            cor,
            total: { fundo: cor, texto: "#ffffff" },
            etiquetaSolida: false,
            TituloDeSecao: ({ texto }) => (
              <Text style={{ fontSize: 12, fontWeight: 700, color: cor, marginTop: 14, marginBottom: 4, paddingBottom: 2, borderBottomWidth: 1, borderColor: cor }}>
                {texto}
              </Text>
            ),
          }}
        />
        <View fixed style={{ position: "absolute", bottom: 18, left: 40, right: 40, borderTopWidth: 0.5, borderColor: cor, paddingTop: 4, flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={{ fontSize: 8, color: "#666" }}>{d.marca.app_name ?? ""}</Text>
          <Text style={{ fontSize: 8, color: "#666" }} render={({ pageNumber, totalPages }) => `página ${pageNumber} de ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
