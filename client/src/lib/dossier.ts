import type { PortfolioUnit } from "../data/portfolio";
import { classifyRegion } from "./catalogFilters";
import { cleanNeighborhood, isParkingOnlyUnit } from "./catalogGroups";
import { reconstructPdfText, type PositionedPdfTextItem } from "./importFiles";
import { normalizeCatalogKey } from "./materials";
import type {
  DossierExternalRef,
  DossierFeatureItem,
  DossierFieldAlternative,
  DossierFieldTrace,
  DossierMasterplanAnalysis,
  DossierPoiItem,
  DossierProcessedDocMeta,
  DossierSourceKind,
  DossierTypologyItem,
  ImportedDocument,
  ProjectDossier,
} from "./models";

export interface DossierExtractionResult {
  address?: DossierFieldTrace<string>;
  neighborhood?: DossierFieldTrace<string>;
  region?: DossierFieldTrace<string>;
  totalUnits?: DossierFieldTrace<string>;
  blocksAndFloors?: DossierFieldTrace<string>;
  elevators?: DossierFieldTrace<string>;
  commercialStores?: DossierFieldTrace<string>;
  landArea?: DossierFieldTrace<string>;
  deliveryForecast?: DossierFieldTrace<string>;
  typologies: DossierTypologyItem[];
  amenities: DossierFeatureItem[];
  differentials: DossierFeatureItem[];
}

export interface DossierMergeSourceMeta {
  sourceKind?: DossierSourceKind;
  sourceName?: string;
  sourceUrl?: string;
  referenceDate?: string;
  documentId?: string;
  materialId?: string;
}

const GENERIC_NEIGHBORHOOD_RE = /^zona\s+(?:norte|sul|oeste|sudoeste)$/i;

const PT_MONTHS: Record<string, number> = {
  jan: 1,
  janeiro: 1,
  fev: 2,
  fevereiro: 2,
  mar: 3,
  marco: 3,
  abr: 4,
  abril: 4,
  mai: 5,
  maio: 5,
  jun: 6,
  junho: 6,
  jul: 7,
  julho: 7,
  ago: 8,
  agosto: 8,
  set: 9,
  setembro: 9,
  out: 10,
  outubro: 10,
  nov: 11,
  novembro: 11,
  dez: 12,
  dezembro: 12,
};

export const makePendingField = <T = string>(sourceName = "Pendente"): DossierFieldTrace<T> => ({
  value: null,
  sourceKind: "pending",
  sourceName,
  confidence: "baixa",
  status: "pending",
});

const normalizeDeliveryComparisonKey = (unit: PortfolioUnit): string => {
  if (unit.deliveryYear) {
    return `${unit.deliveryMonth ?? 0}-${unit.deliveryYear}`;
  }
  return normalizeCatalogKey(unit.deliveryText.replace(/\bentrega\b/gi, ""));
};

const isCatalogDeliveryConfirmed = (unit: PortfolioUnit): boolean => {
  if (unit.deliveryStatus === "confirmed" || unit.deliveryStatus === "delivered") return true;
  if (!unit.deliveryDateSource && /\b(pronto|entregue|imediata)\b/i.test(unit.deliveryText)) return true;
  return false;
};

const pickCleanerDeliveryText = (texts: string[]): string => {
  const cleaned = texts.map((t) => t.trim()).filter(Boolean);
  if (!cleaned.length) return "";
  return [...cleaned].sort((a, b) => a.length - b.length)[0];
};

const buildCatalogFieldTrace = (
  entries: Array<{ value: string; key: string; sourceName: string; referenceDate?: string }>,
  confirmedWhenSingle: boolean,
): DossierFieldTrace<string> => {
  if (!entries.length) return makePendingField();

  const deduped: Array<{ value: string; key: string; sourceName: string; referenceDate?: string }> = [];
  const seenKeys = new Set<string>();
  for (const entry of entries) {
    if (!entry.key || seenKeys.has(entry.key)) continue;
    seenKeys.add(entry.key);
    deduped.push(entry);
  }

  if (!deduped.length) return makePendingField();
  const primary = deduped[0];

  if (deduped.length === 1) {
    return {
      value: primary.value,
      sourceKind: "catalog",
      sourceName: primary.sourceName,
      ...(primary.referenceDate ? { referenceDate: primary.referenceDate } : {}),
      confidence: "media",
      status: confirmedWhenSingle ? "confirmed" : "extracted",
    };
  }

  return {
    value: primary.value,
    sourceKind: "catalog",
    sourceName: primary.sourceName,
    ...(primary.referenceDate ? { referenceDate: primary.referenceDate } : {}),
    confidence: "media",
    status: "divergent",
    alternatives: deduped.slice(1).map((alt) => ({
      value: alt.value,
      sourceKind: "catalog",
      sourceName: alt.sourceName,
      ...(alt.referenceDate ? { referenceDate: alt.referenceDate } : {}),
    })),
  };
};

const formatAreaFromUnit = (unit: PortfolioUnit): string | undefined => {
  if (unit.areaText?.trim()) return unit.areaText.trim();
  if (typeof unit.areaM2 === "number" && Number.isFinite(unit.areaM2) && unit.areaM2 > 0) {
    return `${String(unit.areaM2).replace(".", ",")} m²`;
  }
  return undefined;
};

