import type { ClientProfile, SimulationStatus } from "./models";
import type { FlowScenario } from "./calculator";
import { percentOf, roundCents } from "./money";

export const SIMULATION_STATUS_META: Record<
  SimulationStatus,
  { label: string; shortLabel: string; tone: "neutral" | "info" | "amber" | "teal" | "green" | "muted" }
> = {
  rascunho: { label: "Rascunho", shortLabel: "Rascunho", tone: "neutral" },
  enviada: { label: "Proposta enviada", shortLabel: "Enviada", tone: "info" },
  negociacao: { label: "Em negociação", shortLabel: "Negociação", tone: "amber" },
  pasta: { label: "Pasta / crédito", shortLabel: "Pasta", tone: "teal" },
  fechada: { label: "Fechada", shortLabel: "Fechada", tone: "green" },
  perdida: { label: "Encerrada", shortLabel: "Encerrada", tone: "muted" },
};

export const SIMULATION_STATUS_ORDER: SimulationStatus[] = [
  "rascunho",
  "enviada",
  "negociacao",
  "pasta",
  "fechada",
  "perdida",
];

export const normalizeSimulationStatus = (status?: SimulationStatus): SimulationStatus =>
  status && status in SIMULATION_STATUS_META ? status : "rascunho";

export interface PocketCheckItem {
  id: "act" | "monthly" | "annual" | "price_income";
  label: string;
  plannedCents: number | null;
  limitCents: number | null;
  deltaCents: number | null;
  ratioPercent: number | null;
  status: "ok" | "attention" | "over" | "missing";
  detail: string;
}

export interface PocketThermometer {
  items: PocketCheckItem[];
  hasAnyClientBudget: boolean;
  priceIncomePercent: number | null;
}

/**
 * Compara o cenário calculado com os limites informados no perfil do cliente
 * (ato disponível, capacidade mensal e capacidade anual) e calcula o peso da 1ª PRICE na renda.
 */
export const evaluatePocketThermometer = (
  client: ClientProfile | null,
  robust: FlowScenario | null,
  firstPriceInstallmentCents: number | null,
): PocketThermometer => {
  const items: PocketCheckItem[] = [];

  if (robust) {
    // 1. Ato vs disponível
    const actLimit = client?.availableActCents ?? null;
    if (actLimit !== null && actLimit >= 0) {
      const delta = robust.actCents - actLimit;
      items.push({
        id: "act",
        label: "Ato",
        plannedCents: robust.actCents,
        limitCents: actLimit,
        deltaCents: delta,
        ratioPercent: actLimit > 0 ? percentOf(robust.actCents, actLimit) : null,
        status: delta <= 0 ? "ok" : "over",
        detail: delta <= 0 ? "Dentro do ato informado" : "Acima do ato disponível",
      });
    }

    // 2. Mensal Cury vs capacidade mensal
    const monthlyLimit = client?.monthlyCapacityCents ?? null;
    if (monthlyLimit !== null && monthlyLimit > 0 && robust.regularMonthlyCents !== null) {
      const delta = robust.regularMonthlyCents - monthlyLimit;
      const ratio = percentOf(robust.regularMonthlyCents, monthlyLimit);
      items.push({
        id: "monthly",
        label: "Mensal obra",
        plannedCents: robust.regularMonthlyCents,
        limitCents: monthlyLimit,
        deltaCents: delta,
        ratioPercent: ratio,
        status: delta <= 0 ? "ok" : ratio !== null && ratio <= 115 ? "attention" : "over",
        detail: delta <= 0 ? "Cabe na capacidade mensal" : "Acima da capacidade mensal",
      });
    }

    // 3. Anual Cury vs capacidade anual
    const annualLimit = client?.annualCapacityCents ?? null;
    const maxAnnual = robust.annualPayments.reduce<number | null>(
      (max, p) => (p.amountCents !== null ? Math.max(max ?? 0, p.amountCents) : max),
      null,
    );
    if (annualLimit !== null && annualLimit > 0 && maxAnnual !== null) {
      const delta = maxAnnual - annualLimit;
      const ratio = percentOf(maxAnnual, annualLimit);
      items.push({
        id: "annual",
        label: "Anual máxima",
        plannedCents: maxAnnual,
        limitCents: annualLimit,
        deltaCents: delta,
        ratioPercent: ratio,
        status: delta <= 0 ? "ok" : ratio !== null && ratio <= 115 ? "attention" : "over",
        detail: delta <= 0 ? "Dentro da capacidade anual" : "Acima da capacidade anual",
      });
    }
  }

  // 4. 1ª parcela PRICE vs renda familiar (referência indicativa de 30%)
  const income = client?.incomeFamilyCents ?? null;
  const priceIncomePercent =
    income !== null && income > 0 && firstPriceInstallmentCents !== null
      ? percentOf(firstPriceInstallmentCents, income)
      : null;

  if (priceIncomePercent !== null && income !== null && firstPriceInstallmentCents !== null) {
    const ref30 = roundCents(income * 0.3);
    items.push({
      id: "price_income",
      label: "1ª PRICE / renda",
      plannedCents: firstPriceInstallmentCents,
      limitCents: ref30,
      deltaCents: firstPriceInstallmentCents - ref30,
      ratioPercent: priceIncomePercent,
      status: priceIncomePercent <= 30 ? "ok" : priceIncomePercent <= 35 ? "attention" : "over",
      detail:
        priceIncomePercent <= 30
          ? "Dentro da referência de 30% da renda"
          : "Acima de 30% da renda (confirmar no GPM/Caixa)",
    });
  }

  return {
    items,
    hasAnyClientBudget: items.length > 0,
    priceIncomePercent,
  };
};

