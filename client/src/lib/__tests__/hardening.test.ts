import { describe, expect, it } from "vitest";
import { calculateAll } from "../calculator";
import { simulateInccSensitivity, simulatePriceVsSacComparison } from "../insights";
import { projectClientPriceProfile } from "../clientPriceProfile";
import { parseGpmText } from "../gpm";

const makeBaseInput = (overrides: Partial<Parameters<typeof calculateAll>[0]> = {}): Parameters<typeof calculateAll>[0] => ({
  priceCents: 300_000_00,
  incomeCents: 10_000_00,
  financingAmountCents: 240_000_00,
  firstPriceInstallmentCents: 2_100_00,
  actDate: { year: 2026, month: 11 },
  deliveryDate: { year: 2029, month: 6 },
  monthlyCount: 30,
  annualPayments: [
    { id: "a1", year: 2027, month: 12, amountCents: null },
    { id: "a2", year: 2028, month: 12, amountCents: null },
  ],
  annualFactor: 3.5,
  robustActCents: 15_000_00,
  availableActCents: 20_000_00,
  directPrePercent: 55,
  includeDirect: true,
  actualShortFlowConfirmed: false,
  ...overrides,
});

describe("Hardening — invariantes financeiros e casos de borda", () => {
  it("mantém invariantes de centavos e ausência de NaN/Infinity em combinações variadas", () => {
    const prices = [100_000_00, 245_000_00, 389_900_55, 850_000_00];
    const monthlyCounts = [0, 1, 12, 36];

    for (const priceCents of prices) {
      for (const monthlyCount of monthlyCounts) {
        const res = calculateAll(
          makeBaseInput({
            priceCents,
            financingAmountCents: Math.floor(priceCents * 0.72),
            robustActCents: Math.floor(priceCents * 0.05),
            monthlyCount,
          }),
        );
        expect(res.equityTargetCents).not.toBeNull();
        expect(res.financingUsedCents).not.toBeNull();
        expect((res.equityTargetCents ?? 0) + (res.financingUsedCents ?? 0)).toBe(priceCents);
        expect((res.directPreCents ?? 0) + (res.directPostCents ?? 0)).toBe(priceCents);
        if (res.robust?.isBalanced) {
          expect(res.robust.scheduledTotalCents).toBe(res.equityTargetCents);
          expect(res.robust.regularMonthlyCents ?? 0).toBeGreaterThanOrEqual(0);
          expect(res.robust.finalMonthlyCents ?? 0).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("normaliza directPostPercent entre 0 e 100 mesmo com directPrePercent fora da faixa", () => {
    const neg = calculateAll(makeBaseInput({ priceCents: 300_000_00, directPrePercent: -15 }));
    expect(neg.directPostPercent).toBe(100);
    expect(neg.directVisible).toBe(false);

    const over = calculateAll(makeBaseInput({ priceCents: 300_000_00, directPrePercent: 125 }));
    expect(over.directPostPercent).toBe(100);
    expect(over.directVisible).toBe(false);
  });

  it("calculateAll lida com 100% financiado (equityTargetCents = 0) e monthlyCount = 0 sem NaN", () => {
    const res = calculateAll(
      makeBaseInput({
        priceCents: 200_000_00,
        financingAmountCents: 200_000_00,
        financingManualOverride: true,
        robustActCents: 0,
        monthlyCount: 0,
        annualPayments: [],
      }),
    );
    expect(res.equityTargetCents).toBe(0);
    expect(res.robust?.isBalanced).toBe(true);
    expect(res.robust?.scheduledTotalCents).toBe(0);
    expect(res.robust?.regularMonthlyCents).toBeNull();
    expect(res.robust?.finalMonthlyCents).toBeNull();
  });

  it("simulatePriceVsSacComparison lida com juros 0%, prazo 1 mês e principal de 1 centavo", () => {
    const zeroRate = simulatePriceVsSacComparison(100_000_00, 12, 0);
    expect(zeroRate).not.toBeNull();
    expect(Number.isFinite(zeroRate!.price.firstInstallmentCents)).toBe(true);
    expect(zeroRate!.price.totalInterestCents).toBe(0);

    const oneCent = simulatePriceVsSacComparison(1, 1, 8.5);
    expect(oneCent).not.toBeNull();
    expect(oneCent!.price.firstInstallmentCents).toBeGreaterThanOrEqual(1);
    expect(oneCent!.sac.firstInstallmentCents).toBeGreaterThanOrEqual(1);
  });

  it("simulateInccSensitivity lida com taxa 0% e apenas anuais (0 mensais)", () => {
    const calc = calculateAll(
      makeBaseInput({
        priceCents: 100_000_00,
        financingAmountCents: 80_000_00,
        robustActCents: 5_000_00,
        monthlyCount: 0,
        annualPayments: [
          { id: "a1", year: 2027, month: 12, amountCents: 7_500_00 },
          { id: "a2", year: 2028, month: 12, amountCents: 7_500_00 },
        ],
      }),
    );
    const res = simulateInccSensitivity(calc.robust, 0);
    expect(res).not.toBeNull();
    expect(res!.nominalPreTotalCents).toBe(20_000_00);
    expect(res!.projectedPreTotalCents).toBe(20_000_00);
    expect(res!.estimatedDeltaCents).toBe(0);
  });

  it("projectClientPriceProfile respeita teto de 80% e evita divisão por zero", () => {
    const noRef = projectClientPriceProfile(
      {
        priceReferenceCents: 0,
        financingAmountCents: 100_000_00,
        firstPriceInstallmentCents: 1_000_00,
        financingTermMonths: 360,
        updatedAt: "2026-12-03T00:00:00.000Z",
      },
      300_000_00,
    );
    expect(noRef.canProjectAmounts).toBe(false);

    const projected = projectClientPriceProfile(
      {
        priceReferenceCents: 200_000_00,
        financingAmountCents: 190_000_00,
        firstPriceInstallmentCents: 1_500_00,
        financingTermMonths: 360,
        updatedAt: "2026-12-03T00:00:00.000Z",
      },
      400_000_00,
    );
    expect(projected.canProjectAmounts).toBe(true);
    expect(projected.financingAmountCents ?? 0).toBeLessThanOrEqual(320_000_00);
  });

  it("parseGpmText ignora 0800 SAC e extrai valor e prazo válidos", () => {
    const parsed = parseGpmText(
      "Atendimento SAC 0800 123 4567\nValor do Imóvel: R$ 280.000,00\nFinanciamento: R$ 210.000,00\nPrazo: 360 meses",
    );
    expect(parsed.propertyPriceCents).toBe(280_000_00);
    expect(parsed.financingAmountCents).toBe(210_000_00);
    expect(parsed.termMonths).toBe(360);
    expect(parsed.financingSystem).toBeNull();
  });
});
