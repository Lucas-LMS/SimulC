import type { PortfolioUnit } from "../data/portfolio";
import { classifyRegion, type CatalogRegion } from "./catalogFilters";
import { evaluateUnitGovernance, type UnitGovernanceReport } from "./catalogGovernance";
import { formatNumber, parseMoneyInput } from "./money";

export type ProjectStage = "ready" | "construction" | "launch";

export interface ProjectShowcaseGroup {
  project: string;
  region: CatalogRegion;
  neighborhood: string | null;
  units: PortfolioUnit[];
  minPriceCents: number | null;
  maxPriceCents: number | null;
  minPricePerM2Cents: number | null;
  areaSummary: string | null;
  typologyChips: string[];
  deliveryShort: string;
  monthsUntilDelivery: number | null;
  isDelivered: boolean;
  stage: ProjectStage;
  stageLabel: string;
  deliveryNeedsConfirmation: boolean;
  validityTone: UnitGovernanceReport["validityTone"];
  validityBadge: string | null;
  isPromotional: boolean;
  promoPreviousPriceCents: number | null;
  promoNote: string | null;
  hasInactiveOnly: boolean;
}

export const cleanNeighborhood = (value?: string): string | null => {
  const trimmed = (value ?? "").trim();
  if (!trimmed || /^n[aã]o\s+informado$/i.test(trimmed)) return null;
  return trimmed;
};

/** Evita duplicar "Com vaga" / "Sem vaga" quando a tipologia já traz "c/ vaga" ou "s/ vaga". */
export const formatUnitCompactSubtitle = (unit: PortfolioUnit): string => {
  const parts: string[] = [];
  if (unit.areaText) parts.push(unit.areaText);
  else if (unit.areaM2) parts.push(`${formatNumber(unit.areaM2, 0)} m²`);

  const hasParkingInTypology = /\b(c\/|s\/|com|sem)\s*vaga\b/i.test(unit.typology);
  if (!hasParkingInTypology) {
    if (unit.parking === true) parts.push("c/ vaga");
    else if (unit.parking === false) parts.push("s/ vaga");
  }
  return parts.join(" · ");
};

export const isParkingOnlyUnit = (unit: PortfolioUnit): boolean =>
  /vaga\s+avulsa/i.test(unit.typology) || (typeof unit.areaM2 === "number" && unit.areaM2 > 0 && unit.areaM2 < 14);

export const unitBasePrice = (unit: PortfolioUnit): number | null => unit.priceCents ?? unit.priceLowCents ?? null;