export interface DocumentationEstimate {
  priceCents: number;
  itbiPercent: number;
  rgiPercent: number;
  totalPercent: number;
  itbiCents: number;
  rgiCents: number;
  totalCents: number;
  isExemptCampaign: boolean;
}

/** Estimativa ilustrativa de documentação RJ (ITBI + RGI/Cartório), totalmente separada do preço da unidade. */
export const calculateDocumentationEstimate = (
  priceCents: number,
  itbiPercent = 3,
  rgiPercent = 1.5,
): DocumentationEstimate => {
  const safePrice = Number.isFinite(priceCents) && priceCents > 0 ? priceCents : 0;
  const safeItbi = Number.isFinite(itbiPercent) && itbiPercent >= 0 ? itbiPercent : 0;
  const safeRgi = Number.isFinite(rgiPercent) && rgiPercent >= 0 ? rgiPercent : 0;
  const itbiCents = roundCents((safePrice * safeItbi) / 100);
  const rgiCents = roundCents((safePrice * safeRgi) / 100);
  return {
    priceCents: safePrice,
    itbiPercent: safeItbi,
    rgiPercent: safeRgi,
    totalPercent: Number((safeItbi + safeRgi).toFixed(2)),
    itbiCents,
    rgiCents,
    totalCents: itbiCents + rgiCents,
    isExemptCampaign: safeItbi === 0 && safeRgi === 0,
  };
};

export interface InccSensitivityResult {
  monthlyRatePercent: number;
  monthsCount: number;
  firstMonthlyCents: number;
  midMonthlyCents: number;
  lastMonthlyCents: number;
  nominalPreTotalCents: number;
  projectedPreTotalCents: number;
  estimatedDeltaCents: number;
}

/**
 * Projeção puramente ilustrativa do impacto de uma taxa fixa mensal hipotética de INCC
 * sobre as mensais e anuais pré-chaves (sem alterar o fluxo nominal auditado).
 */
