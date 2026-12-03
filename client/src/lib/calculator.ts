import type { PortfolioUnit } from "../data/portfolio";
import type { AnnualPayment, ClientProfile, PaymentDate, SimulationRecord } from "./models";
import { formatBRL, percentOf, roundCents } from "./money";
import {
  compareDates,
  countMonthlyPayments,
  isBeforeKeys,
  isShortOrImmediateDelivery,
  makeAnnualPaymentId,
  suggestAnnualDates,
} from "./schedule";

export interface ScenarioInput {
  priceCents: number;
  targetCents: number;
  actCents: number;
  monthlyCount: number | null;
  annualPayments: AnnualPayment[];
  annualFactor: number;
  incomeCents: number | null;
  deliveryDate: PaymentDate | null;
  actDate: PaymentDate;
  shortFlowText?: string;
  manualMonthlyCents?: number | null;
  manualAnnualCents?: Record<string, number>;
  manualAct?: boolean;
  minimumActCents?: number;
}

export interface FlowScenario {
  targetCents: number;
  actCents: number;
  actPercent: number | null;
  actDate?: PaymentDate;
  monthlyCount: number | null;
  regularMonthlyCents: number | null;
  finalMonthlyCents: number | null;
  annualPayments: AnnualPayment[];
  scheduledTotalCents: number | null;
  differenceCents: number | null;
  monthlyIncomePercent: number | null;
  roundingAdjustmentCents: number;
  annualMultiples: Array<{ id: string; multiple: number | null; withinRange: boolean }>;
  timingErrors: string[];
  warnings: string[];
  canCalculate: boolean;
  isBalanced: boolean;
  withinMonthlyLimit50: boolean | null;
}

export interface CalculationInput {
  priceCents: number;
  incomeCents: number | null;
  financingAmountCents: number | null;
  financingManualOverride?: boolean;
  firstPriceInstallmentCents: number | null;
  actDate: PaymentDate;
  deliveryDate: PaymentDate | null;
  readyText?: string;
  monthlyCount: number | null;
  annualPayments: AnnualPayment[];
  annualFactor: number;
  robustActCents: number;
  availableActCents: number | null;
  caixaManualMonthlyCents?: number | null;
  caixaManualAnnualCents?: Record<string, number>;
  directManualMonthlyCents?: number | null;
  directManualAnnualCents?: Record<string, number>;
  directPrePercent: number;
  directMonthlyCount?: number | null;
  directAnnualPayments?: AnnualPayment[];
  includeDirect: boolean;
  actualShortFlowConfirmed: boolean;
}

export interface FullCalculation {
  priceCents: number;
  financingInputCents: number | null;
  financingUsedCents: number | null;
  financingCapped: boolean;
  financingPercent: number | null;
  equityTargetCents: number | null;
  minimumActCents: number;
  robust: FlowScenario | null;
  minimum: FlowScenario | null;
  directRobust: FlowScenario | null;
  directMinimum: FlowScenario | null;
  directPreCents: number;
  directPostCents: number;
  directPrePercent: number;
  directPostPercent: number;
  directPercentValid: boolean;
  directVisible: boolean;
  directReason: string;
  warnings: string[];
}

export const minimumActForPrice = (priceCents: number): number =>
  Number.isFinite(priceCents) && priceCents > 0 ? roundCents(priceCents * 0.025) : 0;

export const suggestRobustAct = (priceCents: number, availableActCents: number | null): number => {
  const safePrice = Number.isFinite(priceCents) && priceCents > 0 ? priceCents : 0;
  const minimum = minimumActForPrice(safePrice);
  const proposal = Math.max(minimum, roundCents(safePrice * 0.05));
  if (availableActCents === null || !Number.isFinite(availableActCents)) return proposal;
  return Math.min(proposal, Math.max(0, availableActCents));
};

const resolveManualAnnualCents = (
  manualAnnualCents: Record<string, number> | undefined,
  payment: AnnualPayment,
  index: number,
): number | undefined => {
  if (!manualAnnualCents) return undefined;
  const paddedMonth = String(payment.month).padStart(2, "0");
  const candidates = [
    payment.id,
    `annual-${payment.year}-${paddedMonth}`,
    `annual-${payment.year}-${payment.month}`,
    `ann-${payment.year}-${index}`,
  ];
  for (const key of candidates) {
    const value = manualAnnualCents[key];
    if (value !== undefined) return value;
  }
  return undefined;
};

interface AutoDistributionResult {
  regularMonthlyCents: number | null;
  finalMonthlyCents: number | null;
  roundingAdjustmentCents: number;
  annualPayments: AnnualPayment[];
  total: number;
}

