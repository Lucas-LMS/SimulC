import { describe, expect, it } from "vitest";
import {
  analyzeImageVisualRegions,
  associateOcrWithVisualRegions,
  extractOcrSpatialElements,
} from "../visualAnalysis";
import { mergeFloorPlansIntoDossier, parseFloorPlanFromPages } from "../floorplan";
import { createEmptyDossier } from "../dossier";
import { crossReferenceDossierSources } from "../masterplan";

const fillRect = (
  buf: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
) => {
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
};

describe("visualAnalysis — detecção gráfica e associação espacial", () => {
  it("detecta área verde, piscina e blocos em imagem puramente gráfica (sem texto)", () => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(250); // fundo branco

    // Área verde (paisagismo)
    fillRect(data, width, 5, 5, 30, 25, 45, 165, 65);
    // Piscina (azul)
    fillRect(data, width, 50, 12, 20, 15, 30, 145, 220);
    // Torre / edificação (cinza arquitetônico)
    fillRect(data, width, 15, 55, 24, 24, 120, 122, 125);

    const regions = analyzeImageVisualRegions(
      { data, width, height },
      { page: 1, sourceName: "Masterplan Grafico.pdf", docType: "masterplan" },
    );

    expect(regions.some((r) => r.category === "verde")).toBe(true);
    expect(regions.some((r) => r.category === "piscina")).toBe(true);
    expect(regions.some((r) => r.category === "torre")).toBe(true);
    for (const r of regions) {
      expect(r.extractionMethod).toBe("visual_segmentation");
      expect(r.reviewState).toBe("hipotese");
      expect(r.bbox).toBeDefined();
    }
  });

  it("associa OCR compatível à região visual sem rotular categorias incompatíveis", () => {
    const width = 100;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(250);
    fillRect(data, width, 50, 10, 20, 15, 30, 145, 220); // piscina em x:0.5..0.7, y:0.1..0.25

    const visuals = analyzeImageVisualRegions(
      { data, width, height },
      { page: 1, sourceName: "mp.pdf", docType: "masterplan" },
    );
    const ocrElements = extractOcrSpatialElements(
      [
        { text: "Piscina", confidence: 88, bbox: { x0: 52, y0: 12, x1: 68, y1: 18 } },
        { text: "Torre", confidence: 85, bbox: { x0: 51, y0: 11, x1: 60, y1: 15 } },
      ],
      width,
      height,
      { page: 1, sourceName: "mp.pdf", docType: "masterplan" },
    );

    const combined = associateOcrWithVisualRegions(visuals, ocrElements);
    const pool = combined.find((e) => e.category === "piscina" && e.extractionMethod === "visual_segmentation");
    expect(pool).toBeDefined();
    expect(pool?.linkedText).toBe("Piscina");
    expect(pool?.reviewState).toBe("automatico");
  });
});

describe("floorplan — leitura de plantas e cruzamento documental", () => {
  it("extrai cômodos, área declarada, cotas e vagas de planta sem inventar escala", () => {
    const plans = parseFloorPlanFromPages(
      [
        {
          page: 1,
          text: "Planta Tipo 2 Dormitórios - Área Privativa: 41,50 m²\nSuíte Master 3,10 x 3,40 m\nQuarto 2,70 x 2,90 m\nBanheiro\nSala de Estar\nCozinha\nÁrea de Serviço\nVaranda\n1 vaga de garagem",
        },
      ],
      "Planta_Tipo_41m2.pdf",
      { docType: "planta_unidade", ocrUsed: false },
    );

    expect(plans).toHaveLength(1);
    const fp = plans[0];
    expect(fp.statedAreaM2).toBeCloseTo(41.5, 2);
    expect(fp.bedrooms).toBe(2);
    expect(fp.suites).toBe(1);
    expect(fp.bathrooms).toBe(1);
    expect(fp.hasBalcony).toBe(true);
    expect(fp.hasKitchenOrService).toBe(true);
    expect(fp.parkingSpots).toBe(1);
    expect(fp.dimensionsFound).toContain("3,10 x 3,40 m");
    expect(fp.dimensionsFound).toContain("2,70 x 2,90 m");
  });

  it("identifica divergência de torres e varanda exclusiva da planta no cruzamento", () => {
    let dossier = createEmptyDossier("Residencial Teste", []);
    dossier = {
      ...dossier,
      blocksAndFloors: {
        value: "3 torres · térreo + 15 pavimentos",
        sourceKind: "book_pdf",
        sourceName: "Book.pdf",
        confidence: "alta",
        status: "extracted",
      },
      typologies: [{ label: "2 dorms · 38,00 m²", areaM2: "38,00", bedrooms: "2", sourceKind: "book_pdf", sourceName: "Book.pdf" }],
      masterplan: {
        sourceName: "Masterplan.pdf",
        pageCount: 1,
        ocrUsed: true,
        blocks: [{ name: "Torre A", page: 1, sourceName: "Masterplan.pdf" }],
        accessPoints: [],
        leisureZones: [],
        parkingAndMobility: [],
        commercialAreas: [],
        sectorsOrPhases: [],
        unidentifiedNotes: [],
      },
    };

    const plans = parseFloorPlanFromPages(
      [{ page: 1, text: "Planta 45,20 m² - 2 dormitórios - Varanda - Cozinha" }],
      "Planta_45m2.pdf",
    );
    dossier = mergeFloorPlansIntoDossier(dossier, plans);

    const cross = crossReferenceDossierSources(dossier);
    expect(cross.some((c) => c.status === "divergencia" && c.category === "Volumetria")).toBe(true);
    expect(cross.some((c) => c.status === "apenas_planta")).toBe(true);
    expect(cross.some((c) => c.status === "divergencia" && c.category === "Planta × Tipologias")).toBe(true);
  });
});
