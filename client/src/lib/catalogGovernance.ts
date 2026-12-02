import type { PortfolioUnit } from "../data/portfolio";
import { formatBRL } from "./money";

export type CatalogValidityStatus = "valid" | "expiring" | "expired" | "unverified";
export type GovernanceTone = "ok" | "warning" | "danger" | "neutral";

export interface UnitGovernanceReport {
  validity: CatalogValidityStatus;
  validityLabel: string;
  validityTone: GovernanceTone;
  daysRemaining: number | null;
  isDelivered: boolean;
  deliveryNeedsConfirmation: boolean;
  monthsUntilDelivery: number | null;
  needsAttention: boolean;
  appraisalEntries: { key: "mcmv" | "mcmv3" | "mcmv4" | "sbpe"; label: string; cents: number }[];
}

export interface CatalogGovernanceSummary {
  activeCount: number;
  validCount: number;
  expiringCount: number;
  expiredCount: number;
  unverifiedCount: number;
  deliveryPendingCount: number;
  attentionCount: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const parseIsoDayUtc = (value?: string): number | null => {
  if (!value || !ISO_DATE_RE.test(value.trim())) return null;
  const [y, m, d] = value.trim().split("-").map(Number);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, m - 1, d);
};

export const todayIsoLocal = (now = new Date()): string => {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

export const formatShortIsoDate = (value?: string): string => {
  if (!value || !ISO_DATE_RE.test(value.trim())) return value ?? "";
  const [y, m, d] = value.trim().split("-");
  return `${d}/${m}/${y}`;
};

export const evaluateUnitGovernance = (
  unit: PortfolioUnit,
  referenceDateIso: string = todayIsoLocal(),
): UnitGovernanceReport => {
  const todayUtc = parseIsoDayUtc(referenceDateIso) ?? parseIsoDayUtc(todayIsoLocal())!;
  const validUntilUtc = parseIsoDayUtc(unit.validUntil);

  let validity: CatalogValidityStatus = "unverified";
  let validityLabel = "Sem validade";
  let validityTone: GovernanceTone = "neutral";
  let daysRemaining: number | null = null;

  if (validUntilUtc !== null) {
    daysRemaining = Math.round((validUntilUtc - todayUtc) / 86_400_000);
    if (daysRemaining < 0) {
      validity = "expired";
      validityLabel = `Vencida (${formatShortIsoDate(unit.validUntil)})`;
      validityTone = "danger";
    } else if (daysRemaining <= 3) {
      validity = "expiring";
      validityLabel =
        daysRemaining === 0
          ? "Vence hoje"
          : daysRemaining === 1
            ? "Vence amanhã"
            : `Vence em ${daysRemaining} dias`;
      validityTone = "warning";
    } else {
      validity = "valid";
      validityLabel = `Vigente até ${formatShortIsoDate(unit.validUntil)}`;
      validityTone = "ok";
    }
  }

  const readyPattern = /\b(pronto|entregue|imediata)\b/i;
  const isDelivered =
    unit.deliveryStatus === "delivered" ||
    (!unit.deliveryDateSource && readyPattern.test(unit.deliveryText));

  const deliveryNeedsConfirmation =
    !isDelivered &&
    (unit.deliveryStatus === "preliminary" ||
      !unit.deliveryMonth ||
      !unit.deliveryYear ||
      Boolean(unit.deliveryDateSource) ||
      /confirmar|premissa/i.test(unit.deliveryText));

  let monthsUntilDelivery: number | null = null;
  if (!isDelivered && unit.deliveryYear && unit.deliveryMonth) {
    const refDate = new Date(todayUtc);
    const refMonths = refDate.getUTCFullYear() * 12 + refDate.getUTCMonth();
    const targetMonths = unit.deliveryYear * 12 + (unit.deliveryMonth - 1);
    monthsUntilDelivery = Math.max(0, targetMonths - refMonths);
  }

  const appraisalEntries: UnitGovernanceReport["appraisalEntries"] = [];
  if (unit.appraisalCents) {
    const map: { key: "mcmv" | "mcmv3" | "mcmv4" | "sbpe"; label: string }[] = [
      { key: "mcmv", label: "MCMV" },
      { key: "mcmv3", label: "MCMV 3" },
      { key: "mcmv4", label: "MCMV 4" },
      { key: "sbpe", label: "SBPE" },
    ];
    for (const item of map) {
      const value = unit.appraisalCents[item.key];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        appraisalEntries.push({ key: item.key, label: item.label, cents: value });
      }
    }
  }

  const needsAttention = validity === "expired" || validity === "expiring" || deliveryNeedsConfirmation;

  return {
    validity,
    validityLabel,
    validityTone,
    daysRemaining,
    isDelivered,
    deliveryNeedsConfirmation,
    monthsUntilDelivery,
    needsAttention,
    appraisalEntries,
  };
};

export const formatAppraisalSummary = (report: UnitGovernanceReport): string =>
  report.appraisalEntries.map((entry) => `${entry.label}: ${formatBRL(entry.cents)}`).join(" · ");

export const summarizeCatalogGovernance = (
  units: PortfolioUnit[],
  referenceDateIso: string = todayIsoLocal(),
): CatalogGovernanceSummary => {
  const summary: CatalogGovernanceSummary = {
    activeCount: 0,
    validCount: 0,
    expiringCount: 0,
    expiredCount: 0,
    unverifiedCount: 0,
    deliveryPendingCount: 0,
    attentionCount: 0,
  };

  for (const unit of units) {
    if (unit.active === false) continue;
    summary.activeCount += 1;
    const report = evaluateUnitGovernance(unit, referenceDateIso);
    if (report.validity === "valid") summary.validCount += 1;
    else if (report.validity === "expiring") summary.expiringCount += 1;
    else if (report.validity === "expired") summary.expiredCount += 1;
    else summary.unverifiedCount += 1;
    if (report.deliveryNeedsConfirmation) summary.deliveryPendingCount += 1;
    if (report.needsAttention) summary.attentionCount += 1;
  }

  return summary;
};
