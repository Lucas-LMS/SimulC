import type { PortfolioUnit } from "../data/portfolio";
import { classifyRegion } from "./catalogFilters";
import { evaluateUnitGovernance, formatShortIsoDate } from "./catalogGovernance";
import { cleanNeighborhood, isParkingOnlyUnit, unitBasePrice } from "./catalogGroups";
import { normalizeCatalogKey } from "./catalogVersion";
import type {
  BrokerProfile,
  DossierFeatureItem,
  DossierFieldTrace,
  DossierMasterplanAnalysis,
  DossierPoiItem,
  ProjectDossier,
} from "./models";
import { formatBRL, formatNumber } from "./money";
import { monthLabelCapitalized } from "./schedule";

const sanitizeInline = (value: string): string =>
  value.replace(/[\r\n]+/g, " ").replace(/[*_~`]/g, "").trim();

const isPlaceholderValue = (value: string): boolean => {
  const clean = value.trim();
  return !clean || /^n[aã]o\s+informado$/i.test(clean) || /^a\s+confirmar$/i.test(clean);
};

const readConfirmedOrExtracted = (trace?: DossierFieldTrace<string>): string | null => {
  if (!trace || typeof trace.value !== "string") return null;
  if (trace.status !== "confirmed" && trace.status !== "extracted") return null;
  const clean = sanitizeInline(trace.value);
  return isPlaceholderValue(clean) ? null : clean;
};

const readTraceDisplay = (
  trace?: DossierFieldTrace<string>,
  fallback = "A confirmar",
): { text: string; isPending: boolean } => {
  const confirmed = readConfirmedOrExtracted(trace);
  if (confirmed) return { text: confirmed, isPending: false };
  if (trace?.status === "divergent" && typeof trace.value === "string") {
    const clean = sanitizeInline(trace.value);
    if (!isPlaceholderValue(clean)) {
      return { text: `${clean} (a confirmar)`, isPending: true };
    }
  }
  return { text: fallback, isPending: true };
};

interface DossierPriceSnapshot {
  startingPriceCents: number | null;
  validityLabel: string;
  hasExplicitValidity: boolean;
  isExpired: boolean;
}

const selectMatchingUnits = (dossier: ProjectDossier, units: PortfolioUnit[]): PortfolioUnit[] => {
  const nameKey = normalizeCatalogKey(dossier.projectName || "");
  const dossierKey = normalizeCatalogKey(dossier.projectKey || "");
  return units.filter((unit) => {
    const unitKey = normalizeCatalogKey(unit.project || "");
    if (!unitKey) return false;
    return (nameKey && unitKey === nameKey) || (dossierKey && unitKey === dossierKey);
  });
};

const resolveStartingPrice = (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
): DossierPriceSnapshot => {
  const activeMatching = selectMatchingUnits(dossier, units).filter((unit) => unit.active !== false);
  const residential = activeMatching.filter((unit) => !isParkingOnlyUnit(unit));
  const pool = residential.length ? residential : activeMatching;

  const priced = pool
    .map((unit) => ({ unit, priceCents: unitBasePrice(unit) }))
    .filter(
      (entry): entry is { unit: PortfolioUnit; priceCents: number } =>
        entry.priceCents !== null && Number.isFinite(entry.priceCents) && entry.priceCents > 0,
    );

  if (!priced.length) {
    return {
      startingPriceCents: null,
      validityLabel: "a confirmar",
      hasExplicitValidity: false,
      isExpired: false,
    };
  }

  const minPriceCents = Math.min(...priced.map((entry) => entry.priceCents));
  const minUnits = priced.filter((entry) => entry.priceCents === minPriceCents).map((entry) => entry.unit);
  const representative = minUnits.find((unit) => Boolean(unit.validUntil?.trim())) ?? minUnits[0];

  const rawValidUntil = representative.validUntil?.trim();
  if (rawValidUntil) {
    const governance = evaluateUnitGovernance(representative);
    const formattedDate = formatShortIsoDate(rawValidUntil);
    if (governance.validity === "expired") {
      return {
        startingPriceCents: minPriceCents,
        validityLabel: `tabela vencida em ${formattedDate} — a confirmar`,
        hasExplicitValidity: true,
        isExpired: true,
      };
    }
    return {
      startingPriceCents: minPriceCents,
      validityLabel: `válido até ${formattedDate}`,
      hasExplicitValidity: true,
      isExpired: false,
    };
  }

  return {
    startingPriceCents: minPriceCents,
    validityLabel: "validade a confirmar",
    hasExplicitValidity: false,
    isExpired: false,
  };
};

const resolveLocation = (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
): { neighborhood: string | null; region: string | null } => {
  const matching = selectMatchingUnits(dossier, units);
  const activeFirst = [
    ...matching.filter((u) => u.active !== false),
    ...matching.filter((u) => u.active === false),
  ];

  const traceNeighborhood =
    readConfirmedOrExtracted(dossier.neighborhood) ??
    (dossier.neighborhood?.status === "divergent" && dossier.neighborhood.value
      ? sanitizeInline(dossier.neighborhood.value)
      : null);
  const unitNeighborhood = activeFirst.map((u) => cleanNeighborhood(u.neighborhood)).find(Boolean) ?? null;
  const neighborhood = traceNeighborhood && !isPlaceholderValue(traceNeighborhood)
    ? traceNeighborhood
    : unitNeighborhood;

  const traceRegion =
    readConfirmedOrExtracted(dossier.region) ??
    (dossier.region?.status === "divergent" && dossier.region.value
      ? sanitizeInline(dossier.region.value)
      : null);
  const unitRegion = activeFirst[0] ? classifyRegion(activeFirst[0]) : null;
  const region = traceRegion && !isPlaceholderValue(traceRegion) ? traceRegion : unitRegion;

  return { neighborhood, region };
};

const resolveDeliveryForecast = (dossier: ProjectDossier, units: PortfolioUnit[]): string => {
  const traceDelivery = readConfirmedOrExtracted(dossier.deliveryForecast);
  if (traceDelivery) return traceDelivery;
  if (dossier.deliveryForecast?.status === "divergent" && dossier.deliveryForecast.value) {
    const clean = sanitizeInline(dossier.deliveryForecast.value);
    if (!isPlaceholderValue(clean)) return `${clean} (a confirmar)`;
  }

  const matching = selectMatchingUnits(dossier, units);
  const activeFirst = [
    ...matching.filter((u) => u.active !== false),
    ...matching.filter((u) => u.active === false),
  ];
  const sample = activeFirst[0];
  if (sample) {
    if (sample.deliveryStatus === "delivered" || /\b(pronto|entregue|imediata)\b/i.test(sample.deliveryText)) {
      return "Pronto para morar";
    }
    if (sample.deliveryMonth && sample.deliveryYear) {
      const base = monthLabelCapitalized({ year: sample.deliveryYear, month: sample.deliveryMonth });
      return sample.deliveryStatus === "preliminary" || sample.deliveryDateSource
        ? `${base} (a confirmar)`
        : base;
    }
    if (sample.deliveryText?.trim()) {
      return sanitizeInline(sample.deliveryText);
    }
  }
  return "A confirmar";
};

const formatAreaBadge = (raw?: string): string | null => {
  if (!raw?.trim()) return null;
  const clean = sanitizeInline(raw).replace(/\bm2\b/gi, "m²");
  if (!clean) return null;
  return /m²/i.test(clean) ? clean : `${clean} m²`;
};

interface ResolvedTypology {
  label: string;
  detail: string;
}

const resolveTypologies = (dossier: ProjectDossier, units: PortfolioUnit[]): ResolvedTypology[] => {
  const items: ResolvedTypology[] = [];
  const seen = new Set<string>();

  const pushUnique = (label: string, detail: string) => {
    const cleanLabel = sanitizeInline(label);
    if (!cleanLabel) return;
    const cleanDetail = sanitizeInline(detail);
    const dedupeKey = `${normalizeCatalogKey(cleanLabel)}|${normalizeCatalogKey(cleanDetail)}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    items.push({ label: cleanLabel, detail: cleanDetail });
  };

  for (const item of dossier.typologies ?? []) {
    const parts: string[] = [];
    const area = formatAreaBadge(item.areaM2);
    if (area) parts.push(area);

    const lowerLabel = normalizeCatalogKey(item.label);
    if (item.bedrooms?.trim()) {
      const bedClean = sanitizeInline(item.bedrooms);
      const bedNorm = normalizeCatalogKey(bedClean);
      const bedDigit = bedClean.match(/\d+/)?.[0];
      const alreadyInLabel =
        (bedNorm && lowerLabel.includes(bedNorm)) ||
        (bedDigit && new RegExp(`\\b${bedDigit}\\s*(?:q|quartos?)\\b`, "i").test(item.label));
      if (bedNorm && !alreadyInLabel) {
        parts.push(/^\d+$/.test(bedClean) ? `${bedClean} quartos` : bedClean);
      }
    }
    if (item.parking?.trim()) {
      const parkClean = sanitizeInline(item.parking);
      if (!/\bvaga\b/i.test(item.label)) {
        parts.push(parkClean);
      }
    }
    pushUnique(item.label, parts.join(" · "));
  }

  if (!items.length) {
    const activeMatching = selectMatchingUnits(dossier, units).filter((u) => u.active !== false);
    const residential = activeMatching.filter((u) => !isParkingOnlyUnit(u));
    const pool = residential.length ? residential : activeMatching;

    for (const unit of pool) {
      const parts: string[] = [];
      if (unit.areaText?.trim()) parts.push(formatAreaBadge(unit.areaText) ?? "");
      else if (unit.areaM2 && Number.isFinite(unit.areaM2)) parts.push(`${formatNumber(unit.areaM2, 0)} m²`);
      if (!/\b(c\/|s\/|com|sem)\s*vaga\b/i.test(unit.typology)) {
        if (unit.parking === true) parts.push("c/ vaga");
        else if (unit.parking === false) parts.push("s/ vaga");
      }
      pushUnique(unit.typology, parts.filter(Boolean).join(" · "));
    }
  }

  return items;
};

