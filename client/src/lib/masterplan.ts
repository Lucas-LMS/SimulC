import type { PortfolioUnit } from "../data/portfolio";
import { evaluateUnitGovernance, formatShortIsoDate, todayIsoLocal } from "./catalogGovernance";
import { isParkingOnlyUnit } from "./catalogGroups";
import { isSafeRasterImageMime } from "./clipboard";
import {
  extractDossierFactsFromPages,
  loadPdfJs,
  typologyDedupeKey,
  type DossierExtractionResult,
} from "./dossier";
import { reconstructPdfText, type PositionedPdfTextItem } from "./importFiles";
import { normalizeCatalogKey } from "./materials";
import type {
  DossierDocumentType,
  DossierMasterplanAccess,
  DossierMasterplanAnalysis,
  DossierMasterplanBlock,
  DossierMasterplanZone,
  DossierSpatialElement,
  ImportedDocument,
  MaterialCategory,
  PrivateMaterialItem,
  ProjectDossier,
} from "./models";
import {
  analyzeImageVisualRegions,
  associateOcrWithVisualRegions,
  extractOcrSpatialElements,
  type RawOcrWord,
} from "./visualAnalysis";

export interface DossierCrossRefItem {
  label: string;
  category: string;
  inBook: boolean;
  inMasterplan: boolean;
  status: "ambos" | "apenas_book" | "apenas_masterplan" | "apenas_planta" | "divergencia";
  sources: string[];
  detail?: string;
}

export interface DossierGapItem {
  fieldKey: string;
  label: string;
  reason: "ausencia_documental" | "falha_extracao" | "divergencia" | "desatualizado";
  analyzedDocs: string[];
  suggestedSource: string;
  recommendedAction: string;
}

export interface MasterplanMultimodalResult {
  analysis: DossierMasterplanAnalysis;
  previewDataUrl: string | null;
  extractedFacts: DossierExtractionResult;
}

const MAX_MULTIMODAL_PDF_PAGES = 3;
const OCR_MIN_NATIVE_CHARS = 40;
const RENDER_SCALE = 2.0;

const normalizeForMatch = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");

const cleanLabelText = (value: string): string =>
  value
    .replace(/\s+/g, " ")
    .replace(/^[\s:;\-–·•.]+/, "")
    .replace(/[\s,;:\-–·•]+$/, "")
    .trim();

const CONCEPTUAL_TEXT_RE =
  /\b(?:preliminar(?:es)?|ilustrativ[oa]s?|conceitual(?:mente)?|sujeit[oa]s?\s+a\s+alterac(?:ao|oes))\b/i;

// -------------------- 1. Hash determinístico de conteúdo --------------------

export const computeBlobHash = async (blob: Blob): Promise<string> => {
  const buf = await blob.arrayBuffer();
  if (typeof globalThis.crypto?.subtle?.digest === "function") {
    try {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    } catch {
      // Fallback para contextos não-seguros/testes sem subtle.digest funcional
    }
  }
  const bytes = new Uint8Array(buf);
  const headHex = Array.from(bytes.subarray(0, 64), (byte) => byte.toString(16).padStart(2, "0")).join("") || "0";
  return `${blob.size}-${headHex}`;
};

// -------------------- 2. Classificação de tipo documental --------------------

export const classifyDossierDocumentType = (
  fileName: string,
  category?: MaterialCategory,
  sampleText?: string,
): DossierDocumentType => {
  const rawName = fileName.trim();
  const baseName = rawName
    .replace(/\.[^.\s/\\]{2,5}$/g, " ")
    .replace(/([a-zà-ÿ])([A-ZÀ-Ý])/g, "$1 $2");
  const normFile = normalizeCatalogKey(baseName);
  const normSample = normalizeCatalogKey(sampleText ?? "");

  // 1. Sinais explícitos no nome do arquivo (maior especificidade primeiro)
  if (/\b(?:implantacao|loteamento|setorizacao)\b/.test(normFile)) return "implantacao";
  if (/\bmaster\s*plan\b/.test(normFile)) return "masterplan";

  if (/\bplantas?\b/.test(normFile)) {
    if (
      /\b(?:areas?\s+comuns?|lazer|puc|rooftop|embasamento|garagem|subsolo|pavimento\s+(?:terreo|lazer))\b/.test(
        normFile,
      )
    ) {
      return "planta_area_comum";
    }
    return "planta_unidade";
  }

  if (
    /\b(?:ficha\s+tecnica|memorial\s+(?:descritivo|de\s+incorporacao)|quadro\s+de\s+areas|especificacao\s+tecnica)\b/.test(
      normFile,
    )
  ) {
    return "ficha_tecnica";
  }

  if (
    /\b(?:tabela|tabelao|espelho|campanha|promo(?:cao)?|virada|ranking|precos|valores|condicoes\s+comerciais|data\s+de\s+entrega)\b/.test(
      normFile,
    ) ||
    /^(?:\d{2}-\d{2}|\d{4}-\d{2})\b/.test(rawName)
  ) {
    return "tabela_comercial";
  }

  if (
    /\b(?:institucional|quem\s+somos|sobre\s+a\s+cury|manual\s+do\s+corretor|guia\s+de\s+vendas|compliance|treinamento|historia\s+da\s+cury)\b/.test(
      normFile,
    )
  ) {
    return "institucional";
  }

  if (/\b(?:book|apresentacao|catalogo)\b/.test(normFile)) return "book";

  // 2. Categoria da Biblioteca Privada quando o nome é genérico
  if (category === "masterplans") return "masterplan";
  if (category === "tabelas") return "tabela_comercial";
  if (category === "books") return "book";

  // 3. Conteúdo textual amostrado
  if (normSample) {
    if (/\bmaster\s*plan\b/.test(normSample)) return "masterplan";
    if (/\bimplantacao\b/.test(normSample)) return "implantacao";
    if (
      /\bplantas?\b/.test(normSample) &&
      /\b(?:areas?\s+comuns?|pavimento\s+(?:de\s+)?lazer|lazer\s+no\s+terreo|puc)\b/.test(normSample)
    ) {
      return "planta_area_comum";
    }
    if (
      /\bplantas?\b/.test(normSample) &&
      /\b(?:quartos?|suites?|studios?|gardens?|coberturas?|unidades?|tipo|sala|cozinha|banheiro|area\s+privativa)\b/.test(
        normSample,
      )
    ) {
      return "planta_unidade";
    }
    if (
      /\b(?:tabela\s+de\s+vendas|tabela\s+comercial|espelho\s+de\s+vendas|avaliacao\s+mcmv|condicoes\s+comerciais|valores\s+a\s+partir)\b/.test(
        normSample,
      )
    ) {
      return "tabela_comercial";
    }
    if (/\b(?:ficha\s+tecnica|memorial\s+descritivo|quadro\s+de\s+areas)\b/.test(normSample)) {
      return "ficha_tecnica";
    }
    if (/\b(?:institucional|quem\s+somos|manual\s+do\s+corretor|sobre\s+a\s+cury)\b/.test(normSample)) {
      return "institucional";
    }
    if (/\b(?:book|lazer\s+completo|previsao\s+de\s+entrega)\b/.test(normSample)) {
      return "book";
    }
  }

  return "institucional";
};

// -------------------- 4. Parser estruturado de Masterplan --------------------

const NON_LEGEND_PREFIX_WORDS = new Set([
  "bloco",
  "blocos",
  "torre",
  "torres",
  "edificio",
  "fase",
  "etapa",
  "setor",
  "condominio",
  "lote",
  "quadra",
  "loja",
  "sala",
  "rua",
  "av",
  "avenida",
  "estrada",
  "rodovia",
  "praca",
  "cep",
  "km",
  "n",
  "no",
  "numero",
]);

