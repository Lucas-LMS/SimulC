import { afterEach, describe, expect, it, vi } from "vitest";
import { initialPortfolio, type PortfolioUnit } from "../../data/portfolio";
import type { ImportedDocument } from "../models";
import {
  applyDossierToPortfolioUnits,
  createEmptyDossier,
  enrichDossierWithPublicOsm,
  extractDossierFactsFromPages,
  extractPdfPagesText,
  findRelatedDocuments,
  makePendingField,
  mergeDossierExtraction,
} from "../dossier";

vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: "/mock-pdf-worker.mjs",
}));

vi.mock("pdfjs-dist", () => {
  const pagesData: Record<number, Array<{ str: string; transform: number[] }>> = {
    1: [
      { str: "Book Oficial", transform: [1, 0, 0, 1, 10, 200] },
      { str: "Rua das Flores, 100", transform: [1, 0, 0, 1, 10, 180] },
    ],
    2: [
      { str: "2 torres", transform: [1, 0, 0, 1, 10, 200] },
      { str: "200 unidades", transform: [1, 0, 0, 1, 10, 180] },
    ],
    3: [
      { str: "Página extra ignorada pelo maxPages", transform: [1, 0, 0, 1, 10, 200] },
    ],
  };

  return {
    GlobalWorkerOptions: { workerSrc: "" },
    getDocument: vi.fn(() => ({
      promise: Promise.resolve({
        numPages: 3,
        getPage: vi.fn(async (pageNo: number) => ({
          getTextContent: vi.fn(async () => ({ items: pagesData[pageNo] ?? [] })),
          cleanup: vi.fn(),
        })),
        destroy: vi.fn(async () => undefined),
      }),
    })),
  };
});

const makeDoc = (overrides: Partial<ImportedDocument>): ImportedDocument => ({
  id: "doc-1",
  name: "documento.pdf",
  mimeType: "application/pdf",
  sizeBytes: 120_000,
  importedAt: "2026-12-01T10:00:00Z",
  tableDate: "2026-12-01",
  source: "documento.pdf",
  rawText: "",
  note: "",
  status: "reviewed",
  candidatePrices: [],
  ...overrides,
});