export const simulateInccSensitivity = (
  scenario: FlowScenario | null,
  monthlyRatePercent: number,
): InccSensitivityResult | null => {
  if (
    !scenario ||
    !scenario.canCalculate ||
    !scenario.monthlyCount ||
    scenario.monthlyCount <= 0 ||
    scenario.regularMonthlyCents === null
  ) {
    return null;
  }
  const rate = Number.isFinite(monthlyRatePercent) && monthlyRatePercent >= 0 ? monthlyRatePercent / 100 : 0;
  const n = scenario.monthlyCount;
  const regular = scenario.regularMonthlyCents;
  const finalMonthly = scenario.finalMonthlyCents ?? regular;

  let nominalMonthlySum = 0;
  let projectedMonthlySum = 0;
  let midMonthlyCents = regular;
  let lastMonthlyCents = regular;
  const midIndex = Math.max(1, Math.ceil(n / 2));

  for (let m = 1; m <= n; m += 1) {
    const base = m === n ? finalMonthly : regular;
    const factor = Math.pow(1 + rate, m);
    const projected = roundCents(base * factor);
    nominalMonthlySum += base;
    projectedMonthlySum += projected;
    if (m === midIndex) midMonthlyCents = projected;
    if (m === n) lastMonthlyCents = projected;
  }

  // Anuais aproximadas proporcionalmente ao horizonte (metade do prazo em média se não houver data exata)
  let nominalAnnualSum = 0;
  let projectedAnnualSum = 0;
  scenario.annualPayments.forEach((annual, idx) => {
    const amount = annual.amountCents ?? 0;
    nominalAnnualSum += amount;
    const approxMonth = Math.min(n, Math.max(1, Math.round(((idx + 1) / (scenario.annualPayments.length + 1)) * n)));
    projectedAnnualSum += roundCents(amount * Math.pow(1 + rate, approxMonth));
  });

  const nominalPreTotalCents = scenario.actCents + nominalMonthlySum + nominalAnnualSum;
  const projectedPreTotalCents = scenario.actCents + projectedMonthlySum + projectedAnnualSum;

  return {
    monthlyRatePercent: Number((rate * 100).toFixed(2)),
    monthsCount: n,
    firstMonthlyCents: roundCents(regular * (1 + rate)),
    midMonthlyCents,
    lastMonthlyCents,
    nominalPreTotalCents,
    projectedPreTotalCents,
    estimatedDeltaCents: projectedPreTotalCents - nominalPreTotalCents,
  };
};

export interface IncomeBracketRef {
  id: "mcmv1" | "mcmv2" | "mcmv3" | "mcmv4" | "sbpe";
  label: string;
  incomeRangeLabel: string;
  minIncomeCents: number;
  maxIncomeCents: number | null;
  propertyCeilingCents: number | null;
  typicalQuotaLabel: string;
  note: string;
}

/**
 * Faixas referenciais indicativas MCMV / SBPE para orientação rápida em mesa.
 * Valores exatos, subsídio e taxa efetiva dependem sempre do GPM/Caixa vigente.
 */
export const MCMV_SBPE_BRACKETS: IncomeBracketRef[] = [
  {
    id: "mcmv1",
    label: "MCMV Faixa 1",
    incomeRangeLabel: "Até R$ 2.850",
    minIncomeCents: 0,
    maxIncomeCents: 285000,
    propertyCeilingCents: 26400000,
    typicalQuotaLabel: "Até 80% + subsídio ref.",
    note: "Maior potencial de subsídio; validar enquadramento e teto municipal no GPM.",
  },
  {
    id: "mcmv2",
    label: "MCMV Faixa 2",
    incomeRangeLabel: "R$ 2.850,01 a R$ 4.700",
    minIncomeCents: 285001,
    maxIncomeCents: 470000,
    propertyCeilingCents: 26400000,
    typicalQuotaLabel: "Até 80% + subsídio ref.",
    note: "Subsídio decrescente conforme renda; atenção à regra de 3+ anos de FGTS.",
  },
  {
    id: "mcmv3",
    label: "MCMV Faixa 3",
    incomeRangeLabel: "R$ 4.700,01 a R$ 8.600",
    minIncomeCents: 470001,
    maxIncomeCents: 860000,
    propertyCeilingCents: 35000000,
    typicalQuotaLabel: "Até 80% (sem subsídio)",
    note: "Teto referencial de R$ 350 mil; taxas reduzidas frente ao SBPE.",
  },
  {
    id: "mcmv4",
    label: "MCMV Faixa 4 (Classe Média)",
    incomeRangeLabel: "R$ 8.600,01 a R$ 12.000",
    minIncomeCents: 860001,
    maxIncomeCents: 1200000,
    propertyCeilingCents: 50000000,
    typicalQuotaLabel: "Até 80% (PRICE/SAC)",
    note: "Teto referencial de R$ 500 mil; verificar disponibilidade da linha na agência.",
  },
  {
    id: "sbpe",
    label: "SBPE / Mercado",
    incomeRangeLabel: "Acima de R$ 12.000",
    minIncomeCents: 1200001,
    maxIncomeCents: null,
    propertyCeilingCents: null,
    typicalQuotaLabel: "Até 80% (PRICE ou SAC)",
    note: "Sem teto do programa habitacional; avaliar cota SAC vs PRICE no GPM.",
  },
];

