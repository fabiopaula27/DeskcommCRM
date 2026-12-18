/**
 * Gráficos do PDF do relatório em SVG do `@react-pdf/renderer`: linha diária,
 * rosca de participação e barra de meta x realizado. Sem dependência de navegador.
 */
import { Circle, Path, Polygon, Rect, Svg, Text, View } from "@react-pdf/renderer";
import React from "react";

const CINZA = "#e3e6ee";
const SUAVE = "#6b7390";
export const PALETA_DA_ROSCA = ["#1d4ed8", "#16a34a", "#f59e0b", "#db2777", "#7c3aed", "#0891b2"];

/** Linha diária com área sob a curva. Precisa de 2+ pontos. */
export function Linha({ serie, cor, largura = 530, altura = 70 }: { serie: { dia: string; total: number }[]; cor: string; largura?: number; altura?: number }) {
  if (serie.length < 2) return null;
  const pico = Math.max(1, ...serie.map((x) => x.total));
  const passo = largura / (serie.length - 1);
  const pts = serie.map((x, i) => [i * passo, altura - 4 - (x.total / pico) * (altura - 8)] as const);
  const linha = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${linha} L${largura} ${altura} L0 ${altura} Z`;
  const primeiro = serie[0]?.dia ?? "";
  const ultimo = serie[serie.length - 1]?.dia ?? "";
  const br = (ymd: string) => ymd.split("-").reverse().slice(0, 2).join("/");
  return (
    <View style={{ marginTop: 10 }}>
      <Svg width={largura} height={altura}>
        <Rect x={0} y={altura - 0.5} width={largura} height={0.5} fill={CINZA} />
        <Path d={area} fill={cor} fillOpacity={0.12} />
        <Path d={linha} stroke={cor} strokeWidth={1.5} fill="none" />
      </Svg>
      <View style={{ flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: SUAVE, marginTop: 2 }}>
        <Text>{br(primeiro)}</Text>
        <Text>pico: {pico.toLocaleString("pt-BR")}</Text>
        <Text>{br(ultimo)}</Text>
      </View>
    </View>
  );
}

function arco(cx: number, cy: number, r: number, ini: number, fim: number): string {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x1, y1] = p(ini);
  const [x2, y2] = p(fim);
  const grande = fim - ini > Math.PI ? 1 : 0;
  return `M${x1!.toFixed(2)} ${y1!.toFixed(2)} A${r} ${r} 0 ${grande} 1 ${x2!.toFixed(2)} ${y2!.toFixed(2)}`;
}

/** Rosca de participação, com legenda ao lado. */
export function Rosca({ fatias, tamanho = 80 }: { fatias: { rotulo: string; total: number }[]; tamanho?: number }) {
  const total = fatias.reduce((a, f) => a + f.total, 0);
  if (total <= 0) return null;
  const r = tamanho / 2 - 8;
  const c = tamanho / 2;
  let ang = -Math.PI / 2;
  const validas = fatias.filter((f) => f.total > 0);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10, gap: 12 }} wrap={false}>
      <Svg width={tamanho} height={tamanho}>
        {validas.length === 1 ? (
          <Circle cx={c} cy={c} r={r} stroke={PALETA_DA_ROSCA[0]} strokeWidth={12} fill="none" />
        ) : (
          validas.map((f, i) => {
            const ini = ang;
            ang += (f.total / total) * Math.PI * 2;
            return <Path key={i} d={arco(c, c, r, ini, ang)} stroke={PALETA_DA_ROSCA[i % PALETA_DA_ROSCA.length]} strokeWidth={12} fill="none" />;
          })
        )}
      </Svg>
      <View>
        {validas.map((f, i) => (
          <View key={i} style={{ flexDirection: "row", alignItems: "center", marginBottom: 3 }}>
            <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: PALETA_DA_ROSCA[i % PALETA_DA_ROSCA.length], marginRight: 5 }} />
            <Text style={{ fontSize: 8 }}>
              {f.rotulo} · {f.total.toLocaleString("pt-BR")} ({Math.round((f.total / total) * 100)}%)
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Barra horizontal de meta x realizado (o realizado pode passar de 100%). */
export function BarraDeMeta({ alvo, realizado, cor, largura = 530 }: { alvo: number; realizado: number; cor: string; largura?: number }) {
  if (alvo <= 0) return null;
  const frac = Math.min(1, realizado / alvo);
  return (
    <View style={{ marginTop: 10 }} wrap={false}>
      <Svg width={largura} height={12}>
        <Rect x={0} y={0} width={largura} height={12} rx={6} ry={6} fill={CINZA} />
        {frac > 0 ? <Rect x={0} y={0} width={Math.max(12, largura * frac)} height={12} rx={6} ry={6} fill={cor} /> : null}
      </Svg>
      <Text style={{ fontSize: 7, color: SUAVE, marginTop: 2 }}>
        {realizado.toLocaleString("pt-BR")} de {alvo.toLocaleString("pt-BR")} ({Math.round((realizado / alvo) * 100)}% da meta)
      </Text>
    </View>
  );
}

/** Seta de variação desenhada (a Helvetica do PDF não tem ▲/▼). */
export function Seta({ sobe, cor }: { sobe: boolean; cor: string }) {
  return (
    <Svg width={6} height={6} style={{ marginRight: 3 }}>
      <Polygon points={sobe ? "0,6 6,6 3,0" : "0,0 6,0 3,6"} fill={cor} />
    </Svg>
  );
}