const distributeAutoWithMonthlies = (params: {
  safeActCents: number;
  availableForInstallments: number;
  availableForAuto: number;
  count: number;
  annuals: AnnualPayment[];
  resolvedManualAnnuals: Array<number | undefined>;
  effectiveAnnualFactor: number;
  denominator: number;
}): AutoDistributionResult => {
  const {
    safeActCents,
    availableForInstallments,
    availableForAuto,
    count,
    annuals,
    resolvedManualAnnuals,
    effectiveAnnualFactor,
    denominator,
  } = params;

  const evaluate = (monthly: number) => {
    const mappedAnnuals = annuals.map((payment, idx) => ({
      ...payment,
      amountCents:
        resolvedManualAnnuals[idx] !== undefined
          ? resolvedManualAnnuals[idx]!
          : roundCents(monthly * effectiveAnnualFactor),
    }));
    const installmentsTotal =
      count * monthly + mappedAnnuals.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);
    const residual = availableForInstallments - installmentsTotal;
    return { mappedAnnuals, residual };
  };

  let regularMonthlyCents = Math.max(0, roundCents(availableForAuto / denominator));
  let { mappedAnnuals, residual } = evaluate(regularMonthlyCents);

  // Evita que arredondamento para cima sobre saldo positivo pequeno gere residual negativo ou última parcela de -1 centavo.
  if (residual < 0 && availableForAuto > 0) {
    const floored = Math.max(0, Math.floor(availableForAuto / denominator));
    if (floored !== regularMonthlyCents) {
      regularMonthlyCents = floored;
      ({ mappedAnnuals, residual } = evaluate(regularMonthlyCents));
    }
  }

  const finalMonthlyCents = regularMonthlyCents + residual;
  const total =
    safeActCents +
    Math.max(0, count - 1) * regularMonthlyCents +
    finalMonthlyCents +
    mappedAnnuals.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);

  return {
    regularMonthlyCents,
    finalMonthlyCents,
    roundingAdjustmentCents: residual,
    annualPayments: mappedAnnuals,
    total,
  };
};

const distributeAutoAnnualsOnly = (params: {
  safeActCents: number;
  availableForInstallments: number;
  availableForAuto: number;
  autoAnnualCount: number;
  annuals: AnnualPayment[];
  resolvedManualAnnuals: Array<number | undefined>;
}): AutoDistributionResult => {
  const {
    safeActCents,
    availableForInstallments,
    availableForAuto,
    autoAnnualCount,
    annuals,
    resolvedManualAnnuals,
  } = params;

  let lastAutoIdx = -1;
  for (let idx = annuals.length - 1; idx >= 0; idx -= 1) {
    if (resolvedManualAnnuals[idx] === undefined) {
      lastAutoIdx = idx;
      break;
    }
  }

  const evaluate = (perAutoAnnual: number) => {
    const mappedAnnuals = annuals.map((payment, idx) => ({
      ...payment,
      amountCents:
        resolvedManualAnnuals[idx] !== undefined ? resolvedManualAnnuals[idx]! : perAutoAnnual,
    }));
    const currentSum = mappedAnnuals.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);
    const residual = availableForInstallments - currentSum;
    return { mappedAnnuals, residual };
  };

  let perAutoAnnual =
    availableForAuto < autoAnnualCount
      ? 0
      : Math.max(0, roundCents(availableForAuto / autoAnnualCount));
  let { mappedAnnuals, residual } = evaluate(perAutoAnnual);

  if (residual < 0 && availableForAuto > 0) {
    const floored = Math.max(0, Math.floor(availableForAuto / autoAnnualCount));
    if (floored !== perAutoAnnual) {
      perAutoAnnual = floored;
      ({ mappedAnnuals, residual } = evaluate(perAutoAnnual));
    }
  }

  let roundingAdjustmentCents = 0;
  if (lastAutoIdx >= 0 && residual !== 0) {
    mappedAnnuals[lastAutoIdx] = {
      ...mappedAnnuals[lastAutoIdx],
      amountCents: (mappedAnnuals[lastAutoIdx].amountCents ?? 0) + residual,
    };
    roundingAdjustmentCents = residual;
  }

  return {
    regularMonthlyCents: null,
    finalMonthlyCents: null,
    roundingAdjustmentCents,
    annualPayments: mappedAnnuals,
    total: safeActCents + mappedAnnuals.reduce((sum, p) => sum + (p.amountCents ?? 0), 0),
  };
};

