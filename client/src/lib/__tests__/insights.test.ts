import { describe, expect, it } from "vitest";
import { calculateAll } from "../calculator";
import {
  calculateAgeMaxTermMonths,
  calculateComfortMonthlyCents,
  calculateDocumentationEstimate,
  checkMcmvCeilingWarning,
  classifyIncomeBracket,
  evaluatePocketThermometer,
  normalizeSimulationStatus,
  simulateInccSensitivity,
  simulatePriceVsSacComparison,
  simulateScenarioSensitivity,
} from "../insights";
import type { ClientProfile } from "../models";

const sampleClient: ClientProfile = {
  id: "cli-1",
  name: "Carlos",
  phone: "21999990000",
  incomeIndividualCents: 9_000_00,
  incomeFamilyCents: 10_000_00,
  incomeComposition: "",
  oldestBuyerAge: 34,
  availableActCents: 12_000_00,
  monthlyCapacityCents: 1_800_00,
  annualCapacityCents: 5_000_00,
  desiredTermMonths: 360,
  fgtsBalanceCents: 10_000_00,
  fgtsTimeYears: 5,
  notes: "",
  updatedAt: "2026-11-18T00:00:00Z",
};

const sampleCalc = calculateAll({
  priceCents: 300_000_00,
  incomeCents: 10_000_00,
  financingAmountCents: 240_000_00,
  firstPriceInstallmentCents: 2_500_00,
  actDate: { year: 2026, month: 11 },
  deliveryDate: { year: 2029, month: 6 },
  monthlyCount: 30,
  annualPayments: [
    { id: "a1", year: 2027, month: 12, amountCents: null },
    { id: "a2", year: 2028, month: 12, amountCents: null },
  ],
  annualFactor: 3.5,
  robustActCents: 15_000_00,
  availableActCents: 12_000_00,
  directPrePercent: 55,
  includeDirect: true,
  actualShortFlowConfirmed: false,
});