const splitLineIntoLegendSegments = (line: string): string[] => {
  const coarseParts = line
    .split(/[|;•·]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const segments: string[] = [];
  for (const part of coarseParts) {
    const splitPoints: number[] = [];
    const markerRe = /(\s)(\d{1,2}\s*[-–.)]\s*[A-Za-zÀ-ÿ])/g;
    for (const match of part.matchAll(markerRe)) {
      const spaceIdx = match.index ?? 0;
      const before = part.slice(0, spaceIdx);
      const trimmedBefore = before.trimEnd();
      const lastChar = trimmedBefore.slice(-1);
      if (lastChar === "-" || lastChar === "/" || lastChar === "." || lastChar === ":" || lastChar === ",") continue;
      const prevWordMatch = before.match(/([A-Za-zÀ-ÿ0-9]+)\s*$/);
      const prevWord = prevWordMatch ? normalizeForMatch(prevWordMatch[1]) : "";
      if (prevWord && NON_LEGEND_PREFIX_WORDS.has(prevWord)) continue;
      splitPoints.push(spaceIdx + 1);
    }

    if (!splitPoints.length) {
      segments.push(part);
      continue;
    }

    let cursor = 0;
    for (const idx of splitPoints) {
      const slice = part.slice(cursor, idx).trim();
      if (slice) segments.push(slice);
      cursor = idx;
    }
    const tail = part.slice(cursor).trim();
    if (tail) segments.push(tail);
  }
  return segments;
};

const FLOOR_PATTERN =
  /(?:(?:subsolo|embasamento|garagem|puc)\s*[+,]\s*)*(?:t[ée]rreo\s*[+,]\s*)?\d{1,2}\s*(?:pavimentos?(?:\s*tipo)?|pav\.?|andares?)/i;

const BLOCK_STOP_WORDS = new Set([
  "com",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "em",
  "no",
  "na",
  "para",
  "por",
  "que",
  "e",
  "ou",
  "tem",
  "possui",
  "conta",
  "oferece",
  "sera",
  "sao",
  "terreo",
  "subsolo",
  "embasamento",
  "puc",
  "pavimento",
  "pavimentos",
  "andar",
  "andares",
]);

const blockDedupeKey = (name: string): string =>
  normalizeCatalogKey(name).replace(/\b0+(\d+)\b/g, "$1");

const extractBlocksFromSegment = (
  segment: string,
  page: number,
  sourceName: string,
): DossierMasterplanBlock[] => {
  const results: DossierMasterplanBlock[] = [];
  const rawMatches: Array<{ name: string; start: number; end: number }> = [];

  // 1. Formas plurais curtas: "Blocos 1 e 2", "Torres A, B e C"
  const pluralRe = /\b(Blocos|Torres)\s+([A-Z0-9]{1,3}(?:\s*(?:,|\/|&|\be\b)\s*[A-Z0-9]{1,3})+)\b/gi;
  for (const match of segment.matchAll(pluralRe)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const singularPrefix = /^torre/i.test(match[1]) ? "Torre" : "Bloco";
    const ids = match[2]
      .split(/\s*(?:,|\/|&|\be\b)\s*/i)
      .map((id) => id.trim())
      .filter((id) => Boolean(id) && !BLOCK_STOP_WORDS.has(normalizeForMatch(id)) && !/^(?:a|o)$/i.test(id));
    if (ids.length < 2) continue;
    for (const id of ids) {
      rawMatches.push({ name: `${singularPrefix} ${id}`, start, end });
    }
  }

  // 2. Formas singulares: "Bloco 1", "Bloco A", "Torre 01", "Torre Única", "Edifício ..."
  const singularRe =
    /\b(Bloco|Torre|Edif[íi]cio)\s+([A-ZÀ-Ý0-9][A-Za-zÀ-ÿ0-9]{0,20}(?:\s+[A-ZÀ-Ý0-9][A-Za-zÀ-ÿ0-9]{0,20}){0,2})/gi;
  for (const match of segment.matchAll(singularRe)) {
    const start = match.index ?? 0;
    // Ignora se já coberto por match plural
    if (rawMatches.some((existing) => start >= existing.start && start < existing.end)) continue;

    const kindRaw = match[1];
    const kind = /^torre/i.test(kindRaw)
      ? "Torre"
      : /^bloco/i.test(kindRaw)
        ? "Bloco"
        : "Edifício";

    const candidateTokens = match[2].trim().split(/\s+/);
    const validTokens: string[] = [];
    for (const token of candidateTokens) {
      const norm = normalizeForMatch(token);
      if (BLOCK_STOP_WORDS.has(norm)) break;
      if (/^\d{1,2}$/.test(token) && validTokens.length > 0) break;
      // Para Bloco/Torre, após o identificador principal (ex.: "1", "A", "01") só aceita "Único/Única" ou sub-letra
      if (kind !== "Edifício" && validTokens.length >= 1) break;
      if (kind === "Edifício" && validTokens.length === 0 && /^[a-zà-ÿ]/.test(token) && !/^\d/.test(token)) {
        // Evita capturar frase comum após "edifício" em minúsculas (ex.: "edifício residencial com...")
        if (norm !== "garagem" && norm !== "residencial" && norm !== "comercial" && norm !== "central") break;
      }
      validTokens.push(token);
    }

    if (!validTokens.length) continue;
    const name = `${kind} ${validTokens.join(" ")}`;
    const lastToken = validTokens[validTokens.length - 1];
    const lastTokenPos = segment.indexOf(lastToken, start + kindRaw.length);
    const actualEnd = lastTokenPos >= 0 ? lastTokenPos + lastToken.length : start + match[0].length;
    rawMatches.push({ name, start, end: actualEnd });
  }

  if (!rawMatches.length) return results;

  const trailingParenMatch = segment.match(/\(([^)]+)\)\s*$/);
  const trailingSharedFloors = trailingParenMatch
    ? trailingParenMatch[1].match(FLOOR_PATTERN)?.[0]
    : undefined;

  for (let i = 0; i < rawMatches.length; i += 1) {
    const current = rawMatches[i];
    const nextStart = i + 1 < rawMatches.length ? rawMatches[i + 1].start : segment.length;
    const localSlice = segment.slice(current.end, nextStart);
    const localFloor = localSlice.match(FLOOR_PATTERN)?.[0] ?? trailingSharedFloors;
    results.push({
      name: cleanLabelText(current.name),
      ...(localFloor ? { floors: cleanLabelText(localFloor) } : {}),
      page,
      sourceName,
    });
  }

  return results;
};

const extractAccessPointsFromSegment = (
  segment: string,
  page: number,
  sourceName: string,
): DossierMasterplanAccess[] => {
  const norm = normalizeForMatch(segment);
  const found: DossierMasterplanAccess[] = [];
  let hasMixedPair = false;

  if (/\b(?:acesso|entrada)\s+(?:de\s+|para\s+)?(?:pedestres?\s+e\s+veiculos?|veiculos?\s+e\s+pedestres?|misto)\b/.test(norm)) {
    hasMixedPair = true;
    found.push({
      label: "Acesso Misto (Pedestres e Veículos)",
      kind: "misto",
      page,
      sourceName,
    });
  }

  if (/\b(?:entrada|acesso)\s+principal\b/.test(norm)) {
    found.push({
      label: "Entrada Principal",
      kind: "misto",
      page,
      sourceName,
    });
  }

  if (!hasMixedPair && /\b(?:acesso|entrada|portao|passagem)\s+(?:de\s+|para\s+)?pedestres?\b/.test(norm)) {
    found.push({
      label: "Acesso de Pedestres",
      kind: "pedestres",
      page,
      sourceName,
    });
  }

  if (!hasMixedPair && /\b(?:acesso|entrada|saida|portao|rampa)\s+(?:de\s+|para\s+)?(?:veiculos?|carros?|garagem|automoveis?)\b/.test(norm)) {
    found.push({
      label: "Acesso de Veículos",
      kind: "veiculos",
      page,
      sourceName,
    });
  }

  if (/\bportaria\b/.test(norm)) {
    const has24h = /\bportaria\b[^.\n]{0,20}\b24\s*h(?:oras)?\b/.test(norm);
    found.push({
      label: has24h ? "Portaria 24h" : "Portaria",
      kind: "portaria",
      page,
      sourceName,
    });
  }

  if (/\bguarita\b/.test(norm)) {
    found.push({
      label: "Guarita",
      kind: "portaria",
      page,
      sourceName,
    });
  }

  return found;
};