const calculateFlow = (input: ScenarioInput): FlowScenario => {
  const annuals = input.annualPayments.map((payment) => ({ ...payment }));
  const timingErrors: string[] = [];
  const warnings: string[] = [];

  const priceIsFinite = Number.isFinite(input.priceCents);
  const safePriceCents = priceIsFinite ? input.priceCents : 0;
  const targetIsFinite = Number.isFinite(input.targetCents);
  const safeTargetCents = targetIsFinite ? input.targetCents : 0;
  const actIsFinite = Number.isFinite(input.actCents);
  const safeActCents = actIsFinite ? input.actCents : 0;
  if (!actIsFinite) {
    warnings.push("Valor do ato inválido; revise o campo de entrada.");
  }
  const safeIncomeCents =
    input.incomeCents !== null && Number.isFinite(input.incomeCents) ? input.incomeCents : null;

  const rawCount = input.monthlyCount;
  const countIsFinite = rawCount === null || Number.isFinite(rawCount);
  if (!countIsFinite) {
    warnings.push("Quantidade de mensais inválida; informe um número inteiro não negativo.");
  }
  const count =
    rawCount === null || !Number.isFinite(rawCount)
      ? null
      : rawCount < 0
        ? Math.trunc(rawCount)
        : Math.floor(rawCount);

  const validAnnualFactor = Number.isFinite(input.annualFactor) && input.annualFactor > 0;
  if (!validAnnualFactor) {
    warnings.push("Fator das anuais inválido; informe um multiplicador positivo (referência de 3× a 4×).");
  }
  const effectiveAnnualFactor = validAnnualFactor ? input.annualFactor : 3.5;

  if (input.deliveryDate) {
    if (compareDates(input.actDate, input.deliveryDate) >= 0) {
      timingErrors.push("O ato deve ocorrer antes do mês das chaves.");
    }
    for (const payment of annuals) {
      if (payment.year <= input.actDate.year) {
        timingErrors.push(`Intermediária em ${payment.year} não permitida pela regra operacional (ano do ato ou anterior).`);
      }
      if (!isBeforeKeys(payment, input.deliveryDate)) {
        timingErrors.push(`Intermediária de ${payment.year} não vence antes das chaves.`);
      }
      if (compareDates(payment, input.actDate) <= 0) {
        timingErrors.push(`Intermediária de ${payment.year} não ocorre após o ato.`);
      }
    }
  } else if (annuals.length > 0) {
    timingErrors.push("Confirme o mês e o ano das chaves antes de validar as intermediárias.");
  }
  if (!input.deliveryDate && annuals.some((payment) => payment.year <= input.actDate.year)) {
    timingErrors.push(`Intermediária no ano do ato (${input.actDate.year}) ou anterior não permitida pela regra operacional.`);
  }
  if (new Set(annuals.map((p) => p.year)).size !== annuals.length) {
    timingErrors.push("Há mais de uma intermediária no mesmo ano; a regra padrão prevê uma anual por ano.");
  }
  if (count === null && countIsFinite) warnings.push("Número de mensais pendente: informe mês e ano de entrega.");
  if (count !== null && count < 0) warnings.push("A quantidade de mensais não pode ser negativa.");
  if (count !== null && input.deliveryDate && count > countMonthlyPayments(input.actDate, input.deliveryDate)) {
    timingErrors.push("A quantidade de mensais ultrapassa o mês anterior às chaves.");
  }
  if (count === 0 && safeTargetCents > safeActCents && annuals.length === 0) {
    warnings.push("Não há mensal antes das chaves para distribuir o saldo; solicite a condição real da mesa.");
  }
  if (safeActCents < 0 || safeActCents > safeTargetCents) {
    warnings.push("O ato precisa ser maior ou igual a zero e não pode exceder o valor pré-chaves.");
  }

  const rawMinAct =
    input.minimumActCents !== undefined && Number.isFinite(input.minimumActCents)
      ? input.minimumActCents
      : undefined;
  const effectiveMinimumActCents =
    rawMinAct !== undefined ? Math.min(rawMinAct, Math.max(0, safeTargetCents)) : undefined;
  if (rawMinAct !== undefined && safeTargetCents >= 0 && safeTargetCents < rawMinAct) {
    warnings.push(
      `Saldo pré-chaves (${formatBRL(safeTargetCents)}) abaixo do ato mínimo padrão de 2,5% (${formatBRL(rawMinAct)}); piso efetivo ajustado para ${formatBRL(effectiveMinimumActCents!)}.`,
    );
  }
  const belowMinimumAct = effectiveMinimumActCents !== undefined && safeActCents < effectiveMinimumActCents;
  if (belowMinimumAct) {
    warnings.push(`Ato abaixo da premissa mínima de ${formatBRL(effectiveMinimumActCents!)} (2,5% do preço total).`);
  }

  const manualMonthlyValid =
    input.manualMonthlyCents === null ||
    input.manualMonthlyCents === undefined ||
    Number.isFinite(input.manualMonthlyCents);
  const resolvedManualAnnuals = annuals.map((payment, idx) =>
    resolveManualAnnualCents(input.manualAnnualCents, payment, idx),
  );
  const manualAnnualsValid = resolvedManualAnnuals.every(
    (value) => value === undefined || Number.isFinite(value),
  );
  if (!manualMonthlyValid || !manualAnnualsValid) {
    warnings.push("Há valor manual inválido; revise os campos preenchidos.");
  }

  if (
    (manualMonthlyValid && (input.manualMonthlyCents ?? 0) < 0) ||
    annuals.some((payment, idx) => {
      const value = resolvedManualAnnuals[idx] ?? payment.amountCents ?? 0;
      return Number.isFinite(value) && value < 0;
    })
  ) {
    warnings.push("Valor de parcela negativo: corrija os campos manuais.");
  }
  if (safeIncomeCents === null || safeIncomeCents <= 0) {
    warnings.push("Renda familiar não informada; percentual de comprometimento indisponível.");
  }

  const availableForInstallments = safeTargetCents - safeActCents;
  const annualCount = annuals.length;
  const denominator = (count ?? 0) + annualCount * effectiveAnnualFactor;
  let regularMonthlyCents: number | null = null;
  let finalMonthlyCents: number | null = null;
  let roundingAdjustmentCents = 0;
  let scenarioAnnuals = annuals;
  let total: number | null = null;

  const canAttempt =
    priceIsFinite &&
    targetIsFinite &&
    actIsFinite &&
    countIsFinite &&
    manualMonthlyValid &&
    manualAnnualsValid &&
    safePriceCents > 0 &&
    count !== null &&
    count >= 0 &&
    safeActCents >= 0 &&
    availableForInstallments >= 0;

  const hasManualMonthly =
    (count ?? 0) > 0 &&
    input.manualMonthlyCents !== null &&
    input.manualMonthlyCents !== undefined &&
    Number.isFinite(input.manualMonthlyCents);
  const hasAnyManualAnnual =
    annuals.length > 0 &&
    resolvedManualAnnuals.some((value) => value !== undefined);

  if (canAttempt && hasManualMonthly) {
    regularMonthlyCents = input.manualMonthlyCents!;
    finalMonthlyCents = regularMonthlyCents;
    scenarioAnnuals = annuals.map((payment, idx) => ({
      ...payment,
      amountCents: resolvedManualAnnuals[idx] ?? payment.amountCents ?? null,
    }));
    if (scenarioAnnuals.some((payment) => payment.amountCents === null)) {
      warnings.push("Informe o valor de todas as intermediárias para completar a conferência.");
    } else {
      total =
        safeActCents +
        count! * regularMonthlyCents +
        scenarioAnnuals.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);
    }
  } else if (canAttempt && hasAnyManualAnnual) {
    // Usuário editou manualmente uma ou mais anuais sem fixar a mensal:
    // respeita as anuais manuais e distribui o saldo restante nas demais parcelas.
    const manualSum = resolvedManualAnnuals.reduce<number>(
      (sum, val) => (val !== undefined ? sum + val : sum),
      0,
    );
    const autoAnnualCount = resolvedManualAnnuals.filter((val) => val === undefined).length;
    const remainingForAuto = availableForInstallments - manualSum;
    const autoDenominator = (count ?? 0) + autoAnnualCount * effectiveAnnualFactor;

    if (remainingForAuto < 0) {
      scenarioAnnuals = annuals.map((p, idx) => ({
        ...p,
        amountCents: resolvedManualAnnuals[idx] ?? 0,
      }));
      regularMonthlyCents = (count ?? 0) > 0 ? 0 : null;
      finalMonthlyCents = (count ?? 0) > 0 ? 0 : null;
      total = safeActCents + scenarioAnnuals.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);
      warnings.push("A soma das intermediárias manuais ultrapassa o saldo pré-chaves disponível.");
    } else if (autoDenominator > 0) {
      const distributed =
        (count ?? 0) > 0
          ? distributeAutoWithMonthlies({
              safeActCents,
              availableForInstallments,
              availableForAuto: remainingForAuto,
              count: count!,
              annuals,
              resolvedManualAnnuals,
              effectiveAnnualFactor,
              denominator: autoDenominator,
            })
          : distributeAutoAnnualsOnly({
              safeActCents,
              availableForInstallments,
              availableForAuto: remainingForAuto,
              autoAnnualCount,
              annuals,
              resolvedManualAnnuals,
            });
      regularMonthlyCents = distributed.regularMonthlyCents;
      finalMonthlyCents = distributed.finalMonthlyCents;
      roundingAdjustmentCents = distributed.roundingAdjustmentCents;
      scenarioAnnuals = distributed.annualPayments;
      total = distributed.total;
      if (roundingAdjustmentCents !== 0) {
        warnings.push(
          `Ajuste residual de arredondamento de R$ ${(roundingAdjustmentCents / 100).toFixed(2).replace(".", ",")} incorporado na última parcela; conferir com o espelho.`,
        );
      }
    } else {
      regularMonthlyCents = (count ?? 0) > 0 ? 0 : null;
      finalMonthlyCents = (count ?? 0) > 0 ? 0 : null;
      scenarioAnnuals = annuals.map((p, idx) => ({
        ...p,
        amountCents: resolvedManualAnnuals[idx] ?? 0,
      }));
      total = safeActCents + scenarioAnnuals.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);
    }
  } else if (canAttempt && denominator > 0) {
    if ((count ?? 0) > 0 || scenarioAnnuals.length > 0) {
      const noManualAnnuals = annuals.map(() => undefined);
      const distributed =
        (count ?? 0) > 0
          ? distributeAutoWithMonthlies({
              safeActCents,
              availableForInstallments,
              availableForAuto: availableForInstallments,
              count: count!,
              annuals,
              resolvedManualAnnuals: noManualAnnuals,
              effectiveAnnualFactor,
              denominator,
            })
          : distributeAutoAnnualsOnly({
              safeActCents,
              availableForInstallments,
              availableForAuto: availableForInstallments,
              autoAnnualCount: annualCount,
              annuals,
              resolvedManualAnnuals: noManualAnnuals,
            });
      regularMonthlyCents = distributed.regularMonthlyCents;
      finalMonthlyCents = distributed.finalMonthlyCents;
      roundingAdjustmentCents = distributed.roundingAdjustmentCents;
      scenarioAnnuals = distributed.annualPayments;
      total = distributed.total;
    } else {
      regularMonthlyCents = null;
      finalMonthlyCents = null;
      total = safeActCents;
    }
    if (roundingAdjustmentCents !== 0) {
      warnings.push(
        `Ajuste residual de arredondamento de R$ ${(roundingAdjustmentCents / 100).toFixed(2).replace(".", ",")} incorporado na última parcela; conferir com o espelho.`,
      );
    }
  } else if (canAttempt && denominator === 0 && availableForInstallments === 0) {
    regularMonthlyCents = null;
    finalMonthlyCents = null;
    scenarioAnnuals = annuals.map((payment) => ({ ...payment, amountCents: 0 }));
    total = safeActCents;
  }

  if (finalMonthlyCents !== null && finalMonthlyCents < 0) {
    warnings.push("A última mensal ficou negativa devido ao saldo muito baixo em relação às parcelas/anuais; ajuste o ato ou as intermediárias.");
  }

  if (
    count === 0 &&
    input.deliveryDate &&
    isShortOrImmediateDelivery(input.deliveryDate, input.shortFlowText, input.actDate) &&
    !input.manualAct
  ) {
    warnings.push("Entrega pronta/curta: não presumir fluxo. Cadastre a condição real da mesa antes de apresentar parcelas.");
  }

  const targetDifference = total === null ? null : targetCentsDifference(total, safeTargetCents);
  const effectiveMonthlyForMetrics =
    count === 0
      ? null
      : count === 1 && finalMonthlyCents !== null
        ? finalMonthlyCents
        : regularMonthlyCents;

  const percent =
    effectiveMonthlyForMetrics === null ||
    effectiveMonthlyForMetrics < 0 ||
    safeIncomeCents === null ||
    safeIncomeCents <= 0
      ? null
      : percentOf(effectiveMonthlyForMetrics, safeIncomeCents);

  const annualMultiples = scenarioAnnuals.map((payment) => {
    const multiple =
      effectiveMonthlyForMetrics !== null &&
      effectiveMonthlyForMetrics > 0 &&
      payment.amountCents !== null
        ? payment.amountCents / effectiveMonthlyForMetrics
        : null;
    const withinRange = multiple !== null && multiple >= 3 - 0.001 && multiple <= 4 + 0.001;
    if (multiple !== null && !withinRange) {
      warnings.push(
        `A anual de ${payment.year} equivale a ${multiple.toFixed(2)}× a mensal; a referência operacional é de 3× a 4×.`,
      );
    }
    return { id: payment.id, multiple, withinRange };
  });

  if (
    count !== null &&
    count > 0 &&
    effectiveMonthlyForMetrics !== null &&
    safeIncomeCents &&
    percent !== null &&
    percent > 30 &&
    percent <= 50
  ) {
    warnings.push(`Mensal compromete ${percent.toFixed(1)}% da renda familiar: acima da referência de conforto de 30%.`);
  }
  if (percent !== null && percent > 50) {
    warnings.push(`Mensal compromete ${percent.toFixed(1)}% da renda familiar: acima do limite operacional de 50%.`);
  }
  if (scenarioAnnuals.some((p) => p.amountCents !== null && p.amountCents > 1_500_000)) {
    warnings.push("Há anual acima da referência histórica de R$ 15.000,00; confirme a capacidade com o consultor.");
  }

  const amountsValid =
    priceIsFinite &&
    targetIsFinite &&
    actIsFinite &&
    countIsFinite &&
    manualMonthlyValid &&
    manualAnnualsValid &&
    validAnnualFactor &&
    safePriceCents > 0 &&
    (regularMonthlyCents ?? 0) >= 0 &&
    (finalMonthlyCents ?? 0) >= 0 &&
    scenarioAnnuals.every((payment) => payment.amountCents === null || payment.amountCents >= 0);

  const canCalculate =
    total !== null &&
    count !== null &&
    count >= 0 &&
    timingErrors.length === 0 &&
    safeActCents >= 0 &&
    safeActCents <= safeTargetCents &&
    !belowMinimumAct &&
    amountsValid;

  return {
    targetCents: safeTargetCents,
    actCents: safeActCents,
    actPercent: safePriceCents > 0 ? percentOf(safeActCents, safePriceCents) : null,
    actDate: { ...input.actDate },
    monthlyCount: count,
    regularMonthlyCents,
    finalMonthlyCents,
    annualPayments: scenarioAnnuals,
    scheduledTotalCents: total,
    differenceCents: targetDifference,
    monthlyIncomePercent: percent,
    roundingAdjustmentCents,
    annualMultiples,
    timingErrors,
    warnings: [...new Set(warnings)],
    canCalculate,
    isBalanced: targetDifference === 0 && timingErrors.length === 0 && !belowMinimumAct && amountsValid,
    withinMonthlyLimit50: percent === null ? null : percent <= 50,
  };
};

