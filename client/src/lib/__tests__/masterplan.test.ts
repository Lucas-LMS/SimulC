import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortfolioUnit } from "../../data/portfolio";
import { createEmptyDossier, mergeMasterplanIntoDossier } from "../dossier";
import type {
  DossierMasterplanAnalysis,
  DossierProcessedDocMeta,
  ImportedDocument,
  PrivateMaterialItem,
} from "../models";
import {
  analyzeDossierGaps,
  classifyDossierDocumentType,
  computeBlobHash,
  crossReferenceDossierSources,
  extractMasterplanMultimodal,
  parseMasterplanFromPages,
} from "../masterplan";

const workerRecognizeMock = vi.fn();
const workerSetParametersMock = vi.fn();
const workerTerminateMock = vi.fn();
const createWorkerMock = vi.fn();
const getDocumentMock = vi.fn();

vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: "/mock-pdf-worker.mjs",
}));

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: (...args: unknown[]) => getDocumentMock(...args),
}));

vi.mock("tesseract.js", () => ({
  PSM: { SPARSE_TEXT: "11" },
  createWorker: (...args: unknown[]) => createWorkerMock(...args),
}));

const makeUnit = (overrides: Partial<PortfolioUnit> = {}): PortfolioUnit => ({
  id: "u-1",
  project: "Trendy Cachambi",
  neighborhood: "Cachambi",
  region: "Zona Norte",
  typology: "2Q s/ vaga",
  bedrooms: 2,
  parking: false,
  areaM2: 38,
  priceCents: 31500000,
  deliveryYear: 2027,
  deliveryText: "Entrega: 2027",
  source: "Tabela 11-26",
  sourceDate: "2026-11-16",
  ...overrides,
});

const makeMaterial = (overrides: Partial<PrivateMaterialItem> = {}): PrivateMaterialItem => ({
  id: "mat-1",
  name: "Book Trendy Cachambi.pdf",
  category: "books",
  projectKey: "Trendy Cachambi",
  storagePath: "local:mat-1",
  sizeBytes: 1_200_000,
  mimeType: "application/pdf",
  uploadedAt: "2026-11-20T10:00:00Z",
  ...overrides,
});

const makeImportedDoc = (overrides: Partial<ImportedDocument> = {}): ImportedDocument => ({
  id: "doc-1",
  name: "11-26 - CACHAMBI - TRENDY CACHAMBI.pdf",
  mimeType: "application/pdf",
  sizeBytes: 120_000,
  importedAt: "2026-11-20T10:00:00Z",
  tableDate: "2026-11-20",
  source: "Tabela 11-26",
  rawText: "",
  note: "",
  status: "reviewed",
  candidatePrices: [],
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  workerRecognizeMock.mockReset();
  workerSetParametersMock.mockReset();
  workerTerminateMock.mockReset();
  createWorkerMock.mockReset();
  getDocumentMock.mockReset();
});