interface LeisureRule {
  label: string;
  category: DossierMasterplanZone["category"];
  test: (norm: string, raw: string) => boolean;
}

const hasLeisureQuadra = (norm: string): boolean => {
  if (
    /\bquadra\s+(?:esportiva|poliesportiva|recreativa|coberta|gramada|de\s+(?:esportes|areia|futebol|volei|tenis|basquete|beach\s+tennis))\b/.test(
      norm,
    )
  ) {
    return true;
  }
  for (const m of norm.matchAll(/\bquadra\b/g)) {
    const idx = m.index ?? 0;
    const before = norm.slice(Math.max(0, idx - 16), idx);
    const after = norm.slice(idx + m[0].length, idx + m[0].length + 18);
    if (/\b(?:\d+|uma|duas|tres|a|da|na|lote)\s*$/.test(before)) continue;
    if (/^\s*(?:\d+|lote|da|do)\b/.test(after)) continue;
    return true;
  }
  return false;
};

const hasLeisurePraca = (norm: string): boolean => {
  if (/\bespaco\s+(?:de\s+)?convivencia\b|\barea\s+(?:de\s+)?convivencia\b/.test(norm)) {
    return true;
  }
  for (const m of norm.matchAll(/\bpraca\b/g)) {
    const idx = m.index ?? 0;
    const after = norm.slice(idx + m[0].length, idx + m[0].length + 60);
    // Evita confundir logradouro ("Praça da República, 220") com praça de lazer
    if (/^\s*(?:da|do|de|dos|das)?[^,;\n]{0,40},\s*(?:n[º°o]?\.?\s*)?\d+/.test(after)) continue;
    if (/\bcep\s*:?\s*\d{5}/.test(after)) continue;
    return true;
  }
  return false;
};

const LEISURE_ZONE_RULES: LeisureRule[] = [
  { label: "Piscina", category: "piscina", test: (norm) => /\bpiscinas?\b|\bdeck\s+molhado\b/.test(norm) },
  { label: "Quadra", category: "quadra", test: (norm) => hasLeisureQuadra(norm) },
  {
    label: "Playground",
    category: "playground",
    test: (norm) => /\bplayground\b|\bplay\s+infantil\b|\bparquinho\b/.test(norm),
  },
  {
    label: "Churrasqueira",
    category: "churrasqueira",
    test: (norm) => /\bchurrasqueiras?\b|\bespaco\s+churrasco\b/.test(norm),
  },
  {
    label: "Área Verde / Bosque",
    category: "verde",
    test: (norm) => /\bareas?\s+verdes?\b|\bbosque\b|\bpaisagismo\b|\bpomar\b|\bjardim\b/.test(norm),
  },
  {
    label: "Espaço Convivência / Praça",
    category: "convivencia",
    test: (norm) => hasLeisurePraca(norm),
  },
  {
    label: "Pet Place",
    category: "pet",
    test: (norm) => /\bpet\s*place\b|\bespaco\s+pet\b|\bplay\s*pet\b|\bpraca\s+pet\b|\bpet\s*park\b/.test(norm),
  },
  { label: "Salão de Festas", category: "lazer", test: (norm) => /\bsalao\s+de\s+festas?\b/.test(norm) },
  { label: "Academia / Fitness", category: "lazer", test: (norm) => /\bacademia\b|\bfitness\b/.test(norm) },
  { label: "Bicicletário", category: "lazer", test: (norm) => /\bbicicletario\b/.test(norm) },
  {
    label: "Espaço Gourmet",
    category: "lazer",
    test: (norm) => /\bespaco\s+gourmet\b|\bvaranda\s+gourmet\b|\bsalao\s+gourmet\b/.test(norm),
  },
  { label: "Brinquedoteca", category: "lazer", test: (norm) => /\bbrinquedoteca\b/.test(norm) },
  { label: "Coworking", category: "lazer", test: (norm) => /\bcoworking\b|\bco-working\b/.test(norm) },
  { label: "Sala de Jogos", category: "lazer", test: (norm) => /\bsalao?\s+de\s+jogos\b/.test(norm) },
  { label: "Lavanderia", category: "lazer", test: (norm) => /\blavanderia\b/.test(norm) },
  {
    label: "Minimercado",
    category: "lazer",
    test: (norm) => /\bmini\s*mercado\b|\bmercado\s+autonomo\b|\bhonest\s+market\b/.test(norm),
  },
  { label: "Sauna", category: "lazer", test: (norm) => /\bsauna\b/.test(norm) },
  { label: "Solarium", category: "lazer", test: (norm) => /\bsolario\b|\bsolarium\b/.test(norm) },
  { label: "Rooftop", category: "lazer", test: (norm) => /\brooftop\b/.test(norm) },
];

const extractLeisureZonesFromSegment = (
  segment: string,
  page: number,
  sourceName: string,
): DossierMasterplanZone[] => {
  const norm = normalizeForMatch(segment);
  const zones: DossierMasterplanZone[] = [];
  for (const rule of LEISURE_ZONE_RULES) {
    if (rule.test(norm, segment)) {
      zones.push({
        label: rule.label,
        category: rule.category,
        page,
        sourceName,
      });
    }
  }
  return zones;
};

const extractParkingFromSegment = (
  segment: string,
  page: number,
  sourceName: string,
): Array<{ label: string; page: number; sourceName: string }> => {
  const norm = normalizeForMatch(segment);
  const found: Array<{ label: string; page: number; sourceName: string }> = [];

  if (/\bvagas?\s*(?:de\s*|para\s*)?pcd\b|\bvagas?\s+(?:para\s+)?(?:deficientes?|cadeirantes?|mobilidade\s+reduzida)\b/.test(norm)) {
    found.push({ label: "Vaga PCD", page, sourceName });
  }
  if (/\bvagas?\s*(?:de\s*|para\s*)?visitantes?\b/.test(norm)) {
    found.push({ label: "Vaga Visitante", page, sourceName });
  }
  if (/\bcarga\s+e\s+descarga\b|\bembarque\s*(?:e|\/)\s*desembarque\b|\bvagas?\s+(?:de\s+)?carga\b/.test(norm)) {
    found.push({ label: "Carga e Descarga", page, sourceName });
  }
  if (
    /\bestacionamentos?\b|\bedificio\s+garagem\b|\bgaragem\s+(?:coberta|descoberta|subsolo|terreo|visitantes)\b|\barea\s+de\s+garagem\b/.test(
      norm,
    )
  ) {
    found.push({ label: "Estacionamento", page, sourceName });
  }

  // Vagas gerais (evitando falsos positivos de tipologia como "2Q 38 m² sem vaga" ou "1 vaga")
  const normWithoutSpecialParking = norm
    .replace(/\bvagas?\s*(?:de\s*|para\s*)?(?:pcd|visitantes?|carga)\b/g, " ")
    .replace(/\b(?:sem|s\/|com|c\/)\s*vagas?\b/g, " ");
  const hasTypologyCue = /\b(?:quartos?|studios?|gardens?|coberturas?|m2|m²)\b/.test(normWithoutSpecialParking);
  const countedParkingMatch = normWithoutSpecialParking.match(
    /\b(?:total\s+de\s+)?(\d{2,4})\s*vagas?(?:\s+(?:de\s+(?:garagem|estacionamento)|cobertas?|descobertas?))?\b/,
  );
  if (countedParkingMatch) {
    found.push({ label: `${countedParkingMatch[1]} vagas`, page, sourceName });
  } else if (
    !hasTypologyCue &&
    (/\bvagas?\s+(?:de\s+(?:garagem|estacionamento|motos?|automoveis?|veiculos?)|cobertas?|descobertas?|rotativas?|presas?|comuns?|autonomas?)\b/.test(
      normWithoutSpecialParking,
    ) ||
      /^vagas?$/.test(normWithoutSpecialParking.trim()))
  ) {
    found.push({ label: "Vagas", page, sourceName });
  }

  return found;
};

