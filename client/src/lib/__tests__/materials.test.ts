import { describe, expect, it } from "vitest";
import { initialPortfolio } from "../../data/portfolio";
import type { PrivateMaterialItem } from "../models";
import {
  detectMaterialCategory,
  matchMaterialToProject,
  materialsForProject,
  reclassifyMaterials,
  sanitizeExternalDriveUrl,
} from "../materials";
import { inferMaterialMimeType } from "../fileStore";
import {
  cleanNeighborhood,
  formatUnitCompactSubtitle,
  groupCatalogByProject,
  unitPricePerM2Cents,
} from "../catalogGroups";
import { evaluateUnitGovernance } from "../catalogGovernance";
import { extractCandidates } from "../importFiles";
import { sanitizeWorkspace } from "../storage";

describe("materials (Camada 2 - Biblioteca Privada)", () => {
  it("detects category from Cury filenames accurately", () => {
    expect(detectMaterialCategory("Book Metropolitan Dream.pdf")).toBe("books");
    expect(detectMaterialCategory("Masterplan - Connect Bonsucesso.pdf")).toBe("masterplans");
    expect(detectMaterialCategory("11-26 - CENTRO - Saudosa Praça Onze.pdf")).toBe("tabelas");
    expect(detectMaterialCategory("2026-11 - Campanha Novembro - TABELÃO VIRADA CURY.pdf")).toBe("tabelas");
    expect(detectMaterialCategory("Data de entrega até Nova Leopoldina_.jpg")).toBe("tabelas");
    expect(detectMaterialCategory("anotacao_diversa.pdf")).toBe("outros");
  });

  it("matches Cury material filenames to portfolio projects", () => {
    expect(matchMaterialToProject("Book Metropolitan Dream.pdf", initialPortfolio)).toBe("Metropolitan Dream");
    expect(matchMaterialToProject("Masterplan - Connect Bonsucesso.pdf", initialPortfolio)).toBe("Connect Bonsucesso");
    expect(matchMaterialToProject("11-26 - CACHAMBI - TRENDY CACHAMBI.pdf", initialPortfolio)).toBe("Trendy Cachambi");
    expect(matchMaterialToProject("11-26 - NITEROI - The Pier.pdf", initialPortfolio)).toBe("The Pier");
    expect(matchMaterialToProject("arquivo_desconhecido_xyz.pdf", initialPortfolio)).toBe("Geral");
  });

  it("sorts project materials as Tabela -> Masterplan -> Book", () => {
    const items: PrivateMaterialItem[] = [
      {
        id: "m1",
        name: "Book Trendy Cachambi.pdf",
        category: "books",
        projectKey: "Trendy Cachambi",
        storagePath: "users/u1/materials/books/1_book.pdf",
        sizeBytes: 8_000_000,
        mimeType: "application/pdf",
        uploadedAt: "2026-12-01T10:00:00Z",
      },
      {
        id: "m2",
        name: "11-26 - CACHAMBI - TRENDY CACHAMBI.pdf",
        category: "tabelas",
        projectKey: "Trendy Cachambi",
        storagePath: "users/u1/materials/tabelas/2_tab.pdf",
        sizeBytes: 147_000,
        mimeType: "application/pdf",
        uploadedAt: "2026-12-01T10:01:00Z",
      },
      {
        id: "m3",
        name: "Masterplan - Trendy Cachambi.pdf",
        category: "masterplans",
        projectKey: "Trendy Cachambi",
        storagePath: "users/u1/materials/masterplans/3_mp.pdf",
        sizeBytes: 1_500_000,
        mimeType: "application/pdf",
        uploadedAt: "2026-12-01T10:02:00Z",
      },
    ];
    const sorted = materialsForProject(items, "Trendy Cachambi");
    expect(sorted.map((item) => item.category)).toEqual(["tabelas", "masterplans", "books"]);
  });

  it("sanitizes only HTTPS Drive links and preserves materials in workspace", () => {
    expect(sanitizeExternalDriveUrl("https://drive.google.com/drive/folders/abc")).toBe(
      "https://drive.google.com/drive/folders/abc",
    );
    expect(sanitizeExternalDriveUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeExternalDriveUrl("http://insecure.example.com")).toBeUndefined();

    const sanitized = sanitizeWorkspace({
      clients: [],
      portfolio: [],
      simulations: [],
      documents: [],
      driveLinks: {
        booksUrl: "https://drive.google.com/drive/folders/books",
        tabelasUrl: "javascript:void(0)",
      },
      materials: [
        {
          id: "m1",
          name: "Book The Pier.pdf",
          category: "books",
          projectKey: "The Pier",
          storagePath: "users/u1/materials/books/the_pier.pdf",
          sizeBytes: 1000,
          mimeType: "application/pdf",
          uploadedAt: "2026-12-01T10:00:00Z",
        },
      ],
    });
    expect(sanitized.driveLinks).toEqual({ booksUrl: "https://drive.google.com/drive/folders/books" });
    expect(sanitized.materials).toHaveLength(1);
  });

  it("forces application/pdf MIME type when OS returns empty or octet-stream", () => {
    expect(inferMaterialMimeType("11-26 - RECREIO - Americas 19.pdf", "")).toBe("application/pdf");
    expect(inferMaterialMimeType("11-26 - RECREIO - Americas 19.pdf", "application/octet-stream")).toBe("application/pdf");
    expect(inferMaterialMimeType("Data de entrega.jpg", "")).toBe("image/jpeg");
    expect(inferMaterialMimeType("planta.png", "image/png")).toBe("image/png");
  });

  it("groups portfolio by project and removes duplicate parking/empty neighborhood noise", () => {
    const govMap = new Map(initialPortfolio.map((u) => [u.id, evaluateUnitGovernance(u, "2026-12-01")]));
    const groups = groupCatalogByProject(initialPortfolio, govMap);
    expect(groups.length).toBeGreaterThan(20);
    expect(groups.length).toBeLessThan(initialPortfolio.length);
    expect(cleanNeighborhood("Não informado")).toBeNull();
    expect(cleanNeighborhood("Recreio")).toBe("Recreio");
    const sampleWithParking = initialPortfolio.find((u) => /c\/\s*vaga/i.test(u.typology) && u.parking === true)!;
    expect(formatUnitCompactSubtitle(sampleWithParking)).not.toContain("c/ vaga");

    // Vaga avulsa não deve derrubar o "a partir de" do empreendimento
    const pontal = groups.find((g) => g.project === "Orla Recreio - Condomínio Praia do Pontal")!;
    expect(pontal.minPriceCents).toBe(41000000);
    expect(pontal.minPricePerM2Cents).toBeGreaterThan(500000);

    // Promoções e preço anterior detectados
    const novaOlaria = groups.find((g) => g.project === "Nova Olaria 1 e 2")!;
    expect(novaOlaria.isPromotional).toBe(true);
    expect(novaOlaria.promoPreviousPriceCents).toBe(23675000);
    expect(unitPricePerM2Cents(novaOlaria.units[0])).toBe(Math.round(23190000 / 38));
  });

  it("prevents false-positive Nova Olaria matches and reclassifies legacy items", () => {
    expect(matchMaterialToProject("tabela nova 26.08.26-10-16.pdf", initialPortfolio)).toBe("Geral");
    expect(matchMaterialToProject("RANKING NOVA IRAJÁ NOVEMBRO.pdf", initialPortfolio)).toBe("Geral");
    expect(matchMaterialToProject("11-26 - RAMOS - Nova Leolpodina.pdf", initialPortfolio)).toBe("Nova Leopoldina - Ramos");
    expect(matchMaterialToProject("11-26 - OLARIA - NOVA OLARIA.pdf", initialPortfolio)).toBe("Nova Olaria 1 e 2");
    expect(matchMaterialToProject("Masterplan - Nova Olaria.pdf", initialPortfolio)).toBe("Nova Olaria 1 e 2");

    const legacy: PrivateMaterialItem[] = [
      {
        id: "a",
        name: "RANKING NOVA IRAJÁ NOVEMBRO.pdf",
        category: "tabelas",
        projectKey: "Nova Olaria 1 e 2",
        storagePath: "local/a.pdf",
        sizeBytes: 1000,
        mimeType: "application/pdf",
        uploadedAt: "2026-12-01T10:00:00Z",
      },
      {
        id: "b",
        name: "11-26 - RAMOS - Nova Leolpodina.pdf",
        category: "tabelas",
        projectKey: "Nova Olaria 1 e 2",
        storagePath: "local/b.pdf",
        sizeBytes: 1000,
        mimeType: "application/pdf",
        uploadedAt: "2026-12-01T10:00:00Z",
      },
      {
        id: "c",
        name: "Masterplan - Nova Olaria.pdf",
        category: "masterplans",
        projectKey: "Nova Olaria 1 e 2",
        storagePath: "local/c.pdf",
        sizeBytes: 1000,
        mimeType: "application/pdf",
        uploadedAt: "2026-12-01T10:00:00Z",
      },
    ];
    const items = reclassifyMaterials(legacy, initialPortfolio);
    expect(items.find((i) => i.id === "a")?.projectKey).toBe("Geral");
    expect(items.find((i) => i.id === "b")?.projectKey).toBe("Nova Leopoldina - Ramos");
    expect(items.find((i) => i.id === "c")?.projectKey).toBe("Nova Olaria 1 e 2");
  });

  it("extracts smart typology, area, parking and appraisal hints from table text", () => {
    const sample = [
      "2Q Suíte c/ vaga 54 m² Entrega 02/2027 R$ 439.000,00 Avaliação MCMV R$ 450.000,00",
      "Studio s/ vaga 32 m² 2028 R$ 324.818,91",
    ].join("\n");
    const rows = extractCandidates(sample);
    expect(rows).toHaveLength(2);
    expect(rows[0].typology).toBe("2Q Suíte c/ vaga");
    expect(rows[0].areaM2).toBe(54);
    expect(rows[0].bedrooms).toBe(2);
    expect(rows[0].parking).toBe(true);
    expect(rows[0].deliveryMonth).toBe(2);
    expect(rows[0].deliveryYear).toBe(2027);
    expect(rows[0].priceCents).toBe(43900000);
    expect(rows[0].appraisalCents?.mcmv).toBe(45000000);
    expect(rows[0].confirmed).toBe(false);

    expect(rows[1].typology).toBe("Studio s/ vaga");
    expect(rows[1].areaM2).toBe(32);
    expect(rows[1].parking).toBe(false);
    expect(rows[1].deliveryYear).toBe(2028);
  });
});
