import type { PortfolioUnit } from "../data/portfolio";
import type { ImportedDocument } from "./models";
import { compareTableDates, findCatalogVersionMatches, normalizeCatalogTypology } from "./catalogVersion";
import { createId } from "./storage";

export type CandidateRow = ImportedDocument["candidatePrices"][number];

export type CandidateDiffKind =
  | "added"
  | "incomplete"
  | "new"
  | "price_changed"
  | "delivery_changed"
  | "price_and_delivery_changed"
  | "unchanged"
  | "historical";

export interface CandidateDiffItem {
  index: number;
  candidate: CandidateRow;
  matches: PortfolioUnit[];
  chosenMatch?: PortfolioUnit;
  activeExactMatch?: PortfolioUnit;
  exactVariant: boolean;
  dateComparison: "newer" | "same" | "older" | "unknown" | null;
  kind: CandidateDiffKind;
  kindLabel: string;
  tone: "ok" | "warning" | "danger" | "neutral";
  previousPriceCents: number | null;
  priceDeltaCents: number | null;
  priceDeltaPercent: number | null;
  deliveryChanged: boolean;
  batchMode: "new" | "supersede" | "none";
  canApplyInBatch: boolean;
}

export interface DocumentDiffSummary {
  total: number;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  historicalCount: number;
  incompleteCount: number;
  addedCount: number;
  readyForBatchCount: number;
}

const brDateToIso = (day: string, month: string, year: string): string | undefined => {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/** Extrai sugestões opcionais de data, validade e tipo de tabela a partir do texto do PDF. */
export const detectTableMetadata = (
  rawText: string,
): { tableDate?: string; validUntil?: string; tableType?: string } => {
  const result: { tableDate?: string; validUntil?: string; tableType?: string } = {};
  if (!rawText.trim()) return result;

  const validityRange = rawText.match(
    /validade(?:\s+da\s+tabela)?\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})\s*(?:a|até|-)\s*(\d{2})\/(\d{2})\/(\d{4})/i,
  );
  if (validityRange) {
    result.tableDate = brDateToIso(validityRange[1], validityRange[2], validityRange[3]);
    result.validUntil = brDateToIso(validityRange[4], validityRange[5], validityRange[6]);
  } else {
    const validUntilOnly = rawText.match(/v[aá]lid[ao]\s+at[eé]\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})/i);
    if (validUntilOnly) {
      result.validUntil = brDateToIso(validUntilOnly[1], validUntilOnly[2], validUntilOnly[3]);
    }
  }

  const tableLine = rawText.match(/tabela\s*:\s*([^\r\n]{4,110})/i);
  if (tableLine) {
    result.tableType = tableLine[1].replace(/\*+$/, "").trim();
  } else if (/virada\s+cury/i.test(rawText)) {
    result.tableType = "Campanha Virada Cury";
  }

  return result;
};

const hasDeliveryChanged = (existing: PortfolioUnit, candidate: CandidateRow): boolean => {
  if (candidate.deliveryYear && existing.deliveryYear && candidate.deliveryYear !== existing.deliveryYear) {
    return true;
  }
  if (candidate.deliveryMonth && existing.deliveryMonth && candidate.deliveryMonth !== existing.deliveryMonth) {
    return true;
  }
  if (candidate.deliveryYear && !existing.deliveryYear) return true;
  if (candidate.deliveryMonth && !existing.deliveryMonth) return true;
  return false;
};

