import type { ClientProfile, PaymentDate, SimulationStatus } from "./models";
import type { FlowScenario } from "./calculator";
import { formatBRL, percentOf, roundCents } from "./money";
import { monthIndex } from "./schedule";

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
    if (actLimit !== null && Number.isFinite(actLimit) && actLimit >= 0) {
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

    // 2. Mensal Cury vs capacidade mensal (somente quando há mensais > 0)
    const monthlyLimit = client?.monthlyCapacityCents ?? null;
    const plannedMonthly =
      robust.monthlyCount !== null && robust.monthlyCount > 0
        ? (robust.monthlyCount === 1
            ? (robust.finalMonthlyCents ?? robust.regularMonthlyCents)
            : robust.regularMonthlyCents)
        : null;
    if (
      monthlyLimit !== null &&
      Number.isFinite(monthlyLimit) &&
      monthlyLimit >= 0 &&
      plannedMonthly !== null &&
      Number.isFinite(plannedMonthly) &&
      plannedMonthly >= 0
    ) {
      const delta = plannedMonthly - monthlyLimit;
      const ratio = monthlyLimit > 0 ? percentOf(plannedMonthly, monthlyLimit) : null;
      items.push({
        id: "monthly",
        label: "Mensal obra",
        plannedCents: plannedMonthly,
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
      (max, p) => (p.amountCents !== null && Number.isFinite(p.amountCents) ? Math.max(max ?? 0, p.amountCents) : max),
      null,
    );
    if (annualLimit !== null && Number.isFinite(annualLimit) && annualLimit >= 0 && maxAnnual !== null) {
      const delta = maxAnnual - annualLimit;
      const ratio = annualLimit > 0 ? percentOf(maxAnnual, annualLimit) : null;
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
  const validFirstInstallment =
    firstPriceInstallmentCents !== null &&
    Number.isFinite(firstPriceInstallmentCents) &&
    firstPriceInstallmentCents >= 0
      ? firstPriceInstallmentCents
      : null;
  const income = client?.incomeFamilyCents ?? null;
  const priceIncomePercent =
    income !== null && Number.isFinite(income) && income > 0 && validFirstInstallment !== null
      ? percentOf(validFirstInstallment, income)
      : null;

  if (priceIncomePercent !== null && income !== null && validFirstInstallment !== null) {
    const ref30 = roundCents(income * 0.3);
    items.push({
      id: "price_income",
      label: "1ª PRICE / renda",
      plannedCents: validFirstInstallment,
      limitCents: ref30,
      deltaCents: validFirstInstallment - ref30,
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
  actDate?: PaymentDate,
): InccSensitivityResult | null => {
  if (!scenario || !scenario.canCalculate || scenario.monthlyCount === null || scenario.monthlyCount < 0) {
    return null;
  }
  const n = Math.floor(scenario.monthlyCount);
  const hasAnnuals = scenario.annualPayments.length > 0;
  if (n === 0 && !hasAnnuals) return null;
  if (n > 0 && scenario.regularMonthlyCents === null) return null;

  const rate = Number.isFinite(monthlyRatePercent) && monthlyRatePercent >= 0 ? monthlyRatePercent / 100 : 0;
  const regular = scenario.regularMonthlyCents ?? 0;
  const finalMonthly = scenario.finalMonthlyCents ?? regular;

  let nominalMonthlySum = 0;
  let projectedMonthlySum = 0;
  let midMonthlyCents = n > 0 ? regular : 0;
  let lastMonthlyCents = n > 0 ? finalMonthly : 0;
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

  const effectiveActDate = actDate ?? scenario.actDate;
  let nominalAnnualSum = 0;
  let projectedAnnualSum = 0;
  const firstAnnual = scenario.annualPayments[0];
  scenario.annualPayments.forEach((annual, idx) => {
    const amount = annual.amountCents ?? 0;
    nominalAnnualSum += amount;
    let monthsFromAct: number;
    if (
      effectiveActDate &&
      Number.isFinite(annual.year) &&
      Number.isFinite(annual.month) &&
      Number.isFinite(effectiveActDate.year) &&
      Number.isFinite(effectiveActDate.month)
    ) {
      monthsFromAct = Math.max(1, monthIndex(annual) - monthIndex(effectiveActDate));
    } else if (n > 0) {
      monthsFromAct = Math.min(n, Math.max(1, Math.round(((idx + 1) / (scenario.annualPayments.length + 1)) * n)));
    } else if (firstAnnual && Number.isFinite(annual.year) && Number.isFinite(annual.month)) {
      monthsFromAct = Math.max(1, 12 + (monthIndex(annual) - monthIndex(firstAnnual)));
    } else {
      monthsFromAct = (idx + 1) * 12;
    }
    projectedAnnualSum += roundCents(amount * Math.pow(1 + rate, monthsFromAct));
  });

  const nominalPreTotalCents = scenario.actCents + nominalMonthlySum + nominalAnnualSum;
  const projectedPreTotalCents = scenario.actCents + projectedMonthlySum + projectedAnnualSum;
  const firstBase = n === 1 ? finalMonthly : regular;

  return {
    monthlyRatePercent: Number((rate * 100).toFixed(2)),
    monthsCount: n,
    firstMonthlyCents: n > 0 ? roundCents(firstBase * (1 + rate)) : 0,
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
    !Number.isFinite(annualRatePercent) ||
    annualRatePercent < 0
  ) {
    return null;
  }
  const n = Math.round(termMonths);
  if (n <= 0) return null;

  const p = principalCents;
  const annual = annualRatePercent / 100;
  // Taxa mensal nominal equivalente utilizada como referência didática
  const i = annual / 12;

  // PRICE: parcela fixa = P * i / (1 - (1 + i)^(-n))
  const factor = i > 0 ? Math.pow(1 + i, -n) : 1;
  const denominator = 1 - factor;

  if (i === 0 || denominator === 0 || !Number.isFinite(denominator)) {
    const zeroPmt = roundCents(p / n);
    return {
      principalCents: p,
      termMonths: n,
      annualRatePercent,
      price: {
        firstInstallmentCents: zeroPmt,
        midInstallmentCents: zeroPmt,
        lastInstallmentCents: zeroPmt,
        totalPaidCents: zeroPmt * n,
        totalInterestCents: 0,
      },
      sac: {
        firstInstallmentCents: zeroPmt,
        midInstallmentCents: zeroPmt,
        lastInstallmentCents: zeroPmt,
        totalPaidCents: p,
        totalInterestCents: 0,
      },
      firstInstallmentDeltaCents: 0,
      interestSavingsSacCents: 0,
    };
  }

  const pricePmt = roundCents((p * i) / denominator);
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

/**
 * Regra referencial Caixa de prazo máximo pela idade (80,5 anos no término, teto de 420 meses).
 * Retorna null se idade < 18 ou inválida.
 */
export const calculateAgeMaxTermMonths = (oldestBuyerAge: number | null): number | null => {
  if (oldestBuyerAge === null || !Number.isFinite(oldestBuyerAge) || oldestBuyerAge < 18) {
    return null;
  }
  return Math.min(420, Math.max(0, Math.floor((80.5 - oldestBuyerAge) * 12)));
};

/** Regra indicativa de conforto de 30% da renda familiar mensal. */
export const calculateComfortMonthlyCents = (incomeFamilyCents: number | null): number | null => {
  if (incomeFamilyCents === null || !Number.isFinite(incomeFamilyCents) || incomeFamilyCents <= 0) {
    return null;
  }
  return roundCents(incomeFamilyCents * 0.3);
};

/**
 * Verifica se o preço do imóvel ultrapassa o teto referencial indicativo do MCMV
 * correspondente à faixa de renda informada. Retorna null se não houver alerta ou para SBPE.
 */
export const checkMcmvCeilingWarning = (
  incomeFamilyCents: number | null,
  priceCents: number | null,
): string | null => {
  if (priceCents === null || !Number.isFinite(priceCents) || priceCents <= 0) {
    return null;
  }
  const bracket = classifyIncomeBracket(incomeFamilyCents);
  if (!bracket || bracket.propertyCeilingCents === null) {
    return null;
  }
  if (priceCents <= bracket.propertyCeilingCents) {
    return null;
  }
  return `Preço (${formatBRL(priceCents)}) acima do teto referencial de ${formatBRL(bracket.propertyCeilingCents)} para ${bracket.label} (${bracket.incomeRangeLabel}). Pode exigir enquadramento em outra faixa/SBPE; confirmar no GPM vigente.`;
};

export type SensitivityScenarioId = "otimista" | "intermediario" | "conservador";

export interface ScenarioSensitivityOption {
  id: SensitivityScenarioId;
  label: string;
  isEstimate: true;
  inccMonthlyPercent: number;
  actCents: number;
  reserveBufferPercent: number;
  reserveCents: number;
  nominalPreTotalCents: number;
  projectedPreTotalCents: number;
  inccDeltaCents: number;
  estimatedMonthlyCents: number | null;
  monthlyIncomePercent: number | null;
  totalOutlayWithReserveCents: number;
  summary: string;
  disclaimer: string;
}

const SENSITIVITY_PRESETS: Array<{
  id: SensitivityScenarioId;
  label: string;
  inccMonthlyPercent: number;
  actDeltaPercentOfPrice: number;
  reserveBufferPercent: number;
  summary: string;
}> = [
  {
    id: "otimista",
    label: "Estimativa Otimista",
    inccMonthlyPercent: 0.4,
    actDeltaPercentOfPrice: 1,
    reserveBufferPercent: 4.5,
    summary: "INCC brando (0,4% a.m.), ato reforçado (+1% do preço se houver saldo) e reserva padrão de 4,5%.",
  },
  {
    id: "intermediario",
    label: "Estimativa Intermediária",
    inccMonthlyPercent: 0.5,
    actDeltaPercentOfPrice: 0,
    reserveBufferPercent: 6,
    summary: "INCC de referência (0,5% a.m.), ato planejado e reserva de 6% para documentação e margem de obra.",
  },
  {
    id: "conservador",
    label: "Estimativa Conservadora",
    inccMonthlyPercent: 0.7,
    actDeltaPercentOfPrice: -1,
    reserveBufferPercent: 8,
    summary: "INCC pressionado (0,7% a.m.), menor concentração no ato (-1% até o piso) e reserva ampliada de 8%.",
  },
];

const scaleScenarioForAct = (robust: FlowScenario, targetActCents: number): FlowScenario => {
  if (targetActCents === robust.actCents) return robust;
  const baseRemaining = Math.max(0, robust.targetCents - robust.actCents);
  const newRemaining = Math.max(0, robust.targetCents - targetActCents);
  if (baseRemaining <= 0) return robust;

  const factor = newRemaining / baseRemaining;
  const annualPayments = robust.annualPayments.map((annual) => ({
    ...annual,
    amountCents: annual.amountCents !== null ? roundCents(annual.amountCents * factor) : null,
  }));

  let regularMonthlyCents =
    robust.regularMonthlyCents !== null ? roundCents(robust.regularMonthlyCents * factor) : null;
  let finalMonthlyCents =
    robust.finalMonthlyCents !== null ? roundCents(robust.finalMonthlyCents * factor) : null;

  const annualSum = annualPayments.reduce((sum, item) => sum + (item.amountCents ?? 0), 0);
  if (robust.monthlyCount !== null && robust.monthlyCount > 0 && regularMonthlyCents !== null) {
    const regularSum = Math.max(0, robust.monthlyCount - 1) * regularMonthlyCents;
    finalMonthlyCents = Math.max(0, newRemaining - annualSum - regularSum);
    if (robust.monthlyCount === 1) regularMonthlyCents = finalMonthlyCents;
  } else if (annualPayments.length > 0) {
    const lastIdx = annualPayments.length - 1;
    const prevAnnualSum = annualPayments.slice(0, lastIdx).reduce((sum, item) => sum + (item.amountCents ?? 0), 0);
    annualPayments[lastIdx] = {
      ...annualPayments[lastIdx],
      amountCents: Math.max(0, newRemaining - prevAnnualSum),
    };
  }

  return {
    ...robust,
    actCents: targetActCents,
    regularMonthlyCents,
    finalMonthlyCents,
    annualPayments,
    scheduledTotalCents: robust.targetCents,
  };
};

/**
 * Gera 3 cenários ilustrativos de sensibilidade (estimativas, sem alterar o fluxo nominal auditado),
 * variando INCC mensal, distribuição do ato e reserva financeira.
 */
export const simulateScenarioSensitivity = (
  robust: FlowScenario | null,
  priceCents: number | null,
  incomeCents: number | null,
): ScenarioSensitivityOption[] => {
  if (!robust || !robust.canCalculate) return [];

  const safePrice =
    priceCents !== null && Number.isFinite(priceCents) && priceCents > 0 ? priceCents : 0;
  const safeIncome =
    incomeCents !== null && Number.isFinite(incomeCents) && incomeCents > 0 ? incomeCents : null;
  const baseNominal = robust.scheduledTotalCents ?? robust.actCents;
  const minActFloor = safePrice > 0 ? Math.min(roundCents(safePrice * 0.025), robust.targetCents) : 0;

  return SENSITIVITY_PRESETS.map((preset) => {
    let scenarioActCents = robust.actCents;
    if (safePrice > 0 && preset.actDeltaPercentOfPrice !== 0) {
      const deltaCents = roundCents((safePrice * preset.actDeltaPercentOfPrice) / 100);
      scenarioActCents =
        preset.actDeltaPercentOfPrice > 0
          ? Math.min(robust.targetCents, robust.actCents + deltaCents)
          : Math.max(Math.min(minActFloor, robust.actCents), robust.actCents + deltaCents);
    }

    const adjustedFlow = scaleScenarioForAct(robust, scenarioActCents);
    const incc = simulateInccSensitivity(adjustedFlow, preset.inccMonthlyPercent);
    const nominalPreTotalCents = incc?.nominalPreTotalCents ?? baseNominal;
    const projectedPreTotalCents = incc?.projectedPreTotalCents ?? baseNominal;
    const inccDeltaCents = incc?.estimatedDeltaCents ?? 0;

    const reserveCents =
      safePrice > 0
        ? roundCents((safePrice * preset.reserveBufferPercent) / 100)
        : roundCents((nominalPreTotalCents * preset.reserveBufferPercent) / 100);

    const estimatedMonthlyCents =
      adjustedFlow.monthlyCount !== null && adjustedFlow.monthlyCount > 0 && incc
        ? incc.midMonthlyCents
        : null;
    const monthlyIncomePercent =
      estimatedMonthlyCents !== null && safeIncome !== null
        ? percentOf(estimatedMonthlyCents, safeIncome)
        : null;

    return {
      id: preset.id,
      label: preset.label,
      isEstimate: true,
      inccMonthlyPercent: preset.inccMonthlyPercent,
      actCents: scenarioActCents,
      reserveBufferPercent: preset.reserveBufferPercent,
      reserveCents,
      nominalPreTotalCents,
      projectedPreTotalCents,
      inccDeltaCents,
      estimatedMonthlyCents,
      monthlyIncomePercent,
      totalOutlayWithReserveCents: projectedPreTotalCents + reserveCents,
      summary: preset.summary,
      disclaimer:
        "Estimativa ilustrativa (não substitui o espelho oficial, cálculo real do INCC/FGV ou aprovação Caixa).",
    };
  });
};
