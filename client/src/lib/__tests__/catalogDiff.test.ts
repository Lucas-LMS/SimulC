import { describe, expect, it } from "vitest";
import type { PortfolioUnit } from "../../data/portfolio";
import type { ImportedDocument } from "../models";
import {
  applyBatchCandidates,
  detectTableMetadata,
  evaluateCandidateDiff,
  summarizeDocumentDiff,
} from "../catalogDiff";

const unit = (overrides: Partial<PortfolioUnit> = {}): PortfolioUnit => ({
  id: "u-1",
  project: "Nova Olaria 1 e 2",
  neighborhood: "Olaria",
  region: "Zona Norte",
  typology: "2Q s/ vaga Meio",
  bedrooms: 2,
  parking: false,
  areaM2: 38,
  priceCents: 23190000,
  deliveryMonth: 2,
  deliveryYear: 2028,
  deliveryText: "Fevereiro/2028",
  source: "Prompt Mestre",
  sourceDate: "2026-11-16",
  active: true,
  ...overrides,
});

describe("catalogDiff", () => {
  it("detects table validity window and table type from PDF text", () => {
    const sample = `
      Saudosa Praça Onze
      Tabela: Tabela Financiada Repasse Imediato - Saudosa Praça Onze - Novembro 2026*
      Validade da tabela: 04/11/2026 a 02/12/2026
    `;
    const meta = detectTableMetadata(sample);
    expect(meta.tableDate).toBe("2026-11-04");
    expect(meta.validUntil).toBe("2026-12-02");
    expect(meta.tableType).toContain("Tabela Financiada Repasse Imediato");
  });

  it("classifies new, price_changed, delivery_changed, unchanged and historical candidates", () => {
    const portfolio = [unit()];

    const priceUp = evaluateCandidateDiff(
      {
        label: "2Q Meio 240.000",
        project: "Nova Olaria 1 e 2",
        typology: "2Q s/ vaga Meio",
        priceCents: 24000000,
        deliveryText: "Fevereiro/2028",
        deliveryMonth: 2,
        deliveryYear: 2028,
        confirmed: true,
      },
      0,
      portfolio,
      "2026-12-01",
    );
    expect(priceUp.kind).toBe("price_changed");
    expect(priceUp.priceDeltaCents).toBe(810000);
    expect(priceUp.batchMode).toBe("supersede");
    expect(priceUp.canApplyInBatch).toBe(true);

    const sameDate = evaluateCandidateDiff(
      {
        label: "2Q Meio 240.000",
        project: "Nova Olaria 1 e 2",
        typology: "2Q s/ vaga Meio",
        priceCents: 24000000,
        deliveryText: "",
        confirmed: true,
      },
      1,
      portfolio,
      "2026-11-16",
    );
    expect(sameDate.kind).toBe("historical");
    expect(sameDate.canApplyInBatch).toBe(false);

    const brandNew = evaluateCandidateDiff(
      {
        label: "Saudosa 1Q 292.336,71",
        project: "Saudosa Praça Onze",
        typology: "1Q s/ vaga",
        priceCents: 29233671,
        deliveryText: "Nov/2029",
        confirmed: true,
      },
      2,
      portfolio,
      "2026-12-01",
    );
    expect(brandNew.kind).toBe("new");
    expect(brandNew.batchMode).toBe("new");
    expect(brandNew.canApplyInBatch).toBe(true);

    const summary = summarizeDocumentDiff([priceUp, sameDate, brandNew]);
    expect(summary).toMatchObject({
      total: 3,
      newCount: 1,
      changedCount: 1,
      historicalCount: 1,
      readyForBatchCount: 2,
    });
  });

  it("applies confirmed batch candidates atomically and preserves previous versions as inactive", () => {
    const portfolio = [unit()];
    const doc: ImportedDocument = {
      id: "doc-1",
      name: "12-26 - OLARIA - NOVA OLARIA.pdf",
      mimeType: "application/pdf",
      sizeBytes: 50_000,
      importedAt: "2026-12-01T12:00:00Z",
      tableDate: "2026-12-01",
      tableType: "Tabela Financiada Repasse Imediato",
      validUntil: "2026-12-31",
      source: "12-26 - OLARIA - NOVA OLARIA.pdf",
      rawText: "",
      note: "",
      status: "draft",
      candidatePrices: [
        {
          label: "2Q Meio R$ 239.900,00",
          project: "Nova Olaria 1 e 2",
          typology: "2Q s/ vaga Meio",
          priceCents: 23990000,
          deliveryText: "Março/2028",
          deliveryMonth: 3,
          deliveryYear: 2028,
          confirmed: true,
        },
        {
          label: "Saudosa 1Q R$ 292.336,71",
          project: "Saudosa Praça Onze",
          typology: "1Q s/ vaga",
          priceCents: 29233671,
          deliveryText: "Novembro/2029",
          deliveryMonth: 11,
          deliveryYear: 2029,
          confirmed: true,
        },
      ],
    };

    const result = applyBatchCandidates(portfolio, doc, {});
    expect(result.createdCount).toBe(1);
    expect(result.supersededCount).toBe(1);
    expect(result.nextPortfolio).toHaveLength(3);

    const oldUnit = result.nextPortfolio.find((item) => item.id === "u-1");
    expect(oldUnit?.active).toBe(false);
    expect(oldUnit?.replacedById).toBeTruthy();

    const updatedUnit = result.nextPortfolio.find((item) => item.id === oldUnit?.replacedById);
    expect(updatedUnit?.priceCents).toBe(23990000);
    expect(updatedUnit?.validUntil).toBe("2026-12-31");
    expect(updatedUnit?.tableType).toBe("Tabela Financiada Repasse Imediato");
    expect(result.nextCandidates.every((c) => Boolean(c.addedUnitId))).toBe(true);
  });
});