export const classifyIncomeBracket = (incomeCents: number | null | undefined): IncomeBracketRef | null => {
  if (incomeCents === null || incomeCents === undefined || !Number.isFinite(incomeCents) || incomeCents <= 0) {
    return null;
  }
  return (
    MCMV_SBPE_BRACKETS.find(
      (b) => incomeCents >= b.minIncomeCents && (b.maxIncomeCents === null || incomeCents <= b.maxIncomeCents),
    ) ?? MCMV_SBPE_BRACKETS[MCMV_SBPE_BRACKETS.length - 1]
  );
};

export interface PriceVsSacComparison {
  principalCents: number;
  termMonths: number;
  annualRatePercent: number;
  price: {
    firstInstallmentCents: number;
    midInstallmentCents: number;
    lastInstallmentCents: number;
    totalPaidCents: number;
    totalInterestCents: number;
  };
  sac: {
    firstInstallmentCents: number;
    midInstallmentCents: number;
    lastInstallmentCents: number;
    totalPaidCents: number;
    totalInterestCents: number;
  };
  firstInstallmentDeltaCents: number;
  interestSavingsSacCents: number;
}

/**
 * Comparativo puramente ilustrativo PRICE × SAC (juros compostos mensais equivalentes, sem TR/MIP/DFI).
 * Não substitui o simulador oficial Caixa/GPM.
 */
export const simulatePriceVsSacComparison = (
  principalCents: number | null,
  termMonths: number | null,
  annualRatePercent: number,
): PriceVsSacComparison | null => {
  if (
    principalCents === null ||
    !Number.isFinite(principalCents) ||
    principalCents <= 0 ||
    termMonths === null ||
    !Number.isFinite(termMonths) ||
    termMonths <= 0 ||
    !Number.isFinite(annualRatePercent) ||
    annualRatePercent <= 0
  ) {
    return null;
  }
  const n = Math.round(termMonths);
  const annual = annualRatePercent / 100;
  // Taxa mensal nominal equivalente utilizada como referência didática
  const i = annual / 12;
  const p = principalCents;

  // PRICE: parcela fixa = P * i / (1 - (1 + i)^(-n))
  const factor = Math.pow(1 + i, -n);
  const pricePmt = roundCents((p * i) / (1 - factor));
  const priceTotal = pricePmt * n;
  const priceInterest = Math.max(0, priceTotal - p);

  // SAC: amortização fixa = P / n; juros do mês k = saldo * i
  const amort = p / n;
  const midMonth = Math.max(1, Math.ceil(n / 2));
  const sacFirst = roundCents(amort + p * i);
  const sacMid = roundCents(amort + (p - amort * (midMonth - 1)) * i);
  const sacLast = roundCents(amort + (p - amort * (n - 1)) * i);
  // Soma aritmética exata dos juros na SAC: i * P * (n + 1) / (2 * n) * n = i * P * (n + 1) / 2
  const sacInterest = roundCents((p * i * (n + 1)) / 2);
  const sacTotal = p + sacInterest;

  return {
    principalCents: p,
    termMonths: n,
    annualRatePercent,
    price: {
      firstInstallmentCents: pricePmt,
      midInstallmentCents: pricePmt,
      lastInstallmentCents: pricePmt,
      totalPaidCents: priceTotal,
      totalInterestCents: priceInterest,
    },
    sac: {
      firstInstallmentCents: sacFirst,
      midInstallmentCents: sacMid,
      lastInstallmentCents: sacLast,
      totalPaidCents: sacTotal,
      totalInterestCents: sacInterest,
    },
    firstInstallmentDeltaCents: sacFirst - pricePmt,
    interestSavingsSacCents: Math.max(0, priceInterest - sacInterest),
  };
};
