import type {
  DossierExtractionMethod,
  DossierFloorPlanAnalysis,
  DossierFloorPlanRoom,
  ProjectDossier,
} from "./models";

const parsePtDecimal = (raw: string): number | undefined => {
  const num = Number(raw.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(num) && num > 0 ? num : undefined;
};

const ROOM_PATTERNS: Array<{
  kind: DossierFloorPlanRoom["kind"];
  re: RegExp;
  defaultLabel: string;
}> = [
  { kind: "suite", re: /\bsu[ií]te(?:\s+master|\s+casal|\s*\d+)?\b/gi, defaultLabel: "Suíte" },
  { kind: "quarto", re: /\b(?:dormit[oó]rio|dorm\.?|quarto)\s*\d*\b/gi, defaultLabel: "Quarto" },
  { kind: "banheiro", re: /\b(?:banheiro|b\.?\s*w\.?\s*c\.?|lavabo|sanit[aá]rio)\s*\d*\b/gi, defaultLabel: "Banheiro" },
  { kind: "varanda", re: /\b(?:varanda|sacada|terra[cç]o|garden)\b/gi, defaultLabel: "Varanda" },
  { kind: "cozinha", re: /\b(?:cozinha(?:\s+americana)?|copa)\b/gi, defaultLabel: "Cozinha" },
  { kind: "servico", re: /\b(?:[aá]rea\s+de\s+servi[cç]o|lavanderia|a\.?\s*serv\.?)\b/gi, defaultLabel: "Área de serviço" },
  { kind: "sala", re: /\b(?:sala(?:\s+de\s+estar|\s+de\s+jantar|\s+integrada)?|living)\b/gi, defaultLabel: "Sala" },
  { kind: "vaga", re: /\b(?:vaga(?:\s+de\s+garagem)?|garagem)\b/gi, defaultLabel: "Vaga" },
];

export const parseFloorPlanFromPages = (
  pages: Array<{ page: number; text: string }>,
  sourceName: string,
  options?: {
    docType?: "planta_unidade" | "planta_area_comum";
    sourceDate?: string;
    ocrUsed?: boolean;
  },
): DossierFloorPlanAnalysis[] => {
  const docType = options?.docType ?? "planta_unidade";
  const extractionMethod: DossierExtractionMethod = options?.ocrUsed ? "ocr_tesseract" : "pdf_text";
  const analyses: DossierFloorPlanAnalysis[] = [];

  for (const p of pages) {
    const text = p.text.trim();
    if (!text) continue;

    // 1. Área total declarada no documento (nunca estimada visualmente)
    const areaMatch =
      /(?:[aá]rea\s+(?:privativa|total|útil|util|real)|metragem)?\s*:?\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*m[²2]/i.exec(text);
    const statedAreaM2 = areaMatch ? parsePtDecimal(areaMatch[1]) : undefined;

    // 2. Dimensões / cotas explícitas (ex.: 3,20 x 4,10 ou 2.80m x 3.10m)
    const dimensionsFound: string[] = [];
    const dimRe = /\b(\d{1,2}[.,]\d{2})\s*m?\s*[x×]\s*(\d{1,2}[.,]\d{2})\s*m?\b/gi;
    let dimMatch: RegExpExecArray | null;
    while ((dimMatch = dimRe.exec(text)) !== null) {
      const formatted = `${dimMatch[1]} x ${dimMatch[2]} m`;
      if (!dimensionsFound.includes(formatted)) dimensionsFound.push(formatted);
    }

    // 3. Cômodos identificados textualmente
    const rooms: DossierFloorPlanRoom[] = [];
    const seenRoomNames = new Set<string>();
    for (const pat of ROOM_PATTERNS) {
      let m: RegExpExecArray | null;
      pat.re.lastIndex = 0;
      while ((m = pat.re.exec(text)) !== null) {
        const rawLabel = m[0].replace(/\s+/g, " ").trim();
        const key = `${pat.kind}:${rawLabel.toLocaleLowerCase("pt-BR")}`;
        if (seenRoomNames.has(key)) continue;
        seenRoomNames.add(key);
        rooms.push({
          name: rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1),
          kind: pat.kind,
          certainty: options?.ocrUsed ? "automatico" : "documental",
        });
      }
    }

    // 4. Quantidades explícitas
    const dormMatch = /(\d+)\s*(?:dormit[oó]rios?|dorms?\.?|quartos?)/i.exec(text);
    const suiteMatch = /(\d+)\s*su[ií]tes?/i.exec(text);
    const bathMatch = /(\d+)\s*(?:banheiros?|bwc)/i.exec(text);
    const vagaMatch = /(\d+)\s*vagas?/i.exec(text);

    const countedQuartos = rooms.filter((r) => r.kind === "quarto").length;
    const countedSuites = rooms.filter((r) => r.kind === "suite").length;
    const countedBaths = rooms.filter((r) => r.kind === "banheiro").length;

    const bedrooms = dormMatch
      ? Number(dormMatch[1])
      : countedQuartos > 0 || countedSuites > 0
        ? countedQuartos + countedSuites
        : undefined;
    const suites = suiteMatch ? Number(suiteMatch[1]) : countedSuites > 0 ? countedSuites : undefined;
    const bathrooms = bathMatch ? Number(bathMatch[1]) : countedBaths > 0 ? countedBaths : undefined;
    const parkingSpots = vagaMatch
      ? Number(vagaMatch[1])
      : /\bcom\s+vaga\b/i.test(text)
        ? 1
        : /\bsem\s+vaga\b/i.test(text)
          ? 0
          : undefined;
    const hasBalcony = rooms.some((r) => r.kind === "varanda") ? true : undefined;
    const hasKitchenOrService = rooms.some((r) => r.kind === "cozinha" || r.kind === "servico") ? true : undefined;

    const typologyParts: string[] = [];
    if (/\bstudio\b/i.test(text)) typologyParts.push("Studio");
    else if (typeof bedrooms === "number") typologyParts.push(`${bedrooms} dorms.`);
    if (typeof suites === "number" && suites > 0) typologyParts.push(`${suites} suíte`);
    if (typeof statedAreaM2 === "number") typologyParts.push(`${statedAreaM2.toFixed(2).replace(".", ",")} m²`);

    if (
      rooms.length === 0 &&
      statedAreaM2 === undefined &&
      dimensionsFound.length === 0 &&
      bedrooms === undefined
    ) {
      continue;
    }

    analyses.push({
      id: `fp-${sourceName}-${p.page}`.replace(/[^a-zA-Z0-9_-]/g, "_"),
      sourceName,
      sourceDate: options?.sourceDate,
      docType,
      page: p.page,
      ocrUsed: Boolean(options?.ocrUsed),
      typologyLabel: typologyParts.length > 0 ? typologyParts.join(" · ") : undefined,
      statedAreaM2,
      bedrooms,
      suites,
      bathrooms,
      hasBalcony,
      hasKitchenOrService,
      parkingSpots,
      dimensionsFound,
      rooms,
      reviewState: options?.ocrUsed ? "automatico" : "automatico",
      extractionMethod,
    });
  }

  return analyses;
};

export const mergeFloorPlansIntoDossier = (
  dossier: ProjectDossier,
  incoming: DossierFloorPlanAnalysis[],
): ProjectDossier => {
  if (!incoming.length) return dossier;
  const existing = dossier.floorPlans ?? [];
  const incomingIds = new Set(incoming.map((fp) => fp.id));
  const preserved = existing.filter((fp) => !incomingIds.has(fp.id));
  return {
    ...dossier,
    floorPlans: [...preserved, ...incoming],
    updatedAt: new Date().toISOString(),
  };
};
