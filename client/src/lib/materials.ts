import type { PortfolioUnit } from "../data/portfolio";
import type { MaterialCategory, PrivateMaterialItem } from "./models";
import { normalizeCatalogKey } from "./catalogVersion";
export { normalizeCatalogKey };

export const VIDEO_FILE_EXT_RE = /\.(mp4|mov|webm|m4v|mkv)$/i;
export const isVideoFileName = (fileName: string): boolean => VIDEO_FILE_EXT_RE.test(fileName.trim());

export const MATERIAL_CATEGORY_META: Record<
  MaterialCategory,
  { label: string; shortLabel: string; order: number }
> = {
  tabelas: { label: "Tabelas e Campanhas", shortLabel: "Tabela", order: 0 },
  masterplans: { label: "Masterplans", shortLabel: "Masterplan", order: 1 },
  books: { label: "Books", shortLabel: "Book", order: 2 },
  videos: { label: "Vídeos", shortLabel: "Vídeo", order: 3 },
  outros: { label: "Outros materiais", shortLabel: "Material", order: 4 },
};

const STOP_WORDS = new Set([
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
  "janeiro",
  "fevereiro",
  "marco",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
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
  "mp4",
  "mov",
  "webm",
  "m4v",
  "mkv",
]);

/** Palavras genéricas que aparecem em vários projetos e NUNCA devem casar um projeto sozinhas. */
const AMBIGUOUS_SINGLE_TOKENS = new Set([
  "nova",
  "novo",
  "orla",
  "parque",
  "my",
  "luzes",
  "rio",
  "porto",
  "norte",
  "sul",
  "oeste",
  "zona",
  "praia",
  "guanabara",
  "completo",
  "dez",
  "unico",
  "merito",
  "urban",
  "viva",
  "mais",
  "meu",
  "lar",
  "lugar",
  "recreio",
  "jacarepagua",
  "bonsucesso",
  "niteroi",
  "centro",
  "sao",
  "cristovao",
  "barra",
  "ramos",
  "iraja",
  "piedade",
  "olaria",
]);

const TYPO_ALIASES: Record<string, string> = {
  leolpodina: "leopoldina",
  leopoldina: "leopoldina",
  prazres: "prazeres",
  jpa: "jacarepagua",
  jacare: "jacarepagua",
  carinhoso: "carinhoso",
  rosas: "rosa",
  rosa: "rosa",
  ii: "2",
  iii: "3",
};

const COMPOUND_REPLACEMENTS: Array<[RegExp, string]> = [
  [/caminhosdaguanabara/gi, "caminhos da guanabara"],
  [/quintadobispo/gi, "quinta do bispo"],
  [/novanorte/gi, "nova norte"],
  [/portomaravilha/gi, "porto maravilha"],
  [/cachambi\d*mastercolorb/gi, "trendy cachambi"],
];

const LEADING_TABLE_PREFIX_RE =
  /^\d{2}-\d{2}\s*[-_]\s*(?:barra|bonsucesso|cachambi|centro|iraja|jacarepagua|niteroi|olaria|piedade|porto|ramos|recreio|rio\s+comprido|sao\s+cristovao|zona\s+norte|zona\s+oeste)\s*[-_]\s*/i;

const cleanRawName = (value: string): string => {
  let text = value
    .replace(/\.[^.]+$/, "")
    .replace(/\(\d+\)/g, " ")
    .replace(/\b\d{3,4}x\d{3,4}\b/gi, " ")
    .replace(/^[_\s]*(?:v[ií]deo|filme|film)\s*\d+\s*[-_.]?\s*/i, " ")
    .replace(/^[_\s]*\d+\s*[-_.]\s*/i, " ")
    .replace(/\b[vr]\d{1,2}\b/gi, " ")
    .replace(LEADING_TABLE_PREFIX_RE, "")
    .replace(/^\d{2}-\d{2}\s*[-_]\s*/g, "")
    .replace(/^\d{4}-\d{2}\s*[-_]\s*/g, "")
    .replace(/\b\d{2}\.\d{2}\.\d{2}(?:-\d{2}-\d{2})?\b/g, " ")
    .replace(/\bcompressed\b/gi, " ");

  for (const [pattern, replacement] of COMPOUND_REPLACEMENTS) {
    text = text.replace(pattern, ` ${replacement} `);
  }

  // Separa camelCase (ex.: ResidencialPortoMaravilha -> Residencial Porto Maravilha)
  text = text.replace(/([a-zà-ÿ])([A-ZÀ-Ý])/g, "$1 $2");

  return normalizeCatalogKey(text);
};

const normalizeToken = (token: string): string => TYPO_ALIASES[token] ?? token;

const extractTokens = (value: string): string[] => {
  const cleaned = cleanRawName(value);
  const tokens: string[] = [];
  for (const raw of cleaned.split(/\s+/)) {
    if (!raw) continue;
    const tok = normalizeToken(raw);
    if (STOP_WORDS.has(tok)) continue;
    // Mantém números pequenos (1, 2, 3, 19, 220, 1140) pois distinguem Cartola 1/2, Americas 19, Rio Branco 220
    if (/^\d+$/.test(tok) && tok.length > 4) continue;
    if (tok.length === 1 && !/^[1-9]$/.test(tok)) continue;
    tokens.push(tok);
  }
  return [...new Set(tokens)];
};