export const evaluateCandidateDiff = (
  candidate: CandidateRow,
  index: number,
  portfolio: PortfolioUnit[],
  tableDate: string,
  chosenMatchId?: string,
): CandidateDiffItem => {
  const matches = findCatalogVersionMatches(portfolio, candidate);
  const chosenMatch =
    matches.find((unit) => unit.id === chosenMatchId) ??
    matches.find((unit) => unit.active !== false) ??
    matches[0];
  const exactVariant = Boolean(
    chosenMatch && normalizeCatalogTypology(chosenMatch.typology) === normalizeCatalogTypology(candidate.typology ?? ""),
  );
  const activeExactMatch = matches.find(
    (unit) =>
      normalizeCatalogTypology(unit.typology) === normalizeCatalogTypology(candidate.typology ?? "") &&
      unit.active !== false,
  );
  const dateComparison = activeExactMatch
    ? compareTableDates(activeExactMatch.sourceDate, tableDate)
    : chosenMatch
      ? compareTableDates(chosenMatch.sourceDate, tableDate)
      : null;

  const previousPriceCents = chosenMatch ? (chosenMatch.priceCents ?? chosenMatch.priceLowCents ?? null) : null;
  const priceDeltaCents =
    previousPriceCents !== null && candidate.priceCents !== null ? candidate.priceCents - previousPriceCents : null;
  const priceDeltaPercent =
    previousPriceCents !== null && previousPriceCents > 0 && priceDeltaCents !== null
      ? (priceDeltaCents / previousPriceCents) * 100
      : null;
  const deliveryChanged = chosenMatch ? hasDeliveryChanged(chosenMatch, candidate) : false;

  const complete = Boolean(candidate.project?.trim() && candidate.typology?.trim() && candidate.priceCents !== null);

  if (candidate.addedUnitId) {
    return {
      index,
      candidate,
      matches,
      chosenMatch,
      activeExactMatch,
      exactVariant,
      dateComparison,
      kind: "added",
      kindLabel: "Aplicada",
      tone: "ok",
      previousPriceCents,
      priceDeltaCents,
      priceDeltaPercent,
      deliveryChanged,
      batchMode: "none",
      canApplyInBatch: false,
    };
  }

  if (!complete) {
    return {
      index,
      candidate,
      matches,
      chosenMatch,
      activeExactMatch,
      exactVariant,
      dateComparison,
      kind: "incomplete",
      kindLabel: "Completar dados",
      tone: "neutral",
      previousPriceCents,
      priceDeltaCents,
      priceDeltaPercent,
      deliveryChanged,
      batchMode: "none",
      canApplyInBatch: false,
    };
  }

  if (!exactVariant || !activeExactMatch) {
    return {
      index,
      candidate,
      matches,
      chosenMatch,
      activeExactMatch,
      exactVariant,
      dateComparison,
      kind: "new",
      kindLabel: matches.length ? "Nova variação" : "Nova unidade",
      tone: "ok",
      previousPriceCents,
      priceDeltaCents,
      priceDeltaPercent,
      deliveryChanged,
      batchMode: "new",
      canApplyInBatch: Boolean(tableDate && candidate.confirmed),
    };
  }

  if (dateComparison !== "newer") {
    return {
      index,
      candidate,
      matches,
      chosenMatch,
      activeExactMatch,
      exactVariant,
      dateComparison,
      kind: "historical",
      kindLabel: dateComparison === "same" ? "Mesma data" : dateComparison === "older" ? "Tabela anterior" : "Definir data",
      tone: "neutral",
      previousPriceCents,
      priceDeltaCents,
      priceDeltaPercent,
      deliveryChanged,
      batchMode: "none",
      canApplyInBatch: false,
    };
  }

  const priceChanged = priceDeltaCents !== null && priceDeltaCents !== 0;
  let kind: CandidateDiffKind = "unchanged";
  let kindLabel = "Sem alteração";
  let tone: CandidateDiffItem["tone"] = "neutral";

  if (priceChanged && deliveryChanged) {
    kind = "price_and_delivery_changed";
    kindLabel = "Preço e entrega alterados";
    tone = "warning";
  } else if (priceChanged) {
    kind = "price_changed";
    kindLabel = priceDeltaCents! > 0 ? "Preço subiu" : "Preço caiu";
    tone = priceDeltaCents! > 0 ? "warning" : "ok";
  } else if (deliveryChanged) {
    kind = "delivery_changed";
    kindLabel = "Entrega alterada";
    tone = "warning";
  }

  const canSupersede = Boolean(chosenMatch?.id === activeExactMatch.id);
  return {
    index,
    candidate,
    matches,
    chosenMatch,
    activeExactMatch,
    exactVariant,
    dateComparison,
    kind,
    kindLabel,
    tone,
    previousPriceCents,
    priceDeltaCents,
    priceDeltaPercent,
    deliveryChanged,
    batchMode: canSupersede ? "supersede" : "none",
    canApplyInBatch: Boolean(tableDate && candidate.confirmed && canSupersede),
  };
};