describe("masterplan - computeBlobHash", () => {
  it("computes deterministic SHA-256 hex hash when WebCrypto subtle.digest is available", async () => {
    const a1 = new Blob(["masterplan-cury-v1"], { type: "application/pdf" });
    const a2 = new Blob(["masterplan-cury-v1"], { type: "application/pdf" });
    const b = new Blob(["masterplan-cury-v2"], { type: "application/pdf" });

    const h1 = await computeBlobHash(a1);
    const h2 = await computeBlobHash(a2);
    const h3 = await computeBlobHash(b);

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it("falls back to size-headHex when subtle.digest is unavailable", async () => {
    vi.stubGlobal("crypto", {});
    const blob = new Blob(["ABC"], { type: "text/plain" });
    const hash = await computeBlobHash(blob);
    expect(hash).toBe("3-414243");
  });
});

describe("masterplan - classifyDossierDocumentType", () => {
  it("accurately classifies all 8 dossier document types from filenames, categories, and sample text", () => {
    expect(classifyDossierDocumentType("Masterplan - Connect Bonsucesso.pdf")).toBe("masterplan");
    expect(classifyDossierDocumentType("Implantação Geral - Parque Piedade.pdf")).toBe("implantacao");
    expect(classifyDossierDocumentType("Planta 2 Quartos 47m2.pdf")).toBe("planta_unidade");
    expect(classifyDossierDocumentType("Planta Área Comum - Lazer PUC.pdf")).toBe("planta_area_comum");
    expect(classifyDossierDocumentType("Ficha Técnica - Trendy Cachambi.pdf")).toBe("ficha_tecnica");
    expect(classifyDossierDocumentType("11-26 - CACHAMBI - TRENDY CACHAMBI.pdf", "tabelas")).toBe("tabela_comercial");
    expect(classifyDossierDocumentType("Tabela de Vendas Outubro.pdf")).toBe("tabela_comercial");
    expect(classifyDossierDocumentType("Book Oficial Trendy Cachambi.pdf", "books", "Ficha técnica na página 4")).toBe("book");
    expect(classifyDossierDocumentType("Apresentação Institucional Cury 2026.pdf")).toBe("institucional");

    // Fallback via category / sampleText when filename is generic
    expect(classifyDossierDocumentType("prancha_01.png", "masterplans")).toBe("masterplan");
    expect(
      classifyDossierDocumentType("scan_02.pdf", "outros", "Planta humanizada da unidade tipo 2 quartos com sala e cozinha"),
    ).toBe("planta_unidade");
    expect(
      classifyDossierDocumentType("scan_03.pdf", "outros", "Planta de lazer no térreo - áreas comuns e PUC"),
    ).toBe("planta_area_comum");
    expect(
      classifyDossierDocumentType("anexo_04.pdf", "outros", "Memorial descritivo e quadro de áreas do empreendimento"),
    ).toBe("ficha_tecnica");
    expect(classifyDossierDocumentType("arquivo_generico.pdf", "outros")).toBe("institucional");
  });
});

describe("masterplan - parseMasterplanFromPages", () => {
  it("parses blocks, accesses, leisure zones, parking, commercial areas, phases, conceptual flag, and unidentified legend notes", () => {
    const pages = [
      {
        page: 1,
        text: [
          "MASTERPLAN - CONDOMÍNIO AQUARELA",
          "Imagens meramente ilustrativas. Estudo preliminar sujeito a alteração.",
          "A 2 quadras do metrô, Praça da República, 220",
          "1 - Portaria 24h  2 - Guarita  3 - Acesso de Pedestres",
          "4 - Acesso de Veículos  5 - Entrada Principal",
          "6 - Bloco 1 (Térreo + 15 pavimentos) | Bloco 01 | Bloco A - 16 pavimentos",
          "Torre 01 (18 andares) · Edifício Solaris - 12 pavimentos",
          "2 blocos residenciais com apartamentos de 2 quartos 38 m² sem vaga",
          "7 - Piscina Adulto e Infantil · 8 - Quadra Poliesportiva · 9 - Playground",
          "10 - Churrasqueira · 11 - Área Verde / Bosque Privativo",
          "12 - Espaço Convivência e Praça Central · 13 - Pet Place",
          "14 - Salão de Festas · 15 - Academia / Fitness · 16 - Bicicletário",
          "17 - Estacionamento Visitantes · 18 - Vaga PCD · 19 - Vaga Visitante",
          "20 - Carga e Descarga · 21 - 120 vagas de garagem",
          "22 - 6 lojas comerciais · 23 - Mall Térreo · 24 - Área Comercial",
          "25 - Fase 1 · Fase 2 · Setor Norte · Condomínio Aquarela",
          "26 - Casa de Máquinas e Bombas",
          "27. Redário Contemplativo",
          "Bloco 2 - 14 pavimentos",
        ].join("\n"),
      },
    ];

    const analysis = parseMasterplanFromPages(pages, "Masterplan Aquarela.pdf", "2026-11-25");

    expect(analysis.sourceName).toBe("Masterplan Aquarela.pdf");
    expect(analysis.sourceDate).toBe("2026-11-25");
    expect(analysis.isConceptual).toBe(true);
    expect(analysis.pageCount).toBe(1);
    expect(analysis.ocrUsed).toBe(false);

    // Blocks deduplicated ("Bloco 1" and "Bloco 01" deduped) and no bogus "2 blocos" entry
    expect(analysis.blocks).toEqual([
      { name: "Bloco 1", floors: "Térreo + 15 pavimentos", page: 1, sourceName: "Masterplan Aquarela.pdf" },
      { name: "Bloco A", floors: "16 pavimentos", page: 1, sourceName: "Masterplan Aquarela.pdf" },
      { name: "Torre 01", floors: "18 andares", page: 1, sourceName: "Masterplan Aquarela.pdf" },
      { name: "Edifício Solaris", floors: "12 pavimentos", page: 1, sourceName: "Masterplan Aquarela.pdf" },
      { name: "Bloco 2", floors: "14 pavimentos", page: 1, sourceName: "Masterplan Aquarela.pdf" },
    ]);

    expect(analysis.accessPoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Portaria 24h", kind: "portaria" }),
        expect.objectContaining({ label: "Guarita", kind: "portaria" }),
        expect.objectContaining({ label: "Acesso de Pedestres", kind: "pedestres" }),
        expect.objectContaining({ label: "Acesso de Veículos", kind: "veiculos" }),
        expect.objectContaining({ label: "Entrada Principal", kind: "misto" }),
      ]),
    );

    const leisureLabels = analysis.leisureZones.map((z) => z.label);
    expect(leisureLabels).toEqual(
      expect.arrayContaining([
        "Piscina",
        "Quadra",
        "Playground",
        "Churrasqueira",
        "Área Verde / Bosque",
        "Espaço Convivência / Praça",
        "Pet Place",
        "Salão de Festas",
        "Academia / Fitness",
        "Bicicletário",
      ]),
    );

    expect(analysis.parkingAndMobility.map((p) => p.label)).toEqual(
      expect.arrayContaining(["Estacionamento", "Vaga PCD", "Vaga Visitante", "Carga e Descarga", "120 vagas"]),
    );
    expect(analysis.parkingAndMobility.some((p) => /sem vaga/i.test(p.label))).toBe(false);

    expect(analysis.commercialAreas.map((c) => c.label)).toEqual(
      expect.arrayContaining(["6 lojas comerciais", "Mall", "Área Comercial"]),
    );

    expect(analysis.sectorsOrPhases.map((s) => s.label)).toEqual(
      expect.arrayContaining(["Fase 1", "Fase 2", "Setor Norte", "Condomínio Aquarela"]),
    );

    expect(analysis.unidentifiedNotes).toEqual([
      "26 - Casa de Máquinas e Bombas",
      "27 - Redário Contemplativo",
    ]);
  });

  it("handles mixed pedestrian/vehicle access and avoids false leisure hits on addresses", () => {
    const analysis = parseMasterplanFromPages(
      [
        {
          page: 1,
          text: [
            "Endereço: Praça da República, 220 - Centro",
            "A 2 quadras da estação",
            "Acesso de Pedestres e Veículos",
            "Condomínio fechado com lazer",
          ].join("\n"),
        },
      ],
      "Implantacao.pdf",
    );

    expect(analysis.isConceptual).toBe(false);
    expect(analysis.accessPoints).toEqual([
      { label: "Acesso Misto (Pedestres e Veículos)", kind: "misto", page: 1, sourceName: "Implantacao.pdf" },
    ]);
    expect(analysis.leisureZones).toEqual([]);
    expect(analysis.sectorsOrPhases).toEqual([]);
  });
});

