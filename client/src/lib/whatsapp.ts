import type { BrokerProfile, ClientProfile, PaymentDate } from "./models";
import type { CalculatedSimulationEntry, FlowScenario, FullCalculation } from "./calculator";
import type { PortfolioUnit } from "../data/portfolio";
import { formatBRL, formatNumber } from "./money";
import { listMonthlyDates, monthLabelCapitalized } from "./schedule";

export interface MessageContext {
  client: ClientProfile | null;
  property: PortfolioUnit;
  priceCents: number;
  deliveryDate: PaymentDate | null;
  deliveryIsPremise: boolean;
  priceIsPremise: boolean;
  actDate: PaymentDate;
  deliveryText: string;
  monthsCount: number | null;
  calculation: FullCalculation;
  financingTermMonths: number | null;
  financingLine: string;
  financingSystem: string;
  financingRate: string;
  firstPriceInstallmentCents: number | null;
  incomeCents: number | null;
  includeFGTSNote: boolean;
  mode: "caixa" | "direta" | "ambas";
  brokerProfile?: BrokerProfile;
  gpmReportedSubsidyCents?: number | null;
  gpmReportedFees?: string;
  gpmReportedQuotaPercent?: number | null;
  gpmReportedIncomeCommitmentPercent?: number | null;
  hideIncome?: boolean;
}

