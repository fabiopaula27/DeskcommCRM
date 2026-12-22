import { describe, expect, it } from "vitest";
import type { CustomFieldDef } from "@/lib/schemas/settings";
import { MAX_CAMPOS_DO_NEGOCIO } from "@/lib/schemas/settings";
import {
  chaveDoNome,
  excluirCampo,
  linhasDoFunil,
  salvarCampo,
  type CampoDoFormulario,
} from "./campos-personalizados";

const novo = (over: Partial<CampoDoFormulario> = {}): CampoDoFormulario => ({
  key: "razao_social",
  label: "Razão Social",
  type: "text",
  pertenceA: "ambos",
  ...over,
});

describe("campos personalizados", () => {
  it("linhasDoFunil junta negócio+contato de mesma key em 'ambos'", () => {
    const campos: CustomFieldDef[] = [
      { key: "razao_social", label: "Razão Social", type: "text" },
      { key: "razao_social", label: "Razão Social", type: "text", escopo: "contato" },
      { key: "cpf", label: "CPF", type: "text", escopo: "contato" },
    ];
    const linhas = linhasDoFunil("p1", campos);
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatchObject({ key: "razao_social", pertenceA: "ambos", pipelineId: "p1" });
    expect(linhas[0]?.negocio).not.toBeNull();
    expect(linhas[0]?.contato).not.toBeNull();
    expect(linhas[1]).toMatchObject({ key: "cpf", pertenceA: "contato", negocio: null });
  });

  it("chaveDoNome normaliza", () => {
    expect(chaveDoNome("Razão Social")).toBe("razao_social");
    expect(chaveDoNome("  2º Telefone ")).toBe("campo_2o_telefone");
    expect(chaveDoNome("a".repeat(100)).length).toBeLessThanOrEqual(40);
    expect(chaveDoNome("x".repeat(39) + " yyyy").length).toBeLessThanOrEqual(40);
  });

  it("cria 'ambos' num funil vazio", () => {
    const r = salvarCampo([], novo(), null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.campos).toHaveLength(2);
    expect(r.campos[0]).toBeDefined();
    expect("escopo" in r.campos[0]!).toBe(false);
    expect(r.campos[1]?.escopo).toBe("contato");
  });

  it("recusa key repetida no mesmo escopo", () => {
    const base: CustomFieldDef[] = [{ key: "razao_social", label: "x", type: "text" }];
    expect(salvarCampo(base, novo({ pertenceA: "negocio" }), null)).toEqual({
      ok: false,
      erro: "chave_repetida",
    });
  });

  it("editar 'ambos' para 'negocio' mantém só o negócio, na mesma posição", () => {
    const base: CustomFieldDef[] = [
      { key: "a", label: "A", type: "text" },
      { key: "razao_social", label: "Razão Social", type: "text" },
      { key: "razao_social", label: "Razão Social", type: "text", escopo: "contato" },
      { key: "z", label: "Z", type: "text" },
    ];
    const r = salvarCampo(base, novo({ pertenceA: "negocio" }), "razao_social");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.campos.map((c) => c.key)).toEqual(["a", "razao_social", "z"]);
    expect(r.campos[1]).toBeDefined();
    expect("escopo" in r.campos[1]!).toBe(false);
  });

  it("editar label/type de 'ambos' muda as duas", () => {
    const base: CustomFieldDef[] = [
      { key: "razao_social", label: "Razão Social", type: "text" },
      { key: "razao_social", label: "Razão Social", type: "text", escopo: "contato" },
    ];
    const r = salvarCampo(base, novo({ label: "Empresa", type: "textarea" }), "razao_social");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.campos).toHaveLength(2);
    expect(r.campos.every((c) => c.label === "Empresa" && c.type === "textarea")).toBe(true);
  });

  it("teto de campos do negócio", () => {
    const base: CustomFieldDef[] = Array.from({ length: MAX_CAMPOS_DO_NEGOCIO }, (_, i) => ({
      key: `c${i}`,
      label: `C${i}`,
      type: "text" as const,
    }));
    expect(salvarCampo(base, novo({ key: "novo", pertenceA: "negocio" }), null)).toEqual({
      ok: false,
      erro: "teto",
    });
    expect(salvarCampo(base, novo({ key: "novo", pertenceA: "ambos" }), null)).toEqual({
      ok: false,
      erro: "teto",
    });
    expect(salvarCampo(base, novo({ key: "novo", pertenceA: "contato" }), null).ok).toBe(true);
  });

  it("excluirCampo remove as duas definições da key", () => {
    const base: CustomFieldDef[] = [
      { key: "razao_social", label: "R", type: "text" },
      { key: "razao_social", label: "R", type: "text", escopo: "contato" },
      { key: "cpf", label: "CPF", type: "text", escopo: "contato" },
    ];
    expect(excluirCampo(base, "razao_social")).toEqual([base[2]]);
  });
  it("criar recusa key que já existe em QUALQUER escopo", () => {
    const base: CustomFieldDef[] = [
      { key: "razao_social", label: "Razão Social", type: "text", escopo: "contato" },
    ];
    expect(salvarCampo(base, novo({ pertenceA: "negocio", type: "number" }), null)).toEqual({
      ok: false,
      erro: "chave_repetida",
    });
  });

  it("editar força a key original (imutável)", () => {
    const base: CustomFieldDef[] = [{ key: "a", label: "A", type: "text" }];
    const r = salvarCampo(base, novo({ key: "b", label: "A2", pertenceA: "ambos" }), "a");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.campos.map((c) => c.key)).toEqual(["a", "a"]);
  });

  it("chaveDoNome de vazio é 'campo'", () => {
    expect(chaveDoNome("")).toBe("campo");
  });

  it("editar 'negocio'→'ambos' põe o contato logo depois, na mesma posição", () => {
    const base: CustomFieldDef[] = [
      { key: "a", label: "A", type: "text" },
      { key: "b", label: "B", type: "text" },
      { key: "c", label: "C", type: "text" },
    ];
    const r = salvarCampo(base, novo({ key: "b", label: "B", pertenceA: "ambos" }), "b");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.campos.map((c) => `${c.key}:${c.escopo ?? "negocio"}`)).toEqual([
      "a:negocio",
      "b:negocio",
      "b:contato",
      "c:negocio",
    ]);
  });

  it("nome repetido (sem caixa, acento nem espaço) em outro campo é chave_repetida", () => {
    const base: CustomFieldDef[] = [
      { key: "prazo", label: "Prazo", type: "text" },
      { key: "valor", label: "Valor", type: "text" },
    ];
    const r = salvarCampo(base, novo({ key: "valor", label: " prázo ", pertenceA: "negocio" }), "valor");
    expect(r).toEqual({ ok: false, erro: "chave_repetida" });
  });

  it("editar mantendo o próprio nome continua passando", () => {
    const base: CustomFieldDef[] = [
      { key: "prazo", label: "Prazo", type: "text" },
      { key: "valor", label: "Valor", type: "text" },
    ];
    const r = salvarCampo(base, novo({ key: "valor", label: "Valor", type: "number", pertenceA: "negocio" }), "valor");
    expect(r.ok).toBe(true);
  });
});