export const typologyDedupeKey = (item: Pick<DossierTypologyItem, "label" | "areaM2" | "parking" | "bedrooms">): string => {
  const normLabel = normalizeCatalogKey(item.label)
    .replace(/\b(\d)\s*quartos?\b/g, "$1q")
    .replace(/\b(\d)\s*qts?\b/g, "$1q")
    .replace(/\b(\d)\s*q\b/g, "$1q")
    .replace(/\b(?:com|c)\s+vaga\b/g, "")
    .replace(/\b(?:sem|s)\s+vaga\b/g, "")
    .replace(/\b\d+\s+vagas?\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const normArea = normalizeCatalogKey(item.areaM2 ?? "").replace(/(\d+)\s+m2\b/g, "$1m2");
  const rawParking = normalizeCatalogKey(item.parking ?? "");
  const normParking =
    rawParking === "sem vaga" || rawParking === "s vaga"
      ? "sem vaga"
      : rawParking === "com vaga" || rawParking === "c vaga" || rawParking === "1 vaga"
        ? "com vaga"
        : rawParking;

  return `${normLabel}|${normArea}|${normParking}`;
};

export const createEmptyDossier = (projectName: string, units: PortfolioUnit[]): ProjectDossier => {
  const trimmedName = projectName.trim();
  const projectKey = normalizeCatalogKey(trimmedName);

  const matchingUnits = projectKey
    ? units.filter((unit) => normalizeCatalogKey(unit.project) === projectKey)
    : [];
  const basePool = matchingUnits.length
    ? matchingUnits
    : units.length && units.every((unit) => !unit.project.trim())
      ? units
      : [];
  const activePool = basePool.filter((unit) => unit.active !== false);
  const pool = activePool.length ? activePool : basePool;

  const regionEntries = pool.map((unit) => {
    const regionValue = classifyRegion(unit);
    return {
      value: regionValue,
      key: normalizeCatalogKey(regionValue),
      sourceName: unit.source?.trim() || "Catálogo SimulC",
      referenceDate: unit.sourceDate?.trim() || undefined,
    };
  });

  const neighborhoodEntries: Array<{ value: string; key: string; sourceName: string; referenceDate?: string }> = [];
  for (const unit of pool) {
    const cleaned = cleanNeighborhood(unit.neighborhood);
    if (!cleaned) continue;
    neighborhoodEntries.push({
      value: cleaned,
      key: normalizeCatalogKey(cleaned),
      sourceName: unit.source?.trim() || "Catálogo SimulC",
      referenceDate: unit.sourceDate?.trim() || undefined,
    });
  }
  const hasOnlySpecificNeighborhood =
    neighborhoodEntries.length > 0 &&
    neighborhoodEntries.every((entry) => !GENERIC_NEIGHBORHOOD_RE.test(entry.value));

  // Agrupa previsões de entrega equivalentes (ex.: "Entrega 2028" e "Entrega: 2028")
  const deliveryBuckets = new Map<
    string,
    { texts: string[]; sourceName: string; referenceDate?: string; allConfirmed: boolean }
  >();
  for (const unit of pool) {
    const rawText = unit.deliveryText?.trim();
    if (!rawText) continue;
    const key = normalizeDeliveryComparisonKey(unit);
    if (!key) continue;
    const confirmed = isCatalogDeliveryConfirmed(unit);
    const bucket = deliveryBuckets.get(key);
    if (bucket) {
      bucket.texts.push(rawText);
      bucket.allConfirmed = bucket.allConfirmed && confirmed;
    } else {
      deliveryBuckets.set(key, {
        texts: [rawText],
        sourceName: unit.source?.trim() || "Catálogo SimulC",
        referenceDate: unit.sourceDate?.trim() || undefined,
        allConfirmed: confirmed,
      });
    }
  }
  const deliveryEntries = [...deliveryBuckets.entries()].map(([key, bucket]) => ({
    value: pickCleanerDeliveryText(bucket.texts),
    key,
    sourceName: bucket.sourceName,
    referenceDate: bucket.referenceDate,
    allConfirmed: bucket.allConfirmed,
  }));

  const residentialPool = pool.filter((unit) => !isParkingOnlyUnit(unit));
  const typologySourcePool = residentialPool.length ? residentialPool : pool;
  const typologiesMap = new Map<string, DossierTypologyItem>();

  for (const unit of typologySourcePool) {
    const label = unit.typology.trim();
    if (!label) continue;
    const item: DossierTypologyItem = {
      label,
      ...(formatAreaFromUnit(unit) ? { areaM2: formatAreaFromUnit(unit) } : {}),
      ...(typeof unit.bedrooms === "number" ? { bedrooms: String(unit.bedrooms) } : {}),
      ...(unit.parking === true ? { parking: "Com vaga" } : unit.parking === false ? { parking: "Sem vaga" } : {}),
      priceFromCents: unit.priceCents ?? unit.priceLowCents ?? null,
      sourceName: unit.source?.trim() || "Catálogo SimulC",
      sourceKind: "catalog",
    };
    const key = typologyDedupeKey(item);
    const existing = typologiesMap.get(key);
    if (!existing) {
      typologiesMap.set(key, item);
    } else if (
      typeof item.priceFromCents === "number" &&
      (existing.priceFromCents == null || item.priceFromCents < existing.priceFromCents)
    ) {
      typologiesMap.set(key, { ...existing, priceFromCents: item.priceFromCents });
    }
  }

  return {
    projectKey,
    projectName: trimmedName,
    updatedAt: new Date().toISOString(),
    processedMaterialIds: [],
    processedDocumentIds: [],
    address: makePendingField(),
    neighborhood: buildCatalogFieldTrace(neighborhoodEntries, hasOnlySpecificNeighborhood),
    region: buildCatalogFieldTrace(regionEntries, true),
    totalUnits: makePendingField(),
    blocksAndFloors: makePendingField(),
    elevators: makePendingField(),
    commercialStores: makePendingField(),
    landArea: makePendingField(),
    deliveryForecast: buildCatalogFieldTrace(
      deliveryEntries,
      deliveryEntries.length === 1 && deliveryEntries[0].allConfirmed,
    ),
    typologies: [...typologiesMap.values()],
    amenities: [],
    differentials: [],
    pointsOfInterest: [],
    accessRoutes: [],
    externalReferences: [],
    notes: "",
  };
};

// -------------------- Matching de documentos relacionados --------------------

const DOC_STOP_WORDS = new Set([
  "book",
  "masterplan",
  "tabela",
  "tabelas",
  "tabelao",
  "video",
  "videos",
  "filme",
  "filmes",
  "film",
  "produto",
  "final",
  "alta",
  "fullhd",
  "hd",
  "meeting",
  "master",
  "colorb",
  "mastercolorb",
  "cury",
  "construtora",
  "residencial",
  "condominio",
  "empreendimento",
  "digital",
  "compressed",
  "revisado",
  "apresentacao",
  "ficha",
  "tecnica",
  "copia",
  "frente",
  "quadro",
  "vagas",
  "previo",
  "ranking",
  "campanha",
  "virada",
  "promo",
  "promocao",
  "atualizado",
  "de",
  "da",
  "do",
  "dos",
  "das",
  "em",
  "no",
  "na",
  "e",
  "bloco",
  "fase",
  "pdf",
  "jpg",
  "jpeg",
  "png",
  "webp",
]);

const NEIGHBORHOOD_TOKENS = new Set([
  "ramos",
  "olaria",
  "iraja",
  "piedade",
  "bonsucesso",
  "cachambi",
  "recreio",
  "jacarepagua",
  "niteroi",
  "centro",
  "porto",
  "maravilha",
  "sao",
  "cristovao",
  "barra",
  "rocha",
  "miranda",
  "zona",
  "norte",
  "oeste",
  "sudoeste",
  "sul",
]);

const TYPO_ALIASES: Record<string, string> = {
  leolpodina: "leopoldina",
  leopoldina: "leopoldina",
  prazres: "prazeres",
  jpa: "jacarepagua",
  jacare: "jacarepagua",
  rosas: "rosa",
  rosa: "rosa",
};

const COMPOUND_REPLACEMENTS: Array<[RegExp, string]> = [
  [/caminhosdaguanabara/gi, "caminhos da guanabara"],
  [/quintadobispo/gi, "quinta do bispo"],
  [/novanorte/gi, "nova norte"],
  [/portomaravilha/gi, "porto maravilha"],
  [/cachambi\d*mastercolorb/gi, "trendy cachambi"],
];

const GENERAL_MULTI_PROJECT_RE = /\b(tabelao|campanha\s+(?:outubro|novembro|dezembro)|data\s+de\s+entrega|ranking\s+nova)\b/i;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const prepareNormalizedMatchText = (raw: string): string => {
  let text = raw
    .replace(/\.[^.\s/\\]{2,5}$/g, " ")
    .replace(/([a-zà-ÿ])([A-ZÀ-Ý])/g, "$1 $2");

  for (const [pattern, replacement] of COMPOUND_REPLACEMENTS) {
    text = text.replace(pattern, ` ${replacement} `);
  }

  let normalized = normalizeCatalogKey(text);
  // Converte numerais romanos de fase (Cartola I / II / III) sem confundir palavras comuns
  normalized = normalized
    .replace(/\biii\b/g, "3")
    .replace(/\bii\b/g, "2")
    .replace(/\bi\b/g, "1");

  return normalized
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => TYPO_ALIASES[tok] ?? tok)
    .join(" ");
};

const extractProjectCoreTokens = (projectName: string): {
  requiredTokens: string[];
  hasPhase1: boolean;
  hasPhase2: boolean;
  basePhrase: string;
  fullPhrase: string;
} => {
  const parts = projectName.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  let targetPart = projectName;
  if (parts.length >= 2) {
    const tailNormTokens = prepareNormalizedMatchText(parts[parts.length - 1])
      .split(/\s+/)
      .filter((t) => t && !DOC_STOP_WORDS.has(t));
    // Se o sufixo após " - " é apenas o bairro (ex.: "Nova Leopoldina - Ramos"), o núcleo principal é o prefixo
    if (tailNormTokens.length > 0 && tailNormTokens.every((t) => NEIGHBORHOOD_TOKENS.has(t))) {
      targetPart = parts.slice(0, -1).join(" ");
    }
  }

  const fullPhrase = prepareNormalizedMatchText(projectName);
  const basePhrase = prepareNormalizedMatchText(targetPart);
  const rawTokens = basePhrase
    .split(/\s+/)
    .filter((tok) => tok && !DOC_STOP_WORDS.has(tok));

  const uniqueTokens = [...new Set(rawTokens)];
  const has1 = uniqueTokens.includes("1");
  const has2 = uniqueTokens.includes("2");
  const isMultiPhasePair = has1 && has2;
  const requiredTokens = isMultiPhasePair
    ? uniqueTokens.filter((tok) => tok !== "1" && tok !== "2")
    : uniqueTokens;
  const strippedPhrase = isMultiPhasePair
    ? basePhrase.replace(/\b(?:1\s*e\s*2|1|2)\b/g, " ").replace(/\s+/g, " ").trim()
    : basePhrase;

  return {
    requiredTokens,
    hasPhase1: has1 && !has2,
    hasPhase2: has2 && !has1,
    basePhrase: strippedPhrase || basePhrase,
    fullPhrase,
  };
};

const extractTextTokensForProjectMatch = (normalizedText: string): Set<string> => {
  // Evita que "1 quarto" / "2 quartos" / "2 torres" virem tokens de fase (Cartola 1 vs 2)
  const withoutUnitCounts = normalizedText.replace(
    /\b([123])\s+(?:q\b|qts?\b|quartos?|dormit[oó]rios?|vagas?|su[ií]tes?|banheiros?|m2|torres?|blocos?|pavimentos?|andares?|elevadores?|lojas?)\b/g,
    " ",
  );
  return new Set(withoutUnitCounts.split(/\s+/).filter(Boolean));
};

const doesNormalizedTextMatchProject = (
  normalizedText: string,
  projectMeta: ReturnType<typeof extractProjectCoreTokens>,
): boolean => {
  if (!normalizedText || !projectMeta.requiredTokens.length) return false;

  const textTokens = extractTextTokensForProjectMatch(normalizedText);

  if (projectMeta.hasPhase2 && !textTokens.has("2")) return false;
  if (projectMeta.hasPhase1 && textTokens.has("2") && !textTokens.has("1")) return false;

  if (
    projectMeta.fullPhrase.length >= 3 &&
    new RegExp(`(?:^|\\s)${escapeRegExp(projectMeta.fullPhrase)}(?:$|\\s)`).test(normalizedText)
  ) {
    return true;
  }

  if (
    projectMeta.basePhrase !== projectMeta.fullPhrase &&
    projectMeta.basePhrase.length >= 3 &&
    new RegExp(`(?:^|\\s)${escapeRegExp(projectMeta.basePhrase)}(?:$|\\s)`).test(normalizedText)
  ) {
    return true;
  }

  // Trata "Parque Piedade - Condomínio Aquarela" quando o arquivo cita "Parque Piedade" ou "Aquarela + Piedade"
  if (
    projectMeta.requiredTokens.includes("parque") &&
    projectMeta.requiredTokens.includes("piedade") &&
    projectMeta.requiredTokens.includes("aquarela")
  ) {
    const hasParquePiedade = /(?:^|\s)parque\s+piedade(?:$|\s)/.test(normalizedText);
    const hasAquarelaPiedade = textTokens.has("aquarela") && (textTokens.has("piedade") || textTokens.has("parque"));
    if (hasParquePiedade || hasAquarelaPiedade) return true;
  }

  // Para Cartola I quando o nome do arquivo cita apenas "Cartola" sem "2"/"II"
  const tokensToRequire =
    projectMeta.hasPhase1 && !textTokens.has("1") && !textTokens.has("2")
      ? projectMeta.requiredTokens.filter((t) => t !== "1")
      : projectMeta.requiredTokens;

  if (!tokensToRequire.length) return false;

  // Se todos os tokens são genéricos/bairros (ex.: "Nova Olaria", "Porto Maravilha"), exige proximidade de frase
  const GENERIC_NON_DISTINCTIVE = new Set(["nova", "novo", "orla", "parque", "porto", "maravilha", "rio", "centro", "norte", "oeste", "zona"]);
  const hasDistinctive = tokensToRequire.some(
    (t) => !NEIGHBORHOOD_TOKENS.has(t) && !GENERIC_NON_DISTINCTIVE.has(t),
  );
  if (!hasDistinctive && tokensToRequire.length >= 2) {
    return new RegExp(`(?:^|\\s)${escapeRegExp(tokensToRequire.join(" "))}(?:$|\\s)`).test(normalizedText);
  }

  return tokensToRequire.every((token) => textTokens.has(token));
};