const extractCommercialFromSegment = (
  segment: string,
  page: number,
  sourceName: string,
): Array<{ label: string; page: number; sourceName: string }> => {
  const norm = normalizeForMatch(segment);
  const found: Array<{ label: string; page: number; sourceName: string }> = [];

  const countedStoresMatch = segment.match(/\b(\d{1,3}\s*lojas?(?:\s*comerciais?)?)\b/i);
  if (countedStoresMatch) {
    found.push({ label: cleanLabelText(countedStoresMatch[1]), page, sourceName });
  } else if (/\blojas?(?:\s+(?:comerciais?|no\s+terreo|terreas?))?\b/.test(norm)) {
    found.push({ label: "Lojas", page, sourceName });
  }

  if (/\bmall\b|\bstrip\s*mall\b|\bgaleria\s+comercial\b/.test(norm)) {
    found.push({ label: "Mall", page, sourceName });
  }

  if (/\b(?:area|centro|pavimento|embasamento)\s+comercial\b/.test(norm)) {
    found.push({ label: "Área Comercial", page, sourceName });
  }

  return found;
};

const SECTOR_STOP_WORDS = new Set([
  "com",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "para",
  "por",
  "em",
  "no",
  "na",
  "fechado",
  "clube",
  "residencial",
  "possui",
  "oferece",
  "conta",
  "tem",
  "e",
]);

const extractSectorsFromSegment = (
  segment: string,
  page: number,
  sourceName: string,
): Array<{ label: string; page: number; sourceName: string }> => {
  const found: Array<{ label: string; page: number; sourceName: string }> = [];

  // Fases (plural ou singular)
  const pluralFases = segment.matchAll(/\bFases\s+([1-9]\d*|I{1,3}|[A-Z])(?:\s*(?:,|\/|&|\be\b)\s*([1-9]\d*|I{1,3}|[A-Z]))+\b/gi);
  for (const match of pluralFases) {
    const ids = match[0]
      .replace(/^fases\s+/i, "")
      .split(/\s*(?:,|\/|&|\be\b)\s*/i)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const id of ids) {
      found.push({ label: `Fase ${id}`, page, sourceName });
    }
  }

  const singularFases = segment.matchAll(/\b(Fase|Etapa)\s+([1-9]\d*|I{1,3}|[A-Z])\b/gi);
  for (const match of singularFases) {
    const prefix = /^etapa/i.test(match[1]) ? "Etapa" : "Fase";
    found.push({ label: `${prefix} ${match[2]}`, page, sourceName });
  }

  const setorRe = /\bSetor\s+([A-ZÀ-Ý0-9][A-Za-zÀ-ÿ0-9]{0,20}(?:\s+[A-ZÀ-Ý0-9][A-Za-zÀ-ÿ0-9]{0,20}){0,2})/gi;
  for (const match of segment.matchAll(setorRe)) {
    const tokens = match[1].trim().split(/\s+/);
    const valid: string[] = [];
    for (const tok of tokens) {
      if (SECTOR_STOP_WORDS.has(normalizeForMatch(tok))) break;
      valid.push(tok);
    }
    if (valid.length) {
      found.push({ label: `Setor ${valid.join(" ")}`, page, sourceName });
    }
  }

  const condoRe =
    /\bCondom[íi]nio\s+([A-ZÀ-Ý0-9][A-Za-zÀ-ÿ0-9]{0,20}(?:\s+(?:da|do|de|dos|das)?\s*[A-ZÀ-Ý0-9][A-Za-zÀ-ÿ0-9]{0,20}){0,3})/gi;
  for (const match of segment.matchAll(condoRe)) {
    const tokens = match[1].trim().split(/\s+/);
    if (!tokens.length || SECTOR_STOP_WORDS.has(normalizeForMatch(tokens[0]))) continue;
    const valid: string[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      const normTok = normalizeForMatch(tok);
      const isConnector = /^(?:da|do|de|dos|das)$/.test(normTok);
      if (isConnector && i > 0 && i + 1 < tokens.length) {
        valid.push(tok);
        continue;
      }
      if (SECTOR_STOP_WORDS.has(normTok)) break;
      valid.push(tok);
    }
    if (valid.length) {
      found.push({ label: `Condomínio ${valid.join(" ")}`, page, sourceName });
    }
  }

  return found;
};

export const parseMasterplanFromPages = (
  pages: Array<{ page: number; text: string }>,
  sourceName: string,
  sourceDate?: string,
): DossierMasterplanAnalysis => {
  let isConceptual = false;
  const blocksMap = new Map<string, DossierMasterplanBlock>();
  const accessMap = new Map<string, DossierMasterplanAccess>();
  const leisureMap = new Map<string, DossierMasterplanZone>();
  const parkingMap = new Map<string, { label: string; page: number; sourceName: string }>();
  const commercialMap = new Map<string, { label: string; page: number; sourceName: string }>();
  const sectorMap = new Map<string, { label: string; page: number; sourceName: string }>();
  const unidentifiedNotes: string[] = [];
  const seenNotes = new Set<string>();

  for (const pageEntry of pages) {
    const normPage = normalizeForMatch(pageEntry.text);
    if (CONCEPTUAL_TEXT_RE.test(normPage)) {
      isConceptual = true;
    }

    const lines = pageEntry.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    for (const line of lines) {
      const segments = splitLineIntoLegendSegments(line);
      for (const segment of segments) {
        const legendMatch = segment.match(/^(\d{1,2})\s*[-–.)]\s*(.+)$/);
        const legendNum = legendMatch?.[1];
        const body = legendMatch ? legendMatch[2].trim() : segment;
        if (!body) continue;

        let matchedKnown = false;

        const blocks = extractBlocksFromSegment(body, pageEntry.page, sourceName);
        if (blocks.length) {
          matchedKnown = true;
          for (const block of blocks) {
            const key = blockDedupeKey(block.name);
            if (!key) continue;
            const existing = blocksMap.get(key);
            if (!existing) {
              blocksMap.set(key, block);
            } else {
              const preferNewName = /[A-ZÀ-Ý]{3,}/.test(existing.name) && !/[A-ZÀ-Ý]{3,}/.test(block.name);
              blocksMap.set(key, {
                ...existing,
                ...(preferNewName ? { name: block.name } : {}),
                ...(!existing.floors && block.floors ? { floors: block.floors } : {}),
              });
            }
          }
        }

        const accesses = extractAccessPointsFromSegment(body, pageEntry.page, sourceName);
        if (accesses.length) {
          matchedKnown = true;
          for (const access of accesses) {
            const key = `${access.kind}:${crossRefCanonicalKey(access.label)}`;
            if (!accessMap.has(key)) accessMap.set(key, access);
          }
        }

        const zones = extractLeisureZonesFromSegment(body, pageEntry.page, sourceName);
        if (zones.length) {
          matchedKnown = true;
          for (const zone of zones) {
            const key = crossRefCanonicalKey(zone.label);
            if (key && !leisureMap.has(key)) leisureMap.set(key, zone);
          }
        }

        const parking = extractParkingFromSegment(body, pageEntry.page, sourceName);
        if (parking.length) {
          matchedKnown = true;
          for (const item of parking) {
            const key = normalizeCatalogKey(item.label);
            if (key && !parkingMap.has(key)) parkingMap.set(key, item);
          }
        }

        const commercial = extractCommercialFromSegment(body, pageEntry.page, sourceName);
        if (commercial.length) {
          matchedKnown = true;
          for (const item of commercial) {
            const key = normalizeCatalogKey(item.label);
            if (key && !commercialMap.has(key)) commercialMap.set(key, item);
          }
        }

        const sectors = extractSectorsFromSegment(body, pageEntry.page, sourceName);
        if (sectors.length) {
          matchedKnown = true;
          for (const item of sectors) {
            const key = normalizeCatalogKey(item.label);
            if (!key) continue;
            const existing = sectorMap.get(key);
            if (!existing) {
              sectorMap.set(key, item);
            } else if (/[A-ZÀ-Ý]{3,}/.test(existing.label) && !/[A-ZÀ-Ý]{3,}/.test(item.label)) {
              sectorMap.set(key, { ...existing, label: item.label });
            }
          }
        }

        if (legendNum && !matchedKnown && !CONCEPTUAL_TEXT_RE.test(normalizeForMatch(body))) {
          const cleanedBody = cleanLabelText(body);
          if (/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9\s/()\-–.,]{2,45}$/.test(cleanedBody)) {
            const formattedNote = `${legendNum} - ${cleanedBody}`;
            const noteKey = normalizeCatalogKey(formattedNote);
            if (noteKey && !seenNotes.has(noteKey)) {
              seenNotes.add(noteKey);
              unidentifiedNotes.push(formattedNote);
            }
          }
        }
      }
    }
  }

  return {
    sourceName,
    ...(sourceDate ? { sourceDate } : {}),
    isConceptual,
    pageCount: pages.length,
    ocrUsed: false,
    blocks: [...blocksMap.values()],
    accessPoints: [...accessMap.values()],
    leisureZones: [...leisureMap.values()],
    parkingAndMobility: [...parkingMap.values()],
    commercialAreas: [...commercialMap.values()],
    sectorsOrPhases: [...sectorMap.values()],
    unidentifiedNotes,
  };
};