describe("masterplan - extractMasterplanMultimodal", () => {
  it("renders page 1 preview at scale 2.0, runs OCR only on sparse (<40 chars) pages up to 3 pages, and terminates worker", async () => {
    const fakeContext = {
      fillStyle: "",
      fillRect: vi.fn(),
    };
    const createdCanvases: Array<{ width: number; height: number }> = [];
    vi.stubGlobal("document", {
      createElement: vi.fn(() => {
        const c = {
          width: 0,
          height: 0,
          getContext: vi.fn(() => fakeContext),
          toDataURL: vi.fn(() => "data:image/jpeg;base64,PREVIEW_P1"),
        };
        createdCanvases.push(c);
        return c;
      }),
    });

    workerRecognizeMock.mockResolvedValue({
      data: {
        text: "1 - Portaria\n2 - Piscina\n3 - Bloco 1 (15 pavimentos)\n4 - Redário",
      },
    });
    workerSetParametersMock.mockResolvedValue({});
    workerTerminateMock.mockResolvedValue({});
    createWorkerMock.mockResolvedValue({
      recognize: workerRecognizeMock,
      setParameters: workerSetParametersMock,
      terminate: workerTerminateMock,
    });

    const getViewportMock = vi.fn(() => ({ width: 800, height: 600 }));
    const renderMock = vi.fn(() => ({ promise: Promise.resolve() }));
    const destroyMock = vi.fn(async () => undefined);

    const nativePageTexts: Record<number, Array<{ str: string; transform: number[] }>> = {
      1: [{ str: "Masterplan", transform: [1, 0, 0, 1, 10, 100] }], // < 40 chars -> triggers OCR
      2: [
        {
          str: "Ficha Técnica: Total de 320 unidades residenciais e Quadra Poliesportiva",
          transform: [1, 0, 0, 1, 10, 100],
        },
      ], // >= 40 chars -> skips OCR & canvas render
      3: [{ str: "Pet Place", transform: [1, 0, 0, 1, 10, 100] }], // < 40 chars -> triggers OCR
      4: [{ str: "Página 4 não processada", transform: [1, 0, 0, 1, 10, 100] }],
    };

    getDocumentMock.mockReturnValue({
      promise: Promise.resolve({
        numPages: 4,
        getPage: vi.fn(async (pageNo: number) => ({
          getTextContent: vi.fn(async () => ({ items: nativePageTexts[pageNo] ?? [] })),
          getViewport: getViewportMock,
          render: renderMock,
          cleanup: vi.fn(),
        })),
        destroy: destroyMock,
      }),
    });

    const result = await extractMasterplanMultimodal(
      new Blob(["%PDF-1.4"], { type: "application/pdf" }),
      "Masterplan Trendy.pdf",
      "2026-12-01",
    );

    expect(result.previewDataUrl).toBe("data:image/jpeg;base64,PREVIEW_P1");
    expect(result.analysis.pageCount).toBe(4);
    expect(result.analysis.ocrUsed).toBe(true);
    expect(getViewportMock).toHaveBeenCalledWith({ scale: 2.0 });
    // Page 1 (preview + OCR) and Page 3 (OCR only); Page 2 skipped canvas render
    expect(renderMock).toHaveBeenCalledTimes(2);
    expect(createWorkerMock).toHaveBeenCalledTimes(1);
    expect(createWorkerMock).toHaveBeenCalledWith("por");
    expect(workerRecognizeMock).toHaveBeenCalledTimes(2);
    expect(workerTerminateMock).toHaveBeenCalledTimes(1);
    expect(destroyMock).toHaveBeenCalledTimes(1);

    expect(result.analysis.blocks).toEqual([
      { name: "Bloco 1", floors: "15 pavimentos", page: 1, sourceName: "Masterplan Trendy.pdf" },
    ]);
    expect(result.analysis.leisureZones.map((z) => z.label)).toEqual(
      expect.arrayContaining(["Piscina", "Quadra"]),
    );
    expect(result.analysis.unidentifiedNotes).toEqual(["4 - Redário"]);
    expect(result.extractedFacts.totalUnits?.value).toBe("320 unidades residenciais");
    expect(createdCanvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
  });

  it("extracts raster images via createImageBitmap + OCR and terminates worker in finally even on error", async () => {
    const fakeContext = {
      fillStyle: "",
      fillRect: vi.fn(),
      imageSmoothingEnabled: false,
      imageSmoothingQuality: "low",
      drawImage: vi.fn(),
    };
    vi.stubGlobal("document", {
      createElement: vi.fn(() => ({
        width: 0,
        height: 0,
        getContext: vi.fn(() => fakeContext),
        toDataURL: vi.fn(() => "data:image/jpeg;base64,IMG_PREVIEW"),
      })),
    });
    const bitmapClose = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 1000, height: 700, close: bitmapClose })),
    );

    workerRecognizeMock.mockRejectedValueOnce(new Error("OCR falhou"));
    workerTerminateMock.mockResolvedValue({});
    createWorkerMock.mockResolvedValue({
      recognize: workerRecognizeMock,
      setParameters: workerSetParametersMock,
      terminate: workerTerminateMock,
    });

    await expect(
      extractMasterplanMultimodal(new Blob(["pngdata"], { type: "image/png" }), "masterplan.png"),
    ).rejects.toThrow("OCR falhou");
    expect(bitmapClose).toHaveBeenCalledTimes(1);
    expect(workerTerminateMock).toHaveBeenCalledTimes(1);
  });
});