/** Infere a categoria do material a partir do nome do arquivo ou caminho relativo. */
export const detectMaterialCategory = (fileName: string, relativePath = ""): MaterialCategory => {
  if (isVideoFileName(fileName)) return "videos";
  const probe = normalizeCatalogKey(`${relativePath} ${fileName}`);
  if (/\bmasterplan\b/.test(probe)) return "masterplans";
  if (/\bbook\b/.test(probe)) return "books";
  if (/\b(videos?|filmes?)\b/.test(probe)) return "videos";
  if (/\b(tabela|tabelao|virada|campanha|promo|ranking|entrega)\b/.test(probe) || /^\d{2}-\d{2}\b/.test(fileName.trim())) {
    return "tabelas";
  }
  return "outros";
};

/** Associa automaticamente um arquivo ao empreendimento mais próximo do catálogo sem falsos positivos. */
export const matchMaterialToProject = (fileName: string, portfolio: PortfolioUnit[]): string => {
  const uniqueProjects = [...new Set(portfolio.map((unit) => unit.project.trim()).filter(Boolean))];
  const cleanFile = cleanRawName(fileName);
  const fileTokens = extractTokens(fileName);
  const fileTokenSet = new Set(fileTokens);
  if (!cleanFile || !fileTokens.length || !uniqueProjects.length) return "Geral";

  // Arquivos gerais de campanha/ranking/entrega nunca devem ser vinculados a um único empreendimento
  const rawNorm = normalizeCatalogKey(fileName);
  if (/\b(tabelao|campanha\s+outubro|campanha\s+novembro|data\s+de\s+entrega|ranking\s+nova)\b/.test(rawNorm)) {
    return "Geral";
  }

  let bestProject = "Geral";
  let bestScore = 0;

  for (const project of uniqueProjects) {
    const cleanProject = cleanRawName(project);
    const projectTokens = extractTokens(project);
    if (!cleanProject || !projectTokens.length) continue;

    // Trata distinção explícita de versão numérica (ex.: Cartola I vs Cartola II)
    const projHas2 = projectTokens.includes("2") && !projectTokens.includes("1");
    const projHas1 = projectTokens.includes("1") && !projectTokens.includes("2");
    const fileHas2 = fileTokenSet.has("2") && !fileTokenSet.has("1");
    const fileHas1 = fileTokenSet.has("1") && !fileTokenSet.has("2");
    if ((projHas2 && fileHas1) || (projHas1 && fileHas2)) continue;
    // Se o projeto é claramente fase 2 (ex.: Cartola II) mas o arquivo não menciona 2, favorece fase 1
    if (projHas2 && !fileTokenSet.has("2")) continue;

    let score = 0;
    const isMultiPhasePair = projectTokens.includes("1") && projectTokens.includes("2");
    const coreProjectTokens = isMultiPhasePair
      ? projectTokens.filter((t) => t !== "1" && t !== "2")
      : projectTokens;
    const distinctiveProjectTokens = coreProjectTokens.filter((t) => !AMBIGUOUS_SINGLE_TOKENS.has(t));

    // 1. Substring completa com fronteira de palavra (ex.: "metropolitan dream", "connect bonsucesso", "ere")
    if (cleanProject.length >= 3 && new RegExp(`(?:^|\\s)${cleanProject}(?:$|\\s)`).test(cleanFile)) {
      score = 120 + cleanProject.length;
    } else {
      let hits = 0;
      let distinctiveHits = 0;
      for (const token of coreProjectTokens) {
        if (fileTokenSet.has(token)) {
          hits += 1;
          if (!AMBIGUOUS_SINGLE_TOKENS.has(token)) distinctiveHits += 1;
        }
      }

      const coverage = coreProjectTokens.length ? hits / coreProjectTokens.length : 0;
      const distinctiveCoverage = distinctiveProjectTokens.length
        ? distinctiveHits / distinctiveProjectTokens.length
        : 0;

      // Exige cobertura real e pelo menos 1 token distintivo OU todos os tokens principais (>=2) presentes
      if (distinctiveHits >= 1 && (coverage >= 0.5 || distinctiveCoverage >= 0.75 || hits >= 2)) {
        score = Math.round(coverage * 70 + distinctiveCoverage * 40) + distinctiveHits * 12;
      } else if (coreProjectTokens.length >= 2 && hits === coreProjectTokens.length) {
        score = 95 + hits * 10;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestProject = project;
    }
  }

  return bestScore >= 60 ? bestProject : "Geral";
};

/** Reclassifica todos os materiais já salvos no workspace com o algoritmo atualizado. */
export const reclassifyMaterials = (
  materials: PrivateMaterialItem[] | undefined,
  portfolio: PortfolioUnit[],
): PrivateMaterialItem[] =>
  (materials ?? []).map((item) => ({
    ...item,
    category: detectMaterialCategory(item.name),
    projectKey: matchMaterialToProject(item.name, portfolio),
  }));

/** Retorna materiais vinculados a um empreendimento, ordenados por categoria (Tabela -> Masterplan -> Book -> Vídeo). */
export const materialsForProject = (
  materials: PrivateMaterialItem[] | undefined,
  project: string,
): PrivateMaterialItem[] => {
  if (!materials?.length || !project.trim()) return [];
  const target = normalizeCatalogKey(project);
  return materials
    .filter((item) => normalizeCatalogKey(item.projectKey) === target)
    .sort(
      (a, b) =>
        MATERIAL_CATEGORY_META[a.category].order - MATERIAL_CATEGORY_META[b.category].order ||
        b.uploadedAt.localeCompare(a.uploadedAt),
    );
};

export const sanitizeExternalDriveUrl = (value: string): string | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
};