const doesTextMatchProject = (rawText: string, projectMeta: ReturnType<typeof extractProjectCoreTokens>): boolean => {
  const normalized = prepareNormalizedMatchText(rawText);
  return doesNormalizedTextMatchProject(normalized, projectMeta);
};

export const findRelatedDocuments = (
  projectName: string,
  documents: ImportedDocument[],
): ImportedDocument[] => {
  const trimmed = projectName.trim();
  const targetKey = normalizeCatalogKey(trimmed);
  if (!targetKey || !documents.length) return [];

  const projectMeta = extractProjectCoreTokens(trimmed);

  return documents.filter((doc) => {
    const taggedCandidates = (doc.candidatePrices ?? []).filter((c) => Boolean(c.project?.trim()));
    if (taggedCandidates.some((c) => normalizeCatalogKey(c.project!) === targetKey)) {
      return true;
    }
    if (taggedCandidates.some((c) => c.project && doesTextMatchProject(c.project, projectMeta))) {
      return true;
    }

    const nameMatches =
      doesTextMatchProject(doc.name, projectMeta) ||
      (Boolean(doc.source?.trim()) && doesTextMatchProject(doc.source, projectMeta));

    // Se o documento tem candidatos explicitamente vinculados a outro(s) projeto(s) e o nome não bate, não mistura
    if (taggedCandidates.length > 0 && !nameMatches) {
      return false;
    }

    if (nameMatches) return true;

    if ((doc.candidatePrices ?? []).some((c) => doesTextMatchProject(c.label, projectMeta))) {
      return true;
    }

    // Evita associar tabelões gerais multiempreendimento apenas por menção no texto bruto
    if (GENERAL_MULTI_PROJECT_RE.test(prepareNormalizedMatchText(doc.name))) {
      return false;
    }

    if (!doc.rawText?.trim()) return false;

    const lines = doc.rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    for (let i = 0; i < lines.length; i += 1) {
      if (doesTextMatchProject(lines[i], projectMeta)) return true;
      if (i + 1 < lines.length && doesTextMatchProject(`${lines[i]} ${lines[i + 1]}`, projectMeta)) {
        return true;
      }
    }

    return false;
  });
};

// -------------------- Leitura de PDF por página --------------------

let pdfjsReady: Promise<typeof import("pdfjs-dist")> | null = null;
export const loadPdfJs = async () => {
  if (!pdfjsReady) {
    pdfjsReady = Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]).then(([pdfjsLib, workerModule]) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      return pdfjsLib;
    });
  }
  return pdfjsReady;
};

export const extractPdfPagesText = async (
  blob: Blob,
  maxPages = 24,
): Promise<Array<{ page: number; text: string }>> => {
  const limit = Math.max(0, Math.floor(maxPages));
  if (limit === 0) return [];

  const pdfjsLib = await loadPdfJs();
  const pdf = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
  try {
    const pagesToRead = Math.min(pdf.numPages, limit);
    const pages: Array<{ page: number; text: string }> = [];
    for (let pageNo = 1; pageNo <= pagesToRead; pageNo += 1) {
      const page = await pdf.getPage(pageNo);
      try {
        const textContent = await page.getTextContent();
        const items = textContent.items.filter(
          (item): item is typeof item & PositionedPdfTextItem =>
            "str" in item && "transform" in item && Array.isArray(item.transform),
        );
        pages.push({
          page: pageNo,
          text: reconstructPdfText(items),
        });
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    await pdf.destroy();
  }
};

// -------------------- Extração factual por página --------------------

const cleanExtractedValue = (value: string): string =>
  value
    .replace(/\s+/g, " ")
    .replace(/^[\s:;\-–·•]+/, "")
    .replace(/[\s,;:\-–·•]+$/, "")
    .replace(/\bm2\b/gi, "m²")
    .trim();

const makeExtractedTrace = (
  value: string,
  page: number,
  sourceName: string,
  sourceKind: DossierSourceKind,
  referenceDate?: string,
  confidence: "alta" | "media" | "baixa" = "media",
): DossierFieldTrace<string> => ({
  value,
  sourceKind,
  sourceName,
  page,
  ...(referenceDate ? { referenceDate } : {}),
  confidence,
  status: "extracted",
});

const extractAddressFromLine = (line: string): { value: string; score: number } | null => {
  const cleanedLine = line.replace(/\s+/g, " ").trim();
  if (!cleanedLine) return null;

  // Ignora linhas de sede/escritório corporativo quando identificáveis
  if (/\b(sede\s+administrativa|matriz|escrit[óo]rio\s+central)\b/i.test(cleanedLine)) {
    return null;
  }

  const labelMatch = cleanedLine.match(/^(?:endere[çc]o(?:\s+do\s+empreendimento)?|localiza[çc][ãa]o)\s*:\s*(.+)$/i);
  const candidateBody = labelMatch ? labelMatch[1].trim() : cleanedLine;
  const hasExplicitLabel = Boolean(labelMatch);

  const streetMatch = candidateBody.match(
    /\b((?:Rua|R\.|Avenida|Av\.|Estrada|Estr\.|Rodovia|Rod\.|Pra[çc]a|Travessa|Alameda|Largo|Via)\s+[^\n|]{4,140})/i,
  );
  if (!streetMatch) return null;

  let rawAddress = streetMatch[1];
  rawAddress = rawAddress.split(
    /\s*(?:·\s*(?=(?:[áa]rea|total|torre|bloco|elevador|entrega|lazer|previs[ãa]o|ficha|unidades)\b)|\b(?:incorporação|registro|creci|previs[ãa]o|total\s+de\s+unidades|ficha\s+t[ée]cnica)\b)/i,
  )[0];
  rawAddress = cleanExtractedValue(rawAddress);

  const hasNumberOrKm =
    /(?:,\s*(?:n[º°o]?\.?\s*)?\d{1,5}|\bn[º°o]\s*\d{1,5}|\bs\/n\b|\bkm\s*\d+(?:[.,]\d+)?|\s\d{1,5}(?:\s*[-–,]|\s+CEP\b))/i.test(
      rawAddress,
    );
  const hasCep = /\bcep\s*:?\s*\d{5}-?\d{3}\b/i.test(rawAddress);
  const isPracaWithoutAddressCue = /^pra[çc]a\b/i.test(rawAddress) && !hasNumberOrKm && !hasCep;

  if (isPracaWithoutAddressCue) return null;
  if (!hasExplicitLabel && !hasNumberOrKm && !hasCep) return null;

  // Evita capturar frases longas que não são endereço (ex.: "Rua tranquila com comércio...")
  if (!hasNumberOrKm && !hasCep && rawAddress.length > 90) return null;

  const isStand = /\bstand\s+de\s+vendas\b/i.test(cleanedLine);
  let score = 10;
  if (hasExplicitLabel) score += 20;
  if (hasNumberOrKm) score += 15;
  if (hasCep) score += 15;
  if (isStand) score -= 25;

  return { value: rawAddress, score };
};

const extractTotalUnitsFromLine = (line: string): string | null => {
  const inlineMatch = line.match(
    /\b(\d{1,3}(?:\.\d{3})|\d{2,4})\s*(unidades(?:\s+(?:residenciais|aut[ôo]nomas|habitacionais))?|apartamentos|aptos\.?|uhs)\b(?!\s*(?:por|\/)\s*(?:andar|pavimento|bloco|torre))/i,
  );
  if (inlineMatch) {
    const numeric = Number(inlineMatch[1].replace(/\./g, ""));
    if (numeric >= 10 && numeric <= 9999) {
      return cleanExtractedValue(`${inlineMatch[1]} ${inlineMatch[2]}`);
    }
  }

  const labeledMatch = line.match(
    /(?:total\s+de\s+unidades(?:\s+(?:residenciais|aut[ôo]nomas))?|quantidade\s+de\s+unidades)\s*:\s*(\d{1,3}(?:\.\d{3})|\d{2,4})\b/i,
  );
  if (labeledMatch) {
    const numeric = Number(labeledMatch[1].replace(/\./g, ""));
    if (numeric >= 10 && numeric <= 9999) {
      return `${labeledMatch[1]} unidades`;
    }
  }

  return null;
};

const extractBlocksAndFloorsFromLine = (line: string): { value: string; score: number } | null => {
  const withFloors = line.match(
    /\b(\d+\s*(?:blocos?|torres?)(?:\s*(?:residenciais?)?\s*(?:[,|+(]|\be\b|\bde\b|\bcom\b)\s*(?:(?:subsolo|embasamento|garagem|puc)\s*[+,]\s*)*(?:t[ée]rreo\s*[+,]\s*)?\d+\s*(?:pavimentos?(?:\s*tipo)?|andares?)\)?)?)/i,
  );
  if (withFloors) {
    let text = cleanExtractedValue(withFloors[1]);
    if (text.includes("(") && !text.includes(")")) text = `${text})`;
    if (!text.includes("(") && text.endsWith(")")) text = text.slice(0, -1).trim();
    const hasFloorInfo = /pavimento|andar|t[ée]rreo|subsolo/i.test(text);
    return { value: text, score: hasFloorInfo ? 30 : 10 };
  }

  const terreoPlus = line.match(
    /\b((?:subsolo\s*\+\s*)?t[ée]rreo\s*\+\s*\d+\s*(?:pavimentos?(?:\s*tipo)?|andares?))\b/i,
  );
  if (terreoPlus) {
    return { value: cleanExtractedValue(terreoPlus[1]), score: 20 };
  }

  const labeledFloors = line.match(/(?:n[úu]mero\s+de\s+)?pavimentos\s*:\s*([^\n.;|]{3,50})/i);
  if (labeledFloors) {
    return { value: cleanExtractedValue(labeledFloors[1]), score: 15 };
  }

  return null;
};

const extractElevatorsFromLine = (line: string): string | null => {
  const direct = line.match(
    /\b(\d+\s*elevadores?(?:\s*(?:sociais?|de\s+servi[çc]o))?(?:\s*por\s*(?:bloco|torre|pr[ée]dio))?)\b/i,
  );
  if (direct) return cleanExtractedValue(direct[1]);

  const labeled = line.match(
    /elevadores?\s*:\s*(\d+)(?:\s*(por\s*(?:bloco|torre|pr[ée]dio)))?/i,
  );
  if (labeled) {
    const count = Number(labeled[1]);
    const unit = count === 1 ? "elevador" : "elevadores";
    return labeled[2] ? `${labeled[1]} ${unit} ${labeled[2].trim()}` : `${labeled[1]} ${unit}`;
  }

  return null;
};

const extractCommercialStoresFromLine = (line: string): string | null => {
  const direct = line.match(/\b(\d+\s*lojas?(?:\s*comerciais?)?)\b/i);
  if (direct) return cleanExtractedValue(direct[1]);

  const labeled = line.match(/lojas?(?:\s*comerciais?)?\s*:\s*(\d+)\b/i);
  if (labeled) {
    const count = Number(labeled[1]);
    return count === 1 ? `${labeled[1]} loja` : `${labeled[1]} lojas`;
  }

  return null;
};

const extractLandAreaFromLine = (line: string): string | null => {
  const match = line.match(
    /(?:[áa]rea\s+(?:total\s+)?do\s+terreno|terreno(?:\s+total)?)\s*:?\s*([\d.,]+\s*m[²2])(?=$|[\s.,;/)·\-])/i,
  );
  if (!match) return null;
  return cleanExtractedValue(match[1]);
};

const extractDeliveryForecastFromLine = (line: string): string | null => {
  const labeled = line.match(/previs[ãa]o\s+de\s+entrega(?:\s*:\s*|\s+)([^\n.;|·]{4,45})/i);
  if (labeled) {
    const cleaned = cleanExtractedValue(labeled[1]);
    if (cleaned.length >= 4) return cleaned;
  }

  const monthOrNumeric = line.match(
    /entrega(?:\s+prevista)?\s*:?\s*((?:jan(?:eiro)?|fev(?:ereiro)?|mar(?:[çc]o)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)\s*(?:\/|\s+de\s+|\s+)\s*20\d{2}|(?:0?[1-9]|1[0-2])\/20\d{2})/i,
  );
  if (monthOrNumeric) {
    return cleanExtractedValue(monthOrNumeric[1]);
  }

  const yearLabeled = line.match(/(?:previs[ãa]o\s+de\s+entrega|entrega\s+prevista)\s*:?\s*(20\d{2})\b/i);
  if (yearLabeled) return yearLabeled[1];

  const ready = line.match(/\b(pronto\s+para\s+morar|entrega\s+imediata)\b/i);
  if (ready) return cleanExtractedValue(ready[1]);

  return null;
};

interface TypologyTokenMatch {
  start: number;
  end: number;
  label: string;
  bedrooms?: string;
}

const findTypologyTokensInLine = (line: string): TypologyTokenMatch[] => {
  const matches: TypologyTokenMatch[] = [];
  const pattern =
    /\b(cobertura(?:\s+(?:duplex|linear))?(?:\s+[1-4]\s*(?:quartos?|qts?\b|q\b))?|garden(?:\s+(?:[1-4]\s*(?:quartos?|qts?\b|q\b)))?|double\s*studio|studio|([1-4])\s*(?:quartos?|qts?\b|q\b|dormit[óo]rios?)(?:\s+(?:garden|cobertura))?)\b/gi;

  for (const m of line.matchAll(pattern)) {
    const index = m.index ?? 0;
    const raw = m[1];
    const lower = raw.toLocaleLowerCase("pt-BR");
    let label = "";
    let bedrooms: string | undefined;

    if (/cobertura/i.test(lower)) {
      const bed = lower.match(/\b([1-4])\b/);
      if (bed) bedrooms = bed[1];
      if (/duplex/i.test(lower)) label = "Cobertura Duplex";
      else if (/linear/i.test(lower)) label = "Cobertura Linear";
      else if (bed) label = `Cobertura ${bed[1]} ${bed[1] === "1" ? "Quarto" : "Quartos"}`;
      else label = "Cobertura";
    } else if (/^garden/i.test(lower)) {
      const bed = lower.match(/\b([1-4])\b/);
      if (bed) {
        bedrooms = bed[1];
        label = `Garden ${bed[1]} ${bed[1] === "1" ? "Quarto" : "Quartos"}`;
      } else {
        label = "Garden";
      }
    } else if (/^double\s*studio/i.test(lower)) {
      label = "Double Studio";
    } else if (/^studio/i.test(lower)) {
      label = "Studio";
    } else {
      const bedCount = m[2] ?? lower.match(/\b([1-4])\b/)?.[1];
      if (!bedCount) continue;
      bedrooms = bedCount;
      const base = `${bedCount} ${bedCount === "1" ? "Quarto" : "Quartos"}`;
      label = /\bgarden\b/i.test(lower) ? `Garden ${base}` : base;
    }

    matches.push({
      start: index,
      end: index + raw.length,
      label,
      bedrooms,
    });
  }

  return matches;
};

const extractAreaFromSlice = (slice: string): string | undefined => {
  const rangeMatch = slice.match(
    /\b(\d{2,3}(?:[.,]\d{1,2})?)\s*(?:m[²2]\s*)?(?:a|e|\/|-|at[ée])\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*m[²2](?=$|[\s.,;/)·\-])/i,
  );
  if (rangeMatch) {
    const a = Number(rangeMatch[1].replace(",", "."));
    const b = Number(rangeMatch[2].replace(",", "."));
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 14 && b >= 14 && a <= 500 && b <= 500) {
      return `${rangeMatch[1]} a ${rangeMatch[2]} m²`;
    }
  }

  const singleMatch = slice.match(/\b(\d{2,3}(?:[.,]\d{1,2})?)\s*m[²2](?=$|[\s.,;/)·\-])/i);
  if (singleMatch) {
    const num = Number(singleMatch[1].replace(",", "."));
    if (Number.isFinite(num) && num >= 14 && num <= 500) {
      return `${singleMatch[1]} m²`;
    }
  }
  return undefined;
};

