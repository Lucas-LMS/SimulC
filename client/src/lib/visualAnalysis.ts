import type {
  DossierDocumentType,
  DossierSpatialCategory,
  DossierSpatialElement,
  NormalizedBBox,
} from "./models";

export interface RawImageBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface RawOcrWord {
  text: string;
  confidence?: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

interface GridComponent {
  category: DossierSpatialCategory;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixelCount: number;
}

const GRID_MAX_DIM = 160;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, Number(v.toFixed(4))));

const normalizeNorm = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();

export const classifyVisualPixel = (r: number, g: number, b: number, a = 255): DossierSpatialCategory | null => {
  if (a < 80) return null;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max - min;
  const avg = (r + g + b) / 3;

  // Ignora fundo branco/papel ou preto puro de borda
  if (avg >= 232 && sat < 24) return null;
  if (avg <= 22 && sat < 18) return null;

  // 1. Água / Piscina (azul/ciano nítido)
  if (b >= 105 && b - r >= 26 && b >= g - 8) {
    return "piscina";
  }

  // 2. Área verde / Vegetação (verde predominante)
  if (g >= 65 && g <= 235 && g - r >= 16 && g - b >= 14) {
    return "verde";
  }

  // 3. Volumetria / Edificações / Pavimentação (tons arquitetônicos neutros ou telhado terracota)
  if (sat <= 34 && avg >= 58 && avg <= 182) {
    return "torre";
  }

  if (r >= 135 && r - b >= 36 && g >= 65 && g <= 155 && r > g + 15) {
    return "torre";
  }

  return null;
};

/**
 * Segmenta regiões gráficas de um buffer RGBA (ex.: ImageData de <canvas>)
 * sem depender de texto ou OCR.
 */
export const analyzeImageVisualRegions = (
  buffer: RawImageBuffer,
  options: {
    page?: number;
    sourceName: string;
    docType?: DossierDocumentType;
  },
): DossierSpatialElement[] => {
  const { width, height, data } = buffer;
  if (width < 8 || height < 8 || data.length < width * height * 4) return [];

  const scale = Math.min(1, GRID_MAX_DIM / Math.max(width, height));
  const gw = Math.max(8, Math.round(width * scale));
  const gh = Math.max(8, Math.round(height * scale));
  const totalGridPixels = gw * gh;

  const grid = new Array<DossierSpatialCategory | null>(totalGridPixels).fill(null);
  for (let gy = 0; gy < gh; gy += 1) {
    const sy = Math.min(height - 1, Math.floor((gy / gh) * height));
    for (let gx = 0; gx < gw; gx += 1) {
      const sx = Math.min(width - 1, Math.floor((gx / gw) * width));
      const idx = (sy * width + sx) * 4;
      grid[gy * gw + gx] = classifyVisualPixel(data[idx], data[idx + 1], data[idx + 2], data[idx + 3]);
    }
  }

  const visited = new Uint8Array(totalGridPixels);
  const components: GridComponent[] = [];
  const queue = new Int32Array(totalGridPixels);

  for (let i = 0; i < totalGridPixels; i += 1) {
    const cat = grid[i];
    if (!cat || visited[i]) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;

    let minX = gw;
    let minY = gh;
    let maxX = 0;
    let maxY = 0;
    let pixelCount = 0;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % gw;
      const cy = Math.floor(cur / gw);
      pixelCount += 1;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx + 1 < gw ? cur + 1 : -1,
        cy > 0 ? cur - gw : -1,
        cy + 1 < gh ? cur + gw : -1,
      ];
      for (const n of neighbors) {
        if (n >= 0 && !visited[n] && grid[n] === cat) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    components.push({ category: cat, minX, minY, maxX, maxY, pixelCount });
  }

  const page = options.page ?? 1;
  const docType = options.docType ?? "masterplan";
  const results: DossierSpatialElement[] = [];
  let seq = 1;

  for (const comp of components) {
    const bw = (comp.maxX - comp.minX + 1) / gw;
    const bh = (comp.maxY - comp.minY + 1) / gh;
    const areaRatio = comp.pixelCount / totalGridPixels;
    const bboxArea = bw * bh;
    const fillRatio = bboxArea > 0 ? areaRatio / bboxArea : 0;
    const aspect = bh > 0 ? bw / bh : 1;

    // Filtrar ruído mínimo ou fundo cobrindo quase a página toda
    if (areaRatio < 0.0012 || areaRatio > 0.48) continue;
    if (bw < 0.02 && bh < 0.02) continue;

    let category = comp.category;
    let label = "";
    let confidence: DossierSpatialElement["confidence"] = "baixa";

    if (category === "piscina") {
      if (areaRatio > 0.16 || aspect > 6 || aspect < 0.16) continue;
      label = "Possível lâmina d'água / piscina (detecção visual)";
      confidence = fillRatio >= 0.45 ? "media" : "baixa";
    } else if (category === "verde") {
      if (areaRatio < 0.0025) continue;
      label = "Área verde / paisagismo detectado visualmente";
      confidence = areaRatio >= 0.01 ? "media" : "baixa";
    } else if (category === "torre") {
      // Corredores longos e finos de baixa saturação sugerem via/estacionamento em vez de torre
      if ((aspect >= 2.8 || aspect <= 0.36) && fillRatio < 0.68) {
        category = "estacionamento";
        label = "Possível via interna / faixa de circulação (hipótese)";
        confidence = "baixa";
      } else if (fillRatio >= 0.42 && areaRatio >= 0.0035 && areaRatio <= 0.22) {
        label = "Possível bloco / volumetria edificada (hipótese)";
        confidence = fillRatio >= 0.58 ? "media" : "baixa";
      } else {
        continue;
      }
    }

    const bbox: NormalizedBBox = {
      x: clamp01(comp.minX / gw),
      y: clamp01(comp.minY / gh),
      w: clamp01(bw),
      h: clamp01(bh),
    };

    results.push({
      id: `vis-${page}-${seq++}`,
      category,
      label,
      bbox,
      page,
      sourceName: options.sourceName,
      docType,
      extractionMethod: "visual_segmentation",
      confidence,
      reviewState: "hipotese",
    });
  }

  return results
    .sort((a, b) => (b.bbox ? b.bbox.w * b.bbox.h : 0) - (a.bbox ? a.bbox.w * a.bbox.h : 0))
    .slice(0, 28);
};

