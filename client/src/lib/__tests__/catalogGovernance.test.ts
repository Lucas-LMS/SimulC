import { describe, expect, it } from "vitest";
import type { PortfolioUnit } from "../../data/portfolio";
import {
  evaluateUnitGovernance,
  formatAppraisalSummary,
  summarizeCatalogGovernance,
} from "../catalogGovernance";
import { calculateSimulationEntry } from "../calculator";
import { makeNewSimulation } from "../simulations";

const baseUnit = (overrides: Partial<PortfolioUnit> = {}): PortfolioUnit => ({
  id: "u-1",
  project: "Saudosa Praça Onze",
  neighborhood: "Centro",
  region: "Porto/Centro",
  typology: "1Q s/ vaga",
  bedrooms: 1,
  parking: false,
  areaM2: 31.4,
  priceCents: 29233671,
  deliveryMonth: 11,
  deliveryYear: 2029,
  deliveryText: "Novembro/2029",
  source: "Tabela 11-26",
  sourceDate: "2026-11-04",
  ...overrides,
});

describe("catalogGovernance", () => {
  it("classifies valid, expiring, expired and unverified tables", () => {
    const ref = "2026-12-01";
    expect(evaluateUnitGovernance(baseUnit(), ref).validity).toBe("unverified");
    expect(evaluateUnitGovernance(baseUnit({ validUntil: "2026-12-10" }), ref).validity).toBe("valid");
    expect(evaluateUnitGovernance(baseUnit({ validUntil: "2026-12-02" }), ref)).toMatchObject({
      validity: "expiring",
      validityLabel: "Vence amanhã",
      daysRemaining: 1,
      needsAttention: true,
    });
    expect(evaluateUnitGovernance(baseUnit({ validUntil: "2026-12-01" }), ref)).toMatchObject({
      validity: "expiring",
      validityLabel: "Vence hoje",
      daysRemaining: 0,
    });
    expect(evaluateUnitGovernance(baseUnit({ validUntil: "2026-11-30" }), ref)).toMatchObject({
      validity: "expired",
      validityTone: "danger",
      daysRemaining: -1,
      needsAttention: true,
    });
  });

  it("detects delivery confirmation status and computes months until delivery", () => {
    const ref = "2026-12-01";
    const confirmed = evaluateUnitGovernance(baseUnit({ deliveryMonth: 12, deliveryYear: 2027 }), ref);
    expect(confirmed.isDelivered).toBe(false);
    expect(confirmed.deliveryNeedsConfirmation).toBe(false);
    expect(confirmed.monthsUntilDelivery).toBe(12);

    const preliminary = evaluateUnitGovernance(
      baseUnit({ deliveryMonth: undefined, deliveryYear: 2029, deliveryText: "Entrega 2029" }),
      ref,
    );
    expect(preliminary.deliveryNeedsConfirmation).toBe(true);
    expect(preliminary.monthsUntilDelivery).toBeNull();

    const delivered = evaluateUnitGovernance(
      baseUnit({ deliveryMonth: undefined, deliveryYear: undefined, deliveryText: "Pronto para morar" }),
      ref,
    );
    expect(delivered.isDelivered).toBe(true);
    expect(delivered.deliveryNeedsConfirmation).toBe(false);
  });

  it("formats optional MCMV/SBPE appraisal reference entries", () => {
    const report = evaluateUnitGovernance(
      baseUnit({
        appraisalCents: { mcmv: 27500000, mcmv3: 36750000, sbpe: 36750000 },
      }),
      "2026-12-01",
    );
    expect(report.appraisalEntries).toHaveLength(3);
    const summary = formatAppraisalSummary(report);
    expect(summary).toContain("MCMV:");
    expect(summary).toContain("MCMV 3:");
    expect(summary).toContain("SBPE:");
  });

  it("summarizes active catalog units and ignores inactive ones", () => {
    const summary = summarizeCatalogGovernance(
      [
        baseUnit({ id: "a", validUntil: "2026-12-20" }),
        baseUnit({ id: "b", validUntil: "2026-11-25" }),
        baseUnit({ id: "c", validUntil: "2026-12-02" }),
        baseUnit({ id: "d", deliveryMonth: undefined, deliveryText: "Entrega 2029" }),
        baseUnit({ id: "inactive", active: false, validUntil: "2026-01-01" }),
      ],
      "2026-12-01",
    );
    expect(summary).toEqual({
      activeCount: 4,
      validCount: 1,
      expiringCount: 1,
      expiredCount: 1,
      unverifiedCount: 1,
      deliveryPendingCount: 1,
      attentionCount: 3,
    });
  });

  it("aligns readyText in calculateSimulationEntry when deliveryDateSource overrides ready text", () => {
    const unit = baseUnit({
      deliveryMonth: 12,
      deliveryYear: 2028,
      deliveryDateSource: "manual",
      deliveryText: "Pronto para morar",
    });
    const sim = {
      ...makeNewSimulation("", unit.id),
      actDate: { year: 2026, month: 12 },
      financingAmountCents: 20000000,
    };
    const entry = calculateSimulationEntry(sim, null, unit);
    expect(entry.monthlyCount).toBe(23);
    expect(entry.calculation.robust?.monthlyCount).toBe(23);
    expect(entry.calculation.robust?.isBalanced).toBe(true);
  });
});