const extractParkingFromSlice = (slice: string): string | undefined => {
  const countMatch = slice.match(/\b(\d+)\s*vagas?\b/i);
  if (countMatch) {
    const count = Number(countMatch[1]);
    if (count >= 1 && count <= 5) {
      return count === 1 ? "1 vaga" : `${count} vagas`;
    }
  }
  if (/\b(?:com|c\/)\s*vaga\b/i.test(slice)) return "Com vaga";
  if (/\b(?:sem|s\/)\s*vaga\b/i.test(slice)) return "Sem vaga";
  return undefined;
};

const extractTypologiesFromLine = (
  line: string,
  page: number,
  sourceName: string,
  sourceKind: DossierSourceKind,
): DossierTypologyItem[] => {
  const tokens = findTypologyTokensInLine(line);
  if (!tokens.length) return [];

  const items: DossierTypologyItem[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const current = tokens[i];
    const nextStart = i + 1 < tokens.length ? tokens[i + 1].start : line.length;
    const localSlice = line.slice(current.start, nextStart);
    const areaM2 = extractAreaFromSlice(localSlice);
    const parking = extractParkingFromSlice(localSlice);

    // Exige área ou indicação de vaga ou linha dedicada quando for menção isolada
    if (!areaM2 && !parking && line.length > 75) continue;

    items.push({
      label: current.label,
      ...(areaM2 ? { areaM2 } : {}),
      ...(current.bedrooms ? { bedrooms: current.bedrooms } : {}),
      ...(parking ? { parking } : {}),
      sourceName,
      sourceKind,
      page,
    });
  }
  return items;
};

interface DictionaryRule {
  label: string;
  test: (line: string) => boolean;
}

