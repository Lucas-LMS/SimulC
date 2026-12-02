import { describe, expect, it } from "vitest";
import { initialPortfolio } from "../../data/portfolio";
import type { PrivateMaterialItem } from "../models";
import {
  detectMaterialCategory,
  matchMaterialToProject,
  materialsForProject,
  sanitizeExternalDriveUrl,
} from "../materials";
import { inferMaterialMimeType } from "../fileStore";
import { cleanNeighborhood, formatUnitCompactSubtitle, groupCatalogByProject } from "../catalogGroups";
import { evaluateUnitGovernance } from "../catalogGovernance";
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
  });
});
