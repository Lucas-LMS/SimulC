import type { PortfolioUnit } from "../data/portfolio";
import { classifyRegion, type CatalogRegion } from "./catalogFilters";
import { evaluateUnitGovernance, type UnitGovernanceReport } from "./catalogGovernance";
import { formatNumber } from "./money";

export interface ProjectShowcaseGroup {
  project: string;
  region: CatalogRegion;
  neighborhood: string | null;
  units: PortfolioUnit[];
  minPriceCents: number | null;
  maxPriceCents: number | null;
  areaSummary: string | null;
  typologyChips: string[];
  deliveryShort: string;
  monthsUntilDelivery: number | null;
  isDelivered: boolean;
  deliveryNeedsConfirmation: boolean;
  validityTone: UnitGovernanceReport["validityTone"];
  validityBadge: string | null;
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

const unitBasePrice = (unit: PortfolioUnit): number | null => unit.priceCents ?? unit.priceLowCents ?? null;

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
    const sortedUnits = [...list].sort(
      (a, b) => (unitBasePrice(a) ?? Infinity) - (unitBasePrice(b) ?? Infinity) || a.typology.localeCompare(b.typology, "pt-BR"),
    );
    const first = sortedUnits[0];
    const region = classifyRegion(first);
    const neighborhood = sortedUnits.map((u) => cleanNeighborhood(u.neighborhood)).find(Boolean) ?? null;

    const prices = sortedUnits.map(unitBasePrice).filter((p): p is number => p !== null);
    const highPrices = sortedUnits
      .map((u) => u.priceHighCents ?? u.priceCents ?? u.priceLowCents ?? null)
      .filter((p): p is number => p !== null);
    const minPriceCents = prices.length ? Math.min(...prices) : null;
    const maxPriceCents = highPrices.length ? Math.max(...highPrices) : minPriceCents;

    const areas = sortedUnits.map((u) => u.areaM2).filter((a): a is number => typeof a === "number" && a > 0);
    let areaSummary: string | null = null;
    if (areas.length) {
      const minArea = Math.min(...areas);
      const maxArea = Math.max(...areas);
      areaSummary = minArea === maxArea ? `${formatNumber(minArea, 0)} m²` : `${formatNumber(minArea, 0)}–${formatNumber(maxArea, 0)} m²`;
    } else if (first.areaText) {
      areaSummary = first.areaText;
    }

    const chips = new Set<string>();
    for (const u of sortedUnits) {
      const t = u.typology.toLocaleLowerCase("pt-BR");
      if (/\bstudio\b/.test(t)) chips.add("Studio");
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

    groups.push({
      project,
      region,
      neighborhood,
      units: sortedUnits,
      minPriceCents,
      maxPriceCents,
      areaSummary,
      typologyChips: [...chips].slice(0, 5),
      deliveryShort,
      monthsUntilDelivery,
      isDelivered,
      deliveryNeedsConfirmation,
      validityTone,
      validityBadge,
      hasInactiveOnly: sortedUnits.every((u) => u.active === false),
    });
  }

  return groups;
};