const AMENITY_DICTIONARY: DictionaryRule[] = [
  { label: "Piscina", test: (line) => /\bpiscinas?\b/i.test(line) },
  { label: "Churrasqueira", test: (line) => /\bchurrasqueiras?\b|\bespa[çc]o\s+churrasco\b/i.test(line) },
  { label: "Salão de Festas", test: (line) => /\bsal[ãa]o\s+de\s+festas?\b/i.test(line) },
  { label: "Academia / Fitness", test: (line) => /\bacademia\b|\bfitness\b/i.test(line) },
  { label: "Coworking", test: (line) => /\bcoworking\b|\bco-working\b/i.test(line) },
  { label: "Pet Place", test: (line) => /\bpet\s*place\b|\bespa[çc]o\s+pet\b|\bplay\s*pet\b|\bpra[çc]a\s+pet\b/i.test(line) },
  { label: "Playground", test: (line) => /\bplayground\b|\bplay\s+infantil\b/i.test(line) },
  { label: "Brinquedoteca", test: (line) => /\bbrinquedoteca\b/i.test(line) },
  { label: "Bicicletário", test: (line) => /\bbiciclet[áa]rio\b/i.test(line) },
  {
    label: "Quadra",
    test: (line) => {
      if (/\bquadra\s+(?:esportiva|poliesportiva|recreativa|coberta|gramada|de\s+(?:esportes|areia|futebol|v[ôo]lei|t[êe]nis|basquete))\b/i.test(line)) {
        return true;
      }
      for (const m of line.matchAll(/\bquadra\b/gi)) {
        const idx = m.index ?? 0;
        const before = line.slice(Math.max(0, idx - 16), idx);
        const after = line.slice(idx + m[0].length, idx + m[0].length + 18);
        if (/\b(?:\d+|uma|duas|tr[êe]s|a|da|na|lote)\s*$/i.test(before)) continue;
        if (/^\s*(?:\d+|lote|da|do)\b/i.test(after)) continue;
        return true;
      }
      return false;
    },
  },
  { label: "Rooftop", test: (line) => /\brooftop\b/i.test(line) },
  { label: "Lavanderia", test: (line) => /\blavanderia\b/i.test(line) },
  { label: "Minimercado", test: (line) => /\bmini\s*mercado\b|\bmercado\s+aut[ôo]nomo\b|\bhonest\s+market\b/i.test(line) },
  { label: "Sauna", test: (line) => /\bsauna\b/i.test(line) },
  { label: "Solarium", test: (line) => /\bsol[áa]rio\b|\bsolarium\b/i.test(line) },
  {
    label: "Praça",
    test: (line) => {
      for (const m of line.matchAll(/\bpra[çc]a\b/gi)) {
        const idx = m.index ?? 0;
        const after = line.slice(idx + m[0].length, idx + m[0].length + 60);
        // Não confundir logradouro ("Praça da República, 220") com item de lazer ("Praça de convivência")
        if (/^\s*(?:da|do|de|dos|das)?[^,;\n]{0,40},\s*(?:n[º°o]?\.?\s*)?\d+/i.test(after)) continue;
        if (/\bcep\s*:?\s*\d{5}/i.test(after)) continue;
        return true;
      }
      return false;
    },
  },
  { label: "Portaria 24h", test: (line) => /\bportaria\b[^.\n]{0,20}\b24\s*h(?:oras)?\b/i.test(line) },
  { label: "Espaço Gourmet", test: (line) => /\bespa[çc]o\s+gourmet\b|\bvaranda\s+gourmet\b|\bsal[ãa]o\s+gourmet\b/i.test(line) },
  { label: "Sala de Jogos", test: (line) => /\bsal[ãa]o?\s+de\s+jogos\b/i.test(line) },
];

const DIFFERENTIAL_DICTIONARY: DictionaryRule[] = [
  { label: "Fechadura biométrica", test: (line) => /\bfechadura\s+(?:biom[ée]trica|digital|eletr[ôo]nica)\b/i.test(line) },
  {
    label: "Previsão de ar-condicionado",
    test: (line) =>
      /\b(?:previs[ãa]o|infraestrutura|infra|ponto)\s+(?:para|de)\s+ar[-\s]*condicionado\b/i.test(line),
  },
  {
    label: "Varanda",
    test: (line) => {
      for (const m of line.matchAll(/\b(?:varanda(?:\s+gourmet)?|sacada)\b/gi)) {
        const idx = m.index ?? 0;
        const before = line.slice(Math.max(0, idx - 20), idx);
        if (/\b(?:sem|s\/|n[ãa]o\s+possui)\s*$/i.test(before)) continue;
        return true;
      }
      return false;
    },
  },
  { label: "Piso laminado", test: (line) => /\bpiso\s+laminado\b/i.test(line) },
  { label: "Tomada USB", test: (line) => /\btomadas?\s+usb\b|\bponto\s+usb\b/i.test(line) },
  {
    label: "Medição individualizada",
    test: (line) => /\bmedi[çc][ãa]o\s+individual(?:izada)?\b|\bmedidor(?:es)?\s+individual(?:izados?)?\b/i.test(line),
  },
  {
    label: "Energia solar áreas comuns",
    test: (line) =>
      /\b(?:energia|placa(?:s)?|pain[ée]is|sistema)\s+solar(?:es)?\b|\bfotovoltaica\b/i.test(line),
  },
  {
    label: "Reaproveitamento de água",
    test: (line) =>
      /\b(?:reaproveitamento|capta[çc][ãa]o|re[úu]so)\s+de\s+[áa]gua\b/i.test(line),
  },
];

const extractDictionaryMatches = (
  line: string,
  rules: DictionaryRule[],
  page: number,
  sourceName: string,
  sourceKind: DossierSourceKind,
  seen: Set<string>,
  target: DossierFeatureItem[],
): void => {
  for (const rule of rules) {
    const key = normalizeCatalogKey(rule.label);
    if (seen.has(key)) continue;
    if (rule.test(line)) {
      seen.add(key);
      target.push({
        label: rule.label,
        sourceName,
        sourceKind,
        page,
      });
    }
  }
};

export const extractDossierFactsFromPages = (
  pages: Array<{ page: number; text: string }>,
  sourceName: string,
  sourceKind: DossierSourceKind,
  referenceDate?: string,
): DossierExtractionResult => {
  let bestAddress: { value: string; page: number; score: number } | null = null;
  let totalUnitsMatch: { value: string; page: number } | null = null;
  let bestBlocksAndFloors: { value: string; page: number; score: number } | null = null;
  let elevatorsMatch: { value: string; page: number } | null = null;
  let commercialStoresMatch: { value: string; page: number } | null = null;
  let landAreaMatch: { value: string; page: number } | null = null;
  let deliveryMatch: { value: string; page: number } | null = null;

  const rawTypologies: DossierTypologyItem[] = [];
  const amenities: DossierFeatureItem[] = [];
  const differentials: DossierFeatureItem[] = [];
  const seenAmenities = new Set<string>();
  const seenDifferentials = new Set<string>();

  for (const pageEntry of pages) {
    const lines = pageEntry.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    for (const line of lines) {
      const addr = extractAddressFromLine(line);
      if (addr && (!bestAddress || addr.score > bestAddress.score)) {
        bestAddress = { value: addr.value, page: pageEntry.page, score: addr.score };
      }

      if (!totalUnitsMatch) {
        const units = extractTotalUnitsFromLine(line);
        if (units) totalUnitsMatch = { value: units, page: pageEntry.page };
      }

      const blocks = extractBlocksAndFloorsFromLine(line);
      if (blocks && (!bestBlocksAndFloors || blocks.score > bestBlocksAndFloors.score)) {
        bestBlocksAndFloors = { value: blocks.value, page: pageEntry.page, score: blocks.score };
      }

      if (!elevatorsMatch) {
        const elev = extractElevatorsFromLine(line);
        if (elev) elevatorsMatch = { value: elev, page: pageEntry.page };
      }

      if (!commercialStoresMatch) {
        const stores = extractCommercialStoresFromLine(line);
        if (stores) commercialStoresMatch = { value: stores, page: pageEntry.page };
      }

      if (!landAreaMatch) {
        const land = extractLandAreaFromLine(line);
        if (land) landAreaMatch = { value: land, page: pageEntry.page };
      }

      if (!deliveryMatch) {
        const delivery = extractDeliveryForecastFromLine(line);
        if (delivery) deliveryMatch = { value: delivery, page: pageEntry.page };
      }

      rawTypologies.push(...extractTypologiesFromLine(line, pageEntry.page, sourceName, sourceKind));
      extractDictionaryMatches(line, AMENITY_DICTIONARY, pageEntry.page, sourceName, sourceKind, seenAmenities, amenities);
      extractDictionaryMatches(
        line,
        DIFFERENTIAL_DICTIONARY,
        pageEntry.page,
        sourceName,
        sourceKind,
        seenDifferentials,
        differentials,
      );
    }
  }

  // Deduplica tipologias e remove versões sem metragem quando já houver versão completa da mesma classe
  const withRichDetailsLabels = new Set(
    rawTypologies
      .filter((t) => Boolean(t.areaM2 || t.parking))
      .map((t) => normalizeCatalogKey(t.label)),
  );
  const typologiesMap = new Map<string, DossierTypologyItem>();
  for (const item of rawTypologies) {
    if (!item.areaM2 && !item.parking && withRichDetailsLabels.has(normalizeCatalogKey(item.label))) {
      continue;
    }
    const key = typologyDedupeKey(item);
    if (!typologiesMap.has(key)) {
      typologiesMap.set(key, item);
    }
  }

  return {
    ...(bestAddress
      ? { address: makeExtractedTrace(bestAddress.value, bestAddress.page, sourceName, sourceKind, referenceDate) }
      : {}),
    ...(totalUnitsMatch
      ? { totalUnits: makeExtractedTrace(totalUnitsMatch.value, totalUnitsMatch.page, sourceName, sourceKind, referenceDate) }
      : {}),
    ...(bestBlocksAndFloors
      ? {
          blocksAndFloors: makeExtractedTrace(
            bestBlocksAndFloors.value,
            bestBlocksAndFloors.page,
            sourceName,
            sourceKind,
            referenceDate,
          ),
        }
      : {}),
    ...(elevatorsMatch
      ? { elevators: makeExtractedTrace(elevatorsMatch.value, elevatorsMatch.page, sourceName, sourceKind, referenceDate) }
      : {}),
    ...(commercialStoresMatch
      ? {
          commercialStores: makeExtractedTrace(
            commercialStoresMatch.value,
            commercialStoresMatch.page,
            sourceName,
            sourceKind,
            referenceDate,
          ),
        }
      : {}),
    ...(landAreaMatch
      ? { landArea: makeExtractedTrace(landAreaMatch.value, landAreaMatch.page, sourceName, sourceKind, referenceDate) }
      : {}),
    ...(deliveryMatch
      ? {
          deliveryForecast: makeExtractedTrace(
            deliveryMatch.value,
            deliveryMatch.page,
            sourceName,
            sourceKind,
            referenceDate,
          ),
        }
      : {}),
    typologies: [...typologiesMap.values()],
    amenities,
    differentials,
  };
};

// -------------------- Mesclagem com proteção a campos confirmados --------------------

const SCALAR_TRACE_KEYS = [
  "address",
  "neighborhood",
  "region",
  "totalUnits",
  "blocksAndFloors",
  "elevators",
  "commercialStores",
  "landArea",
  "deliveryForecast",
] as const;