const deduplicateFeatures = (items: DossierFeatureItem[] | undefined): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items ?? []) {
    const clean = sanitizeInline(item.label ?? "");
    if (!clean) continue;
    const key = normalizeCatalogKey(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
};

const selectBalancedTopFeatures = (
  amenities: string[],
  differentials: string[],
  limit = 8,
): string[] => {
  const combined: string[] = [];
  const seen = new Set<string>();

  const tryAdd = (value: string) => {
    if (combined.length >= limit) return;
    const key = normalizeCatalogKey(value);
    if (!key || seen.has(key)) return;
    seen.add(key);
    combined.push(value);
  };

  const amenityQuota = Math.min(amenities.length, 5);
  for (let i = 0; i < amenityQuota; i += 1) tryAdd(amenities[i]);
  for (let i = 0; i < differentials.length && combined.length < limit; i += 1) {
    tryAdd(differentials[i]);
  }
  for (let i = amenityQuota; i < amenities.length && combined.length < limit; i += 1) {
    tryAdd(amenities[i]);
  }

  return combined;
};

const POI_CATEGORY_LABEL: Record<DossierPoiItem["category"], string> = {
  transporte: "Transporte",
  acesso: "Acesso",
  cultura: "Cultura",
  servico: "Serviço",
  outro: "Entorno",
};

const collectUniquePois = (dossier: ProjectDossier): Array<{ name: string; categoryLabel: string }> => {
  const out: Array<{ name: string; categoryLabel: string }> = [];
  const seen = new Set<string>();

  const append = (list: DossierPoiItem[] | undefined, defaultLabel?: string) => {
    for (const item of list ?? []) {
      const cleanName = sanitizeInline(item.name ?? "");
      if (!cleanName) continue;
      const key = normalizeCatalogKey(cleanName);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const label =
        item.category === "outro" && defaultLabel
          ? defaultLabel
          : (POI_CATEGORY_LABEL[item.category] ?? defaultLabel ?? "Entorno");
      out.push({ name: cleanName, categoryLabel: label });
    }
  };

  append(dossier.accessRoutes, "Acesso");
  append(dossier.pointsOfInterest);
  return out;
};

const formatMasterplanSpecSummary = (masterplan?: DossierMasterplanAnalysis): string | null => {
  if (!masterplan) return null;
  const blocksCount = (masterplan.blocks ?? []).filter((block) => Boolean(block?.name?.trim())).length;
  const validAccesses = (masterplan.accessPoints ?? []).filter((access) => Boolean(access?.label?.trim()));
  const accessCount = validAccesses.length;

  if (blocksCount === 0 && accessCount === 0) {
    return null;
  }

  const parts: string[] = [];
  if (blocksCount > 0) {
    parts.push(`${blocksCount} ${blocksCount === 1 ? "bloco" : "blocos"}`);
  }
  if (accessCount > 0) {
    const hasPortaria = validAccesses.some(
      (access) => access.kind === "portaria" || /\bportaria\b/i.test(access.label),
    );
    parts.push(
      hasPortaria
        ? "Portaria/Acessos identificados"
        : `${accessCount} ${accessCount === 1 ? "acesso identificado" : "acessos identificados"}`,
    );
  }
  if (masterplan.isConceptual) {
    parts.push("preliminar");
  }
  return sanitizeInline(parts.join(" · "));
};

/**
 * Gera resumo limpo e formatado para envio via WhatsApp a partir do Dossiê do Empreendimento
 * e das unidades ativas do portfólio.
 */
export const buildDossierWhatsappSummary = (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
  broker?: BrokerProfile,
): string => {
  const projectName = sanitizeInline(dossier.projectName || dossier.projectKey || "Empreendimento");
  const { neighborhood, region } = resolveLocation(dossier, units);
  const locationParts = [neighborhood, region].filter(
    (part, index, list): part is string =>
      Boolean(part) && list.findIndex((item) => normalizeCatalogKey(item ?? "") === normalizeCatalogKey(part ?? "")) === index,
  );

  const confirmedAddress = readConfirmedOrExtracted(dossier.address);
  const priceInfo = resolveStartingPrice(dossier, units);
  const delivery = resolveDeliveryForecast(dossier, units);
  const totalUnits = readTraceDisplay(dossier.totalUnits);
  const masterplanSummary = formatMasterplanSpecSummary(dossier.masterplan);
  const typologies = resolveTypologies(dossier, units);
  const amenities = deduplicateFeatures(dossier.amenities);
  const differentials = deduplicateFeatures(dossier.differentials);
  const topHighlights = selectBalancedTopFeatures(amenities, differentials, 8);
  const pois = collectUniquePois(dossier);

  const lines: string[] = [`🏢 *${projectName}*`];
  if (locationParts.length) {
    lines.push(`📍 ${locationParts.join(" · ")}`);
  }
  if (confirmedAddress) {
    lines.push(`📌 Endereço: ${confirmedAddress}`);
  }

  lines.push("");

  if (priceInfo.startingPriceCents !== null) {
    lines.push(`💰 *A partir de:* *${formatBRL(priceInfo.startingPriceCents)}* _(${priceInfo.validityLabel})_`);
  } else {
    lines.push("💰 *Valores:* a confirmar");
  }
  lines.push(`🗓️ *Entrega prevista:* ${delivery}`);
  lines.push(`🏗️ *Total de unidades:* ${totalUnits.text}`);
  if (masterplanSummary) {
    lines.push(`🗺️ *Implantação:* ${masterplanSummary}`);
  }

  if (typologies.length) {
    lines.push("");
    lines.push("📐 *Tipologias disponíveis:*");
    for (const item of typologies) {
      lines.push(`• ${item.label}${item.detail ? ` — ${item.detail}` : ""}`);
    }
  }

  if (topHighlights.length) {
    lines.push("");
    lines.push("✨ *Lazer e diferenciais:*");
    for (const feature of topHighlights) {
      lines.push(`• ${feature}`);
    }
  }

  if (pois.length) {
    lines.push("");
    lines.push("🚇 *Acessos e pontos de interesse:*");
    for (const poi of pois.slice(0, 8)) {
      lines.push(`• ${poi.name} _(${poi.categoryLabel})_`);
    }
  }

  lines.push("");
  lines.push("_Informações sujeitas à confirmação no book e espelho vigente._");

  const brokerName = broker?.name ? sanitizeInline(broker.name) : "";
  const brokerCreci = broker?.creci ? sanitizeInline(broker.creci) : "";
  const brokerPhone = broker?.phone ? sanitizeInline(broker.phone) : "";
  const brokerParts = [brokerName ? `*${brokerName}*` : "", brokerCreci, brokerPhone].filter(Boolean);
  if (brokerParts.length) {
    lines.push("");
    lines.push(`👤 ${brokerParts.join(" · ")}`);
  }

  return lines.join("\n");
};

const drawRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

const truncateText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 3 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
};