describe("masterplan - mergeMasterplanIntoDossier", () => {
  it("preserves confirmed fields, flags divergences on unconfirmed fields, merges amenities, and updates processedDocsMeta", () => {
    const base = createEmptyDossier("Trendy Cachambi", [makeUnit()]);
    const dossierWithBook = {
      ...base,
      totalUnits: {
        value: "384 unidades",
        sourceKind: "book_pdf" as const,
        sourceName: "Book Trendy.pdf",
        confidence: "alta" as const,
        status: "confirmed" as const,
      },
      blocksAndFloors: {
        value: "2 torres",
        sourceKind: "book_pdf" as const,
        sourceName: "Book Trendy.pdf",
        confidence: "media" as const,
        status: "extracted" as const,
      },
      amenities: [
        { label: "Piscina", sourceName: "Book Trendy.pdf", sourceKind: "book_pdf" as const, page: 4 },
        { label: "Praça", sourceName: "Book Trendy.pdf", sourceKind: "book_pdf" as const, page: 4 },
      ],
    };

    const analysis: DossierMasterplanAnalysis = {
      sourceName: "Masterplan Trendy.pdf",
      sourceDate: "2026-12-01",
      isConceptual: true,
      pageCount: 2,
      ocrUsed: true,
      blocks: [
        { name: "Bloco 1", floors: "16 pavimentos", page: 1, sourceName: "Masterplan Trendy.pdf" },
        { name: "Bloco 2", floors: "16 pavimentos", page: 1, sourceName: "Masterplan Trendy.pdf" },
        { name: "Bloco 3", floors: "16 pavimentos", page: 1, sourceName: "Masterplan Trendy.pdf" },
      ],
      accessPoints: [{ label: "Portaria", kind: "portaria", page: 1, sourceName: "Masterplan Trendy.pdf" }],
      leisureZones: [
        { label: "Piscina", category: "piscina", page: 1, sourceName: "Masterplan Trendy.pdf" },
        { label: "Espaço Convivência / Praça", category: "convivencia", page: 1, sourceName: "Masterplan Trendy.pdf" },
        { label: "Pet Place", category: "pet", page: 1, sourceName: "Masterplan Trendy.pdf" },
      ],
      parkingAndMobility: [],
      commercialAreas: [{ label: "6 lojas comerciais", page: 1, sourceName: "Masterplan Trendy.pdf" }],
      sectorsOrPhases: [],
      unidentifiedNotes: ["400 unidades no total"],
    };

    const meta: DossierProcessedDocMeta = {
      id: "mat-mp-1",
      name: "Masterplan Trendy.pdf",
      docType: "masterplan",
      contentHash: "abc123",
      processedAt: "2026-12-03T12:00:00Z",
      documentDate: "2026-12-01",
      pageCount: 2,
      ocrUsed: true,
      extractedItemCount: 8,
    };

    const merged = mergeMasterplanIntoDossier(dossierWithBook, analysis, meta);

    // Confirmado nunca é sobrescrito nem marcado divergente
    expect(merged.totalUnits.status).toBe("confirmed");
    expect(merged.totalUnits.value).toBe("384 unidades");

    // Campo não confirmado conflitante é marcado divergente
    expect(merged.blocksAndFloors.status).toBe("divergent");
    expect(merged.blocksAndFloors.value).toBe("2 torres");
    expect(merged.blocksAndFloors.alternatives).toEqual([
      expect.objectContaining({
        value: "3 blocos, 16 pavimentos",
        sourceName: "Masterplan Trendy.pdf",
        page: 1,
      }),
    ]);

    // Campo pendente é preenchido
    expect(merged.commercialStores).toMatchObject({
      value: "6 lojas comerciais",
      status: "extracted",
      sourceName: "Masterplan Trendy.pdf",
    });

    // Lazer é mesclado sem duplicar "Praça" / "Espaço Convivência / Praça"
    expect(merged.amenities.map((a) => a.label)).toEqual(["Piscina", "Praça", "Pet Place"]);
    expect(merged.masterplan).toEqual(analysis);
    expect(merged.processedDocsMeta).toEqual([meta]);

    // Reprocessamento do mesmo documento atualiza meta sem duplicar
    const reprocessed = mergeMasterplanIntoDossier(merged, analysis, { ...meta, extractedItemCount: 9 });
    expect(reprocessed.processedDocsMeta).toHaveLength(1);
    expect(reprocessed.processedDocsMeta?.[0].extractedItemCount).toBe(9);
  });
});