const mergeScalarFieldTrace = (
  existing: DossierFieldTrace<string>,
  incoming: DossierFieldTrace<string> | undefined,
  sourceMeta: DossierMergeSourceMeta,
): DossierFieldTrace<string> => {
  if (!incoming || incoming.value === null || !incoming.value.trim()) {
    return existing;
  }

  // Regra absoluta: nunca sobrescrever campo confirmado pelo corretor
  if (existing.status === "confirmed") {
    return existing;
  }

  const incomingValue = incoming.value.trim();
  const resolvedSourceKind = incoming.sourceKind !== "pending" ? incoming.sourceKind : (sourceMeta.sourceKind ?? "book_pdf");
  const resolvedSourceName =
    incoming.sourceName && incoming.sourceName !== "Pendente"
      ? incoming.sourceName
      : (sourceMeta.sourceName ?? "Documento");
  const resolvedSourceUrl = incoming.sourceUrl ?? sourceMeta.sourceUrl;
  const resolvedRefDate = incoming.referenceDate ?? sourceMeta.referenceDate;

  if (existing.status === "pending" || existing.value === null || !existing.value.trim()) {
    return {
      value: incomingValue,
      sourceKind: resolvedSourceKind,
      sourceName: resolvedSourceName,
      ...(resolvedSourceUrl ? { sourceUrl: resolvedSourceUrl } : {}),
      ...(incoming.page !== undefined ? { page: incoming.page } : {}),
      ...(resolvedRefDate ? { referenceDate: resolvedRefDate } : {}),
      confidence: incoming.confidence ?? "media",
      status: "extracted",
    };
  }

  const existingNorm = normalizeCatalogKey(existing.value);
  const incomingNorm = normalizeCatalogKey(incomingValue);
  if (existingNorm === incomingNorm) {
    return existing;
  }

  const existingAlts = existing.alternatives ?? [];
  const altKeys = new Set(existingAlts.map((alt) => normalizeCatalogKey(alt.value)));
  if (altKeys.has(incomingNorm)) {
    return existing.status === "divergent" ? existing : { ...existing, status: "divergent" };
  }

  const newAlternative: DossierFieldAlternative<string> = {
    value: incomingValue,
    sourceKind: resolvedSourceKind,
    sourceName: resolvedSourceName,
    ...(resolvedSourceUrl ? { sourceUrl: resolvedSourceUrl } : {}),
    ...(incoming.page !== undefined ? { page: incoming.page } : {}),
    ...(resolvedRefDate ? { referenceDate: resolvedRefDate } : {}),
  };

  return {
    ...existing,
    status: "divergent",
    alternatives: [...existingAlts, newAlternative],
  };
};