// -------------------- 3. Extração multimodal (PDF nativo + OCR por página / Imagem) --------------------

const createOcrWorker = async () => {
  const tesseractMod = await import("tesseract.js");
  const worker = await tesseractMod.createWorker("por");
  if (typeof worker.setParameters === "function" && tesseractMod.PSM?.SPARSE_TEXT !== undefined) {
    await worker.setParameters({
      tessedit_pageseg_mode: tesseractMod.PSM.SPARSE_TEXT,
      preserve_interword_spaces: "1",
    });
  }
  return worker;
};

const renderImageBlobToCanvas = async (
  blob: Blob,
): Promise<{ canvas: HTMLCanvasElement; previewDataUrl: string | null } | null> => {
  if (typeof document === "undefined") return null;

  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    try {
      const longest = Math.max(bitmap.width, bitmap.height, 1);
      const scale = Math.min(RENDER_SCALE, 3200 / longest);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const previewDataUrl = typeof canvas.toDataURL === "function" ? canvas.toDataURL("image/jpeg", 0.88) : null;
      return { canvas, previewDataUrl };
    } finally {
      bitmap.close();
    }
  }

  if (typeof Image !== "undefined" && typeof URL?.createObjectURL === "function") {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Não foi possível carregar a imagem do masterplan."));
        el.src = objectUrl;
      });
      const longest = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height, 1);
      const scale = Math.min(RENDER_SCALE, 3200 / longest);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const previewDataUrl = typeof canvas.toDataURL === "function" ? canvas.toDataURL("image/jpeg", 0.88) : null;
      return { canvas, previewDataUrl };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return null;
};

export const extractMasterplanMultimodal = async (
  blob: Blob,
  sourceName: string,
  sourceDate?: string,
): Promise<MasterplanMultimodalResult> => {
  const isPdf = blob.type === "application/pdf" || /\.pdf$/i.test(sourceName.trim());
  const isImage =
    isSafeRasterImageMime(blob.type) || /\.(png|jpe?g|webp|bmp|gif|heic|heif)$/i.test(sourceName.trim());

  if (!isPdf && !isImage) {
    throw new Error("Formato não suportado para análise de masterplan. Envie PDF ou imagem (PNG, JPG, WebP).");
  }

  const pages: Array<{ page: number; text: string }> = [];
  const visualRegions: DossierSpatialElement[] = [];
  const ocrSpatialElements: DossierSpatialElement[] = [];
  let previewDataUrl: string | null = null;
  let totalPages = 1;
  let ocrUsed = false;

  if (isPdf) {
    const pdfjsLib = await loadPdfJs();
    const pdf = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
    let ocrWorker: Awaited<ReturnType<typeof createOcrWorker>> | null = null;

    try {
      totalPages = pdf.numPages;
      const pagesToRead = Math.min(pdf.numPages, MAX_MULTIMODAL_PDF_PAGES);

      for (let pageNo = 1; pageNo <= pagesToRead; pageNo += 1) {
        const page = await pdf.getPage(pageNo);
        try {
          const textContent = await page.getTextContent();
          const items = textContent.items.filter(
            (item): item is typeof item & PositionedPdfTextItem =>
              "str" in item && "transform" in item && Array.isArray(item.transform),
          );
          const nativeText = reconstructPdfText(items);
          const needsOcr = nativeText.trim().length < OCR_MIN_NATIVE_CHARS;
          const needsPreview = pageNo === 1 && !previewDataUrl;

          let pageText = nativeText;
          if ((needsPreview || needsOcr) && typeof document !== "undefined") {
            const canvas = document.createElement("canvas");
            try {
              const viewport = page.getViewport({ scale: RENDER_SCALE });
              canvas.width = Math.max(1, Math.ceil(viewport.width));
              canvas.height = Math.max(1, Math.ceil(viewport.height));
              const context = canvas.getContext("2d");
              if (context) {
                context.fillStyle = "#ffffff";
                context.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvasContext: context, viewport }).promise;

                if (needsPreview && typeof canvas.toDataURL === "function") {
                  previewDataUrl = canvas.toDataURL("image/jpeg", 0.88);
                }

                if (typeof context.getImageData === "function") {
                  try {
                    const imgData = context.getImageData(0, 0, canvas.width, canvas.height);
                    visualRegions.push(
                      ...analyzeImageVisualRegions(
                        { data: imgData.data, width: canvas.width, height: canvas.height },
                        { page: pageNo, sourceName, docType: "masterplan" },
                      ),
                    );
                  } catch {
                    // Ignora se canvas estiver bloqueado em ambiente de teste
                  }
                }

                if (needsOcr) {
                  if (!ocrWorker) {
                    ocrWorker = await createOcrWorker();
                  }
                  ocrUsed = true;
                  const ocrResult = await ocrWorker.recognize(canvas);
                  const ocrText = ocrResult.data.text.trim();
                  const words = (ocrResult.data as { words?: RawOcrWord[] }).words ?? [];
                  if (words.length > 0) {
                    ocrSpatialElements.push(
                      ...extractOcrSpatialElements(words, canvas.width, canvas.height, {
                        page: pageNo,
                        sourceName,
                        docType: "masterplan",
                      }),
                    );
                  }
                  if (ocrText) {
                    pageText = nativeText.trim()
                      ? `${nativeText.trim()}\n${ocrText}`
                      : ocrText;
                  }
                }
              }
            } finally {
              canvas.width = 0;
              canvas.height = 0;
            }
          }

          pages.push({ page: pageNo, text: pageText });
        } finally {
          page.cleanup();
        }
      }
    } finally {
      if (ocrWorker) {
        await ocrWorker.terminate();
      }
      await pdf.destroy().catch(() => undefined);
    }
  } else {
    // Imagem raster (PNG/JPG/WebP)
    const worker = await createOcrWorker();
    let rendered: { canvas: HTMLCanvasElement; previewDataUrl: string | null } | null = null;
    try {
      rendered = await renderImageBlobToCanvas(blob);
      previewDataUrl = rendered?.previewDataUrl ?? null;
      ocrUsed = true;
      const target = rendered?.canvas ?? blob;
      if (rendered?.canvas) {
        const ctx = rendered.canvas.getContext("2d");
        if (ctx && typeof ctx.getImageData === "function") {
          try {
            const imgData = ctx.getImageData(0, 0, rendered.canvas.width, rendered.canvas.height);
            visualRegions.push(
              ...analyzeImageVisualRegions(
                { data: imgData.data, width: rendered.canvas.width, height: rendered.canvas.height },
                { page: 1, sourceName, docType: "masterplan" },
              ),
            );
          } catch {
            // Ignore in test env
          }
        }
      }
      const ocrResult = await worker.recognize(target);
      const words = (ocrResult.data as { words?: RawOcrWord[] }).words ?? [];
      if (words.length > 0 && rendered?.canvas) {
        ocrSpatialElements.push(
          ...extractOcrSpatialElements(words, rendered.canvas.width, rendered.canvas.height, {
            page: 1,
            sourceName,
            docType: "masterplan",
          }),
        );
      }
      pages.push({ page: 1, text: ocrResult.data.text.trim() });
    } finally {
      if (rendered?.canvas) {
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
      }
      await worker.terminate();
    }
  }

  const analysis = parseMasterplanFromPages(pages, sourceName, sourceDate);
  analysis.pageCount = totalPages;
  analysis.ocrUsed = ocrUsed;
  const spatialElements = associateOcrWithVisualRegions(visualRegions, ocrSpatialElements);
  if (spatialElements.length > 0) {
    analysis.spatialElements = spatialElements;
  }

  const extractedFacts = extractDossierFactsFromPages(pages, sourceName, "book_pdf", sourceDate);
  return { analysis, previewDataUrl, extractedFacts };
};