const targetCentsDifference = (actual: number, target: number): number => actual - target;

export const calculateAll = (input: CalculationInput): FullCalculation => {
  const warnings: string[] = [];
  const priceIsFinite = Number.isFinite(input.priceCents);
  const safePriceCents = priceIsFinite && input.priceCents > 0 ? input.priceCents : 0;
  if (!priceIsFinite || input.priceCents <= 0) {
    warnings.push("Informe um preço total maior que zero para calcular a proposta.");
  }

  const financingNotNull = input.financingAmountCents !== null;
  const financingIsFinite = !financingNotNull || Number.isFinite(input.financingAmountCents);
  const safeFinancingInput = financingNotNull && financingIsFinite ? input.financingAmountCents : null;
  if (!financingIsFinite) {
    warnings.push("O financiamento informado é inválido; revise o valor do GPM/PRICE.");
  }

  const cap80 = safePriceCents > 0 ? Math.floor(safePriceCents * 0.8) : 0;
  const financingAboveCap = safeFinancingInput !== null && safeFinancingInput > cap80;
  const financingExceedsPrice =
    safePriceCents > 0 && safeFinancingInput !== null && safeFinancingInput > safePriceCents;
  const financingManualOverride = Boolean(input.financingManualOverride && financingAboveCap && !financingExceedsPrice);
  const financingCapped = financingAboveCap && !financingManualOverride && !financingExceedsPrice;
  const financingInvalid =
    !financingIsFinite || (safeFinancingInput !== null && safeFinancingInput < 0) || financingExceedsPrice;

  const financingUsedCents =
    safeFinancingInput === null || financingInvalid || safePriceCents <= 0
      ? null
      : financingManualOverride
        ? safeFinancingInput
        : Math.min(safeFinancingInput, cap80);

  if (financingExceedsPrice) {
    warnings.push("O financiamento informado supera 100% do preço do imóvel; revise o valor do GPM/PRICE.");
  }
  if (financingCapped) {
    warnings.push("A simulação GPM supera 80% do preço; o cálculo limita o financiamento à cota máxima de 80% até confirmação.");
  }
  if (financingManualOverride) {
    warnings.push("O consultor manteve manualmente um financiamento acima de 80%; valor usado apenas como premissa, confirmar com a Caixa.");
  }
  if (safeFinancingInput !== null && safeFinancingInput < 0) {
    warnings.push("O financiamento informado não pode ser negativo; corrija o valor do GPM/PRICE.");
  }
  if (financingUsedCents === null && !financingExceedsPrice && financingIsFinite) {
    warnings.push("Informe o financiamento estimado da simulação GPM/PRICE para calcular o fluxo Caixa.");
  }
  if ((!Number.isFinite(input.annualFactor) || input.annualFactor <= 0) && financingUsedCents === null) {
    warnings.push("Fator das anuais inválido; informe um multiplicador positivo (referência de 3× a 4×).");
  }

  const safeIncomeCents =
    input.incomeCents !== null && Number.isFinite(input.incomeCents) ? input.incomeCents : null;
  const safeAvailableActCents =
    input.availableActCents !== null && Number.isFinite(input.availableActCents) ? input.availableActCents : null;
  const robustActIsFinite = Number.isFinite(input.robustActCents);
  const safeRobustActCents = robustActIsFinite ? input.robustActCents : 0;
  if (!robustActIsFinite) {
    warnings.push("O ato robusto informado é inválido; revise o valor.");
  }

  const financingPercent =
    financingUsedCents === null || safePriceCents <= 0 ? null : percentOf(financingUsedCents, safePriceCents);
  const equityTargetCents = financingUsedCents === null ? null : safePriceCents - financingUsedCents;
  const minimumActCents = minimumActForPrice(safePriceCents);
  const minimumActForCaixa =
    equityTargetCents !== null ? Math.min(minimumActCents, Math.max(0, equityTargetCents)) : minimumActCents;

  if (equityTargetCents !== null && equityTargetCents < minimumActCents) {
    warnings.push(
      `Saldo de recursos próprios (${formatBRL(equityTargetCents)}) é menor que o ato mínimo padrão de 2,5% (${formatBRL(minimumActCents)}); premissa de ato ajustada ao saldo disponível.`,
    );
  }

  const shortFlow = isShortOrImmediateDelivery(input.deliveryDate, input.readyText, input.actDate);
  const scheduleUsable = input.deliveryDate !== null && !shortFlow;
  if (shortFlow && !input.actualShortFlowConfirmed) {
    warnings.push("Entrega pronta ou de curtíssimo prazo (até 3 meses): informe a condição real da mesa; fluxo longo/anuais não foram presumidos.");
  }
  const canUseSchedule = scheduleUsable || input.actualShortFlowConfirmed;
  const monthlyCount = canUseSchedule ? input.monthlyCount : null;
  const annualPayments = canUseSchedule ? input.annualPayments : [];

  const base = {
    priceCents: safePriceCents,
    incomeCents: safeIncomeCents,
    monthlyCount,
    annualPayments,
    annualFactor: input.annualFactor,
    deliveryDate: input.deliveryDate,
    actDate: input.actDate,
    shortFlowText: input.readyText,
  };
  const robust =
    equityTargetCents === null
      ? null
      : calculateFlow({
          ...base,
          targetCents: equityTargetCents,
          actCents: safeRobustActCents,
          manualMonthlyCents: input.caixaManualMonthlyCents,
          manualAnnualCents: input.caixaManualAnnualCents,
          manualAct: true,
          minimumActCents: minimumActForCaixa,
        });
  const minimum =
    equityTargetCents === null
      ? null
      : calculateFlow({
          ...base,
          targetCents: equityTargetCents,
          actCents: minimumActForCaixa,
          minimumActCents: minimumActForCaixa,
        });

  const directPrePercent = Number.isFinite(input.directPrePercent) ? input.directPrePercent : 0;
  const directPercentValid =
    Number.isFinite(input.directPrePercent) && directPrePercent >= 0 && directPrePercent <= 100;
  const directPostPercent = directPercentValid ? Math.max(0, Math.min(100, 100 - directPrePercent)) : 100;
  const directPreCents =
    safePriceCents > 0 && directPercentValid ? roundCents((safePriceCents * directPrePercent) / 100) : 0;
  const directPostCents = Math.max(0, safePriceCents - directPreCents);
  const minimumActForDirect = Math.min(minimumActCents, Math.max(0, directPreCents));
  const directMonthlyCount = canUseSchedule ? (input.directMonthlyCount ?? monthlyCount) : null;
  const directDates = canUseSchedule ? (input.directAnnualPayments ?? annualPayments) : [];

  const directBase = {
    priceCents: safePriceCents,
    incomeCents: safeIncomeCents,
    monthlyCount: directMonthlyCount,
    annualPayments: directDates,
    annualFactor: input.annualFactor,
    deliveryDate: input.deliveryDate,
    actDate: input.actDate,
    shortFlowText: input.readyText,
  };
  const directRobust = input.includeDirect
    ? calculateFlow({
        ...directBase,
        targetCents: directPreCents,
        actCents: safeRobustActCents,
        manualMonthlyCents: input.directManualMonthlyCents,
        manualAnnualCents: input.directManualAnnualCents,
        manualAct: true,
        minimumActCents: minimumActForDirect,
      })
    : null;
  const directMinimum = input.includeDirect
    ? calculateFlow({
        ...directBase,
        targetCents: directPreCents,
        actCents: minimumActForDirect,
        minimumActCents: minimumActForDirect,
      })
    : null;

  let directReason = "";
  const directRatio = directRobust?.monthlyIncomePercent;
  if (!input.includeDirect) directReason = "Tabela Direta não selecionada.";
  else if (!directPercentValid) directReason = "O percentual pré-chaves deve ficar entre 0% e 100%.";
  else if (shortFlow && !input.actualShortFlowConfirmed) directReason = "Entrega pronta/curta: condição real da mesa necessária.";
  else if (safeIncomeCents === null || safeIncomeCents <= 0) directReason = "Informe a renda familiar para avaliar o limite de 50%.";
  else if (!directRobust?.isBalanced) directReason = "Revise ato, parcelas e datas; a conferência pré-chaves não fecha ou tem pendências.";
  else if (directRatio === null || directRatio === undefined) {
    directReason =
      directRobust?.monthlyCount === 0
        ? "Fluxo sem mensais pré-chaves dentro do limite indicativo; condições pós-chaves não foram presumidas."
        : "Informe mês/ano de entrega e condições pré-chaves para calcular as mensais.";
  } else if (directRatio > 50) directReason = `Tabela Direta inviável: mensal de ${directRatio.toFixed(1)}% da renda (acima de 50%).`;
  else directReason = "Fluxo dentro do limite indicativo; condições pós-chaves não foram presumidas.";

  const directVisible = Boolean(
    input.includeDirect &&
      directPercentValid &&
      safeIncomeCents !== null &&
      safeIncomeCents > 0 &&
      directRobust?.isBalanced &&
      (directRobust.monthlyCount === 0 || (directRatio !== null && directRatio !== undefined && directRatio <= 50)) &&
      canUseSchedule,
  );
  if (input.includeDirect && directPercentValid && directPreCents < minimumActCents) {
    warnings.push(
      `Pré-chaves da Tabela Direta (${formatBRL(directPreCents)}) é menor que o ato mínimo padrão de 2,5% (${formatBRL(minimumActCents)}); piso de ato ajustado.`,
    );
  }
  if (!directPercentValid) {
    warnings.push("O percentual pré-chaves da Tabela Direta deve ficar entre 0% e 100%; revise o saldo pós-chaves.");
  }
  if (safeAvailableActCents !== null && safeRobustActCents > safeAvailableActCents) {
    warnings.push("Ato robusto excede o valor disponível informado pelo cliente.");
  }
  if (safeRobustActCents < minimumActForCaixa) {
    warnings.push("Ato robusto está abaixo do ato mínimo padrão de 2,5%.");
  }
  if (input.deliveryDate && input.actDate && compareDates(input.actDate, input.deliveryDate) >= 0) {
    warnings.push("O mês do ato deve ser anterior ao mês previsto para as chaves.");
  }

  return {
    priceCents: safePriceCents,
    financingInputCents: safeFinancingInput,
    financingUsedCents,
    financingCapped,
    financingPercent,
    equityTargetCents,
    minimumActCents,
    robust,
    minimum,
    directRobust,
    directMinimum,
    directPreCents,
    directPostCents,
    directPrePercent,
    directPostPercent,
    directPercentValid,
    directVisible,
    directReason,
    warnings: [...new Set(warnings)],
  };
};