const mergeFeatureItems = (
  existing: DossierFeatureItem[],
  incoming: DossierFeatureItem[],
): DossierFeatureItem[] => {
  const seen = new Set(existing.map((item) => normalizeCatalogKey(item.label)));
  const merged = [...existing];
  for (const item of incoming) {
    const key = normalizeCatalogKey(item.label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
};

const mergeTypologyItems = (
  existing: DossierTypologyItem[],
  incoming: DossierTypologyItem[],
): DossierTypologyItem[] => {
  const merged = [...existing];
  const seenKeys = new Set(existing.map(typologyDedupeKey));

  for (const item of incoming) {
    const key = typologyDedupeKey(item);
    if (seenKeys.has(key)) continue;

    // Evita adicionar entrada genérica sem área quando o catálogo/dossiê já detalha aquela metragem/dormitórios
    if (!item.areaM2 && !item.parking) {
      const hasEquivalentClass = merged.some(
        (cur) =>
          (item.bedrooms && cur.bedrooms === item.bedrooms) ||
          normalizeCatalogKey(cur.label) === normalizeCatalogKey(item.label),
      );
      if (hasEquivalentClass) continue;
    }

    seenKeys.add(key);
    merged.push(item);
  }

  return merged;
};

export const mergeDossierExtraction = (
  current: ProjectDossier,
  extraction: Partial<DossierExtractionResult>,
  sourceMeta: DossierMergeSourceMeta = {},
): ProjectDossier => {
  const next: ProjectDossier = {
    ...current,
    updatedAt: new Date().toISOString(),
    processedMaterialIds: sourceMeta.materialId
      ? [...new Set([...current.processedMaterialIds, sourceMeta.materialId])]
      : [...current.processedMaterialIds],
    processedDocumentIds: sourceMeta.documentId
      ? [...new Set([...current.processedDocumentIds, sourceMeta.documentId])]
      : [...current.processedDocumentIds],
    typologies: mergeTypologyItems(current.typologies, extraction.typologies ?? []),
    amenities: mergeFeatureItems(current.amenities, extraction.amenities ?? []),
    differentials: mergeFeatureItems(current.differentials, extraction.differentials ?? []),
  };

  for (const key of SCALAR_TRACE_KEYS) {
    next[key] = mergeScalarFieldTrace(current[key], extraction[key], sourceMeta);
  }

  return next;
};

const canonicalAmenityKey = (label: string): string => {
  const norm = normalizeCatalogKey(label);
  if (/^(?:espaco\s+(?:de\s+)?convivencia\s+praca|praca|espaco\s+(?:de\s+)?convivencia)$/.test(norm)) {
    return "praca_convivencia";
  }
  if (/^(?:area\s+verde\s+bosque|area\s+verde|bosque)$/.test(norm)) {
    return "area_verde_bosque";
  }
  if (/^(?:academia\s+fitness|academia|espaco\s+fitness|fitness)$/.test(norm)) {
    return "academia_fitness";
  }
  return norm;
};

const mergeAmenitiesConservative = (
  existing: DossierFeatureItem[],
  incoming: DossierFeatureItem[],
): DossierFeatureItem[] => {
  const seen = new Set(existing.map((item) => canonicalAmenityKey(item.label)));
  const merged = [...existing];
  for (const item of incoming) {
    const key = canonicalAmenityKey(item.label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
};

const upsertProcessedDocMeta = (
  existing: DossierProcessedDocMeta[] | undefined,
  docMeta: DossierProcessedDocMeta,
): DossierProcessedDocMeta[] => {
  const list = existing ?? [];
  const filtered = list.filter(
    (entry) =>
      entry.id !== docMeta.id &&
      !(Boolean(docMeta.contentHash) && entry.contentHash === docMeta.contentHash && entry.name === docMeta.name),
  );
  return [...filtered, docMeta];
};

const dedupeMasterplanList = <T>(
  existing: T[],
  incoming: T[],
  keyFn: (item: T) => string,
): T[] => {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...existing, ...incoming]) {
    const key = keyFn(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
};

const mergeMasterplanRecords = (
  existing: DossierMasterplanAnalysis | undefined,
  incoming: DossierMasterplanAnalysis,
): DossierMasterplanAnalysis => {
  const previewStorageKey = incoming.previewStorageKey ?? existing?.previewStorageKey;
  if (!existing || normalizeCatalogKey(existing.sourceName) === normalizeCatalogKey(incoming.sourceName)) {
    return {
      ...incoming,
      ...(previewStorageKey ? { previewStorageKey } : {}),
    };
  }

  return {
    sourceName: incoming.sourceName,
    ...(incoming.sourceDate ?? existing.sourceDate ? { sourceDate: incoming.sourceDate ?? existing.sourceDate } : {}),
    isConceptual: Boolean(existing.isConceptual || incoming.isConceptual),
    ...(previewStorageKey ? { previewStorageKey } : {}),
    pageCount: existing.pageCount + incoming.pageCount,
    ocrUsed: existing.ocrUsed || incoming.ocrUsed,
    blocks: dedupeMasterplanList(existing.blocks, incoming.blocks, (b) => normalizeCatalogKey(b.name).replace(/\b0+(\d+)\b/g, "$1")),
    accessPoints: dedupeMasterplanList(existing.accessPoints, incoming.accessPoints, (a) => `${a.kind}:${normalizeCatalogKey(a.label)}`),
    leisureZones: dedupeMasterplanList(existing.leisureZones, incoming.leisureZones, (z) => canonicalAmenityKey(z.label)),
    parkingAndMobility: dedupeMasterplanList(existing.parkingAndMobility, incoming.parkingAndMobility, (p) => normalizeCatalogKey(p.label)),
    commercialAreas: dedupeMasterplanList(existing.commercialAreas, incoming.commercialAreas, (c) => normalizeCatalogKey(c.label)),
    sectorsOrPhases: dedupeMasterplanList(existing.sectorsOrPhases, incoming.sectorsOrPhases, (s) => normalizeCatalogKey(s.label)),
    unidentifiedNotes: dedupeMasterplanList(existing.unidentifiedNotes, incoming.unidentifiedNotes, normalizeCatalogKey),
  };
};

const synthesizeBlocksTraceFromMasterplan = (
  analysis: DossierMasterplanAnalysis,
  sourceKind: DossierSourceKind,
  referenceDate?: string,
): DossierFieldTrace<string> | undefined => {
  if (!analysis.blocks.length) return undefined;
  const allTowers = analysis.blocks.every((b) => /^torre\b/i.test(b.name));
  const allBuildings = analysis.blocks.every((b) => /^edif[íi]cio\b/i.test(b.name));
  const noun = allTowers
    ? analysis.blocks.length === 1
      ? "torre"
      : "torres"
    : allBuildings
      ? analysis.blocks.length === 1
        ? "edifício"
        : "edifícios"
      : analysis.blocks.length === 1
        ? "bloco"
        : "blocos";

  const uniqueFloors = [
    ...new Set(analysis.blocks.map((b) => b.floors?.trim()).filter((f): f is string => Boolean(f))),
  ];
  const value =
    analysis.blocks.length === 1
      ? uniqueFloors.length === 1
        ? `${analysis.blocks[0].name}, ${uniqueFloors[0]}`
        : analysis.blocks[0].name
      : uniqueFloors.length === 1
        ? `${analysis.blocks.length} ${noun}, ${uniqueFloors[0]}`
        : `${analysis.blocks.length} ${noun}`;

  const first = analysis.blocks[0];
  return makeExtractedTrace(value, first.page, first.sourceName || analysis.sourceName, sourceKind, referenceDate);
};

const synthesizeCommercialTraceFromMasterplan = (
  analysis: DossierMasterplanAnalysis,
  sourceKind: DossierSourceKind,
  referenceDate?: string,
): DossierFieldTrace<string> | undefined => {
  if (!analysis.commercialAreas.length) return undefined;
  const counted = analysis.commercialAreas.find((c) => /\d+\s*lojas?/i.test(c.label));
  const target = counted ?? analysis.commercialAreas[0];
  const value = counted
    ? counted.label
    : [...new Set(analysis.commercialAreas.map((c) => c.label.trim()).filter(Boolean))].join(", ");
  if (!value) return undefined;
  return makeExtractedTrace(value, target.page, target.sourceName || analysis.sourceName, sourceKind, referenceDate);
};

const extractTotalUnitsFromMasterplan = (
  analysis: DossierMasterplanAnalysis,
  sourceKind: DossierSourceKind,
  referenceDate?: string,
): DossierFieldTrace<string> | undefined => {
  for (const note of analysis.unidentifiedNotes) {
    const found = extractTotalUnitsFromLine(note);
    if (found) return makeExtractedTrace(found, 1, analysis.sourceName, sourceKind, referenceDate);
  }
  for (const sector of analysis.sectorsOrPhases) {
    const found = extractTotalUnitsFromLine(sector.label);
    if (found) return makeExtractedTrace(found, sector.page, sector.sourceName || analysis.sourceName, sourceKind, referenceDate);
  }
  return undefined;
};

/**
 * Mescla de forma conservadora os dados estruturados de um Masterplan/Implantação
 * ao dossiê do empreendimento, preservando campos já confirmados, sinalizando
 * divergências quando houver conflito e registrando metadados de processamento.
 */
export const mergeMasterplanIntoDossier = (
  current: ProjectDossier,
  analysis: DossierMasterplanAnalysis,
  docMeta: DossierProcessedDocMeta,
  extractedFacts?: Partial<DossierExtractionResult>,
): ProjectDossier => {
  const sourceKind: DossierSourceKind = docMeta.docType === "tabela_comercial" ? "commercial_table" : "book_pdf";
  const sourceName = docMeta.name || analysis.sourceName;
  const referenceDate = docMeta.documentDate ?? analysis.sourceDate;
  const sourceMeta: DossierMergeSourceMeta = {
    sourceKind,
    sourceName,
    ...(referenceDate ? { referenceDate } : {}),
  };

  const leisureAmenities: DossierFeatureItem[] = analysis.leisureZones.map((zone) => ({
    label: zone.label,
    sourceName: zone.sourceName || sourceName,
    sourceKind,
    page: zone.page,
  }));

  const synthesizedBlocks = synthesizeBlocksTraceFromMasterplan(analysis, sourceKind, referenceDate);
  const extractedBlocksHasFloors = Boolean(
    extractedFacts?.blocksAndFloors?.value && /pavimento|andar|t[ée]rreo|subsolo/i.test(extractedFacts.blocksAndFloors.value),
  );
  const synthesizedBlocksHasFloors = Boolean(
    synthesizedBlocks?.value && /pavimento|andar|t[ée]rreo|subsolo/i.test(synthesizedBlocks.value),
  );
  const incomingBlocksTrace =
    extractedBlocksHasFloors && !synthesizedBlocksHasFloors
      ? extractedFacts?.blocksAndFloors
      : (synthesizedBlocks ?? extractedFacts?.blocksAndFloors);

  const synthesizedCommercial = synthesizeCommercialTraceFromMasterplan(analysis, sourceKind, referenceDate);
  const incomingCommercialTrace =
    extractedFacts?.commercialStores?.value && /\d+/.test(extractedFacts.commercialStores.value)
      ? extractedFacts.commercialStores
      : (synthesizedCommercial ?? extractedFacts?.commercialStores);

  const skipGenericCommercialOverride = Boolean(
    current.commercialStores.status !== "pending" &&
      current.commercialStores.value &&
      /\d+/.test(current.commercialStores.value) &&
      incomingCommercialTrace?.value &&
      !/\d+/.test(incomingCommercialTrace.value),
  );

  const incomingTotalUnitsTrace =
    extractedFacts?.totalUnits ?? extractTotalUnitsFromMasterplan(analysis, sourceKind, referenceDate);

  return {
    ...current,
    updatedAt: new Date().toISOString(),
    processedDocsMeta: upsertProcessedDocMeta(current.processedDocsMeta, docMeta),
    masterplan: mergeMasterplanRecords(current.masterplan, analysis),
    address: mergeScalarFieldTrace(current.address, extractedFacts?.address, sourceMeta),
    neighborhood: mergeScalarFieldTrace(current.neighborhood, extractedFacts?.neighborhood, sourceMeta),
    region: mergeScalarFieldTrace(current.region, extractedFacts?.region, sourceMeta),
    totalUnits: mergeScalarFieldTrace(current.totalUnits, incomingTotalUnitsTrace, sourceMeta),
    blocksAndFloors: mergeScalarFieldTrace(current.blocksAndFloors, incomingBlocksTrace, sourceMeta),
    elevators: mergeScalarFieldTrace(current.elevators, extractedFacts?.elevators, sourceMeta),
    commercialStores: skipGenericCommercialOverride
      ? current.commercialStores
      : mergeScalarFieldTrace(current.commercialStores, incomingCommercialTrace, sourceMeta),
    landArea: mergeScalarFieldTrace(current.landArea, extractedFacts?.landArea, sourceMeta),
    deliveryForecast: mergeScalarFieldTrace(current.deliveryForecast, extractedFacts?.deliveryForecast, sourceMeta),
    typologies: mergeTypologyItems(current.typologies, extractedFacts?.typologies ?? []),
    amenities: mergeAmenitiesConservative(current.amenities, [...leisureAmenities, ...(extractedFacts?.amenities ?? [])]),
    differentials: mergeFeatureItems(current.differentials, extractedFacts?.differentials ?? []),
  };
};

// -------------------- Enriquecimento opcional via OpenStreetMap (Nominatim + Overpass) --------------------

interface NominatimHit {
  lat: string;
  lon: string;
  display_name?: string;
}

interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  tags?: Record<string, string>;
}

const OSM_SOURCE_NAME = "OpenStreetMap (consulta pública)";

const fetchJsonWithTimeout = async <T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
};

const resolveCityHint = (regionValue: string | null): string =>
  /niter[óo]i/i.test(regionValue ?? "") ? "Niterói, RJ, Brasil" : "Rio de Janeiro, RJ, Brasil";

const buildNominatimQueries = (dossier: ProjectDossier): string[] => {
  const cityHint = resolveCityHint(dossier.region.value);
  const queries: string[] = [];

  const address = dossier.address.value?.trim();
  if (address) {
    const withoutCep = address
      .replace(/,?\s*cep\s*:?\s*\d{5}-?\d{3}/gi, "")
      .replace(/(\d)\.(\d{3})\b/g, "$1$2")
      .trim();
    const hasCity = /rio\s+de\s+janeiro|niter[óo]i|\brj\b/i.test(withoutCep);
    queries.push(hasCity ? withoutCep : `${withoutCep}, ${cityHint}`);
  }

  const neighborhood = cleanNeighborhood(dossier.neighborhood.value ?? undefined);
  if (neighborhood && !GENERIC_NEIGHBORHOOD_RE.test(neighborhood)) {
    queries.push(`${neighborhood}, ${cityHint}`);
  }

  return [...new Set(queries)];
};

const classifyOverpassElement = (
  tags: Record<string, string>,
  sourceUrl: string,
  consultedAt: string,
): { target: "poi" | "access"; item: DossierPoiItem; priority: number } | null => {
  const name = tags.name?.trim();
  if (!name) return null;

  const railway = tags.railway ?? "";
  const station = tags.station ?? "";
  const highway = tags.highway ?? "";
  const publicTransport = tags.public_transport ?? "";
  const amenity = tags.amenity ?? "";
  const leisure = tags.leisure ?? "";
  const tourism = tags.tourism ?? "";
  const shop = tags.shop ?? "";

  if (
    railway === "station" ||
    railway === "halt" ||
    railway === "tram_stop" ||
    railway === "subway_entrance" ||
    station === "subway"
  ) {
    return {
      target: "poi",
      priority: 1,
      item: { name, category: "transporte", sourceName: OSM_SOURCE_NAME, sourceUrl, consultedAt },
    };
  }

  if (highway === "bus_stop" || publicTransport === "station" || publicTransport === "platform" || publicTransport === "stop_position") {
    return {
      target: "poi",
      priority: 4,
      item: { name, category: "transporte", sourceName: OSM_SOURCE_NAME, sourceUrl, consultedAt },
    };
  }

  if (leisure === "park" || leisure === "garden" || tourism === "museum" || amenity === "theatre") {
    return {
      target: "poi",
      priority: 2,
      item: { name, category: "cultura", sourceName: OSM_SOURCE_NAME, sourceUrl, consultedAt },
    };
  }

  if (
    amenity === "school" ||
    amenity === "university" ||
    amenity === "college" ||
    amenity === "hospital" ||
    amenity === "clinic" ||
    amenity === "pharmacy" ||
    shop === "supermarket" ||
    shop === "mall" ||
    shop === "department_store"
  ) {
    return {
      target: "poi",
      priority: 2,
      item: { name, category: "servico", sourceName: OSM_SOURCE_NAME, sourceUrl, consultedAt },
    };
  }

  if (
    highway === "motorway" ||
    highway === "trunk" ||
    highway === "primary" ||
    highway === "secondary"
  ) {
    return {
      target: "access",
      priority: 3,
      item: { name, category: "acesso", sourceName: OSM_SOURCE_NAME, sourceUrl, consultedAt },
    };
  }

  return null;
};

export const enrichDossierWithPublicOsm = async (
  dossier: ProjectDossier,
): Promise<{ dossier: ProjectDossier; addedCount: number; sourceUrl: string }> => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error("Sem conexão com a internet no momento. A consulta pública ao OpenStreetMap exige acesso online.");
  }
  if (typeof fetch !== "function") {
    throw new Error("Ambiente atual não suporta requisições de rede para consultar o OpenStreetMap.");
  }

  const queries = buildNominatimQueries(dossier);
  if (!queries.length) {
    throw new Error(
      "Informe ao menos o endereço ou o bairro do empreendimento antes de consultar o entorno no OpenStreetMap.",
    );
  }

  let matchedHit: NominatimHit | null = null;
  try {
    for (const query of queries) {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&q=${encodeURIComponent(query)}`;
      const hits = await fetchJsonWithTimeout<NominatimHit[]>(url, {
        headers: { Accept: "application/json" },
      });
      if (Array.isArray(hits) && hits.length > 0 && hits[0].lat && hits[0].lon) {
        matchedHit = hits[0];
        break;
      }
    }
  } catch {
    throw new Error(
      "Não foi possível conectar ao serviço público OpenStreetMap (Nominatim). Tente novamente em instantes.",
    );
  }

  if (!matchedHit) {
    throw new Error(
      "Não foi possível localizar o endereço ou bairro informado no OpenStreetMap para mapear o entorno.",
    );
  }

  const lat = Number(matchedHit.lat);
  const lon = Number(matchedHit.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error("Resposta de coordenadas inválida recebida do OpenStreetMap.");
  }

  const sourceUrl = `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=16/${lat.toFixed(5)}/${lon.toFixed(5)}`;
  const overpassQuery = [
    "[out:json][timeout:15];",
    "(",
    `  nwr["railway"~"^(station|halt|tram_stop|subway_entrance)$"](around:1200,${lat},${lon});`,
    `  nwr["station"="subway"](around:1200,${lat},${lon});`,
    `  node["highway"="bus_stop"]["name"](around:1200,${lat},${lon});`,
    `  nwr["amenity"~"^(school|university|college|hospital|clinic|pharmacy)$"]["name"](around:1200,${lat},${lon});`,
    `  nwr["leisure"~"^(park|garden)$"]["name"](around:1200,${lat},${lon});`,
    `  nwr["shop"~"^(supermarket|mall|department_store)$"]["name"](around:1200,${lat},${lon});`,
    `  way["highway"~"^(motorway|trunk|primary|secondary)$"]["name"](around:1200,${lat},${lon});`,
    ");",
    "out tags 120;",
  ].join("\n");

  let overpassData: { elements?: OverpassElement[] };
  try {
    overpassData = await fetchJsonWithTimeout<{ elements?: OverpassElement[] }>(
      "https://overpass-api.de/api/interpreter",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
      },
    );
  } catch {
    throw new Error(
      "Não foi possível consultar referências próximas no OpenStreetMap (Overpass API indisponível no momento).",
    );
  }

  const consultedAt = new Date().toISOString();
  const poiCandidates: Array<{ item: DossierPoiItem; priority: number }> = [];
  const accessCandidates: Array<{ item: DossierPoiItem; priority: number }> = [];

  for (const el of overpassData.elements ?? []) {
    if (!el.tags) continue;
    const classified = classifyOverpassElement(el.tags, sourceUrl, consultedAt);
    if (!classified) continue;
    if (classified.target === "poi") {
      poiCandidates.push({ item: classified.item, priority: classified.priority });
    } else {
      accessCandidates.push({ item: classified.item, priority: classified.priority });
    }
  }

  poiCandidates.sort((a, b) => a.priority - b.priority || a.item.name.localeCompare(b.item.name, "pt-BR"));
  accessCandidates.sort((a, b) => a.item.name.localeCompare(b.item.name, "pt-BR"));

  const existingPoiKeys = new Set(dossier.pointsOfInterest.map((p) => normalizeCatalogKey(p.name)));
  const newPois: DossierPoiItem[] = [];
  for (const candidate of poiCandidates) {
    if (newPois.length >= 16) break;
    const key = normalizeCatalogKey(candidate.item.name);
    if (!key || existingPoiKeys.has(key)) continue;
    existingPoiKeys.add(key);
    newPois.push(candidate.item);
  }

  const existingAccessKeys = new Set(dossier.accessRoutes.map((a) => normalizeCatalogKey(a.name)));
  const newAccesses: DossierPoiItem[] = [];
  for (const candidate of accessCandidates) {
    if (newAccesses.length >= 8) break;
    const key = normalizeCatalogKey(candidate.item.name);
    if (!key || existingAccessKeys.has(key)) continue;
    existingAccessKeys.add(key);
    newAccesses.push(candidate.item);
  }

  const addedCount = newPois.length + newAccesses.length;
  const newRef: DossierExternalRef = {
    title: "OpenStreetMap / Overpass — Entorno e acessos (1.200 m)",
    url: sourceUrl,
    sourceType: "fonte_publica",
    consultedAt,
    summary: `Consulta pública no entorno: ${newPois.length} ponto(s) de interesse e ${newAccesses.length} via(s) de acesso adicionados.`,
  };

  const updatedRefs = [
    ...dossier.externalReferences.filter((ref) => ref.url !== sourceUrl),
    newRef,
  ];

  const updatedDossier: ProjectDossier = {
    ...dossier,
    updatedAt: consultedAt,
    pointsOfInterest: [...dossier.pointsOfInterest, ...newPois],
    accessRoutes: [...dossier.accessRoutes, ...newAccesses],
    externalReferences: updatedRefs,
  };

  return { dossier: updatedDossier, addedCount, sourceUrl };
};

// -------------------- Aplicação controlada de volta ao portfólio --------------------

export interface ParsedDeliveryForecast {
  deliveryText: string;
  deliveryMonth?: number;
  deliveryYear?: number;
  isDelivered?: boolean;
}

export const parseDeliveryForecastValue = (raw: string): ParsedDeliveryForecast | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/\b(pronto\s+para\s+morar|entrega\s+imediata|entregue)\b/i.test(trimmed)) {
    return { deliveryText: trimmed, isDelivered: true };
  }

  const numericMonthYear = trimmed.match(/\b(0?[1-9]|1[0-2])\/(20[23]\d)\b/);
  if (numericMonthYear) {
    return {
      deliveryText: trimmed,
      deliveryMonth: Number(numericMonthYear[1]),
      deliveryYear: Number(numericMonthYear[2]),
    };
  }

  const normalized = normalizeCatalogKey(trimmed);
  const namedMonthYear = normalized.match(
    /\b(janeiro|jan|fevereiro|fev|marco|mar|abril|abr|maio|mai|junho|jun|julho|jul|agosto|ago|setembro|set|outubro|out|novembro|nov|dezembro|dez)\s+(?:de\s+)?(20[23]\d)\b/,
  );
  if (namedMonthYear) {
    const month = PT_MONTHS[namedMonthYear[1]];
    const year = Number(namedMonthYear[2]);
    if (month && Number.isFinite(year)) {
      return {
        deliveryText: trimmed,
        deliveryMonth: month,
        deliveryYear: year,
      };
    }
  }

  const yearOnly = trimmed.match(/\b(20[23]\d)\b/);
  if (yearOnly) {
    return {
      deliveryText: trimmed,
      deliveryYear: Number(yearOnly[1]),
    };
  }

  return null;
};

export const applyDossierToPortfolioUnits = (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
): PortfolioUnit[] => {
  const targetKey = dossier.projectKey || normalizeCatalogKey(dossier.projectName);
  if (!targetKey) return units;

  const confirmedNeighborhoodRaw =
    dossier.neighborhood.status === "confirmed" && dossier.neighborhood.value
      ? cleanNeighborhood(dossier.neighborhood.value)
      : null;
  const confirmedNeighborhood =
    confirmedNeighborhoodRaw && !GENERIC_NEIGHBORHOOD_RE.test(confirmedNeighborhoodRaw)
      ? confirmedNeighborhoodRaw
      : null;

  const parsedDelivery =
    dossier.deliveryForecast.status === "confirmed" && dossier.deliveryForecast.value
      ? parseDeliveryForecastValue(dossier.deliveryForecast.value)
      : null;

  if (!confirmedNeighborhood && !parsedDelivery) {
    return units;
  }

  return units.map((unit) => {
    if (normalizeCatalogKey(unit.project) !== targetKey) {
      return unit;
    }

    let changed = false;
    const next: PortfolioUnit = { ...unit };

    if (confirmedNeighborhood) {
      const currentNeighborhood = cleanNeighborhood(unit.neighborhood);
      const isMissingOrGeneric = !currentNeighborhood || GENERIC_NEIGHBORHOOD_RE.test(currentNeighborhood);
      if (isMissingOrGeneric) {
        next.neighborhood = confirmedNeighborhood;
        changed = true;
      }
    }

    if (parsedDelivery) {
      next.deliveryText = parsedDelivery.deliveryText;
      if (parsedDelivery.isDelivered) {
        next.deliveryStatus = "delivered";
        delete next.deliveryMonth;
        delete next.deliveryYear;
      } else {
        next.deliveryStatus = "confirmed";
        if (parsedDelivery.deliveryYear !== undefined) {
          next.deliveryYear = parsedDelivery.deliveryYear;
        }
        if (parsedDelivery.deliveryMonth !== undefined) {
          next.deliveryMonth = parsedDelivery.deliveryMonth;
        } else if (unit.deliveryYear !== parsedDelivery.deliveryYear) {
          delete next.deliveryMonth;
        }
      }
      changed = true;
    }

    return changed ? next : unit;
  });
};