// -------------------- 5. Cruzamento entre Book/Catálogo e Masterplan --------------------

function crossRefCanonicalKey(label: string): string {
  const norm = normalizeCatalogKey(label);
  if (!norm) return "";
  if (/\bpiscinas?\b|\bdeck\s+molhado\b/.test(norm)) return "piscina";
  if (/\bquadras?\b/.test(norm)) return "quadra";
  if (/\bplayground\b|\bplay\s+infantil\b|\bparquinho\b/.test(norm)) return "playground";
  if (/\bchurrasqueiras?\b|\bespaco\s+churrasco\b/.test(norm)) return "churrasqueira";
  if (/\bareas?\s+verdes?\b|\bbosque\b|\bpaisagismo\b|\bpomar\b|\bjardim\b/.test(norm)) return "area_verde_bosque";
  if (/\bpraca\b|\bespaco\s+(?:de\s+)?convivencia\b|\barea\s+(?:de\s+)?convivencia\b/.test(norm)) {
    return "praca_convivencia";
  }
  if (/\bpet\s*place\b|\bespaco\s+pet\b|\bplay\s*pet\b|\bpraca\s+pet\b|\bpet\s*park\b/.test(norm)) return "pet_place";
  if (/\bsalao\s+de\s+festas?\b/.test(norm)) return "salao_de_festas";
  if (/\bacademia\b|\bfitness\b/.test(norm)) return "academia_fitness";
  if (/\bbicicletario\b/.test(norm)) return "bicicletario";
  if (/\bportaria\b/.test(norm)) return "portaria";
  if (/\bguarita\b/.test(norm)) return "guarita";
  if (/\b(?:acesso|entrada|portao|passagem)\s+(?:de\s+|para\s+)?pedestres?\b/.test(norm)) return "acesso_pedestres";
  if (/\b(?:acesso|entrada|saida|portao|rampa)\s+(?:de\s+|para\s+)?(?:veiculos?|carros?|garagem)\b/.test(norm)) {
    return "acesso_veiculos";
  }
  if (/\b(?:entrada|acesso)\s+principal\b|\bacesso\s+misto\b/.test(norm)) return "entrada_principal";
  if (/\bmall\b|\bgaleria\s+comercial\b/.test(norm)) return "mall";
  if (/\barea\s+comercial\b|\bcentro\s+comercial\b/.test(norm)) return "area_comercial";
  if (/\blojas?\b/.test(norm)) return "lojas";
  return norm;
}

export const crossReferenceDossierSources = (dossier: ProjectDossier): DossierCrossRefItem[] => {
  const masterplanSourceNames = new Set<string>();
  if (dossier.masterplan?.sourceName) {
    masterplanSourceNames.add(normalizeCatalogKey(dossier.masterplan.sourceName));
  }
  for (const meta of dossier.processedDocsMeta ?? []) {
    if (meta.docType === "masterplan" || meta.docType === "implantacao") {
      masterplanSourceNames.add(normalizeCatalogKey(meta.name));
    }
  }

  interface Accumulator {
    label: string;
    category: string;
    inBook: boolean;
    inMasterplan: boolean;
    sources: Set<string>;
  }

  const items = new Map<string, Accumulator>();

  const register = (label: string, category: string, origin: "book" | "masterplan", sourceName?: string) => {
    const clean = label.trim();
    const key = crossRefCanonicalKey(clean);
    if (!key) return;
    const existing = items.get(key);
    if (!existing) {
      const sources = new Set<string>();
      if (sourceName?.trim()) sources.add(sourceName.trim());
      items.set(key, {
        label: clean,
        category,
        inBook: origin === "book",
        inMasterplan: origin === "masterplan",
        sources,
      });
      return;
    }
    if (origin === "book") existing.inBook = true;
    if (origin === "masterplan") existing.inMasterplan = true;
    if (sourceName?.trim()) existing.sources.add(sourceName.trim());
  };

  for (const amenity of dossier.amenities ?? []) {
    const srcNorm = normalizeCatalogKey(amenity.sourceName ?? "");
    if (srcNorm && masterplanSourceNames.has(srcNorm)) continue;
    register(amenity.label, "Lazer e infraestrutura", "book", amenity.sourceName);
  }

  for (const diff of dossier.differentials ?? []) {
    const srcNorm = normalizeCatalogKey(diff.sourceName ?? "");
    if (srcNorm && masterplanSourceNames.has(srcNorm)) continue;
    register(diff.label, "Diferencial", "book", diff.sourceName);
  }

  if (dossier.masterplan) {
    const mpFallbackSource = dossier.masterplan.sourceName;
    for (const zone of dossier.masterplan.leisureZones ?? []) {
      register(zone.label, "Lazer e infraestrutura", "masterplan", zone.sourceName || mpFallbackSource);
    }
    for (const access of dossier.masterplan.accessPoints ?? []) {
      register(access.label, "Acesso", "masterplan", access.sourceName || mpFallbackSource);
    }
    for (const commercial of dossier.masterplan.commercialAreas ?? []) {
      register(commercial.label, "Área Comercial", "masterplan", commercial.sourceName || mpFallbackSource);
    }
    for (const spatial of dossier.masterplan.spatialElements ?? []) {
      if (spatial.reviewState === "rejeitado") continue;
      if (spatial.category === "piscina") {
        register("Piscina", "Lazer e infraestrutura", "masterplan", spatial.sourceName || mpFallbackSource);
      } else if (spatial.category === "verde") {
        register("Área verde", "Lazer e infraestrutura", "masterplan", spatial.sourceName || mpFallbackSource);
      } else if (spatial.category === "comercio") {
        register("Área comercial", "Área Comercial", "masterplan", spatial.sourceName || mpFallbackSource);
      } else if (spatial.category === "acesso") {
        register(spatial.linkedText || "Portaria / Acesso", "Acesso", "masterplan", spatial.sourceName || mpFallbackSource);
      }
    }
  }

  const orderWeight = (status: DossierCrossRefItem["status"]): number => {
    if (status === "divergencia") return -1;
    if (status === "ambos") return 0;
    if (status === "apenas_masterplan") return 1;
    if (status === "apenas_planta") return 2;
    return 3;
  };

  const results: DossierCrossRefItem[] = [...items.values()].map((entry): DossierCrossRefItem => {
    const status: DossierCrossRefItem["status"] =
      entry.inBook && entry.inMasterplan
        ? "ambos"
        : entry.inBook
          ? "apenas_book"
          : "apenas_masterplan";
    return {
      label: entry.label,
      category: entry.category,
      inBook: entry.inBook,
      inMasterplan: entry.inMasterplan,
      status,
      sources: [...entry.sources],
    };
  });

  // Cruzamento de quantidade de torres/blocos (Book/Ficha vs Masterplan)
  if (dossier.masterplan && dossier.masterplan.blocks.length > 0 && dossier.blocksAndFloors.value) {
    const towerNumMatch = /(\d+)\s*(?:torres?|blocos?)/i.exec(dossier.blocksAndFloors.value);
    if (towerNumMatch) {
      const bookTowers = Number(towerNumMatch[1]);
      const mpTowers = dossier.masterplan.blocks.length;
      if (bookTowers > 0 && mpTowers > 0 && bookTowers !== mpTowers) {
        results.push({
          label: `Quantidade de torres/blocos (${bookTowers} no Book vs ${mpTowers} na Masterplan)`,
          category: "Volumetria",
          inBook: true,
          inMasterplan: true,
          status: "divergencia",
          sources: [dossier.blocksAndFloors.sourceName, dossier.masterplan.sourceName],
          detail: "Confirmar se a masterplan está incompleta ou se houve alteração de projeto.",
        });
      }
    }
  }

  // Cruzamento com Plantas (varanda, área e vagas vs Book/Tipologias)
  const floorPlans = (dossier.floorPlans ?? []).filter((fp) => fp.reviewState !== "rejeitado");
  if (floorPlans.length > 0) {
    const anyBalconyInPlan = floorPlans.some((fp) => fp.hasBalcony);
    const anyBalconyInText = [...(dossier.amenities ?? []), ...(dossier.differentials ?? [])].some((f) =>
      /\b(?:varanda|sacada|terra[cç]o)\b/i.test(f.label),
    );
    if (anyBalconyInPlan && !anyBalconyInText) {
      results.push({
        label: "Varanda / Sacada identificada na planta",
        category: "Planta × Book",
        inBook: false,
        inMasterplan: false,
        status: "apenas_planta",
        sources: floorPlans.filter((fp) => fp.hasBalcony).map((fp) => fp.sourceName),
        detail: "Presente na planta analisada, porém não destacada nos diferenciais do book.",
      });
    }

    for (const fp of floorPlans) {
      if (fp.statedAreaM2 && (dossier.typologies ?? []).length > 0) {
        const matchedTyp = dossier.typologies.some((t) => {
          if (!t.areaM2) return false;
          const parsed = Number(String(t.areaM2).replace(/[^\d.,]/g, "").replace(",", "."));
          return Number.isFinite(parsed) && Math.abs(parsed - fp.statedAreaM2!) <= 1.2;
        });
        if (!matchedTyp) {
          results.push({
            label: `Metragem na planta (${fp.statedAreaM2.toFixed(2).replace(".", ",")} m²) sem correspondência exata no catálogo/book`,
            category: "Planta × Tipologias",
            inBook: false,
            inMasterplan: false,
            status: "divergencia",
            sources: [fp.sourceName],
            detail: "Verificar se a planta pertence a tipologia Garden/PNE ou versão anterior.",
          });
        }
      }
    }
  }

  return results.sort(
    (a, b) =>
      orderWeight(a.status) - orderWeight(b.status) || a.label.localeCompare(b.label, "pt-BR"),
  );
};

