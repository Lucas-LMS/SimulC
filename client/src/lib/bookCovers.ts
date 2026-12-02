import type { PrivateMaterialItem } from "./models";
import { normalizeCatalogKey } from "./catalogVersion";
import { getLocalMaterialBlob, saveProjectCover } from "./fileStore";

let pdfjsCoverReady: Promise<typeof import("pdfjs-dist")> | null = null;
const loadPdfJsForCover = async () => {
  if (!pdfjsCoverReady) {
    pdfjsCoverReady = Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]).then(([pdfjsLib, workerModule]) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      return pdfjsLib;
    });
  }
  return pdfjsCoverReady;
};

/** Renderiza a página 1 de um PDF (Book/Masterplan) como miniatura JPEG local no navegador. */
export const renderPdfCoverDataUrl = async (blob: Blob, targetWidth = 560): Promise<string | null> => {
  if (typeof document === "undefined") return null;
  const pdfjsLib = await loadPdfJsForCover();
  const data = await blob.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  try {
    const page = await pdf.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(1.8, Math.max(0.4, targetWidth / Math.max(1, baseViewport.width)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    await page.render({ canvasContext: context, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.78);
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
};

/**
 * Extrai e armazena localmente em IndexedDB as capas (página 1) dos Books/Masterplans vinculados
 * para cada empreendimento. Nenhum arquivo sai do navegador do corretor.
 */
export const extractCoversFromLocalMaterials = async (
  materials: PrivateMaterialItem[],
  existingCovers: Record<string, string>,
  onProgress?: (detail: string) => void,
): Promise<Record<string, string>> => {
  const bestByProject = new Map<string, PrivateMaterialItem>();
  // Prioriza Book; usa Masterplan como segunda opção se não houver Book para o empreendimento
  const priority = (cat: PrivateMaterialItem["category"]) =>
    cat === "books" ? 0 : cat === "masterplans" ? 1 : 99;

  for (const item of materials) {
    if (!item.storagePath.startsWith("local:") || item.projectKey === "Geral") continue;
    if (!item.name.toLowerCase().endsWith(".pdf")) continue;
    const p = priority(item.category);
    if (p > 1) continue;
    const key = normalizeCatalogKey(item.projectKey);
    if (existingCovers[key]) continue;
    const current = bestByProject.get(key);
    if (!current || p < priority(current.category)) {
      bestByProject.set(key, item);
    }
  }

  const created: Record<string, string> = {};
  const entries = [...bestByProject.entries()];
  for (let i = 0; i < entries.length; i += 1) {
    const [projectNormKey, item] = entries[i];
    onProgress?.(`Gerando capa local ${i + 1}/${entries.length}: ${item.projectKey}…`);
    try {
      const localId = item.storagePath.slice("local:".length);
      const blob = await getLocalMaterialBlob(localId, item.mimeType, item.name);
      if (!blob) continue;
      const dataUrl = await renderPdfCoverDataUrl(blob);
      if (dataUrl) {
        await saveProjectCover(projectNormKey, dataUrl);
        created[projectNormKey] = dataUrl;
      }
    } catch (error) {
      console.warn("Não foi possível gerar capa para", item.name, error);
    }
  }
  return created;
};