export const classifyOcrSpatialTerm = (text: string): DossierSpatialCategory | null => {
  const norm = normalizeNorm(text);
  if (norm.length < 2) return null;
  if (/\b(?:torre|bloco|edificio|ed\.|residencial)\b/.test(norm)) return "torre";
  if (/\b(?:piscina|deck|solarium|prainha)\b/.test(norm)) return "piscina";
  if (/\b(?:bosque|jardim|paisagismo|area verde|praca|pomar|horta)\b/.test(norm)) return "verde";
  if (/\b(?:quadra|playground|churrasqueira|salao|academia|fitness|pet|coworking|brinquedoteca|lazer|gourmet)\b/.test(norm)) {
    return "lazer";
  }
  if (/\b(?:portaria|acesso|entrada|guarita|pedestres|veiculos)\b/.test(norm)) return "acesso";
  if (/\b(?:estacionamento|vaga|garagem|bicicletario|carga)\b/.test(norm)) return "estacionamento";
  if (/\b(?:loja|comercio|mall|fachada ativa)\b/.test(norm)) return "comercio";
  return null;
};

export const extractOcrSpatialElements = (
  words: RawOcrWord[],
  imageWidth: number,
  imageHeight: number,
  options: {
    page: number;
    sourceName: string;
    docType: DossierDocumentType;
  },
): DossierSpatialElement[] => {
  if (!words.length || imageWidth <= 0 || imageHeight <= 0) return [];

  const elements: DossierSpatialElement[] = [];
  let seq = 1;

  for (const w of words) {
    const clean = w.text.replace(/\s+/g, " ").trim();
    if (clean.length < 2) continue;
    if (typeof w.confidence === "number" && w.confidence < 38) continue;

    const category = classifyOcrSpatialTerm(clean);
    if (!category) continue;

    const bw = Math.max(1, w.bbox.x1 - w.bbox.x0) / imageWidth;
    const bh = Math.max(1, w.bbox.y1 - w.bbox.y0) / imageHeight;

    elements.push({
      id: `ocr-${options.page}-${seq++}`,
      category,
      label: clean,
      bbox: {
        x: clamp01(w.bbox.x0 / imageWidth),
        y: clamp01(w.bbox.y0 / imageHeight),
        w: clamp01(bw),
        h: clamp01(bh),
      },
      page: options.page,
      sourceName: options.sourceName,
      docType: options.docType,
      extractionMethod: "ocr_tesseract",
      confidence: typeof w.confidence === "number" && w.confidence >= 72 ? "alta" : "media",
      reviewState: "automatico",
      linkedText: clean,
    });
  }

  return elements;
};

const bboxDistance = (a: NormalizedBBox, b: NormalizedBBox): number => {
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;
  const dx = Math.max(0, a.x - bx2, b.x - ax2);
  const dy = Math.max(0, a.y - by2, b.y - ay2);
  return Math.hypot(dx, dy);
};

const isCompatibleCategory = (visualCat: DossierSpatialCategory, ocrCat: DossierSpatialCategory): boolean => {
  if (visualCat === ocrCat) return true;
  if (visualCat === "verde" && ocrCat === "lazer") return true;
  if (visualCat === "torre" && ocrCat === "comercio") return true;
  return false;
};

/**
 * Associa elementos de OCR com regiões visuais próximas apenas quando há proximidade espacial
 * e compatibilidade semântica (evita rotular uma piscina como torre só por estar perto).
 */
export const associateOcrWithVisualRegions = (
  visualRegions: DossierSpatialElement[],
  ocrElements: DossierSpatialElement[],
): DossierSpatialElement[] => {
  const usedOcrIds = new Set<string>();
  const enrichedVisuals = visualRegions.map((vis) => {
    if (!vis.bbox) return vis;
    let bestOcr: DossierSpatialElement | null = null;
    let bestDist = 0.07;

    for (const ocr of ocrElements) {
      if (!ocr.bbox || ocr.page !== vis.page) continue;
      if (!isCompatibleCategory(vis.category, ocr.category)) continue;
      const dist = bboxDistance(vis.bbox, ocr.bbox);
      if (dist <= bestDist) {
        bestDist = dist;
        bestOcr = ocr;
      }
    }

    if (!bestOcr) return vis;
    usedOcrIds.add(bestOcr.id);
    return {
      ...vis,
      label: `${bestOcr.label} (região visual + OCR)`,
      linkedText: bestOcr.label,
      confidence: bestOcr.confidence === "alta" ? ("alta" as const) : ("media" as const),
      reviewState: "automatico" as const,
    };
  });

  const remainingOcr = ocrElements.filter((o) => !usedOcrIds.has(o.id));
  return [...enrichedVisuals, ...remainingOcr].slice(0, 42);
};