// -------------------- 6. Análise de lacunas e justificativas --------------------

const TECHNICAL_FIELDS_META: Array<{
  key: keyof Pick<
    ProjectDossier,
    | "address"
    | "neighborhood"
    | "region"
    | "deliveryForecast"
    | "totalUnits"
    | "blocksAndFloors"
    | "elevators"
    | "commercialStores"
    | "landArea"
  >;
  label: string;
  suggestedSource: string;
}> = [
  { key: "address", label: "Endereço completo", suggestedSource: "Book oficial (capa/ficha técnica) ou site Cury" },
  { key: "neighborhood", label: "Bairro", suggestedSource: "Book oficial ou catálogo SimulC" },
  { key: "region", label: "Região", suggestedSource: "Catálogo SimulC ou Book oficial" },
  { key: "deliveryForecast", label: "Previsão de entrega", suggestedSource: "Tabela comercial vigente ou Book oficial" },
  { key: "totalUnits", label: "Total de unidades", suggestedSource: "Ficha técnica do Book ou Memorial" },
  { key: "blocksAndFloors", label: "Blocos e pavimentos", suggestedSource: "Ficha técnica do Book ou Masterplan" },
  { key: "elevators", label: "Elevadores", suggestedSource: "Ficha técnica do Book" },
  { key: "commercialStores", label: "Lojas comerciais", suggestedSource: "Ficha técnica do Book ou Masterplan" },
  { key: "landArea", label: "Área do terreno", suggestedSource: "Ficha técnica do Book ou Memorial" },
];

const parseAreaNumbers = (areaText?: string): number[] => {
  if (!areaText) return [];
  const matches = [...areaText.matchAll(/(\d{2,3}(?:[.,]\d{1,2})?)/g)];
  return matches
    .map((m) => Number(m[1].replace(",", ".")))
    .filter((n) => Number.isFinite(n) && n >= 10 && n <= 600);
};

const unitMatchesDossierTypology = (
  unit: PortfolioUnit,
  typologies: ProjectDossier["typologies"],
): boolean => {
  if (!typologies.length) return false;

  const unitKey = typologyDedupeKey({
    label: unit.typology,
    areaM2: unit.areaM2 ? `${unit.areaM2} m²` : unit.areaText,
    bedrooms: typeof unit.bedrooms === "number" ? String(unit.bedrooms) : undefined,
    parking: unit.parking === true ? "Com vaga" : unit.parking === false ? "Sem vaga" : undefined,
  });

  const normUnitTypology = normalizeCatalogKey(unit.typology)
    .replace(/\b(\d)\s*quartos?\b/g, "$1q")
    .replace(/\bc\s+vaga\b/g, "com vaga")
    .replace(/\bs\s+vaga\b/g, "sem vaga");

  const unitIsGarden = /\bgarden\b/.test(normUnitTypology);
  const unitIsCobertura = /\bcobertura\b/.test(normUnitTypology);
  const unitIsStudio = /\bstudio\b/.test(normUnitTypology);

  for (const typ of typologies) {
    if (typologyDedupeKey(typ) === unitKey) return true;

    const normTypLabel = normalizeCatalogKey(typ.label)
      .replace(/\b(\d)\s*quartos?\b/g, "$1q")
      .replace(/\bc\s+vaga\b/g, "com vaga")
      .replace(/\bs\s+vaga\b/g, "sem vaga");
    if (normTypLabel && normTypLabel === normUnitTypology) return true;

    const typIsGarden = /\bgarden\b/.test(normTypLabel);
    const typIsCobertura = /\bcobertura\b/.test(normTypLabel);
    const typIsStudio = /\bstudio\b/.test(normTypLabel);
    if (unitIsGarden !== typIsGarden || unitIsCobertura !== typIsCobertura || unitIsStudio !== typIsStudio) {
      continue;
    }

    const typBedrooms = typ.bedrooms ? Number(typ.bedrooms.match(/\d+/)?.[0]) : undefined;
    const sameClass =
      (unitIsStudio && typIsStudio) ||
      (typeof unit.bedrooms === "number" &&
        typeof typBedrooms === "number" &&
        unit.bedrooms === typBedrooms);
    if (!sameClass) continue;

    // Verifica compatibilidade de vaga quando ambos especificam explicitamente
    const typParkingNorm = normalizeCatalogKey(typ.parking ?? "");
    const typHasParking =
      typParkingNorm.includes("sem vaga") || typParkingNorm.includes("s vaga")
        ? false
        : typParkingNorm.includes("com vaga") || typParkingNorm.includes("c vaga") || /\b[1-5]\s*vagas?\b/.test(typParkingNorm)
          ? true
          : null;
    if (
      typeof unit.parking === "boolean" &&
      typHasParking !== null &&
      unit.parking !== typHasParking
    ) {
      continue;
    }

    // Verifica compatibilidade de metragem quando ambos têm área numérica
    const typAreas = parseAreaNumbers(typ.areaM2);
    if (typeof unit.areaM2 === "number" && typAreas.length > 0) {
      const minArea = Math.min(...typAreas);
      const maxArea = Math.max(...typAreas);
      if (unit.areaM2 < minArea - 2 || unit.areaM2 > maxArea + 2) {
        continue;
      }
    }

    return true;
  }

  return false;
};