export interface CalculatedSimulationEntry {
  simulation: SimulationRecord;
  client: ClientProfile | null;
  property: PortfolioUnit;
  priceCents: number;
  deliveryDate: PaymentDate | null;
  monthlyCount: number | null;
  calculation: FullCalculation;
}

/** Prepara e calcula uma SimulationRecord de forma unificada para Simulador, Comparador e Dashboard. */
export const calculateSimulationEntry = (
  simulation: SimulationRecord,
  client: ClientProfile | null,
  property: PortfolioUnit,
): CalculatedSimulationEntry => {
  const priceCents = simulation.priceOverrideCents ?? property.priceCents ?? property.priceLowCents ?? 0;
  const deliveryDate =
    simulation.deliveryOverride ??
    (property.deliveryYear && property.deliveryMonth
      ? { year: property.deliveryYear, month: property.deliveryMonth }
      : null);
  const deliveryTextForCalculation = property.deliveryDateSource ? "" : property.deliveryText;
  const shortFlow = isShortOrImmediateDelivery(deliveryDate, deliveryTextForCalculation, simulation.actDate);
  const autoMonthlyCount = deliveryDate && !shortFlow ? countMonthlyPayments(simulation.actDate, deliveryDate) : null;
  const rawMonthlyCount = simulation.monthlyCountOverride ?? autoMonthlyCount;
  const monthlyCount =
    rawMonthlyCount === null || !Number.isFinite(rawMonthlyCount)
      ? null
      : rawMonthlyCount < 0
        ? Math.trunc(rawMonthlyCount)
        : Math.floor(rawMonthlyCount);
  const autoAnnuals: AnnualPayment[] =
    deliveryDate && !shortFlow
      ? suggestAnnualDates(simulation.actDate, deliveryDate).map((date) => ({
          id: makeAnnualPaymentId(date.year, date.month),
          year: date.year,
          month: date.month,
          amountCents: null,
        }))
      : [];
  const annualPayments = simulation.annualDatesOverride ?? autoAnnuals;
  const robustActCents = simulation.robustActCents ?? suggestRobustAct(priceCents, client?.availableActCents ?? null);

  const calculation = calculateAll({
    priceCents,
    incomeCents: client?.incomeFamilyCents ?? null,
    financingAmountCents: simulation.financingAmountCents,
    financingManualOverride: simulation.financingManualOverride,
    firstPriceInstallmentCents: simulation.firstPriceInstallmentCents,
    actDate: simulation.actDate,
    deliveryDate,
    readyText: deliveryTextForCalculation,
    monthlyCount,
    annualPayments,
    annualFactor: simulation.annualFactor,
    robustActCents,
    availableActCents: client?.availableActCents ?? null,
    caixaManualMonthlyCents: simulation.manualAmounts.caixaMonthlyCents ?? null,
    caixaManualAnnualCents: simulation.manualAmounts.caixaAnnualCents,
    directManualMonthlyCents: simulation.manualAmounts.directMonthlyCents ?? null,
    directManualAnnualCents: simulation.manualAmounts.directAnnualCents,
    directPrePercent: simulation.directPrePercent,
    directMonthlyCount: simulation.directMonthlyCountOverride,
    directAnnualPayments: simulation.directAnnualDatesOverride ?? undefined,
    includeDirect: simulation.includeDirect,
    actualShortFlowConfirmed: simulation.actualShortFlowConfirmed,
  });

  return {
    simulation,
    client,
    property,
    priceCents,
    deliveryDate,
    monthlyCount,
    calculation,
  };
};
