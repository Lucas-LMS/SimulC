import type { PortfolioUnit } from "../data/portfolio";
import type { MaterialCategory, PrivateMaterialItem } from "./models";
import { normalizeCatalogKey } from "./catalogVersion";

export const MATERIAL_CATEGORY_META: Record<
  MaterialCategory,
  { label: string; shortLabel: string; order: number }
> = {
  tabelas: { label: "Tabelas e Campanhas", shortLabel: "Tabela", order: 0 },
  masterplans: { label: "Masterplans", shortLabel: "Masterplan", order: 1 },
  books: { label: "Books", shortLabel: "Book", order: 2 },
  outros: { label: "Outros materiais", shortLabel: "Material", order: 3 },
};

const STOP_WORDS = new Set([
  "book",
  "masterplan",
  "tabela",
  "tabelas",
  "cury",
  "construtora",
  "residencial",
  "condominio",
  "completo",
  "digital",
  "compressed",
  "revisado",
  "apresentacao",
  "ficha",
  "tecnica",
  "copia",
  "de",
  "da",
  "do",
  "dos",
  "das",
  "e",
  "bloco",
  "fase",
  "porto",
  "centro",
  "niteroi",
  "recreio",
  "iraja",
  "ramos",
  "olaria",
  "piedade",
  "barra",
  "jacarepagua",
  "bonsucesso",
  "cachambi",
  "sao",
  "cristovao",
  "rio",
  "comprido",
  "pdf",
  "jpg",
  "png",
  "webp",
]);

const stripFilenameNoise = (fileName: string): string =>
  normalizeCatalogKey(
    fileName
      .replace(/\.[^.]+$/, "")
      .replace(/\(\d+\)/g, " ")
      .replace(/^\d{2}-\d{2}\s*[-_]\s*/g, " ")
      .replace(/^\d{4}-\d{2}\s*[-_]\s*/g, " ")
      .replace(/\bcompressed\b/gi, " "),
  );

const significantTokens = (value: string): string[] =>
  stripFilenameNoise(value)
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token) && !/^\d+$/.test(token));

/** Infere a categoria do material a partir do nome do arquivo ou caminho relativo. */
export const detectMaterialCategory = (fileName: string, relativePath = ""): MaterialCategory => {
  const probe = normalizeCatalogKey(`${relativePath} ${fileName}`);
  if (/\bmasterplan\b/.test(probe)) return "masterplans";
  if (/\bbook\b/.test(probe)) return "books";
  if (/\b(tabela|tabelao|virada|campanha|promo|ranking|entrega)\b/.test(probe) || /^\d{2}-\d{2}\b/.test(fileName.trim())) {
    return "tabelas";
  }
  return "outros";
};

/** Associa automaticamente um arquivo ao empreendimento mais próximo do catálogo. */
export const matchMaterialToProject = (fileName: string, portfolio: PortfolioUnit[]): string => {
  const uniqueProjects = [...new Set(portfolio.map((unit) => unit.project.trim()).filter(Boolean))];
  const cleanFile = stripFilenameNoise(fileName);
  const fileTokens = new Set(significantTokens(fileName));
  if (!cleanFile || !uniqueProjects.length) return "Geral";

  let bestProject = "Geral";
  let bestScore = 0;

  for (const project of uniqueProjects) {
    const cleanProject = stripFilenameNoise(project);
    if (!cleanProject) continue;
    let score = 0;

    if (cleanFile.includes(cleanProject)) {
      score = 100 + cleanProject.length;
    } else {
      const projectTokens = significantTokens(project);
      if (projectTokens.length) {
        let hits = 0;
        for (const token of projectTokens) {
          if (fileTokens.has(token)) hits += 1;
        }
        const coverage = hits / projectTokens.length;
        if (hits >= 2 || (projectTokens.length === 1 && hits === 1 && projectTokens[0].length >= 4)) {
          score = Math.round(coverage * 80) + hits * 10;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestProject = project;
    }
  }

  return bestScore >= 40 ? bestProject : "Geral";
};

/** Retorna materiais vinculados a um empreendimento, ordenados por categoria (Tabela -> Masterplan -> Book). */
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