interface ChipSpec {
  label: string;
  kind: "amenity" | "differential" | "overflow";
}

interface PositionedChip extends ChipSpec {
  x: number;
  y: number;
  w: number;
  h: number;
}

const layoutChips = (
  ctx: CanvasRenderingContext2D,
  chips: ChipSpec[],
  startX: number,
  startY: number,
  maxWidth: number,
  chipHeight: number,
  gapX: number,
  gapY: number,
  maxRows: number,
): { positioned: PositionedChip[]; rowCount: number } => {
  if (!chips.length || maxRows <= 0) return { positioned: [], rowCount: 0 };

  ctx.font = "600 17px 'DM Sans', system-ui, sans-serif";
  const measureChipWidth = (label: string) =>
    Math.min(maxWidth, Math.ceil(ctx.measureText(label).width) + 28);

  const rows: PositionedChip[][] = [[]];
  let cursorX = startX;

  for (let i = 0; i < chips.length; i += 1) {
    const chip = chips[i];
    const w = measureChipWidth(chip.label);

    if (cursorX > startX && cursorX + w > startX + maxWidth) {
      if (rows.length >= maxRows) {
        break;
      }
      rows.push([]);
      cursorX = startX;
    }

    const rowIdx = rows.length - 1;
    rows[rowIdx].push({
      ...chip,
      x: cursorX,
      y: startY + rowIdx * (chipHeight + gapY),
      w,
      h: chipHeight,
    });
    cursorX += w + gapX;
  }

  // Recompute overflow accurately if items were dropped
  const placedCount = rows.reduce((sum, row) => sum + row.length, 0);
  if (placedCount < chips.length && rows.length > 0) {
    const lastRow = rows[rows.length - 1];
    let droppedCount = chips.length - placedCount;
    let overflowLabel = `+${droppedCount} ${droppedCount === 1 ? "item" : "itens"}`;
    let overflowW = measureChipWidth(overflowLabel);
    let endX = lastRow.length ? lastRow[lastRow.length - 1].x + lastRow[lastRow.length - 1].w + gapX : startX;

    while (lastRow.length > 0 && endX + overflowW > startX + maxWidth) {
      lastRow.pop();
      droppedCount += 1;
      overflowLabel = `+${droppedCount} ${droppedCount === 1 ? "item" : "itens"}`;
      overflowW = measureChipWidth(overflowLabel);
      endX = lastRow.length ? lastRow[lastRow.length - 1].x + lastRow[lastRow.length - 1].w + gapX : startX;
    }

    lastRow.push({
      label: overflowLabel,
      kind: "overflow",
      x: endX,
      y: startY + (rows.length - 1) * (chipHeight + gapY),
      w: Math.min(overflowW, maxWidth),
      h: chipHeight,
    });
  }

  const positioned = rows.flat();
  return { positioned, rowCount: positioned.length ? rows.length : 0 };
};