describe("masterplan - crossReferenceDossierSources", () => {
  it("identifies items present in both, only in book, and only in masterplan (even after mergeMasterplanIntoDossier)", () => {
    const base = createEmptyDossier("Trendy Cachambi", [makeUnit()]);
    const withBook = {
      ...base,
      amenities: [
        { label: "Piscina", sourceName: "Book Trendy.pdf", sourceKind: "book_pdf" as const, page: 4 },
        { label: "Coworking", sourceName: "Book Trendy.pdf", sourceKind: "book_pdf" as const, page: 4 },
        { label: "Praça", sourceName: "Book Trendy.pdf", sourceKind: "book_pdf" as const, page: 4 },
      ],
      differentials: [
        { label: "Fechadura biométrica", sourceName: "Book Trendy.pdf", sourceKind: "book_pdf" as const, page: 5 },
      ],
    };

    const mpAnalysis: DossierMasterplanAnalysis = {
      sourceName: "Masterplan Trendy.pdf",
      pageCount: 1,
      ocrUsed: true,
      blocks: [],
      accessPoints: [
        { label: "Portaria", kind: "portaria", page: 1, sourceName: "Masterplan Trendy.pdf" },
        { label: "Acesso de Veículos", kind: "veiculos", page: 1, sourceName: "Masterplan Trendy.pdf" },
      ],
      leisureZones: [
        { label: "Piscina", category: "piscina", page: 1, sourceName: "Masterplan Trendy.pdf" },
        { label: "Espaço Convivência / Praça", category: "convivencia", page: 1, sourceName: "Masterplan Trendy.pdf" },
        { label: "Pet Place", category: "pet", page: 1, sourceName: "Masterplan Trendy.pdf" },
      ],
      parkingAndMobility: [],
      commercialAreas: [{ label: "Mall", page: 1, sourceName: "Masterplan Trendy.pdf" }],
      sectorsOrPhases: [],
      unidentifiedNotes: [],
    };

    const merged = mergeMasterplanIntoDossier(withBook, mpAnalysis, {
      id: "mp-1",
      name: "Masterplan Trendy.pdf",
      docType: "masterplan",
      contentHash: "hash-mp",
      processedAt: "2026-12-03T12:00:00Z",
      pageCount: 1,
      ocrUsed: true,
      extractedItemCount: 6,
    });

    const crossRef = crossReferenceDossierSources(merged);
    const byLabel = new Map(crossRef.map((item) => [item.label, item]));

    expect(byLabel.get("Piscina")).toMatchObject({
      inBook: true,
      inMasterplan: true,
      status: "ambos",
      sources: ["Book Trendy.pdf", "Masterplan Trendy.pdf"],
    });
    // Praça (book) + Espaço Convivência / Praça (masterplan) correspondem semanticamente
    expect(byLabel.get("Praça")).toMatchObject({
      inBook: true,
      inMasterplan: true,
      status: "ambos",
    });

    expect(byLabel.get("Coworking")).toMatchObject({
      inBook: true,
      inMasterplan: false,
      status: "apenas_book",
    });
    expect(byLabel.get("Fechadura biométrica")).toMatchObject({
      inBook: true,
      inMasterplan: false,
      status: "apenas_book",
    });

    // Pet Place foi inserido em amenities pelo mergeMasterplanIntoDossier, mas veio apenas do masterplan
    expect(byLabel.get("Pet Place")).toMatchObject({
      inBook: false,
      inMasterplan: true,
      status: "apenas_masterplan",
      sources: ["Masterplan Trendy.pdf"],
    });
    expect(byLabel.get("Portaria")).toMatchObject({
      inBook: false,
      inMasterplan: true,
      status: "apenas_masterplan",
    });
    expect(byLabel.get("Acesso de Veículos")).toMatchObject({
      inBook: false,
      inMasterplan: true,
      status: "apenas_masterplan",
    });
    expect(byLabel.get("Mall")).toMatchObject({
      inBook: false,
      inMasterplan: true,
      status: "apenas_masterplan",
    });
  });
});