export const unitAreaNumeric = (unit: PortfolioUnit): number | null => {
  if (typeof unit.areaM2 === "number" && unit.areaM2 > 0) return unit.areaM2;
  if (unit.areaText) {
    const match = unit.areaText.match(/(\d+(?:[.,]\d+)?)/);
    if (match) {
      const parsed = Number(match[1].replace(",", "."));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
};

export const unitPricePerM2Cents = (unit: PortfolioUnit): number | null => {
  if (isParkingOnlyUnit(unit)) return null;
  const price = unitBasePrice(unit);
  const area = unitAreaNumeric(unit);
  if (!price || !area || area < 14) return null;
  return Math.round(price / area);
};

export const isUnitPromotional = (unit: PortfolioUnit): boolean =>
  /\b(promocional|promo[cç][aã]o|campanha|b[oô]nus|desconto|virada)\b/i.test(
    `${unit.internalNote ?? ""} ${unit.tableType ?? ""}`,
  );

export const parsePromoPreviousPriceCents = (unit: PortfolioUnit): number | null => {
  const note = unit.internalNote ?? "";
  const match = note.match(/(?:ant\.?:|anterior:?|de)\s*R\$\s*([\d.]+(?:,\d{1,2})?)/i);
  if (!match) return null;
  const parsed = parseMoneyInput(match[1]);
  return parsed && parsed > 0 ? parsed : null;
};

const shortMonthName = (month: number): string =>
  ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"][month - 1] ?? String(month);

export const groupCatalogByProject = (
  units: PortfolioUnit[],
  governanceById: Map<string, UnitGovernanceReport>,
): ProjectShowcaseGroup[] => {
  const map = new Map<string, PortfolioUnit[]>();
  for (const unit of units) {
    const key = unit.project.trim();
    const list = map.get(key);
    if (list) list.push(unit);
    else map.set(key, [unit]);
  }

  const groups: ProjectShowcaseGroup[] = [];
  for (const [project, list] of map.entries()) {
    const sortedUnits = [...list].sort((a, b) => {
      const pa = isParkingOnlyUnit(a) ? 1 : 0;
      const pb = isParkingOnlyUnit(b) ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return (unitBasePrice(a) ?? Infinity) - (unitBasePrice(b) ?? Infinity) || a.typology.localeCompare(b.typology, "pt-BR");
    });
    const residentialUnits = sortedUnits.filter((u) => !isParkingOnlyUnit(u));
    const pricingPool = residentialUnits.length ? residentialUnits : sortedUnits;

    const first = pricingPool[0];
    const region = classifyRegion(first);
    const neighborhood = sortedUnits.map((u) => cleanNeighborhood(u.neighborhood)).find(Boolean) ?? null;

    const prices = pricingPool.map(unitBasePrice).filter((p): p is number => p !== null);
    const highPrices = pricingPool
      .map((u) => u.priceHighCents ?? u.priceCents ?? u.priceLowCents ?? null)
      .filter((p): p is number => p !== null);
    const minPriceCents = prices.length ? Math.min(...prices) : null;
    const maxPriceCents = highPrices.length ? Math.max(...highPrices) : minPriceCents;

    const pricePerM2List = pricingPool.map(unitPricePerM2Cents).filter((v): v is number => v !== null);
    const minPricePerM2Cents = pricePerM2List.length ? Math.min(...pricePerM2List) : null;

    const areas = pricingPool.map(unitAreaNumeric).filter((a): a is number => typeof a === "number" && a > 0);
    let areaSummary: string | null = null;
    if (areas.length) {
      const minArea = Math.min(...areas);
      const maxArea = Math.max(...areas);
      areaSummary = minArea === maxArea ? `${formatNumber(minArea, 0)} m²` : `${formatNumber(minArea, 0)}–${formatNumber(maxArea, 0)} m²`;
    } else if (first.areaText) {
      areaSummary = first.areaText;
    }

    const chips = new Set<string>();
    for (const u of pricingPool) {
      const t = u.typology.toLocaleLowerCase("pt-BR");
      if (/\bstudio\b|\bloft\b/.test(t)) chips.add("Studio");
      if (u.bedrooms === 1 || /\b1\s*q/.test(t)) chips.add("1Q");
      if (u.bedrooms === 2 || /\b2\s*q/.test(t)) chips.add("2Q");
      if (u.bedrooms === 3 || /\b3\s*q/.test(t)) chips.add("3Q");
      if (/\bgarden\b/.test(t)) chips.add("Garden");
      if (/\bcobertura\b/.test(t)) chips.add("Cobertura");
      if (u.parking === true) chips.add("Com vaga");
    }

    const govs = sortedUnits.map((u) => governanceById.get(u.id) ?? evaluateUnitGovernance(u));
    const isDelivered = govs.every((g) => g.isDelivered);
    const deliveryNeedsConfirmation = !isDelivered && govs.some((g) => g.deliveryNeedsConfirmation);
    const monthsList = govs.map((g) => g.monthsUntilDelivery).filter((m): m is number => m !== null);
    const monthsUntilDelivery = monthsList.length ? Math.min(...monthsList) : null;

    let deliveryShort = "Entrega a confirmar";
    if (isDelivered) {
      deliveryShort = "Pronto para morar";
    } else if (first.deliveryMonth && first.deliveryYear) {
      deliveryShort = `${shortMonthName(first.deliveryMonth)}/${first.deliveryYear}`;
    } else if (first.deliveryYear) {
      deliveryShort = `Entrega ${first.deliveryYear}`;
    }

    const stage: ProjectStage = isDelivered
      ? "ready"
      : (monthsUntilDelivery !== null && monthsUntilDelivery >= 28) || (first.deliveryYear ?? 0) >= 2029 || deliveryNeedsConfirmation
        ? "launch"
        : "construction";
    const stageLabel = stage === "ready" ? "Pronto" : stage === "launch" ? "Lançamento" : "Em obras";

    let validityTone: UnitGovernanceReport["validityTone"] = "neutral";
    let validityBadge: string | null = null;
    const expired = govs.find((g) => g.validity === "expired");
    const expiring = govs.find((g) => g.validity === "expiring");
    const valid = govs.find((g) => g.validity === "valid");
    if (expired) {
      validityTone = "danger";
      validityBadge = expired.validityLabel;
    } else if (expiring) {
      validityTone = "warning";
      validityBadge = expiring.validityLabel;
    } else if (valid) {
      validityTone = "ok";
      validityBadge = valid.validityLabel;
    }

    const promoUnit = sortedUnits.find(isUnitPromotional);
    const isPromotional = Boolean(promoUnit);
    const promoPreviousPriceCents = promoUnit ? parsePromoPreviousPriceCents(promoUnit) : null;
    const promoNote = promoUnit?.internalNote ?? promoUnit?.tableType ?? null;

    groups.push({
      project,
      region,
      neighborhood,
      units: sortedUnits,
      minPriceCents,
      maxPriceCents,
      minPricePerM2Cents,
      areaSummary,
      typologyChips: [...chips].slice(0, 6),
      deliveryShort,
      monthsUntilDelivery,
      isDelivered,
      stage,
      stageLabel,
      deliveryNeedsConfirmation,
      validityTone,
      validityBadge,
      isPromotional,
      promoPreviousPriceCents,
      promoNote,
      hasInactiveOnly: sortedUnits.every((u) => u.active === false),
    });
  }

  return groups;
};
