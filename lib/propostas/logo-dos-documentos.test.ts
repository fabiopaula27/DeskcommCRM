import { describe, expect, it } from "vitest";

import { logoColadaDe, logoDosDocumentosDe, logoSoDosDocumentosDe } from "./marca-da-organizacao-para-pdf";

const s = (documentos: unknown) => ({ documentos });

describe("logo dos documentos", () => {
  it("prefere o logo dos documentos ao da empresa", () => {
    expect(logoDosDocumentosDe(s({ logo_url: "https://x/home.png", logo_pdf_url: "https://x/pdf.png" }))).toBe("https://x/pdf.png");
  });
  it("sem logo dos documentos, cai no logo da empresa", () => {
    expect(logoDosDocumentosDe(s({ logo_url: "https://x/home.png", logo_pdf_url: null }))).toBe("https://x/home.png");
    expect(logoDosDocumentosDe(s({ logo_url: "https://x/home.png", logo_pdf_url: "  " }))).toBe("https://x/home.png");
  });
  it("nenhum dos dois: null", () => {
    expect(logoDosDocumentosDe({})).toBeNull();
    expect(logoDosDocumentosDe(null)).toBeNull();
  });
  it("o campo só dos documentos não herda o da empresa", () => {
    expect(logoSoDosDocumentosDe(s({ logo_url: "https://x/home.png" }))).toBeNull();
    expect(logoSoDosDocumentosDe(s({ logo_pdf_url: "https://x/pdf.png" }))).toBe("https://x/pdf.png");
  });
  it("o logo da empresa (Home) ignora o dos documentos", () => {
    expect(logoColadaDe(s({ logo_url: "https://x/home.png", logo_pdf_url: "https://x/pdf.png" }))).toBe("https://x/home.png");
  });
});