export const summarizeDocumentDiff = (rows: CandidateDiffItem[]): DocumentDiffSummary => {
  const summary: DocumentDiffSummary = {
    total: rows.length,
    newCount: 0,
    changedCount: 0,
    unchangedCount: 0,
    historicalCount: 0,
    incompleteCount: 0,
    addedCount: 0,
    readyForBatchCount: 0,
  };
  for (const row of rows) {
    if (row.kind === "added") summary.addedCount += 1;
    else if (row.kind === "incomplete") summary.incompleteCount += 1;
    else if (row.kind === "new") summary.newCount += 1;
    else if (row.kind === "unchanged") summary.unchangedCount += 1;
    else if (row.kind === "historical") summary.historicalCount += 1;
    else summary.changedCount += 1;
    if (row.canApplyInBatch) summary.readyForBatchCount += 1;
  }
  return summary;
};

export interface BatchApplyResult {
  nextPortfolio: PortfolioUnit[];
  nextCandidates: ImportedDocument["candidatePrices"];
  createdCount: number;
  supersededCount: number;
}

/** Aplica em lote os candidatos confirmados, preservando versões anteriores como inativas. */
export const applyBatchCandidates = (
  portfolio: PortfolioUnit[],
  doc: ImportedDocument,
  versionSelections: Record<string, string>,
): BatchApplyResult => {
  let workingPortfolio = [...portfolio];
  const nextCandidates = doc.candidatePrices.map((item) => ({ ...item }));
  let createdCount = 0;
  let supersededCount = 0;

  for (let index = 0; index < nextCandidates.length; index += 1) {
    const candidate = nextCandidates[index];
    const diff = evaluateCandidateDiff(
      candidate,
      index,
      workingPortfolio,
      doc.tableDate,
      versionSelections[`${doc.id}:${index}`],
    );
    if (!diff.canApplyInBatch || candidate.priceCents === null) continue;

    const previous = diff.batchMode === "supersede" ? diff.chosenMatch : undefined;
    const unitId = createId("unit");
    const versionAnchor = previous ?? diff.activeExactMatch;
    const versionGroupId = versionAnchor?.versionGroupId ?? (versionAnchor ? createId("catalog-version") : undefined);

    const newUnit: PortfolioUnit = {
      id: unitId,
      project: candidate.project!.trim(),
      neighborhood: candidate.neighborhood?.trim() || previous?.neighborhood || "Não informado",
      region: candidate.region ?? previous?.region ?? "Zona Norte",
      typology: candidate.typology!.trim(),
      bedrooms: candidate.bedrooms ?? previous?.bedrooms,
      parking: candidate.parking ?? previous?.parking ?? "unknown",
      areaM2: candidate.areaM2 ?? previous?.areaM2,
      priceCents: candidate.priceCents,
      deliveryMonth: candidate.deliveryMonth ?? previous?.deliveryMonth,
      deliveryYear: candidate.deliveryYear ?? previous?.deliveryYear,
      deliveryText: candidate.deliveryText.trim() || previous?.deliveryText || "Entrega a confirmar",
      source: doc.name,
      sourceDate: doc.tableDate,
      tableType: doc.tableType?.trim() || undefined,
      validUntil: doc.validUntil?.trim() || undefined,
      appraisalCents: candidate.appraisalCents ?? previous?.appraisalCents,
      internalNote: `Valor extraído e revisado em lote no Cury Fluxo. Confirme unidade, tabela e disponibilidade no espelho oficial. Trecho de origem: ${candidate.label}`,
      active: true,
      versionGroupId,
    };

    workingPortfolio = [
      newUnit,
      ...workingPortfolio.map((item) =>
        item.id === previous?.id
          ? {
              ...item,
              active: false,
              versionGroupId,
              replacedById: newUnit.id,
              internalNote: `${item.internalNote ? `${item.internalNote} ` : ""}Versão substituída em lote em ${doc.tableDate} por ${doc.name}; preservada como inativa.`,
            }
          : item,
      ),
    ];

    nextCandidates[index] = {
      ...candidate,
      confirmed: false,
      addedUnitId: unitId,
    };
    if (previous) supersededCount += 1;
    else createdCount += 1;
  }

  return { nextPortfolio: workingPortfolio, nextCandidates, createdCount, supersededCount };
};