const sanitizeInline = (value: string): string => value.replace(/[\r\n]+/g, " ").replace(/[*_~`]/g, "").trim();

/**
 * Monta link `https://wa.me/...` tratando corretamente DDD 55 (RS):
 * remove caracteres não numéricos e zeros à esquerda (`021...` -> `21...`),
 * considerando DDI `55` já presente apenas quando `digits.length >= 12 && digits.startsWith("55")`.
 */
export const formatWhatsappHref = (phone: string, text: string): string => {
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  const encoded = encodeURIComponent(text);
  if (!digits) return `https://wa.me/?text=${encoded}`;
  const normalized = digits.length >= 12 && digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${normalized}?text=${encoded}`;
};

const formatPercentConsistent = (value: number): string =>
  Number.isInteger(value) ? formatNumber(value, 0) : formatNumber(value, 1);

const formatUnitArea = (unit: PortfolioUnit): string => {
  if (unit.areaM2) return `${formatNumber(unit.areaM2, 0)} m²`;
  if (unit.areaText?.trim()) return sanitizeInline(unit.areaText);
  return "";
};

const formatTerm = (months: number | null): string | null => {
  if (!months || months <= 0) return null;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years && rest) return `${years} anos e ${rest} meses`;
  if (years) return `${years} ${years === 1 ? "ano" : "anos"}`;
  return `${months} ${months === 1 ? "mês" : "meses"}`;
};

const installmentLine = (scenario: FlowScenario, prefix: string, hideIncome = false): string[] => {
  const lines: string[] = [];
  lines.push(
    `• *${prefix}:* Ato de *${formatBRL(scenario.actCents)}*${scenario.actPercent !== null ? ` (${formatNumber(scenario.actPercent, 1)}% do preço total)` : ""}`,
  );
  if (scenario.monthlyCount && scenario.regularMonthlyCents !== null) {
    const ratio =
      !hideIncome && scenario.monthlyIncomePercent !== null
        ? ` _(${formatNumber(scenario.monthlyIncomePercent, 1)}% da renda)_`
        : "";
    lines.push(`  + ${scenario.monthlyCount} ${scenario.monthlyCount === 1 ? "mensal" : "mensais"} de *${formatBRL(scenario.regularMonthlyCents)}*${ratio}`);
    if (scenario.finalMonthlyCents !== null && scenario.finalMonthlyCents !== scenario.regularMonthlyCents) {
      lines.push(`  _Última mensal com ajuste de arredondamento: ${formatBRL(scenario.finalMonthlyCents)}._`);
    }
  }
  if (scenario.annualPayments.length) {
    const annuals = scenario.annualPayments
      .map((payment) => `${payment.year} de *${formatBRL(payment.amountCents)}*`)
      .join("; ");
    lines.push(`  + ${scenario.annualPayments.length} anuais: ${annuals}`);
  }
  return lines;
};

export const generateWhatsAppMessage = (
  ctx: MessageContext,
  hideIncome?: boolean | { hideIncome?: boolean },
): string => {
  const omitIncome =
    typeof hideIncome === "boolean"
      ? hideIncome
      : Boolean(hideIncome?.hideIncome ?? ctx.hideIncome ?? false);
  const unit = ctx.property;
  const brokerName = sanitizeInline(ctx.brokerProfile?.name || "Lucas Silva");
  const brokerCreci = ctx.brokerProfile?.creci?.trim() ? ` (${sanitizeInline(ctx.brokerProfile.creci)})` : "";
  const clientName = ctx.client?.name ? sanitizeInline(ctx.client.name) : "";
  const lines: string[] = [
    `Olá${clientName ? `, ${clientName}` : ""}! Aqui é *${brokerName}*${brokerCreci}, da consultoria da *Cury Construtora* no Rio de Janeiro. 😊`,
    "",
    "Preparei uma pré-simulação ilustrativa. _Valores sujeitos à disponibilidade de unidades, à tabela vigente, ao cronograma oficial e à análise da Caixa/mesa comercial. Esta simulação não representa aprovação ou condição definitiva._",
    "",
    "━━━━━━━━━━━━━━━",
  ];

  if (ctx.mode !== "direta") {
    lines.push("💰 *Pré-simulação Caixa (PRICE/GPM)*");
    if (!omitIncome && ctx.incomeCents !== null && ctx.incomeCents > 0) {
      lines.push(`• Renda familiar: *${formatBRL(ctx.incomeCents)}*`);
    }
    if (ctx.calculation.financingUsedCents !== null) {
      const above80 = ctx.calculation.financingPercent !== null && ctx.calculation.financingPercent > 80.01;
      const quotaNote = above80
        ? `premissa manual de ${formatNumber(ctx.calculation.financingPercent, 1)}% do imóvel — acima da cota padrão de 80%, sujeita à avaliação e análise da Caixa`
        : "cota máxima operacional de 80% do imóvel, sujeita à avaliação e análise";
      lines.push(`• Financiamento estimado: *${formatBRL(ctx.calculation.financingUsedCents)}* (${quotaNote})`);
    }
    if (ctx.firstPriceInstallmentCents !== null) lines.push(`• 1ª parcela PRICE estimada: *${formatBRL(ctx.firstPriceInstallmentCents)}*`);
    const term = formatTerm(ctx.financingTermMonths);
    const cleanLine = ctx.financingLine ? sanitizeInline(ctx.financingLine) : "";
    const cleanSystem = ctx.financingSystem ? sanitizeInline(ctx.financingSystem) : "";
    if (term || cleanLine || cleanSystem) {
      lines.push(`• Prazo/linha informados: ${[term, cleanLine, cleanSystem].filter(Boolean).join(" · ") || "a confirmar"}`);
    }
    lines.push("");
  }

  const cleanDeliveryText = ctx.deliveryText ? sanitizeInline(ctx.deliveryText) : "";
  const deliveryBase = ctx.deliveryDate
    ? `${monthLabelCapitalized(ctx.deliveryDate)}${ctx.monthsCount !== null ? ` (${ctx.monthsCount} ${ctx.monthsCount === 1 ? "mensal" : "mensais"} até as chaves)` : ""}`
    : `${cleanDeliveryText || "Prazo de entrega a confirmar"} _[A CONFIRMAR]_`;
  const delivery = ctx.deliveryIsPremise
    ? `${deliveryBase} _[A CONFIRMAR${ctx.deliveryDate ? " — MÊS HIPOTÉTICO" : ""}]_`
    : deliveryBase;
  const neighborhood = unit.neighborhood ? ` — ${sanitizeInline(unit.neighborhood)}` : "";
  const areaLabel = formatUnitArea(unit);
  const area = areaLabel ? ` · ${areaLabel}` : "";
  lines.push(`🏢 *${sanitizeInline(unit.project)}*${neighborhood}`);
  lines.push(`${sanitizeInline(unit.typology)}${unit.parking === true ? " · com vaga" : unit.parking === false ? " · sem vaga" : ""}${area}`);
  lines.push(`Preço: *A partir de ${formatBRL(ctx.priceCents)}*${ctx.priceIsPremise ? " _[PREMISSA — confirme valor e unidade na tabela vigente]_" : ""}`);
  lines.push(`Entrega prevista: ${delivery}`);
  lines.push("");

  if (ctx.mode !== "direta") {
    lines.push("*Opção A — Financiamento Caixa*");
    const robust = ctx.calculation.robust;
    const minimum = ctx.calculation.minimum;
    if (robust && robust.canCalculate) lines.push(...installmentLine(robust, "Com Ato Robusto", omitIncome));
    else lines.push("• Condição das parcelas de entrada pendente de confirmação do cronograma/mesa.");
    if (minimum && minimum.canCalculate) {
      lines.push("• 💡 *Com Ato Mínimo (2,5%):*");
      lines.push(
        ...installmentLine(minimum, "Comparativo", omitIncome).map((line) =>
          line.replace("• *Comparativo:* ", "  ").replace(/^  \+/, "  +"),
        ),
      );
    }
    lines.push("");
  }

  if (ctx.mode !== "caixa") {
    const direct = ctx.calculation.directRobust;
    if (ctx.calculation.directVisible && direct) {
      const prePct = formatPercentConsistent(ctx.calculation.directPrePercent);
      const postPct = formatPercentConsistent(ctx.calculation.directPostPercent);
      lines.push(`*Opção B — Tabela Direta Cury (${prePct}% pré-chaves / ${postPct}% pós-chaves)*`);
      lines.push(`• Pré-chaves (${prePct}% — *${formatBRL(ctx.calculation.directPreCents)}*):`);
      lines.push(
        ...installmentLine(direct, "Com Ato Robusto", omitIncome).map((line) =>
          line.replace("• *Com Ato Robusto:*", "  •"),
        ),
      );
      lines.push(`• Pós-chaves direto com a Cury (${postPct}%): *${formatBRL(ctx.calculation.directPostCents)}*`);
      lines.push("");
    }
  }

  if (ctx.includeFGTSNote) {
    lines.push("📌 O FGTS não foi abatido da entrada e poderá ser avaliado na etapa bancária para amortização, conforme os requisitos vigentes.");
    lines.push("");
  }
  lines.push("Qual região ou planta faz mais sentido para você? 🙂");
  return lines.join("\n");
};

const effectiveComparisonMonthlyCents = (scenario: FlowScenario): number | null =>
  scenario.monthlyCount === 1
    ? (scenario.finalMonthlyCents ?? scenario.regularMonthlyCents)
    : scenario.regularMonthlyCents;

const formatComparisonAnnualPart = (annualPayments: FlowScenario["annualPayments"]): string => {
  if (!annualPayments.length) return "";
  if (annualPayments.length === 1) {
    return `1 anual de *${formatBRL(annualPayments[0].amountCents)}*`;
  }
  const uniqueAmounts = new Set(annualPayments.map((payment) => payment.amountCents));
  if (uniqueAmounts.size === 1) {
    return `${annualPayments.length} anuais de *${formatBRL(annualPayments[0].amountCents)}*`;
  }
  const breakdown = annualPayments
    .map((payment) => `${payment.year}: *${formatBRL(payment.amountCents)}*`)
    .join(", ");
  return `${annualPayments.length} anuais (${breakdown})`;
};

const formatComparisonScenarioSummary = (scenario: FlowScenario): string => {
  const parts = [`Ato *${formatBRL(scenario.actCents)}*`];
  if (scenario.monthlyCount && scenario.monthlyCount > 0) {
    parts.push(`${scenario.monthlyCount}x *${formatBRL(effectiveComparisonMonthlyCents(scenario))}*`);
  }
  const annualPart = formatComparisonAnnualPart(scenario.annualPayments);
  if (annualPart) parts.push(annualPart);
  return parts.join(" + ");
};

export const generateComparisonWhatsAppMessage = (
  entries: CalculatedSimulationEntry[],
  brokerProfile?: BrokerProfile,
): string => {
  const brokerName = sanitizeInline(brokerProfile?.name || "Lucas Silva");
  const clientName = entries[0]?.client?.name ? sanitizeInline(entries[0].client.name) : "";
  const lines: string[] = [
    `Olá${clientName ? `, ${clientName}` : ""}! Aqui é *${brokerName}*, da consultoria *Cury Construtora*. 😊`,
    "",
    `Preparei um comparativo com *${entries.length} ${entries.length === 1 ? "opção" : "opções"}* para avaliarmos juntos:`,
    "_Valores ilustrativos sujeitos à tabela vigente, disponibilidade de unidades e análise de crédito._",
    "",
  ];

  entries.forEach((entry, index) => {
    const { property, priceCents, deliveryDate, calculation } = entry;
    const areaLabel = formatUnitArea(property);
    const delivery = deliveryDate
      ? monthLabelCapitalized(deliveryDate)
      : sanitizeInline(property.deliveryText || "") || "A confirmar";
    lines.push(`*${index + 1}. ${sanitizeInline(property.project)}*${property.neighborhood ? ` — ${sanitizeInline(property.neighborhood)}` : ""}`);
    lines.push(`   ${sanitizeInline(property.typology)}${areaLabel ? ` · ${areaLabel}` : ""} · Entrega: ${delivery}`);
    lines.push(`   Preço referencial: *${formatBRL(priceCents)}*`);
    if (calculation.robust?.canCalculate) {
      lines.push(`   • Caixa (Ato Robusto): ${formatComparisonScenarioSummary(calculation.robust)}`);
    } else if (calculation.financingUsedCents !== null) {
      lines.push(`   • Financiamento estimado: *${formatBRL(calculation.financingUsedCents)}* (parcelas pendentes de cronograma)`);
    }
    if (calculation.directVisible && calculation.directRobust) {
      lines.push(
        `   • Tabela Direta: ${formatComparisonScenarioSummary(calculation.directRobust)} (pós-chaves *${formatBRL(calculation.directPostCents)}*)`,
      );
    }
    lines.push("");
  });

  lines.push("Qual dessas opções faz mais sentido para avançarmos? 🙂");
  return lines.join("\n");
};

const formatMonthlySummaryLine = (scenario: FlowScenario, actDate: PaymentDate): string => {
  if (scenario.monthlyCount === 0) {
    return "Mensais: 0 (fluxo apenas com ato/anuais)";
  }
  const monthlyCents = effectiveComparisonMonthlyCents(scenario);
  const adjustment =
    scenario.monthlyCount !== 1 &&
    scenario.finalMonthlyCents !== null &&
    scenario.finalMonthlyCents !== scenario.regularMonthlyCents
      ? ` (última mensal ajustada: ${formatBRL(scenario.finalMonthlyCents)})`
      : "";
  const ratio =
    scenario.monthlyIncomePercent !== null
      ? `${formatNumber(scenario.monthlyIncomePercent, 1)}% da renda familiar`
      : "renda não verificada";
  const dates = scenario.monthlyCount
    ? ` | vencimentos: ${listMonthlyDates(actDate, scenario.monthlyCount).map(monthLabelCapitalized).join(", ")}`
    : "";
  return `Mensais: ${scenario.monthlyCount ?? "a confirmar"} × ${formatBRL(monthlyCents)}${adjustment} (${ratio})${dates}`;
};

export const buildInternalSummary = (ctx: MessageContext): string => {
  const { calculation: c, property, deliveryDate } = ctx;
  const areaText = formatUnitArea(property) || "metragem não informada";
  const lines = [
    "CONFERÊNCIA INTERNA — SIMULAÇÃO ILUSTRATIVA",
    `Cliente: ${ctx.client?.name || "não identificado"}${ctx.client?.phone ? ` | Contato: ${ctx.client.phone}` : ""}`,
    `Empreendimento: ${property.project} | ${property.typology} | ${areaText}`,
    `Preço da simulação: ${formatBRL(ctx.priceCents)} | Fonte do catálogo: ${property.source} (${property.sourceDate})`,
    `Entrega: ${deliveryDate ? `${monthLabelCapitalized(deliveryDate)}${ctx.deliveryIsPremise ? " [A CONFIRMAR — MÊS HIPOTÉTICO]" : ""}` : `${ctx.deliveryText || "não informada"} [A CONFIRMAR]`}`,
    `Premissa de preço: ${ctx.priceIsPremise ? "valor alterado/selecionado como referência; confirmar no espelho" : "preço da unidade selecionada; confirmar vigência"}`,
    `Renda familiar: ${ctx.incomeCents !== null ? formatBRL(ctx.incomeCents) : "não informada"}`,
    `Financiamento Caixa usado: ${c.financingUsedCents !== null ? formatBRL(c.financingUsedCents) : "não informado"} | Cota: ${c.financingPercent !== null ? `${formatNumber(c.financingPercent, 1)}%` : "—"}`,
    `Parâmetros PRICE informados: 1ª prestação ${ctx.firstPriceInstallmentCents !== null ? formatBRL(ctx.firstPriceInstallmentCents) : "—"} | prazo ${formatTerm(ctx.financingTermMonths) ?? "—"} | linha ${ctx.financingLine || "—"} | sistema ${ctx.financingSystem || "—"} | taxa ${ctx.financingRate || "—"}`,
    `GPM transcrito (informativo, não aplicado como subsídio/aprovação): subsídio ${ctx.gpmReportedSubsidyCents != null ? formatBRL(ctx.gpmReportedSubsidyCents) : "—"} | cota reportada ${ctx.gpmReportedQuotaPercent != null ? `${formatNumber(ctx.gpmReportedQuotaPercent, 2)}%` : "—"} | comprometimento reportado ${ctx.gpmReportedIncomeCommitmentPercent != null ? `${formatNumber(ctx.gpmReportedIncomeCommitmentPercent, 2)}%` : "—"}`,
    `Taxas/encargos reportados: ${ctx.gpmReportedFees || "não informados"}`,
    `Recursos próprios Caixa: ${c.equityTargetCents !== null ? formatBRL(c.equityTargetCents) : "—"}`,
    "",
    "ATO ROBUSTO",
    ...(c.robust
      ? [
          `Ato: ${formatBRL(c.robust.actCents)} (${formatNumber(c.robust.actPercent, 1)}% do preço total)`,
          formatMonthlySummaryLine(c.robust, ctx.actDate),
          `Anuais: ${c.robust.annualPayments.length ? c.robust.annualPayments.map((p) => `${p.year}/${String(p.month).padStart(2, "0")} ${formatBRL(p.amountCents)}`).join(" · ") : "nenhuma sugerida"}`,
          `Total previsto: ${formatBRL(c.robust.scheduledTotalCents)} | Diferença vs alvo: ${formatBRL(c.robust.differenceCents)}`,
        ]
      : ["Pendente de financiamento GPM ou calendário de entrega."]),
    "",
    "COMPARATIVO — ATO MÍNIMO 2,5%",
    ...(c.minimum
      ? [
          `Ato: ${formatBRL(c.minimum.actCents)} | ${formatMonthlySummaryLine(c.minimum, ctx.actDate)}`,
          `Anuais: ${c.minimum.annualPayments.length ? c.minimum.annualPayments.map((p) => `${p.year} ${formatBRL(p.amountCents)}`).join(" · ") : "nenhuma sugerida"}`,
          `Total: ${formatBRL(c.minimum.scheduledTotalCents)} | Diferença: ${formatBRL(c.minimum.differenceCents)}`,
        ]
      : ["Indisponível sem financiamento informado."]),
    "",
    `Tabela Direta ${c.directPrePercent === 55 ? "padrão" : "personalizada"}: pré ${formatNumber(c.directPrePercent, 1)}% = ${formatBRL(c.directPreCents)}; pós ${formatNumber(c.directPostPercent, 1)}% = ${formatBRL(c.directPostCents)}.`,
    `Tabela Direta: ${c.directReason}`,
    "",
    "ALERTAS / PENDÊNCIAS",
    ...(c.warnings.length ? c.warnings.map((warning) => `• ${warning}`) : ["• Conferência sem alerta estrutural."]),
    ...(c.robust?.warnings ?? []).map((warning) => `• ${warning}`),
    ...(c.robust?.timingErrors ?? []).map((error) => `• ${error}`),
    "[TABELA] Base de portfólio fornecida em nov/2026; confirmar tabela, unidade e cronograma oficial.",
    "[CONDICIONADO] Crédito, PRICE real, avaliação, FGTS, subsídio e aprovação dependem da análise vigente.",
  ];
  return lines.join("\n");
};

export type WhatsappStageTemplateKey =
  | "primeiro_contato"
  | "pos_triagem"
  | "envio_proposta"
  | "followup_negociacao"
  | "reativacao";

export const STAGE_WHATSAPP_TEMPLATES: Array<{
  key: WhatsappStageTemplateKey;
  label: string;
  description: string;
}> = [
  {
    key: "primeiro_contato",
    label: "1º Contato",
    description: "Apresentação inicial e abertura de conversa sobre região, quartos e momento de compra.",
  },
  {
    key: "pos_triagem",
    label: "Pós-triagem",
    description: "Confirma o recebimento do perfil e alinha o levantamento de opções compatíveis no catálogo.",
  },
  {
    key: "envio_proposta",
    label: "Envio de proposta",
    description: "Acompanha a pré-simulação ilustrativa reforçando tabela vigente, disponibilidade e análise bancária.",
  },
  {
    key: "followup_negociacao",
    label: "Follow-up em negociação",
    description: "Retoma o atendimento para tirar dúvidas de ato/fluxo ou convidar para visita ao stand.",
  },
  {
    key: "reativacao",
    label: "Reativação de lead",
    description: "Reaproximação consultiva para verificar se o plano de compra segue ativo e atualizar condições.",
  },
];

export const buildStageWhatsappMessage = (
  stage: WhatsappStageTemplateKey,
  client: ClientProfile,
  broker?: BrokerProfile,
  unitLabel?: string,
): string => {
  const clientName = client?.name ? sanitizeInline(client.name) : "";
  const greeting = `Olá${clientName ? `, ${clientName}` : ""}!`;
  const brokerName = sanitizeInline(broker?.name || "Lucas Silva");
  const brokerCreci = broker?.creci?.trim() ? ` (${sanitizeInline(broker.creci)})` : "";
  const safeUnit = unitLabel ? sanitizeInline(unitLabel) : "";
  const desiredArea = client?.preferences?.desiredAreas ? sanitizeInline(client.preferences.desiredAreas) : "";

  switch (stage) {
    case "primeiro_contato":
      return [
        `${greeting} Aqui é *${brokerName}*${brokerCreci}, da consultoria da *Cury Construtora*. 😊`,
        "",
        `Vi seu interesse em imóveis${desiredArea ? ` na região de *${desiredArea}*` : ""}${safeUnit ? ` (${safeUnit})` : ""} e queria entender o que faz mais sentido para você hoje: número de quartos, prazo de entrega e faixa de parcela confortável.`,
        "",
        "Quando podemos conversar rapidinho para montar uma pré-simulação ilustrativa para o seu perfil?",
      ].join("\n");

    case "pos_triagem":
      return [
        `${greeting} Aqui é *${brokerName}*${brokerCreci}. Obrigado por compartilhar suas preferências iniciais para a triagem!`,
        "",
        `Com base no que você informou${desiredArea ? ` (*${desiredArea}*)` : ""}, já estou selecionando as opções do catálogo que melhor conversam com o seu momento${safeUnit ? `, incluindo *${safeUnit}*` : ""}.`,
        "",
        "_Qualquer fluxo inicial é ilustrativo e sujeito à tabela vigente, disponibilidade e análise bancária oficial._ Prefere receber os cenários por aqui ou alinharmos em uma ligação rápida?",
      ].join("\n");

    case "envio_proposta":
      return [
        `${greeting} Aqui é *${brokerName}*${brokerCreci}. Acabei de montar a pré-simulação ilustrativa${safeUnit ? ` para *${safeUnit}*` : ""} para avaliarmos juntos.`,
        "",
        "Organizei o resumo de ato, mensais e anuais para facilitar a comparação. _Os valores são referenciais e dependem de disponibilidade de unidade, tabela vigente e análise de crédito junto à Caixa/mesa comercial._",
        "",
        "Ficou alguma dúvida sobre o cronograma ou gostaria de testar algum ajuste de entrada?",
      ].join("\n");

    case "followup_negociacao":
      return [
        `${greeting} Tudo bem? Aqui é *${brokerName}*${brokerCreci}.`,
        "",
        `Passando para saber se conseguiu analisar com calma a pré-simulação${safeUnit ? ` de *${safeUnit}*` : ""} e se faz sentido ajustarmos ato, fluxo mensal ou compararmos outra tipologia.`,
        "",
        "Se preferir, também podemos agendar uma visita ao stand para tirar dúvidas presencialmente. Qual o melhor horário para você?",
      ].join("\n");

    case "reativacao":
      return [
        `${greeting} Aqui é *${brokerName}*${brokerCreci}, da consultoria *Cury Construtora*. Faz um tempinho desde o nosso último contato${safeUnit ? ` sobre *${safeUnit}*` : ""}.`,
        "",
        `Queria saber se a busca pelo seu imóvel continua nos planos${desiredArea ? ` na região de *${desiredArea}*` : ""}. Se fizer sentido, posso atualizar as simulações conforme a tabela vigente e checar novas opções disponíveis.`,
        "",
        "Podemos retomar esta semana? 🙂",
      ].join("\n");
  }
};