describe("masterplan - analyzeDossierGaps", () => {
  it("classifies missing fields as ausencia_documental before processing and falha_extracao after book/masterplan processing", () => {
    const units = [makeUnit()];
    const freshDossier = createEmptyDossier("Trendy Cachambi", units);
    const availableMaterials = [
      makeMaterial({ id: "mat-book", name: "Book Trendy.pdf", category: "books" }),
      makeMaterial({ id: "mat-mp", name: "Masterplan Trendy.pdf", category: "masterplans" }),
    ];

    const gapsBefore = analyzeDossierGaps(freshDossier, units, availableMaterials, []);
    const byKeyBefore = new Map(gapsBefore.map((g) => [g.fieldKey, g]));

    expect(byKeyBefore.get("documento_book")).toMatchObject({
      reason: "ausencia_documental",
      suggestedSource: "Book Trendy.pdf",
    });
    expect(byKeyBefore.get("documento_masterplan")).toMatchObject({
      reason: "ausencia_documental",
      suggestedSource: "Masterplan Trendy.pdf",
    });
    expect(byKeyBefore.get("elevators")?.reason).toBe("ausencia_documental");
    expect(byKeyBefore.get("address")?.reason).toBe("ausencia_documental");

    // Agora simula Book processado (mas elevadores e terreno permaneceram pendentes) + divergência + tipologia não casada + tabela vencida
    const processedDossier = {
      ...freshDossier,
      processedMaterialIds: ["mat-book"],
      processedDocsMeta: [
        {
          id: "mat-book",
          name: "Book Trendy.pdf",
          docType: "book" as const,
          contentHash: "h1",
          processedAt: "2026-12-03T12:00:00Z",
          pageCount: 12,
          ocrUsed: false,
          extractedItemCount: 5,
        },
      ],
      totalUnits: {
        value: "384 unidades",
        sourceKind: "book_pdf" as const,
        sourceName: "Book Trendy.pdf",
        confidence: "media" as const,
        status: "divergent" as const,
        alternatives: [
          { value: "400 unidades", sourceKind: "commercial_table" as const, sourceName: "Tabela 11-26" },
        ],
      },
    };

    const unitsWithUnmatched = [
      ...units,
      makeUnit({
        id: "u-3q",
        typology: "3Q Suíte c/ vaga",
        bedrooms: 3,
        parking: true,
        areaM2: 65,
      }),
    ];
    const expiredDoc = makeImportedDoc({
      id: "doc-old",
      name: "10-25 - CACHAMBI - TRENDY CACHAMBI.pdf",
      validUntil: "2025-10-31",
    });

    const gapsAfter = analyzeDossierGaps(processedDossier, unitsWithUnmatched, availableMaterials, [expiredDoc]);
    const byKeyAfter = new Map(gapsAfter.map((g) => [g.fieldKey, g]));

    // Book já processado -> não acusa falta do book, e campos pendentes viram falha_extracao
    expect(byKeyAfter.has("documento_book")).toBe(false);
    expect(byKeyAfter.get("documento_masterplan")?.reason).toBe("ausencia_documental");
    expect(byKeyAfter.get("elevators")).toMatchObject({
      reason: "falha_extracao",
      analyzedDocs: ["Book Trendy.pdf"],
    });
    expect(byKeyAfter.get("totalUnits")?.reason).toBe("divergencia");
    expect(byKeyAfter.get("typology:3q suite c vaga")).toMatchObject({
      reason: "falha_extracao",
    });
    // 2Q s/ vaga já estava casada em dossier.typologies -> sem lacuna
    expect(byKeyAfter.has("typology:2q s vaga")).toBe(false);
    expect(byKeyAfter.get("tabela_vencida:doc-old")?.reason).toBe("desatualizado");
  });
});