describe("insights v2", () => {
  it("normalizes missing or unknown simulation status safely", () => {
    expect(normalizeSimulationStatus(undefined)).toBe("rascunho");
    expect(normalizeSimulationStatus("negociacao")).toBe("negociacao");
  });

  it("evaluates pocket thermometer against client act, monthly, annual and 30% PRICE reference", () => {
    const result = evaluatePocketThermometer(sampleClient, sampleCalc.robust, 2_500_00);
    expect(result.hasAnyClientBudget).toBe(true);
    expect(result.priceIncomePercent).toBe(25);
    const actItem = result.items.find((i) => i.id === "act");
    expect(actItem?.status).toBe("over"); // 15k > 12k
    const monthlyItem = result.items.find((i) => i.id === "monthly");
    expect(monthlyItem?.status).toBe("ok"); // ~1.216 <= 1.800
    const priceItem = result.items.find((i) => i.id === "price_income");
    expect(priceItem?.status).toBe("ok"); // 25% <= 30%
  });

  it("calculates RJ documentation estimate (ITBI + RGI) and campaign exemption", () => {
    const standard = calculateDocumentationEstimate(300_000_00, 3, 1.5);
    expect(standard.itbiCents).toBe(9_000_00);
    expect(standard.rgiCents).toBe(4_500_00);
    expect(standard.totalCents).toBe(13_500_00);
    expect(standard.isExemptCampaign).toBe(false);

    const exempt = calculateDocumentationEstimate(300_000_00, 0, 0);
    expect(exempt.totalCents).toBe(0);
    expect(exempt.isExemptCampaign).toBe(true);
  });

  it("simulates illustrative INCC growth without mutating the nominal scenario", () => {
    const incc = simulateInccSensitivity(sampleCalc.robust, 0.5);
    expect(incc).not.toBeNull();
    expect(incc!.firstMonthlyCents).toBeGreaterThan(sampleCalc.robust!.regularMonthlyCents!);
    expect(incc!.lastMonthlyCents).toBeGreaterThan(incc!.midMonthlyCents);
    expect(incc!.estimatedDeltaCents).toBeGreaterThan(0);
    expect(incc!.nominalPreTotalCents).toBe(60_000_00);
  });

  it("classifies MCMV/SBPE income brackets accurately", () => {
    expect(classifyIncomeBracket(null)).toBeNull();
    expect(classifyIncomeBracket(0)).toBeNull();
    expect(classifyIncomeBracket(2_500_00)?.id).toBe("mcmv1");
    expect(classifyIncomeBracket(4_000_00)?.id).toBe("mcmv2");
    expect(classifyIncomeBracket(7_000_00)?.id).toBe("mcmv3");
    expect(classifyIncomeBracket(10_500_00)?.id).toBe("mcmv4");
    expect(classifyIncomeBracket(18_000_00)?.id).toBe("sbpe");
  });

  it("simulates illustrative PRICE vs SAC comparison with higher SAC first installment and lower total interest", () => {
    expect(simulatePriceVsSacComparison(null, 360, 8.16)).toBeNull();
    const cmp = simulatePriceVsSacComparison(240_000_00, 360, 8.16);
    expect(cmp).not.toBeNull();
    expect(cmp!.sac.firstInstallmentCents).toBeGreaterThan(cmp!.price.firstInstallmentCents);
    expect(cmp!.sac.lastInstallmentCents).toBeLessThan(cmp!.price.lastInstallmentCents);
    expect(cmp!.interestSavingsSacCents).toBeGreaterThan(0);
    expect(cmp!.firstInstallmentDeltaCents).toBe(cmp!.sac.firstInstallmentCents - cmp!.price.firstInstallmentCents);
  });

  it("handles zero-monthly scenarios, negative PRICE, and zero limits in evaluatePocketThermometer", () => {
    const zeroMonthlyCalc = calculateAll({
      priceCents: 300_000_00,
      incomeCents: 10_000_00,
      financingAmountCents: 240_000_00,
      firstPriceInstallmentCents: null,
      actDate: { year: 2026, month: 11 },
      deliveryDate: { year: 2029, month: 6 },
      monthlyCount: 0,
      annualPayments: [
        { id: "a1", year: 2027, month: 12, amountCents: null },
        { id: "a2", year: 2028, month: 12, amountCents: null },
      ],
      annualFactor: 3.5,
      robustActCents: 15_000_00,
      availableActCents: 20_000_00,
      directPrePercent: 55,
      includeDirect: false,
      actualShortFlowConfirmed: false,
    });
    const zeroLimitClient: ClientProfile = {
      ...sampleClient,
      monthlyCapacityCents: 0,
      annualCapacityCents: 0,
    };
    const pocket = evaluatePocketThermometer(zeroLimitClient, zeroMonthlyCalc.robust, -1_000_00);
    expect(pocket.items.find((i) => i.id === "monthly")).toBeUndefined();
    expect(pocket.items.find((i) => i.id === "annual")?.status).toBe("over");
    expect(pocket.priceIncomePercent).toBeNull();
    expect(pocket.items.find((i) => i.id === "price_income")).toBeUndefined();
  });

  it("supports monthlyCount === 0, single-month residual, and real annual distance in simulateInccSensitivity", () => {
    const zeroMonthlyCalc = calculateAll({
      priceCents: 300_000_00,
      incomeCents: 10_000_00,
      financingAmountCents: 240_000_00,
      firstPriceInstallmentCents: 2_000_00,
      actDate: { year: 2026, month: 11 },
      deliveryDate: { year: 2029, month: 6 },
      monthlyCount: 0,
      annualPayments: [
        { id: "a1", year: 2027, month: 12, amountCents: null }, // 13 months from Nov/2026
        { id: "a2", year: 2028, month: 12, amountCents: null }, // 25 months from Nov/2026
      ],
      annualFactor: 3.5,
      robustActCents: 15_000_00,
      availableActCents: 20_000_00,
      directPrePercent: 55,
      includeDirect: false,
      actualShortFlowConfirmed: false,
    });
    const inccZero = simulateInccSensitivity(zeroMonthlyCalc.robust, 1, { year: 2026, month: 11 });
    expect(inccZero).not.toBeNull();
    expect(inccZero!.monthsCount).toBe(0);
    expect(inccZero!.firstMonthlyCents).toBe(0);
    const expectedAnnualProjected =
      Math.round(2_250_000 * Math.pow(1.01, 13)) + Math.round(2_250_000 * Math.pow(1.01, 25));
    expect(inccZero!.projectedPreTotalCents).toBe(15_000_00 + expectedAnnualProjected);

    const oneMonthCalc = calculateAll({
      priceCents: 300_000_05,
      incomeCents: 10_000_00,
      financingAmountCents: 240_000_00,
      firstPriceInstallmentCents: 2_000_00,
      actDate: { year: 2026, month: 11 },
      deliveryDate: { year: 2029, month: 6 },
      monthlyCount: 1,
      annualPayments: [{ id: "a1", year: 2027, month: 12, amountCents: null }],
      annualFactor: 3,
      robustActCents: 15_000_00,
      availableActCents: 20_000_00,
      directPrePercent: 55,
      includeDirect: false,
      actualShortFlowConfirmed: false,
    });
    const inccOne = simulateInccSensitivity(oneMonthCalc.robust, 1);
    expect(inccOne).not.toBeNull();
    expect(inccOne!.firstMonthlyCents).toBe(inccOne!.lastMonthlyCents);
    expect(inccOne!.firstMonthlyCents).toBe(Math.round(oneMonthCalc.robust!.finalMonthlyCents! * 1.01));
  });

  it("handles sub-0.5 termMonths, 0% interest, and float underflow in simulatePriceVsSacComparison", () => {
    expect(simulatePriceVsSacComparison(240_000_00, 0.2, 8.16)).toBeNull();

    const zeroRate = simulatePriceVsSacComparison(120_000_00, 120, 0);
    expect(zeroRate).not.toBeNull();
    expect(zeroRate!.price.firstInstallmentCents).toBe(1_000_00);
    expect(zeroRate!.sac.firstInstallmentCents).toBe(1_000_00);
    expect(zeroRate!.sac.lastInstallmentCents).toBe(1_000_00);
    expect(zeroRate!.price.totalInterestCents).toBe(0);
    expect(zeroRate!.sac.totalInterestCents).toBe(0);

    const underflowRate = simulatePriceVsSacComparison(120_000_00, 120, 1e-16);
    expect(underflowRate).not.toBeNull();
    expect(underflowRate!.price.firstInstallmentCents).toBe(1_000_00);
    expect(Number.isFinite(underflowRate!.price.totalPaidCents)).toBe(true);
  });

  it("calculates Caixa 80.5y max term, 30% comfort limit, MCMV ceiling warnings, and 3 sensitivity estimates", () => {
    expect(calculateAgeMaxTermMonths(null)).toBeNull();
    expect(calculateAgeMaxTermMonths(17)).toBeNull();
    expect(calculateAgeMaxTermMonths(30)).toBe(420);
    expect(calculateAgeMaxTermMonths(60)).toBe(246);
    expect(calculateAgeMaxTermMonths(81)).toBe(0);

    expect(calculateComfortMonthlyCents(null)).toBeNull();
    expect(calculateComfortMonthlyCents(0)).toBeNull();
    expect(calculateComfortMonthlyCents(10_000_00)).toBe(3_000_00);

    expect(checkMcmvCeilingWarning(4_000_00, 260_000_00)).toBeNull();
    expect(checkMcmvCeilingWarning(4_000_00, 300_000_00)).toContain("teto referencial");
    expect(checkMcmvCeilingWarning(15_000_00, 900_000_00)).toBeNull();

    expect(simulateScenarioSensitivity(null, 300_000_00, 10_000_00)).toEqual([]);
    const scenarios = simulateScenarioSensitivity(sampleCalc.robust, 300_000_00, 10_000_00);
    expect(scenarios).toHaveLength(3);
    expect(scenarios.map((s) => s.id)).toEqual(["otimista", "intermediario", "conservador"]);
    expect(scenarios.every((s) => s.isEstimate && s.label.includes("Estimativa"))).toBe(true);
    expect(scenarios[0].totalOutlayWithReserveCents).toBeLessThan(scenarios[1].totalOutlayWithReserveCents);
    expect(scenarios[1].totalOutlayWithReserveCents).toBeLessThan(scenarios[2].totalOutlayWithReserveCents);
  });
});