const makeUnit = (overrides: Partial<PortfolioUnit> = {}): PortfolioUnit => ({
  id: "u-test",
  project: "Empreendimento Teste",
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("dossier - createEmptyDossier & makePendingField", () => {
  it("creates pending field trace with null value", () => {
    expect(makePendingField()).toEqual({
      value: null,
      sourceKind: "pending",
      sourceName: "Pendente",
      confidence: "baixa",
      status: "pending",
    });
    expect(makePendingField("Aguardando Book").sourceName).toBe("Aguardando Book");
  });

  it("pre-populates neighborhood, region, deliveryForecast and typologies from catalog units", () => {
    const dossier = createEmptyDossier("Trendy Cachambi", initialPortfolio);

    expect(dossier.projectKey).toBe("trendy cachambi");
    expect(dossier.projectName).toBe("Trendy Cachambi");
    expect(dossier.neighborhood).toMatchObject({
      value: "Cachambi",
      sourceKind: "catalog",
      confidence: "media",
      status: "confirmed",
    });
    expect(dossier.region).toMatchObject({
      value: "Zona Norte",
      sourceKind: "catalog",
      confidence: "media",
      status: "confirmed",
    });
    expect(dossier.deliveryForecast).toMatchObject({
      value: "Entrega: 2027",
      sourceKind: "catalog",
      confidence: "media",
      status: "extracted",
    });
    expect(dossier.address).toMatchObject({ value: null, status: "pending", sourceKind: "pending" });
    expect(dossier.totalUnits).toMatchObject({ value: null, status: "pending" });
    expect(dossier.blocksAndFloors).toMatchObject({ value: null, status: "pending" });
    expect(dossier.elevators).toMatchObject({ value: null, status: "pending" });
    expect(dossier.commercialStores).toMatchObject({ value: null, status: "pending" });
    expect(dossier.landArea).toMatchObject({ value: null, status: "pending" });
    expect(dossier.typologies).toHaveLength(3);
    expect(dossier.typologies[0].sourceKind).toBe("catalog");
    expect(dossier.typologies[0].priceFromCents).toBe(31500000);
  });

  it("treats 'Não informado' as pending neighborhood, generic 'Zona Oeste' as extracted, and excludes Vaga avulsa", () => {
    const bispo = createEmptyDossier("Residencial Quinta do Bispo", initialPortfolio);
    expect(bispo.neighborhood).toMatchObject({ value: null, status: "pending" });

    const pontal = createEmptyDossier("Orla Recreio - Condomínio Praia do Pontal", initialPortfolio);
    expect(pontal.neighborhood).toMatchObject({ value: "Zona Oeste", status: "extracted" });
    expect(pontal.region).toMatchObject({ value: "Zona Oeste", status: "confirmed" });
    expect(pontal.deliveryForecast).toMatchObject({ value: "Pronto para morar", status: "confirmed" });
    expect(pontal.typologies.map((t) => t.label)).toEqual(["Combo 2Q c/ vaga"]);
  });

  it("flags divergent deliveryForecast when active units of the same project disagree", () => {
    const units = [
      makeUnit({ id: "a", deliveryMonth: 6, deliveryYear: 2028, deliveryText: "Junho/2028" }),
      makeUnit({ id: "b", typology: "3Q c/ vaga", deliveryMonth: 12, deliveryYear: 2028, deliveryText: "Dezembro/2028" }),
    ];
    const dossier = createEmptyDossier("Empreendimento Teste", units);
    expect(dossier.deliveryForecast.status).toBe("divergent");
    expect(dossier.deliveryForecast.value).toBe("Junho/2028");
    expect(dossier.deliveryForecast.alternatives?.map((a) => a.value)).toEqual(["Dezembro/2028"]);
  });
});

describe("dossier - extractDossierFactsFromPages", () => {
  it("extracts technical specs, typologies, amenities and differentials with exact page numbers", () => {
    const pages = [
      {
        page: 1,
        text: [
          "Book Oficial - Trendy Cachambi",
          "Endereço: Rua Ferreira de Andrade, 480 - Cachambi, Rio de Janeiro - RJ, CEP 20780-200",
          "A 2 quadras da estação e próximo à Praça da República, 220",
        ].join("\n"),
      },
      {
        page: 2,
        text: [
          "Ficha Técnica",
          "Área do terreno: 6.450,50 m²",
          "2 torres, térreo + 16 pavimentos",
          "8 unidades por andar",
          "Total de 384 unidades residenciais",
          "3 elevadores por torre",
          "6 lojas comerciais no térreo",
          "Previsão de entrega: Dezembro/2027",
        ].join("\n"),
      },
      {
        page: 3,
        text: [
          "Plantas e Tipologias",
          "Plantas: Studio (28 m²), 1 Quarto (33 m² s/ vaga) e 2 Quartos (38 m² sem vaga)",
          "2 Quartos · 47 m² · 1 vaga",
          "Garden 2 Quartos · 54 m² · 1 vaga",
          "Cobertura Duplex · 92 m² · 2 vagas",
          "Apartamentos de 2 quartos s/ varanda no bloco B",
        ].join("\n"),
      },
      {
        page: 4,
        text: [
          "Lazer Completo e Diferenciais",
          "Piscina, Churrasqueira, Salão de Festas, Espaço Fitness, Coworking, Pet Place, Playground",
          "Brinquedoteca, Bicicletário, Quadra poliesportiva, Rooftop, Lavanderia, Minimercado",
          "Sauna, Solarium, Praça de convivência, Portaria 24h, Espaço Gourmet, Sala de Jogos",
          "Fechadura biométrica, Previsão para ar-condicionado, Varanda gourmet, Piso laminado",
          "Tomada USB, Medição individualizada, Energia solar nas áreas comuns, Reaproveitamento de água de chuva",
        ].join("\n"),
      },
    ];

    const result = extractDossierFactsFromPages(pages, "Book Trendy Cachambi.pdf", "book_pdf", "2026-11-20");

    expect(result.address).toMatchObject({
      value: "Rua Ferreira de Andrade, 480 - Cachambi, Rio de Janeiro - RJ, CEP 20780-200",
      page: 1,
      sourceName: "Book Trendy Cachambi.pdf",
      sourceKind: "book_pdf",
      referenceDate: "2026-11-20",
      status: "extracted",
    });
    expect(result.landArea).toMatchObject({ value: "6.450,50 m²", page: 2 });
    expect(result.blocksAndFloors).toMatchObject({ value: "2 torres, térreo + 16 pavimentos", page: 2 });
    expect(result.totalUnits).toMatchObject({ value: "384 unidades residenciais", page: 2 });
    expect(result.elevators).toMatchObject({ value: "3 elevadores por torre", page: 2 });
    expect(result.commercialStores).toMatchObject({ value: "6 lojas comerciais", page: 2 });
    expect(result.deliveryForecast).toMatchObject({ value: "Dezembro/2027", page: 2 });

    expect(result.typologies).toEqual([
      { label: "Studio", areaM2: "28 m²", sourceName: "Book Trendy Cachambi.pdf", sourceKind: "book_pdf", page: 3 },
      {
        label: "1 Quarto",
        areaM2: "33 m²",
        bedrooms: "1",
        parking: "Sem vaga",
        sourceName: "Book Trendy Cachambi.pdf",
        sourceKind: "book_pdf",
        page: 3,
      },
      {
        label: "2 Quartos",
        areaM2: "38 m²",
        bedrooms: "2",
        parking: "Sem vaga",
        sourceName: "Book Trendy Cachambi.pdf",
        sourceKind: "book_pdf",
        page: 3,
      },
      {
        label: "2 Quartos",
        areaM2: "47 m²",
        bedrooms: "2",
        parking: "1 vaga",
        sourceName: "Book Trendy Cachambi.pdf",
        sourceKind: "book_pdf",
        page: 3,
      },
      {
        label: "Garden 2 Quartos",
        areaM2: "54 m²",
        bedrooms: "2",
        parking: "1 vaga",
        sourceName: "Book Trendy Cachambi.pdf",
        sourceKind: "book_pdf",
        page: 3,
      },
      {
        label: "Cobertura Duplex",
        areaM2: "92 m²",
        parking: "2 vagas",
        sourceName: "Book Trendy Cachambi.pdf",
        sourceKind: "book_pdf",
        page: 3,
      },
    ]);

    // Praça e Quadra devem vir da página 4 (lazer real), não das menções de endereço/distância na página 1
    const praca = result.amenities.find((a) => a.label === "Praça");
    const quadra = result.amenities.find((a) => a.label === "Quadra");
    expect(praca?.page).toBe(4);
    expect(quadra?.page).toBe(4);
    expect(result.amenities).toHaveLength(19);

    // Varanda deve vir da página 4 ("Varanda gourmet"), não da página 3 ("s/ varanda")
    const varanda = result.differentials.find((d) => d.label === "Varanda");
    expect(varanda?.page).toBe(4);
    expect(result.differentials).toHaveLength(8);
  });

  it("supports 'térreo + N pavimentos' without tower count and 's/ varanda' exclusion", () => {
    const result = extractDossierFactsFromPages(
      [
        {
          page: 5,
          text: [
            "Av. Ayrton Senna, 3000 - Barra Olímpica",
            "Térreo + 18 pavimentos",
            "Total de unidades: 240",
            "2Q c/ vaga s/ varanda · 45 m²",
          ].join("\n"),
        },
      ],
      "Ficha Técnica.pdf",
      "book_pdf",
    );

    expect(result.address?.value).toBe("Av. Ayrton Senna, 3000 - Barra Olímpica");
    expect(result.blocksAndFloors?.value).toBe("Térreo + 18 pavimentos");
    expect(result.totalUnits?.value).toBe("240 unidades");
    expect(result.differentials.some((d) => d.label === "Varanda")).toBe(false);
  });
});

describe("dossier - mergeDossierExtraction", () => {
  it("fills pending fields, preserves confirmed fields, flags divergent fields with deduplicated alternatives, and deduplicates lists", () => {
    const base = createEmptyDossier("Trendy Cachambi", initialPortfolio);
    // Simula confirmação humana de endereço antes da nova extração
    const withConfirmedAddress = {
      ...base,
      address: {
        value: "Rua Ferreira de Andrade, 480 - Cachambi",
        sourceKind: "manual_estimate" as const,
        sourceName: "Confirmação do corretor",
        confidence: "alta" as const,
        status: "confirmed" as const,
      },
    };

    const firstPdf = extractDossierFactsFromPages(
      [
        {
          page: 1,
          text: [
            "Endereço: Rua Ferreira de Andrade, 999 - Cachambi",
            "Total de 384 unidades",
            "Previsão de entrega: Dezembro/2027",
            "2 Quartos · 38 m² · sem vaga",
            "Piscina, Academia",
            "Varanda, Tomada USB",
          ].join("\n"),
        },
      ],
      "Book Trendy Cachambi.pdf",
      "book_pdf",
      "2026-11-18",
    );

    const afterFirst = mergeDossierExtraction(withConfirmedAddress, firstPdf, { materialId: "mat-1" });

    // Campo confirmado JAMAIS é sobrescrito ou marcado divergente
    expect(afterFirst.address.status).toBe("confirmed");
    expect(afterFirst.address.value).toBe("Rua Ferreira de Andrade, 480 - Cachambi");

    // Campo pendente é preenchido como extracted
    expect(afterFirst.totalUnits).toMatchObject({
      value: "384 unidades",
      status: "extracted",
      sourceName: "Book Trendy Cachambi.pdf",
      page: 1,
    });

    // deliveryForecast tinha "Entrega: 2027" (extracted) e recebeu "Dezembro/2027" -> divergent
    expect(afterFirst.deliveryForecast.status).toBe("divergent");
    expect(afterFirst.deliveryForecast.value).toBe("Entrega: 2027");
    expect(afterFirst.deliveryForecast.alternatives).toEqual([
      {
        value: "Dezembro/2027",
        sourceKind: "book_pdf",
        sourceName: "Book Trendy Cachambi.pdf",
        page: 1,
        referenceDate: "2026-11-18",
      },
    ]);

    // Tipologia "2 Quartos · 38 m² · sem vaga" não deve duplicar "2Q s/ vaga · 38 m²" do catálogo
    expect(afterFirst.typologies).toHaveLength(3);
    expect(afterFirst.processedMaterialIds).toEqual(["mat-1"]);

    // Segunda extração com valor divergente em totalUnits e repetição de alternativa existente
    const secondTable = extractDossierFactsFromPages(
      [
        {
          page: 2,
          text: [
            "400 unidades",
            "Previsão de entrega: Dezembro/2027",
            "2 Quartos · 41 m² · 1 vaga",
            "Piscina, Coworking",
            "Tomada USB, Piso laminado",
          ].join("\n"),
        },
      ],
      "Tabela 12-26.pdf",
      "commercial_table",
      "2026-12-01",
    );

    const afterSecond = mergeDossierExtraction(afterFirst, secondTable, {
      documentId: "doc-2",
      materialId: "mat-1",
    });

    expect(afterSecond.totalUnits.status).toBe("divergent");
    expect(afterSecond.totalUnits.value).toBe("384 unidades");
    expect(afterSecond.totalUnits.alternatives).toHaveLength(1);
    expect(afterSecond.totalUnits.alternatives?.[0]).toMatchObject({
      value: "400 unidades",
      sourceKind: "commercial_table",
      sourceName: "Tabela 12-26.pdf",
      page: 2,
    });

    // Alternativa repetida "Dezembro/2027" não é duplicada
    expect(afterSecond.deliveryForecast.alternatives).toHaveLength(1);

    // Nova metragem 41 m² é adicionada; amenities e differentials são deduplicados
    expect(afterSecond.typologies).toHaveLength(4);
    expect(afterSecond.amenities.map((a) => a.label)).toEqual(["Piscina", "Academia / Fitness", "Coworking"]);
    expect(afterSecond.differentials.map((d) => d.label)).toEqual(["Varanda", "Tomada USB", "Piso laminado"]);
    expect(afterSecond.processedMaterialIds).toEqual(["mat-1"]);
    expect(afterSecond.processedDocumentIds).toEqual(["doc-2"]);
  });
});

describe("dossier - findRelatedDocuments", () => {
  it("matches documents accurately without mixing sibling or phase developments", () => {
    const docs: ImportedDocument[] = [
      makeDoc({ id: "cartola-1-doc", name: "11-26 - SAO CRISTOVAO - Cartola I.pdf", rawText: "Cartola I\n1 quarto 33 m²" }),
      makeDoc({ id: "cartola-2-doc", name: "11-26 - SAO CRISTOVAO - Cartola II.pdf", rawText: "Cartola II\n1 quarto 33 m²" }),
      makeDoc({ id: "raizes-doc", name: "Book Nova Norte Raízes.pdf" }),
      makeDoc({ id: "ginga-doc", name: "Tabela Nova Norte Ginga.pdf" }),
      makeDoc({ id: "colombina-doc", name: "Book Heitor dos Prazeres - Colombina.pdf" }),
      makeDoc({ id: "pierrot-doc", name: "Book Heitor dos Prazeres - Pierrot.pdf" }),
      makeDoc({ id: "style-doc", name: "Masterplan My Jacarepaguá Style.pdf" }),
      makeDoc({ id: "mood-doc", name: "Masterplan My Jacarepaguá Mood.pdf" }),
      makeDoc({
        id: "life-noise-doc",
        name: "Material institucional.pdf",
        rawText: "Qualidade de life e bem-estar para sua família\nReserva de unidade facilitada",
      }),
      makeDoc({ id: "reserva-doc", name: "Tabela Orla Recreio Condomínio Reserva.pdf" }),
      makeDoc({ id: "prainha-doc", name: "Tabela Orla Recreio Condomínio Prainha.pdf" }),
      makeDoc({ id: "olaria-mp", name: "Masterplan - Nova Olaria.pdf" }),
      makeDoc({ id: "olaria-noise", name: "Bairro Olaria.pdf", rawText: "Lançamento nova loja em Olaria" }),
      makeDoc({ id: "leopoldina-typo", name: "11-26 - RAMOS - Nova Leolpodina.pdf" }),
      makeDoc({
        id: "tagged-other",
        name: "scan_mesa.png",
        rawText: "Texto OCR",
        candidatePrices: [
          { label: "2Q s/ vaga R$ 315.000", priceCents: 31500000, deliveryText: "2027", confirmed: false, project: "Trendy Cachambi" },
        ],
      }),
      makeDoc({
        id: "tabelao-geral",
        name: "2026-11 - Campanha Novembro - TABELÃO VIRADA CURY.pdf",
        rawText: "Trendy Cachambi 38 m²\nNova Olaria 1 e 2",
      }),
    ];

    expect(findRelatedDocuments("Cartola I", docs).map((d) => d.id)).toEqual(["cartola-1-doc"]);
    expect(findRelatedDocuments("Cartola II", docs).map((d) => d.id)).toEqual(["cartola-2-doc"]);
    expect(findRelatedDocuments("Nova Norte Raízes", docs).map((d) => d.id)).toEqual(["raizes-doc"]);
    expect(findRelatedDocuments("Heitor dos Prazeres - Colombina", docs).map((d) => d.id)).toEqual(["colombina-doc"]);
    expect(findRelatedDocuments("Residencial My Jacarepaguá - Style", docs).map((d) => d.id)).toEqual(["style-doc"]);
    expect(findRelatedDocuments("Residencial My Jacarepaguá - Life", docs)).toEqual([]);
    expect(findRelatedDocuments("Orla Recreio - Condomínio Reserva", docs).map((d) => d.id)).toEqual(["reserva-doc"]);
    expect(findRelatedDocuments("Nova Olaria 1 e 2", docs).map((d) => d.id)).toEqual(["olaria-mp"]);
    expect(findRelatedDocuments("Nova Leopoldina - Ramos", docs).map((d) => d.id)).toEqual(["leopoldina-typo"]);
    expect(findRelatedDocuments("Trendy Cachambi", docs).map((d) => d.id)).toEqual(["tagged-other"]);
  });
});

describe("dossier - applyDossierToPortfolioUnits", () => {
  it("updates missing/generic neighborhood and confirmed parseable delivery without touching verified prices", () => {
    const units: PortfolioUnit[] = [
      makeUnit({
        id: "target-missing",
        project: "Residencial Quinta do Bispo",
        neighborhood: "Não informado",
        priceCents: 29900000,
        deliveryYear: 2028,
        deliveryText: "Entrega: 2028",
      }),
      makeUnit({
        id: "target-generic",
        project: "Residencial Quinta do Bispo",
        neighborhood: "Zona Norte",
        priceCents: 38990000,
        deliveryYear: 2028,
        deliveryText: "Entrega: 2028",
      }),
      makeUnit({
        id: "other-project",
        project: "Trendy Cachambi",
        neighborhood: "Cachambi",
        priceCents: 31500000,
        deliveryYear: 2027,
        deliveryText: "Entrega: 2027",
      }),
    ];

    const baseDossier = createEmptyDossier("Residencial Quinta do Bispo", units);

    // Enquanto neighborhood/delivery não estão confirmados, não altera nada
    const unconfirmedDossier = {
      ...baseDossier,
      neighborhood: {
        value: "Engenho Novo",
        sourceKind: "book_pdf" as const,
        sourceName: "Book.pdf",
        confidence: "media" as const,
        status: "extracted" as const,
      },
      deliveryForecast: {
        value: "Novembro/2028",
        sourceKind: "book_pdf" as const,
        sourceName: "Book.pdf",
        confidence: "media" as const,
        status: "divergent" as const,
      },
    };
    const unchanged = applyDossierToPortfolioUnits(unconfirmedDossier, units);
    expect(unchanged).toEqual(units);

    // Quando confirmados e parseáveis, atualiza bairro faltante/genérico e entrega, preservando preços
    const confirmedDossier = {
      ...baseDossier,
      neighborhood: {
        ...unconfirmedDossier.neighborhood,
        status: "confirmed" as const,
      },
      deliveryForecast: {
        ...unconfirmedDossier.deliveryForecast,
        status: "confirmed" as const,
      },
    };
    const updated = applyDossierToPortfolioUnits(confirmedDossier, units);

    expect(updated[0]).toMatchObject({
      id: "target-missing",
      neighborhood: "Engenho Novo",
      priceCents: 29900000,
      deliveryMonth: 11,
      deliveryYear: 2028,
      deliveryText: "Novembro/2028",
      deliveryStatus: "confirmed",
    });
    expect(updated[1]).toMatchObject({
      id: "target-generic",
      neighborhood: "Engenho Novo",
      priceCents: 38990000,
      deliveryMonth: 11,
      deliveryYear: 2028,
      deliveryText: "Novembro/2028",
    });
    // Outro empreendimento fica intacto
    expect(updated[2]).toBe(units[2]);
  });

  it("ignores unparseable confirmed deliveryForecast while still applying confirmed neighborhood", () => {
    const units = [makeUnit({ id: "u1", project: "Orla Central", neighborhood: "Não informado", deliveryText: "Maio/2029", deliveryMonth: 5, deliveryYear: 2029 })];
    const dossier = {
      ...createEmptyDossier("Orla Central", units),
      neighborhood: {
        value: "Centro",
        sourceKind: "manual_estimate" as const,
        sourceName: "Corretor",
        confidence: "alta" as const,
        status: "confirmed" as const,
      },
      deliveryForecast: {
        value: "A confirmar no lançamento",
        sourceKind: "manual_estimate" as const,
        sourceName: "Corretor",
        confidence: "baixa" as const,
        status: "confirmed" as const,
      },
    };

    const updated = applyDossierToPortfolioUnits(dossier, units);
    expect(updated[0].neighborhood).toBe("Centro");
    expect(updated[0].deliveryText).toBe("Maio/2029");
    expect(updated[0].deliveryMonth).toBe(5);
    expect(updated[0].deliveryYear).toBe(2029);
  });
});

describe("dossier - enrichDossierWithPublicOsm", () => {
  it("fetches Nominatim + Overpass POIs and road accesses with full provenance and without inventing distances", async () => {
    const base = {
      ...createEmptyDossier("Trendy Cachambi", initialPortfolio),
      address: {
        value: "Rua Ferreira de Andrade, 480 - Cachambi",
        sourceKind: "book_pdf" as const,
        sourceName: "Book.pdf",
        confidence: "media" as const,
        status: "extracted" as const,
      },
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ lat: "-22.8881", lon: "-43.2752", display_name: "Rua Ferreira de Andrade, Cachambi" }],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          elements: [
            { type: "node", id: 1, tags: { name: "Estação Méier", railway: "station" } },
            { type: "node", id: 2, tags: { name: "NorteShopping", shop: "mall" } },
            { type: "way", id: 3, tags: { name: "Parque Linear", leisure: "park" } },
            { type: "way", id: 4, tags: { name: "Av. Dom Hélder Câmara", highway: "primary" } },
          ],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const { dossier, addedCount, sourceUrl } = await enrichDossierWithPublicOsm(base);

    expect(addedCount).toBe(4);
    expect(sourceUrl).toContain("openstreetmap.org");
    expect(dossier.pointsOfInterest.map((p) => [p.name, p.category])).toEqual([
      ["Estação Méier", "transporte"],
      ["NorteShopping", "servico"],
      ["Parque Linear", "cultura"],
    ]);
    expect(dossier.accessRoutes).toHaveLength(1);
    expect(dossier.accessRoutes[0]).toMatchObject({
      name: "Av. Dom Hélder Câmara",
      category: "acesso",
      sourceName: "OpenStreetMap (consulta pública)",
      sourceUrl,
    });
    expect(dossier.externalReferences).toHaveLength(1);
    expect(dossier.externalReferences[0].sourceType).toBe("fonte_publica");
    expect(dossier.typologies).toEqual(base.typologies);
  });

  it("throws a friendly error when address and neighborhood are missing or API fails", async () => {
    const empty = createEmptyDossier("Residencial Quinta do Bispo", initialPortfolio);
    await expect(enrichDossierWithPublicOsm(empty)).rejects.toThrow(/endereço ou o bairro/i);

    const withNeighborhood = createEmptyDossier("Trendy Cachambi", initialPortfolio);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));
    await expect(enrichDossierWithPublicOsm(withNeighborhood)).rejects.toThrow(/OpenStreetMap/i);
  });
});

describe("dossier - extractPdfPagesText", () => {
  it("extracts text per page with exact 1..N page numbers and respects maxPages", async () => {
    const fakeBlob = new Blob(["%PDF-1.4"], { type: "application/pdf" });
    const pages = await extractPdfPagesText(fakeBlob, 2);

    expect(pages).toEqual([
      { page: 1, text: "Book Oficial\nRua das Flores, 100" },
      { page: 2, text: "2 torres\n200 unidades" },
    ]);
  });
});