/**
 * Gera um card editorial 1080x1520 (formato retrato para WhatsApp/apresentação)
 * com os dados consolidados do Dossiê do Empreendimento usando Canvas 2D nativo.
 */
export const renderDossierCardBlob = async (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
  broker?: BrokerProfile,
): Promise<Blob> => {
  if (typeof document === "undefined") {
    throw new Error("Canvas 2D indisponível neste ambiente.");
  }

  const width = 1080;
  const height = 1520;
  const marginX = 64;
  const contentWidth = width - marginX * 2;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D indisponível neste navegador.");

  const projectName = sanitizeInline(dossier.projectName || dossier.projectKey || "Empreendimento");
  const { neighborhood, region } = resolveLocation(dossier, units);
  const locationParts = [neighborhood, region].filter(
    (part, index, list): part is string =>
      Boolean(part) && list.findIndex((item) => normalizeCatalogKey(item ?? "") === normalizeCatalogKey(part ?? "")) === index,
  );
  const priceInfo = resolveStartingPrice(dossier, units);
  const delivery = resolveDeliveryForecast(dossier, units);
  const totalUnits = readTraceDisplay(dossier.totalUnits);
  const blocksAndFloors = readTraceDisplay(dossier.blocksAndFloors);
  const elevators = readTraceDisplay(dossier.elevators);
  const addressDisplay = readTraceDisplay(dossier.address, "A confirmar no book");
  const masterplanSummary = formatMasterplanSpecSummary(dossier.masterplan);
  const typologies = resolveTypologies(dossier, units);
  const amenities = deduplicateFeatures(dossier.amenities);
  const differentials = deduplicateFeatures(dossier.differentials);
  const pois = collectUniquePois(dossier);

  // Fundo editorial quente SimulC 2.0
  ctx.fillStyle = "#f4f3ee";
  ctx.fillRect(0, 0, width, height);

  // Cabeçalho petróleo profundo (#0f2e2c -> #173d3a)
  const headerH = 290;
  const headerGrad = ctx.createLinearGradient(0, 0, width, headerH);
  headerGrad.addColorStop(0, "#0f2e2c");
  headerGrad.addColorStop(1, "#173d3a");
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, width, headerH);

  // Detalhes arquitetônicos sutis no canto direito do cabeçalho
  ctx.save();
  ctx.strokeStyle = "rgba(213, 168, 121, 0.14)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(width - 96, 86, 68, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(width - 96, 86, 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Linha dourada decorativa
  ctx.fillStyle = "#d5a879";
  ctx.fillRect(marginX, headerH - 4, contentWidth, 4);

  // Eyebrow SimulC
  ctx.fillStyle = "#d5a879";
  ctx.font = "700 19px 'DM Sans', system-ui, sans-serif";
  ctx.fillText("SIMULC · DOSSIÊ INTELIGENTE DO EMPREENDIMENTO", marginX, 64);

  // Nome do empreendimento
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 44px Manrope, system-ui, sans-serif";
  ctx.fillText(truncateText(ctx, projectName, contentWidth - 40), marginX, 126);

  // Região / Bairro
  const subtitle = locationParts.length ? locationParts.join("  ·  ") : "Consultoria Cury Construtora · RJ";
  ctx.fillStyle = "#cfe0d9";
  ctx.font = "500 23px 'DM Sans', system-ui, sans-serif";
  ctx.fillText(truncateText(ctx, subtitle, contentWidth - 40), marginX, 168);

  // Pill de preço inicial (apenas se disponível em unidades ativas)
  if (priceInfo.startingPriceCents !== null) {
    const pillY = 196;
    const pillH = 54;
    const prefixText = "A PARTIR DE  ";
    const priceText = formatBRL(priceInfo.startingPriceCents);
    const validityText = `  ·  ${priceInfo.validityLabel}`;

    ctx.font = "700 16px 'DM Sans', system-ui, sans-serif";
    const prefixW = ctx.measureText(prefixText).width;
    ctx.font = "800 25px Manrope, system-ui, sans-serif";
    const priceW = ctx.measureText(priceText).width;
    ctx.font = "500 17px 'DM Sans', system-ui, sans-serif";
    const validityW = ctx.measureText(validityText).width;

    const pillW = Math.min(contentWidth, Math.ceil(prefixW + priceW + validityW + 48));
    drawRoundedRect(ctx, marginX, pillY, pillW, pillH, 14);
    ctx.fillStyle = "rgba(213, 168, 121, 0.16)";
    ctx.fill();
    ctx.strokeStyle = "#d5a879";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    let tx = marginX + 24;
    ctx.fillStyle = "#d5a879";
    ctx.font = "700 16px 'DM Sans', system-ui, sans-serif";
    ctx.fillText(prefixText, tx, pillY + 33);
    tx += prefixW;

    ctx.fillStyle = "#ffffff";
    ctx.font = "800 25px Manrope, system-ui, sans-serif";
    ctx.fillText(priceText, tx, pillY + 34);
    tx += priceW;

    const remainingW = marginX + pillW - 18 - tx;
    if (remainingW > 40) {
      ctx.fillStyle = "#cfe0d9";
      ctx.font = "500 17px 'DM Sans', system-ui, sans-serif";
      ctx.fillText(truncateText(ctx, validityText, remainingW), tx, pillY + 33);
    }
  } else {
    ctx.fillStyle = "#b5cec6";
    ctx.font = "600 20px 'DM Sans', system-ui, sans-serif";
    ctx.fillText("Valores e disponibilidade a confirmar no espelho vigente", marginX, 230);
  }

  // Âncora do rodapé
  const footerH = 156;
  const footerY = height - footerH;

  const drawCardShell = (x: number, y: number, w: number, h: number, accentColor: string) => {
    drawRoundedRect(ctx, x, y, w, h, 18);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#dfe5e1";
    ctx.lineWidth = 2;
    ctx.stroke();

    drawRoundedRect(ctx, x, y, 8, h, 4);
    ctx.fillStyle = accentColor;
    ctx.fill();
  };

  let y = headerH + 26;

  // 1. Card de Ficha Técnica (Entrega, Unidades, Blocos/Pavimentos, Elevadores, Endereço e Implantação)
  const specsH = masterplanSummary ? 294 : 246;
  drawCardShell(marginX, y, contentWidth, specsH, "#1d645c");

  ctx.fillStyle = "#1d645c";
  ctx.font = "800 19px Manrope, system-ui, sans-serif";
  ctx.fillText("FICHA TÉCNICA", marginX + 34, y + 40);

  const drawSpecCell = (
    label: string,
    value: string,
    isMuted: boolean,
    cx: number,
    cy: number,
    maxW: number,
    fontSize = 21,
  ) => {
    ctx.fillStyle = "#606e68";
    ctx.font = "700 14px 'DM Sans', system-ui, sans-serif";
    ctx.fillText(label, cx, cy);

    ctx.fillStyle = isMuted ? "#55625c" : "#173837";
    ctx.font = isMuted
      ? `600 ${fontSize}px 'DM Sans', system-ui, sans-serif`
      : `800 ${fontSize}px Manrope, system-ui, sans-serif`;
    ctx.fillText(truncateText(ctx, value, maxW), cx, cy + 27);
  };

  const colLeftX = marginX + 34;
  const colRightX = marginX + 504;
  const halfColW = 420;
  const specRow1Y = y + (masterplanSummary ? 74 : 76);
  const specRow2Y = y + (masterplanSummary ? 133 : 138);
  const specRow3Y = y + (masterplanSummary ? 192 : 200);

  drawSpecCell("ENTREGA PREVISTA", delivery, /^a confirmar/i.test(delivery), colLeftX, specRow1Y, halfColW);
  drawSpecCell("TOTAL DE UNIDADES", totalUnits.text, totalUnits.isPending, colRightX, specRow1Y, halfColW);

  drawSpecCell("BLOCOS / PAVIMENTOS", blocksAndFloors.text, blocksAndFloors.isPending, colLeftX, specRow2Y, halfColW);
  drawSpecCell("ELEVADORES", elevators.text, elevators.isPending, colRightX, specRow2Y, halfColW);

  drawSpecCell("ENDEREÇO", addressDisplay.text, addressDisplay.isPending, colLeftX, specRow3Y, contentWidth - 68, 19);

  if (masterplanSummary) {
    drawSpecCell("IMPLANTAÇÃO", masterplanSummary, false, colLeftX, y + 250, contentWidth - 68, 19);
  }

  y += specsH + 20;

  // 2. Tipologias & Metragens
  const maxTypologyCards = 6;
  const visibleTypologies = typologies.slice(0, maxTypologyCards);
  const typoRows = visibleTypologies.length ? Math.ceil(visibleTypologies.length / 2) : 0;
  const typoTileH = 58;
  const typoGapY = 10;
  const typoH = typoRows
    ? 66 + typoRows * typoTileH + (typoRows - 1) * typoGapY + 20
    : 108;

  drawCardShell(marginX, y, contentWidth, typoH, "#286966");

  ctx.fillStyle = "#286966";
  ctx.font = "800 19px Manrope, system-ui, sans-serif";
  ctx.fillText("TIPOLOGIAS & METRAGENS", marginX + 34, y + 40);

  if (typologies.length > maxTypologyCards) {
    const extraLabel = `+${typologies.length - maxTypologyCards} opções no book/catálogo`;
    ctx.fillStyle = "#55625c";
    ctx.font = "600 16px 'DM Sans', system-ui, sans-serif";
    const extraW = ctx.measureText(extraLabel).width;
    ctx.fillText(extraLabel, width - marginX - 30 - extraW, y + 40);
  }

  if (!visibleTypologies.length) {
    ctx.fillStyle = "#55625c";
    ctx.font = "500 19px 'DM Sans', system-ui, sans-serif";
    ctx.fillText("Tipologias e metragens a confirmar no book e tabela vigente.", marginX + 34, y + 80);
  } else {
    const tileGapX = 16;
    const tileW = Math.floor((contentWidth - 68 - tileGapX) / 2);
    visibleTypologies.forEach((item, index) => {
      const row = Math.floor(index / 2);
      const col = index % 2;
      const tx = marginX + 34 + col * (tileW + tileGapX);
      const ty = y + 62 + row * (typoTileH + typoGapY);

      drawRoundedRect(ctx, tx, ty, tileW, typoTileH, 12);
      ctx.fillStyle = "#f7f9f7";
      ctx.fill();
      ctx.strokeStyle = "#e3e8e4";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#173837";
      ctx.font = "700 19px Manrope, system-ui, sans-serif";
      ctx.fillText(truncateText(ctx, item.label, tileW - 28), tx + 14, ty + 26);

      const subText = item.detail || "Consulte planta e disponibilidade";
      ctx.fillStyle = "#55625c";
      ctx.font = "500 16px 'DM Sans', system-ui, sans-serif";
      ctx.fillText(truncateText(ctx, subText, tileW - 28), tx + 14, ty + 47);
    });
  }

  y += typoH + 20;

  // Reserva espaço para Pontos de Interesse & Acessos se houver
  const hasPois = pois.length > 0;
  const maxPoiItems = 6;
  const visiblePois = pois.slice(0, maxPoiItems);
  const poiRows = hasPois ? Math.ceil(visiblePois.length / 2) : 0;
  const poiRowH = 44;
  const poiBoxH = hasPois ? 64 + poiRows * poiRowH + 16 : 0;
  const spaceAfterFeatures = hasPois ? poiBoxH + 20 : 0;

  // 3. Lazer & Infraestrutura + Diferenciais chips
  const availableForFeatures = Math.max(120, footerY - 22 - spaceAfterFeatures - y);
  const chipH = 38;
  const chipGapX = 10;
  const chipGapY = 10;
  const maxChipRows = Math.max(1, Math.floor((availableForFeatures - 82) / (chipH + chipGapY)));

  const allChips: ChipSpec[] = [
    ...amenities.map((label): ChipSpec => ({ label, kind: "amenity" })),
    ...differentials.map((label): ChipSpec => ({ label, kind: "differential" })),
  ];

  const chipLayout = layoutChips(
    ctx,
    allChips,
    marginX + 34,
    y + 64,
    contentWidth - 68,
    chipH,
    chipGapX,
    chipGapY,
    maxChipRows,
  );

  const featuresH = chipLayout.rowCount
    ? Math.min(
        availableForFeatures,
        64 + chipLayout.rowCount * chipH + (chipLayout.rowCount - 1) * chipGapY + 24,
      )
    : 104;

  drawCardShell(marginX, y, contentWidth, featuresH, "#b8783e");

  ctx.fillStyle = "#b8783e";
  ctx.font = "800 19px Manrope, system-ui, sans-serif";
  ctx.fillText("LAZER, INFRAESTRUTURA & DIFERENCIAIS", marginX + 34, y + 40);

  if (amenities.length && differentials.length) {
    const legendText = "Verde: Lazer  ·  Dourado: Diferenciais";
    ctx.fillStyle = "#606e68";
    ctx.font = "600 14px 'DM Sans', system-ui, sans-serif";
    const lw = ctx.measureText(legendText).width;
    ctx.fillText(legendText, width - marginX - 30 - lw, y + 39);
  }

  if (!chipLayout.positioned.length) {
    ctx.fillStyle = "#55625c";
    ctx.font = "500 19px 'DM Sans', system-ui, sans-serif";
    ctx.fillText("Lazer e diferenciais em levantamento no book oficial.", marginX + 34, y + 78);
  } else {
    for (const chip of chipLayout.positioned) {
      drawRoundedRect(ctx, chip.x, chip.y, chip.w, chip.h, 999);
      if (chip.kind === "amenity") {
        ctx.fillStyle = "#e6f1ee";
        ctx.fill();
        ctx.strokeStyle = "#c9ded8";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.fillStyle = "#173837";
      } else if (chip.kind === "differential") {
        ctx.fillStyle = "#f9f3e7";
        ctx.fill();
        ctx.strokeStyle = "#e5d3b3";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.fillStyle = "#7a531e";
      } else {
        ctx.fillStyle = "#eff2ec";
        ctx.fill();
        ctx.strokeStyle = "#cdd4ca";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.fillStyle = "#3b4c47";
      }
      ctx.font = "600 17px 'DM Sans', system-ui, sans-serif";
      ctx.fillText(truncateText(ctx, chip.label, chip.w - 24), chip.x + 14, chip.y + 25);
    }
  }

  y += featuresH + 20;

  // 4. Pontos de Interesse & Acessos (apenas se presente)
  if (hasPois && y + 100 <= footerY - 16) {
    const clampedPoiH = Math.min(poiBoxH, footerY - 20 - y);
    drawCardShell(marginX, y, contentWidth, clampedPoiH, "#173d3a");

    ctx.fillStyle = "#173d3a";
    ctx.font = "800 19px Manrope, system-ui, sans-serif";
    ctx.fillText("PONTOS DE INTERESSE & ACESSOS", marginX + 34, y + 40);

    if (pois.length > maxPoiItems) {
      const extraPois = `+${pois.length - maxPoiItems} referências no dossiê`;
      ctx.fillStyle = "#55625c";
      ctx.font = "600 15px 'DM Sans', system-ui, sans-serif";
      const ew = ctx.measureText(extraPois).width;
      ctx.fillText(extraPois, width - marginX - 30 - ew, y + 40);
    }

    const poiGapX = 24;
    const poiColW = Math.floor((contentWidth - 68 - poiGapX) / 2);
    const maxRenderablePoiRows = Math.max(1, Math.floor((clampedPoiH - 68) / poiRowH));
    const renderablePois = visiblePois.slice(0, maxRenderablePoiRows * 2);

    renderablePois.forEach((poi, index) => {
      const row = Math.floor(index / 2);
      const col = index % 2;
      const px = marginX + 34 + col * (poiColW + poiGapX);
      const py = y + 62 + row * poiRowH;

      // Badge de categoria
      ctx.font = "700 13px 'DM Sans', system-ui, sans-serif";
      const badgeW = Math.ceil(ctx.measureText(poi.categoryLabel.toUpperCase()).width) + 18;
      drawRoundedRect(ctx, px, py + 2, badgeW, 24, 6);
      ctx.fillStyle = "#eff2ec";
      ctx.fill();
      ctx.fillStyle = "#1d645c";
      ctx.fillText(poi.categoryLabel.toUpperCase(), px + 9, py + 19);

      // Nome do POI
      ctx.fillStyle = "#30423d";
      ctx.font = "600 18px 'DM Sans', system-ui, sans-serif";
      const textX = px + badgeW + 10;
      const textMaxW = poiColW - badgeW - 10;
      if (textMaxW > 40) {
        ctx.fillText(truncateText(ctx, poi.name, textMaxW), textX, py + 20);
      }
    });
  }

  // Rodapé com corretor + aviso orientativo
  ctx.fillStyle = "#173837";
  ctx.fillRect(0, footerY, width, footerH);

  ctx.fillStyle = "#d5a879";
  ctx.fillRect(0, footerY, width, 3);

  const brokerName = broker?.name?.trim() ? sanitizeInline(broker.name) : "";
  const brokerExtra = [
    broker?.creci?.trim() ? sanitizeInline(broker.creci) : "",
    broker?.phone?.trim() ? sanitizeInline(broker.phone) : "",
  ]
    .filter(Boolean)
    .join("  ·  ");

  ctx.fillStyle = "#ffffff";
  ctx.font = "800 25px Manrope, system-ui, sans-serif";
  ctx.fillText(
    truncateText(ctx, brokerName || "Consultoria Imobiliária · Cury Construtora", contentWidth),
    marginX,
    footerY + 48,
  );

  ctx.fillStyle = "#d5a879";
  ctx.font = "600 19px 'DM Sans', system-ui, sans-serif";
  ctx.fillText(
    truncateText(
      ctx,
      brokerExtra || "Dossiê técnico e comercial de referência",
      contentWidth,
    ),
    marginX,
    footerY + 80,
  );

  ctx.fillStyle = "#a9c0b8";
  ctx.font = "500 16px 'DM Sans', system-ui, sans-serif";
  ctx.fillText(
    "Material orientativo — confirme disponibilidade no espelho oficial.",
    marginX,
    footerY + 118,
  );
  ctx.fillText(
    "Especificações sujeitas ao memorial descritivo e book vigente. Gerado em " +
      new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(new Date()) +
      ".",
    marginX,
    footerY + 140,
  );

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error("Não foi possível gerar a imagem PNG do dossiê."));
    }, "image/png");
  });
};

export const downloadDossierCardPng = async (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
  broker?: BrokerProfile,
): Promise<void> => {
  const blob = await renderDossierCardBlob(dossier, units, broker);
  const url = URL.createObjectURL(blob);
  const slug = (dossier.projectName || dossier.projectKey || "cury-fluxo")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `dossie-${slug || "cury-fluxo"}.png`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export const copyDossierCardPng = async (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
  broker?: BrokerProfile,
): Promise<void> => {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("Seu navegador não suporta copiar imagem diretamente; use Baixar PNG.");
  }
  const blob = await renderDossierCardBlob(dossier, units, broker);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
};