export const analyzeDossierGaps = (
  dossier: ProjectDossier,
  units: PortfolioUnit[],
  relatedMaterials: PrivateMaterialItem[],
  relatedDocs: ImportedDocument[],
): DossierGapItem[] => {
  const gaps: DossierGapItem[] = [];
  const today = todayIsoLocal();
  const processedMeta = dossier.processedDocsMeta ?? [];
  const processedMatIds = new Set(dossier.processedMaterialIds ?? []);
  const processedDocIds = new Set(dossier.processedDocumentIds ?? []);

  const analyzedDocNames = new Set<string>();
  for (const meta of processedMeta) {
    if (meta.name?.trim()) analyzedDocNames.add(meta.name.trim());
  }
  for (const mat of relatedMaterials) {
    if (processedMatIds.has(mat.id)) analyzedDocNames.add(mat.name.trim());
  }
  for (const doc of relatedDocs) {
    if (processedDocIds.has(doc.id)) analyzedDocNames.add(doc.name.trim());
  }
  if (dossier.masterplan?.sourceName?.trim()) {
    analyzedDocNames.add(dossier.masterplan.sourceName.trim());
  }
  const analyzedDocs = [...analyzedDocNames];

  const hasBookProcessed =
    processedMeta.some(
      (m) =>
        m.docType === "book" ||
        m.docType === "ficha_tecnica" ||
        m.docType === "planta_unidade" ||
        m.docType === "planta_area_comum",
    ) || relatedMaterials.some((m) => m.category === "books" && processedMatIds.has(m.id));

  const hasMasterplanProcessed =
    Boolean(dossier.masterplan) ||
    processedMeta.some((m) => m.docType === "masterplan" || m.docType === "implantacao") ||
    relatedMaterials.some((m) => m.category === "masterplans" && processedMatIds.has(m.id));

  const hasTechnicalDocProcessed = hasBookProcessed || hasMasterplanProcessed;

  // 1. Ausência de documentos estruturais (Book e Masterplan)
  if (!hasBookProcessed) {
    const availableBook = relatedMaterials.find((m) => m.category === "books");
    gaps.push({
      fieldKey: "documento_book",
      label: "Book Oficial / Ficha Técnica",
      reason: "ausencia_documental",
      analyzedDocs,
      suggestedSource: availableBook ? availableBook.name : "Book oficial Cury (PDF)",
      recommendedAction: availableBook
        ? "Processe o Book disponível na Biblioteca para extrair ficha técnica, endereço e diferenciais."
        : "Anexe e processe o Book oficial do empreendimento na Biblioteca Privada.",
    });
  }

  if (!hasMasterplanProcessed) {
    const availableMasterplan = relatedMaterials.find((m) => m.category === "masterplans");
    gaps.push({
      fieldKey: "documento_masterplan",
      label: "Masterplan / Implantação",
      reason: "ausencia_documental",
      analyzedDocs,
      suggestedSource: availableMasterplan ? availableMasterplan.name : "Prancha / PDF de Masterplan ou Implantação",
      recommendedAction: availableMasterplan
        ? "Execute a leitura multimodal do Masterplan já disponível na Biblioteca para mapear blocos, acessos e lazer."
        : "Importe o Masterplan ou planta de implantação na Biblioteca para mapear blocos, acessos e zonas de lazer.",
    });
  }

  // 2. Campos técnicos pendentes ou divergentes
  for (const field of TECHNICAL_FIELDS_META) {
    const trace = dossier[field.key];
    if (trace.status === "divergent") {
      const altSources = (trace.alternatives ?? []).map((alt) => alt.sourceName).filter(Boolean);
      const sources = [...new Set([trace.sourceName, ...altSources].filter((s) => s && s !== "Pendente"))];
      const valuesPreview = [trace.value, ...(trace.alternatives ?? []).map((a) => a.value)]
        .filter(Boolean)
        .join(" vs ");
      gaps.push({
        fieldKey: field.key,
        label: field.label,
        reason: "divergencia",
        analyzedDocs,
        suggestedSource: sources.join(" / ") || field.suggestedSource,
        recommendedAction: `Conflito entre fontes (${valuesPreview}). Confirme a versão oficial na aba Auditoria.`,
      });
      continue;
    }

    if (trace.status === "pending" || trace.value === null || !trace.value.trim()) {
      if (hasTechnicalDocProcessed) {
        gaps.push({
          fieldKey: field.key,
          label: field.label,
          reason: "falha_extracao",
          analyzedDocs,
          suggestedSource: field.suggestedSource,
          recommendedAction:
            "Documento(s) processado(s) sem captura automática deste campo (imagem ou layout atípico). Confira o material original e preencha manualmente.",
        });
      } else {
        gaps.push({
          fieldKey: field.key,
          label: field.label,
          reason: "ausencia_documental",
          analyzedDocs,
          suggestedSource: field.suggestedSource,
          recommendedAction:
            "Nenhum book ou masterplan foi processado para este empreendimento ainda. Processe os materiais ou informe manualmente.",
        });
      }
    }
  }

  // 3. Tipologias do catálogo sem correspondência em dossier.typologies
  const dossierKey = dossier.projectKey || normalizeCatalogKey(dossier.projectName);
  const matchingUnits = units.filter((u) => {
    const unitProjectKey = normalizeCatalogKey(u.project);
    return dossierKey ? unitProjectKey === dossierKey : true;
  });
  const activeMatchingUnits = matchingUnits.filter((u) => u.active !== false);
  const projectUnitsPool = (activeMatchingUnits.length ? activeMatchingUnits : matchingUnits).filter(
    (u) => !isParkingOnlyUnit(u),
  );

  const seenUnmatchedTypologies = new Set<string>();
  for (const unit of projectUnitsPool) {
    if (!unit.typology.trim()) continue;
    if (unitMatchesDossierTypology(unit, dossier.typologies ?? [])) continue;

    const dedupeKey = `${normalizeCatalogKey(unit.typology)}|${unit.areaM2 ?? ""}`;
    if (seenUnmatchedTypologies.has(dedupeKey)) continue;
    seenUnmatchedTypologies.add(dedupeKey);

    gaps.push({
      fieldKey: `typology:${normalizeCatalogKey(unit.typology)}`,
      label: `Tipologia do catálogo sem ficha: ${unit.typology}${unit.areaM2 ? ` (${unit.areaM2} m²)` : ""}`,
      reason: hasTechnicalDocProcessed ? "falha_extracao" : "ausencia_documental",
      analyzedDocs,
      suggestedSource: unit.source?.trim() || "Book oficial / Plantas de unidade",
      recommendedAction: hasTechnicalDocProcessed
        ? "Tipologia consta no catálogo, mas não foi encontrada nos documentos processados. Confira as plantas no Book."
        : "Processe o Book oficial ou plantas das unidades para detalhar esta tipologia do catálogo.",
    });
  }

  // 4. Tabelas importadas ou unidades de catálogo com validade vencida
  const flaggedExpiredNames = new Set<string>();
  for (const doc of relatedDocs) {
    const validUntil = doc.validUntil?.trim();
    if (!validUntil || !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) continue;
    if (validUntil >= today) continue;

    flaggedExpiredNames.add(normalizeCatalogKey(doc.name));
    if (doc.source?.trim()) flaggedExpiredNames.add(normalizeCatalogKey(doc.source));

    gaps.push({
      fieldKey: `tabela_vencida:${doc.id}`,
      label: `Tabela vencida: ${doc.name}`,
      reason: "desatualizado",
      analyzedDocs,
      suggestedSource: doc.source?.trim() || doc.name,
      recommendedAction: `Validade encerrada em ${formatShortIsoDate(validUntil)}. Importe uma tabela comercial atualizada.`,
    });
  }

  for (const unit of activeMatchingUnits) {
    if (!unit.validUntil?.trim()) continue;
    const gov = evaluateUnitGovernance(unit, today);
    if (gov.validity !== "expired") continue;

    const srcLabel = unit.source?.trim() || "Tabela do catálogo";
    const srcNorm = normalizeCatalogKey(srcLabel);
    if (flaggedExpiredNames.has(srcNorm)) continue;
    flaggedExpiredNames.add(srcNorm);

    gaps.push({
      fieldKey: `catalogo_vencido:${srcNorm || unit.id}`,
      label: `Tabela do catálogo vencida: ${srcLabel}`,
      reason: "desatualizado",
      analyzedDocs,
      suggestedSource: srcLabel,
      recommendedAction: `Validade encerrada em ${formatShortIsoDate(unit.validUntil)}. Atualize o espelho comercial vigente.`,
    });
  }

  return gaps;
};
