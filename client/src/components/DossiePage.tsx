import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileSearch,
  FileText,
  Globe,
  Layers,
  Map as MapIcon,
  MapPin,
  Printer,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import type {
  DossierExternalRef,
  DossierFieldTrace,
  DossierProcessedDocMeta,
  DossierSourceKind,
  ProjectDossier,
  WorkspaceData,
} from "../lib/models";
import type { Dispatch, SetStateAction } from "react";
import type { AppToast, PageKey } from "../pages/Home";
import { groupCatalogByProject, unitBasePrice } from "../lib/catalogGroups";
import { materialsForProject, normalizeCatalogKey } from "../lib/materials";
import { getLocalMaterialBlob, getMasterplanPreview, saveMasterplanPreview } from "../lib/fileStore";
import {
  applyDossierToPortfolioUnits,
  createEmptyDossier,
  enrichDossierWithPublicOsm,
  extractDossierFactsFromPages,
  extractPdfPagesText,
  findRelatedDocuments,
  mergeDossierExtraction,
  mergeMasterplanIntoDossier,
} from "../lib/dossier";
import {
  analyzeDossierGaps,
  classifyDossierDocumentType,
  computeBlobHash,
  crossReferenceDossierSources,
  extractMasterplanMultimodal,
} from "../lib/masterplan";
import { mergeFloorPlansIntoDossier, parseFloorPlanFromPages } from "../lib/floorplan";
import {
  buildDossierWhatsappSummary,
  copyDossierCardPng,
  downloadDossierCardPng,
} from "../lib/dossierCard";
import { evaluateUnitGovernance, type UnitGovernanceReport } from "../lib/catalogGovernance";
import { formatBRL } from "../lib/money";
import MasterplanViewer from "./MasterplanViewer";
import "../styles/dossier.css";

interface Props {
  workspace: WorkspaceData;
  setWorkspace: Dispatch<SetStateAction<WorkspaceData>>;
  initialProjectName?: string;
  onSimulateUnit?: (propertyId: string) => void;
  onNavigate?: (page: PageKey) => void;
  onNotify?: (toast: AppToast) => void;
}

const SOURCE_KIND_LABELS: Record<DossierSourceKind, string> = {
  book_pdf: "Confirmado no Book",
  commercial_table: "Tabela Comercial",
  catalog: "Catálogo Local",
  web_reference: "Fonte Pública / Web",
  manual_estimate: "Ajuste / Estimativa",
  pending: "Pendente",
};

const SOURCE_KIND_TONE: Record<DossierSourceKind, "ok" | "warning" | "neutral"> = {
  book_pdf: "ok",
  commercial_table: "ok",
  catalog: "neutral",
  web_reference: "neutral",
  manual_estimate: "warning",
  pending: "warning",
};

const sanitizeHttpUrl = (raw: string): string | null => {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
};

const TECHNICAL_FIELDS: Array<{
  key: keyof Pick<
    ProjectDossier,
    | "address"
    | "neighborhood"
    | "region"
    | "totalUnits"
    | "blocksAndFloors"
    | "elevators"
    | "commercialStores"
    | "landArea"
    | "deliveryForecast"
  >;
  label: string;
  placeholder: string;
}> = [
  { key: "address", label: "Endereço completo", placeholder: "Ex.: Av. Brasil, 10.500 — CEP 21000-000" },
  { key: "neighborhood", label: "Bairro", placeholder: "Ex.: Porto Maravilha" },
  { key: "region", label: "Região", placeholder: "Ex.: Zona Norte" },
  { key: "deliveryForecast", label: "Previsão de entrega", placeholder: "Ex.: Dezembro/2028" },
  { key: "totalUnits", label: "Total de unidades", placeholder: "Ex.: 480 unidades" },
  { key: "blocksAndFloors", label: "Blocos e pavimentos", placeholder: "Ex.: 2 torres · Térreo + 18 pavimentos" },
  { key: "elevators", label: "Elevadores", placeholder: "Ex.: 3 elevadores por torre" },
  { key: "commercialStores", label: "Lojas comerciais", placeholder: "Ex.: 6 lojas no térreo" },
  { key: "landArea", label: "Área do terreno", placeholder: "Ex.: 8.450 m²" },
];

export default function DossiePage({
  workspace,
  setWorkspace,
  initialProjectName,
  onSimulateUnit,
  onNavigate,
  onNotify,
}: Props) {
  const governanceById = useMemo(() => {
    const map = new Map<string, UnitGovernanceReport>();
    for (const unit of workspace.portfolio) {
      map.set(unit.id, evaluateUnitGovernance(unit));
    }
    return map;
  }, [workspace.portfolio]);

  const projectGroups = useMemo(
    () => groupCatalogByProject(workspace.portfolio, governanceById).sort((a, b) => a.project.localeCompare(b.project, "pt-BR")),
    [workspace.portfolio, governanceById],
  );

  const [projectSearch, setProjectSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string>(() => {
    if (initialProjectName) return normalizeCatalogKey(initialProjectName);
    return projectGroups[0] ? normalizeCatalogKey(projectGroups[0].project) : "";
  });
  const [activeTab, setActiveTab] = useState<"ficha" | "masterplan" | "auditoria">("ficha");
  const [processingBusy, setProcessingBusy] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [osmBusy, setOsmBusy] = useState(false);
  const [masterplanPreviewUrl, setMasterplanPreviewUrl] = useState<string | null>(null);
  const [extTitle, setExtTitle] = useState("");
  const [extUrl, setExtUrl] = useState("");
  const [extType, setExtType] = useState<DossierExternalRef["sourceType"]>("cury_oficial");
  const [extSummary, setExtSummary] = useState("");

  useEffect(() => {
    if (initialProjectName) {
      setSelectedKey(normalizeCatalogKey(initialProjectName));
    }
  }, [initialProjectName]);

  const filteredGroups = useMemo(() => {
    const q = projectSearch.trim().toLocaleLowerCase("pt-BR");
    if (!q) return projectGroups;
    return projectGroups.filter(
      (g) =>
        g.project.toLocaleLowerCase("pt-BR").includes(q) ||
        (g.neighborhood ?? "").toLocaleLowerCase("pt-BR").includes(q) ||
        g.region.toLocaleLowerCase("pt-BR").includes(q),
    );
  }, [projectGroups, projectSearch]);

  const selectedGroup = useMemo(
    () =>
      projectGroups.find((g) => normalizeCatalogKey(g.project) === selectedKey) ??
      projectGroups[0] ??
      null,
    [projectGroups, selectedKey],
  );

  const currentKey = selectedGroup ? normalizeCatalogKey(selectedGroup.project) : "";
  const projectUnits = useMemo(
    () =>
      selectedGroup
        ? workspace.portfolio.filter((u) => normalizeCatalogKey(u.project) === currentKey)
        : [],
    [workspace.portfolio, selectedGroup, currentKey],
  );

  const relatedMaterials = useMemo(
    () => (selectedGroup ? materialsForProject(workspace.materials ?? [], selectedGroup.project) : []),
    [workspace.materials, selectedGroup],
  );

  const relatedDocuments = useMemo(
    () => (selectedGroup ? findRelatedDocuments(selectedGroup.project, workspace.documents) : []),
    [workspace.documents, selectedGroup],
  );

  const savedDossier = currentKey ? workspace.dossiers?.[currentKey] : undefined;

  const dossier: ProjectDossier | null = useMemo(() => {
    if (!selectedGroup) return null;
    if (savedDossier) return savedDossier;
    return createEmptyDossier(selectedGroup.project, projectUnits);
  }, [selectedGroup, savedDossier, projectUnits]);

  useEffect(() => {
    let active = true;
    const key = dossier?.masterplan?.previewStorageKey;
    if (!key) {
      setMasterplanPreviewUrl(null);
      return;
    }
    void getMasterplanPreview(key)
      .then((url) => {
        if (active) setMasterplanPreviewUrl(url);
      })
      .catch(() => {
        if (active) setMasterplanPreviewUrl(null);
      });
    return () => {
      active = false;
    };
  }, [dossier?.masterplan?.previewStorageKey]);

  const crossRefItems = useMemo(() => (dossier ? crossReferenceDossierSources(dossier) : []), [dossier]);
  const gapItems = useMemo(
    () => (dossier ? analyzeDossierGaps(dossier, projectUnits, relatedMaterials, relatedDocuments) : []),
    [dossier, projectUnits, relatedMaterials, relatedDocuments],
  );

  const saveDossier = (next: ProjectDossier) => {
    setWorkspace((current) => ({
      ...current,
      dossiers: {
        ...(current.dossiers ?? {}),
        [next.projectKey]: next,
      },
    }));
  };

  const processProjectMaterials = async (
    targetProject: string,
    targetUnits: WorkspaceData["portfolio"],
    existing: ProjectDossier | undefined,
    forceReprocess = false,
    onlyMaterialId?: string,
  ): Promise<{ dossier: ProjectDossier; processedCount: number; skippedCount: number }> => {
    const pKey = normalizeCatalogKey(targetProject);
    const mats = materialsForProject(workspace.materials ?? [], targetProject);
    const docs = findRelatedDocuments(targetProject, workspace.documents);
    let working: ProjectDossier = existing ? { ...existing } : createEmptyDossier(targetProject, targetUnits);
    let processedCount = 0;
    let skippedCount = 0;

    for (const mat of mats) {
      if (onlyMaterialId && mat.id !== onlyMaterialId) continue;
      const isPdf = /pdf/i.test(mat.mimeType) || /\.pdf$/i.test(mat.name);
      const isImg = /^image\/(jpeg|png|webp)$/i.test(mat.mimeType) || /\.(jpg|jpeg|png|webp)$/i.test(mat.name);
      if (!isPdf && !isImg) continue;

      try {
        if (!mat.storagePath.startsWith("local:")) continue;
        const localId = mat.storagePath.slice("local:".length);
        const blob = await getLocalMaterialBlob(localId, mat.mimeType, mat.name);
        if (!blob) continue;
        const contentHash = await computeBlobHash(blob);
        const alreadySameHash =
          !forceReprocess &&
          (working.processedDocsMeta ?? []).some((m) => m.id === mat.id && m.contentHash === contentHash);
        if (alreadySameHash) {
          skippedCount += 1;
          continue;
        }

        const docType = classifyDossierDocumentType(mat.name, mat.category);
        if (docType === "masterplan" || docType === "implantacao") {
          const { analysis, previewDataUrl, extractedFacts } = await extractMasterplanMultimodal(
            blob,
            mat.name,
            mat.uploadedAt.slice(0, 10),
          );
          const previewKey = `masterplan:${pKey}`;
          if (previewDataUrl) {
            await saveMasterplanPreview(previewKey, previewDataUrl);
            analysis.previewStorageKey = previewKey;
            if (pKey === currentKey) setMasterplanPreviewUrl(previewDataUrl);
          }
          const docMeta: DossierProcessedDocMeta = {
            id: mat.id,
            name: mat.name,
            docType,
            contentHash,
            processedAt: new Date().toISOString(),
            documentDate: mat.uploadedAt.slice(0, 10),
            pageCount: analysis.pageCount,
            ocrUsed: analysis.ocrUsed,
            extractedItemCount:
              analysis.blocks.length + analysis.accessPoints.length + analysis.leisureZones.length,
          };
          working = mergeMasterplanIntoDossier(working, analysis, docMeta, extractedFacts);
          processedCount += 1;
        } else if (isPdf || (isImg && (docType === "planta_unidade" || docType === "planta_area_comum"))) {
          let pages: Array<{ page: number; text: string }> = [];
          let ocrUsed = false;
          if (isPdf) {
            pages = await extractPdfPagesText(blob, 24);
          } else {
            const { createWorker, PSM } = await import("tesseract.js");
            const worker = await createWorker("por");
            try {
              if (typeof worker.setParameters === "function" && PSM?.SPARSE_TEXT !== undefined) {
                await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
              }
              const ocrResult = await worker.recognize(blob);
              const text = ocrResult.data.text.trim();
              if (text) {
                pages = [{ page: 1, text }];
                ocrUsed = true;
              }
            } finally {
              await worker.terminate();
            }
          }
          if (!pages.length) continue;
          const sourceKind: DossierSourceKind = mat.category === "tabelas" ? "commercial_table" : "book_pdf";
          const extracted = extractDossierFactsFromPages(
            pages,
            mat.name,
            sourceKind,
            mat.uploadedAt.slice(0, 10),
          );
          working = mergeDossierExtraction(working, extracted, {
            materialId: mat.id,
            sourceName: mat.name,
            sourceKind,
            referenceDate: mat.uploadedAt.slice(0, 10),
          });
          let fpCount = 0;
          if (docType === "planta_unidade" || docType === "planta_area_comum") {
            const floorPlans = parseFloorPlanFromPages(pages, mat.name, {
              docType,
              sourceDate: mat.uploadedAt.slice(0, 10),
              ocrUsed,
            });
            fpCount = floorPlans.length;
            working = mergeFloorPlansIntoDossier(working, floorPlans);
          }
          const docMeta: DossierProcessedDocMeta = {
            id: mat.id,
            name: mat.name,
            docType,
            contentHash,
            processedAt: new Date().toISOString(),
            documentDate: mat.uploadedAt.slice(0, 10),
            pageCount: pages.length,
            ocrUsed,
            extractedItemCount:
              extracted.amenities.length + extracted.differentials.length + extracted.typologies.length + fpCount,
          };
          working = {
            ...working,
            processedDocsMeta: [
              ...(working.processedDocsMeta ?? []).filter((m) => m.id !== mat.id),
              docMeta,
            ],
          };
          processedCount += 1;
        }
      } catch (err) {
        console.warn("Falha ao ler material local para dossiê:", mat.name, err);
      }
    }

    for (const doc of docs) {
      if (onlyMaterialId || !doc.rawText.trim()) continue;
      const docHash = `doc-${doc.rawText.length}-${doc.tableDate || doc.importedAt}`;
      const alreadyDoc =
        !forceReprocess && (working.processedDocsMeta ?? []).some((m) => m.id === doc.id && m.contentHash === docHash);
      if (alreadyDoc) {
        skippedCount += 1;
        continue;
      }
      const extracted = extractDossierFactsFromPages(
        [{ page: 1, text: doc.rawText }],
        doc.name,
        "commercial_table",
        doc.tableDate || doc.importedAt.slice(0, 10),
      );
      working = mergeDossierExtraction(working, extracted, {
        documentId: doc.id,
        sourceName: doc.name,
        sourceKind: "commercial_table",
        referenceDate: doc.tableDate || doc.importedAt.slice(0, 10),
      });
      const docMeta: DossierProcessedDocMeta = {
        id: doc.id,
        name: doc.name,
        docType: classifyDossierDocumentType(doc.name, "tabelas", doc.rawText.slice(0, 300)),
        contentHash: docHash,
        processedAt: new Date().toISOString(),
        documentDate: doc.tableDate || doc.importedAt.slice(0, 10),
        pageCount: doc.pagesTotal ?? 1,
        ocrUsed: false,
        extractedItemCount: extracted.typologies.length,
      };
      working = {
        ...working,
        processedDocsMeta: [
          ...(working.processedDocsMeta ?? []).filter((m) => m.id !== doc.id),
          docMeta,
        ],
      };
      processedCount += 1;
    }

    working.updatedAt = new Date().toISOString();
    return { dossier: working, processedCount, skippedCount };
  };

  const processLocalMaterials = async (forceReprocess = false, onlyMaterialId?: string) => {
    if (!selectedGroup || !dossier) return;
    setProcessingBusy(true);
    try {
      const { dossier: nextDossier, processedCount, skippedCount } = await processProjectMaterials(
        selectedGroup.project,
        projectUnits,
        savedDossier,
        forceReprocess,
        onlyMaterialId,
      );
      saveDossier(nextDossier);
      onNotify?.({
        kind: processedCount > 0 ? "success" : "info",
        text:
          processedCount > 0
            ? `Dossiê atualizado a partir de ${processedCount} documento(s)${skippedCount > 0 ? ` (${skippedCount} já em cache por hash)` : ""}.`
            : skippedCount > 0
              ? `${skippedCount} documento(s) já processados sem alterações (hash idêntico).`
              : "Nenhum PDF, Masterplan ou texto OCR adicional encontrado; dossiê inicializado com o catálogo.",
      });
    } catch (error) {
      onNotify?.({
        kind: "error",
        text: error instanceof Error ? error.message : "Erro ao processar materiais do empreendimento.",
      });
    } finally {
      setProcessingBusy(false);
    }
  };

  const processPendingBatch = async () => {
    setBatchBusy(true);
    let updatedProjects = 0;
    try {
      const nextMap: Record<string, ProjectDossier> = { ...(workspace.dossiers ?? {}) };
      for (const group of projectGroups) {
        const key = normalizeCatalogKey(group.project);
        const mats = materialsForProject(workspace.materials ?? [], group.project);
        const docs = findRelatedDocuments(group.project, workspace.documents);
        if (mats.length === 0 && docs.length === 0) continue;
        const units = workspace.portfolio.filter((u) => normalizeCatalogKey(u.project) === key);
        const { dossier: nextDossier, processedCount } = await processProjectMaterials(
          group.project,
          units,
          nextMap[key],
          false,
        );
        if (processedCount > 0) {
          nextMap[key] = nextDossier;
          updatedProjects += 1;
        }
      }
      if (updatedProjects > 0) {
        setWorkspace((current) => ({ ...current, dossiers: nextMap }));
        onNotify?.({ kind: "success", text: `${updatedProjects} empreendimento(s) processado(s) em lote.` });
      } else {
        onNotify?.({ kind: "info", text: "Todos os empreendimentos com materiais já estão em dia." });
      }
    } finally {
      setBatchBusy(false);
    }
  };

  const handleEnrichOsm = async () => {
    if (!dossier) return;
    setOsmBusy(true);
    try {
      const result = await enrichDossierWithPublicOsm(dossier);
      saveDossier(result.dossier);
      onNotify?.({
        kind: "success",
        text:
          result.addedCount > 0
            ? `Entorno consultado: ${result.addedCount} ponto(s) e acesso(s) públicos adicionados com fonte registrada.`
            : "Consulta pública concluída sem novos pontos próximos adicionais.",
      });
    } catch (error) {
      onNotify?.({
        kind: "error",
        text: error instanceof Error ? error.message : "Não foi possível consultar o entorno online.",
      });
    } finally {
      setOsmBusy(false);
    }
  };

  const handleManualFieldSave = (
    fieldKey: (typeof TECHNICAL_FIELDS)[number]["key"],
    newValue: string,
    confirm: boolean,
  ) => {
    if (!dossier) return;
    const trimmed = newValue.trim();
    const cur = dossier[fieldKey];
    const nextField: DossierFieldTrace<string> = {
      ...cur,
      value: trimmed || null,
      sourceKind: trimmed ? (confirm ? "book_pdf" : "manual_estimate") : "pending",
      sourceName: trimmed ? (confirm ? cur.sourceName || "Confirmado pelo corretor" : "Ajuste manual") : "Pendente",
      confidence: confirm && trimmed ? "alta" : trimmed ? "media" : "baixa",
      status: trimmed ? (confirm ? "confirmed" : "extracted") : "pending",
      referenceDate: new Date().toISOString().slice(0, 10),
    };
    saveDossier({
      ...dossier,
      [fieldKey]: nextField,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleChooseAlternative = (
    fieldKey: (typeof TECHNICAL_FIELDS)[number]["key"],
    altIndex: number,
  ) => {
    if (!dossier) return;
    const cur = dossier[fieldKey];
    const alt = cur.alternatives?.[altIndex];
    if (!alt) return;
    const nextField: DossierFieldTrace<string> = {
      value: alt.value,
      sourceKind: alt.sourceKind,
      sourceName: alt.sourceName,
      sourceUrl: alt.sourceUrl,
      page: alt.page,
      referenceDate: alt.referenceDate,
      confidence: "alta",
      status: "confirmed",
      alternatives: cur.alternatives,
    };
    saveDossier({
      ...dossier,
      [fieldKey]: nextField,
      updatedAt: new Date().toISOString(),
    });
    onNotify?.({ kind: "success", text: `Versão confirmada no dossiê (${alt.sourceName}).` });
  };

  const handleApproveToCatalog = () => {
    if (!dossier) return;
    const confirmedCount = TECHNICAL_FIELDS.filter((f) => dossier[f.key].status === "confirmed").length;
    if (confirmedCount === 0) {
      onNotify?.({
        kind: "info",
        text: "Confirme ao menos bairro ou entrega na aba Auditoria antes de incorporar ao catálogo.",
      });
      return;
    }
    setWorkspace((current) => ({
      ...current,
      portfolio: applyDossierToPortfolioUnits(dossier, current.portfolio),
    }));
    onNotify?.({
      kind: "success",
      text: "Dados confirmados incorporados ao catálogo sem alterar preços vigentes.",
    });
  };

  const handleAddExternalRef = () => {
    if (!dossier || !extTitle.trim() || !extUrl.trim()) return;
    try {
      const parsed = new URL(extUrl.trim());
      if (parsed.protocol !== "https:") {
        onNotify?.({ kind: "error", text: "Informe uma URL segura começando com https://." });
        return;
      }
    } catch {
      onNotify?.({ kind: "error", text: "URL inválida." });
      return;
    }
    const ref: DossierExternalRef = {
      title: extTitle.trim(),
      url: extUrl.trim(),
      sourceType: extType,
      consultedAt: new Date().toISOString().slice(0, 10),
      summary: extSummary.trim() || "Referência externa registrada pelo corretor.",
    };
    saveDossier({
      ...dossier,
      externalReferences: [ref, ...dossier.externalReferences],
      updatedAt: new Date().toISOString(),
    });
    setExtTitle("");
    setExtUrl("");
    setExtSummary("");
    onNotify?.({ kind: "success", text: "Referência externa registrada com fonte e data." });
  };

  // Active starting price and governance summary
  const activeResidentialUnits = useMemo(
    () => projectUnits.filter((u) => u.active !== false && !/\bvaga\s+avulsa\b/i.test(u.typology)),
    [projectUnits],
  );
  const lowestPriceUnit = useMemo(() => {
    let best = activeResidentialUnits[0];
    let bestPrice = best ? unitBasePrice(best) : null;
    for (const u of activeResidentialUnits) {
      const p = unitBasePrice(u);
      if (p !== null && (bestPrice === null || p < bestPrice)) {
        best = u;
        bestPrice = p;
      }
    }
    return { unit: best, priceCents: bestPrice };
  }, [activeResidentialUnits]);

  const lowestUnitGov = useMemo(
    () => (lowestPriceUnit.unit ? evaluateUnitGovernance(lowestPriceUnit.unit) : null),
    [lowestPriceUnit],
  );

  const divergentCount = useMemo(() => {
    if (!dossier) return 0;
    return TECHNICAL_FIELDS.filter((f) => dossier[f.key].status === "divergent").length;
  }, [dossier]);

  const outdatedDocs = useMemo(() => {
    return relatedDocuments.filter((doc) => {
      if (!doc.validUntil) return false;
      return doc.validUntil < new Date().toISOString().slice(0, 10);
    });
  }, [relatedDocuments]);

  return (
    <div className="page-stack dossier-page">
      <div className="page-heading page-heading-row no-print">
        <div>
          <div className="eyebrow">INTELIGÊNCIA COMERCIAL · BOOKS, TABELAS & ENTORNO</div>
          <h1>
            Dossiê de <em>empreendimentos</em>
          </h1>
          <p>
            Transforme books em PDF, tabelas importadas e referências públicas em fichas técnicas rastreáveis, prontas
            para apresentar e compartilhar.
          </p>
        </div>
        <div className="form-actions">
          <button type="button" className="button button-quiet button-small" onClick={() => onNavigate?.("biblioteca")}>
            <FileText size={14} /> Biblioteca ({workspace.materials?.length ?? 0})
          </button>
          <button type="button" className="button button-quiet button-small" onClick={() => onNavigate?.("catalogo")}>
            <Building2 size={14} /> Catálogo
          </button>
        </div>
      </div>

      <div className="dossier-layout">
        <aside className="panel dossier-sidebar-panel no-print">
          <div className="section-heading">
            <div>
              <span className="eyebrow">PORTFÓLIO ({projectGroups.length})</span>
              <h2>Empreendimentos</h2>
            </div>
            <button
              type="button"
              className="button button-quiet button-small"
              disabled={batchBusy}
              onClick={() => void processPendingBatch()}
              title="Processar empreendimentos com materiais ainda não extraídos"
            >
              <RefreshCw size={12} className={batchBusy ? "spin" : ""} /> {batchBusy ? "Lote…" : "Lote"}
            </button>
          </div>
          <div className="search-field">
            <FileSearch size={15} />
            <input
              value={projectSearch}
              onChange={(e) => setProjectSearch(e.target.value)}
              placeholder="Buscar empreendimento ou região…"
              aria-label="Buscar empreendimento para dossiê"
            />
          </div>
          <div className="dossier-project-list">
            {filteredGroups.map((group) => {
              const key = normalizeCatalogKey(group.project);
              const isSelected = key === currentKey;
              const hasSaved = Boolean(workspace.dossiers?.[key]);
              const matCount = materialsForProject(workspace.materials ?? [], group.project).length;
              return (
                <button
                  key={group.project}
                  type="button"
                  className={`dossier-project-btn ${isSelected ? "active" : ""}`}
                  onClick={() => setSelectedKey(key)}
                >
                  <strong>{group.project}</strong>
                  <small>
                    {group.neighborhood ? `${group.neighborhood} · ${group.region}` : group.region}
                  </small>
                  <div className="dossier-project-badges">
                    <span className={`governance-pill ${hasSaved ? "tone-ok" : "tone-neutral"}`}>
                      {hasSaved ? "Dossiê salvo" : "Catálogo base"}
                    </span>
                    {matCount > 0 && (
                      <span className="governance-pill tone-ok">{matCount} material(is)</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {dossier && selectedGroup && (
          <div className="dossier-main">
            <div className="panel dossier-action-bar no-print">
              <div className="dossier-tabs" role="tablist" aria-label="Modos do Dossiê">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "ficha"}
                  className={`dossier-tab-btn ${activeTab === "ficha" ? "active" : ""}`}
                  onClick={() => setActiveTab("ficha")}
                >
                  <Sparkles size={14} /> Ficha visual
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "masterplan"}
                  className={`dossier-tab-btn ${activeTab === "masterplan" ? "active" : ""}`}
                  onClick={() => setActiveTab("masterplan")}
                >
                  <MapIcon size={14} /> Masterplan & Cruzamento
                  {gapItems.length > 0 && (
                    <span className="governance-pill tone-neutral">{gapItems.length}</span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "auditoria"}
                  className={`dossier-tab-btn ${activeTab === "auditoria" ? "active" : ""}`}
                  onClick={() => setActiveTab("auditoria")}
                >
                  <ShieldCheck size={14} /> Auditoria & Fontes
                  {divergentCount > 0 && (
                    <span className="governance-pill tone-warning">{divergentCount} div.</span>
                  )}
                </button>
              </div>

              <div className="dossier-action-group">
                <button
                  type="button"
                  className="button button-primary button-small"
                  disabled={processingBusy}
                  onClick={() => void processLocalMaterials()}
                >
                  <RefreshCw size={14} className={processingBusy ? "spin" : ""} />
                  {processingBusy
                    ? "Processando PDFs…"
                    : `Processar materiais (${relatedMaterials.length + relatedDocuments.length})`}
                </button>
                <button
                  type="button"
                  className="button button-quiet button-small"
                  disabled={osmBusy}
                  onClick={() => void handleEnrichOsm()}
                  title="Consulta pública OpenStreetMap (requer internet; não altera preços)"
                >
                  <Globe size={14} /> {osmBusy ? "Consultando…" : "Entorno (Online)"}
                </button>
                <button
                  type="button"
                  className="button button-quiet button-small"
                  onClick={() => void downloadDossierCardPng(dossier, projectUnits, workspace.brokerProfile)}
                >
                  <Download size={14} /> Card PNG
                </button>
                <button
                  type="button"
                  className="button button-quiet button-small"
                  onClick={async () => {
                    try {
                      await copyDossierCardPng(dossier, projectUnits, workspace.brokerProfile);
                      onNotify?.({ kind: "success", text: "Card PNG copiado para a área de transferência!" });
                    } catch {
                      onNotify?.({ kind: "info", text: "Use o botão Card PNG para baixar a imagem." });
                    }
                  }}
                >
                  <Copy size={14} /> Copiar PNG
                </button>
                <button
                  type="button"
                  className="button button-quiet button-small"
                  onClick={() => window.print()}
                >
                  <Printer size={14} /> PDF / Imprimir
                </button>
                <button
                  type="button"
                  className="button button-quiet button-small"
                  onClick={async () => {
                    const txt = buildDossierWhatsappSummary(dossier, projectUnits, workspace.brokerProfile);
                    try {
                      await navigator.clipboard.writeText(txt);
                      onNotify?.({ kind: "success", text: "Resumo do dossiê copiado para WhatsApp!" });
                    } catch {
                      onNotify?.({ kind: "error", text: "Não foi possível copiar para a área de transferência." });
                    }
                  }}
                >
                  <Copy size={14} /> WhatsApp
                </button>
                {lowestPriceUnit.unit && onSimulateUnit && (
                  <button
                    type="button"
                    className="button button-editorial-gold button-small"
                    onClick={() => onSimulateUnit(lowestPriceUnit.unit!.id)}
                  >
                    <Calculator size={14} /> Simular unidade
                  </button>
                )}
              </div>
            </div>

            {(divergentCount > 0 || outdatedDocs.length > 0) && (
              <div className="reference-alert no-print">
                <AlertTriangle size={17} />
                <div>
                  <strong>Atenção de governança documental</strong>
                  <p>
                    {divergentCount > 0
                      ? `${divergentCount} campo(s) possuem valores divergentes entre fontes — revise na aba "Auditoria & Fontes". `
                      : ""}
                    {outdatedDocs.length > 0
                      ? `${outdatedDocs.length} tabela(s) importada(s) relacionada(s) estão com validade vencida.`
                      : ""}
                  </p>
                </div>
              </div>
            )}

            {activeTab === "ficha" && (
              <article className="panel dossier-sheet">
                <header className="dossier-hero">
                  <div>
                    <div className="eyebrow">DOSSIÊ DO EMPREENDIMENTO · {dossier.region.value || selectedGroup.region}</div>
                    <h2>{dossier.projectName}</h2>
                    <p className="dossier-hero-sub">
                      <MapPin size={14} />
                      <span>
                        {(() => {
                          const nb = dossier.neighborhood.value || selectedGroup.neighborhood || "";
                          if (dossier.address.value) {
                            return nb ? `${dossier.address.value} · ${nb}` : dossier.address.value;
                          }
                          return `${nb || selectedGroup.region} (endereço detalhado pendente do book)`;
                        })()}
                      </span>
                    </p>
                  </div>
                  <div className="dossier-hero-price">
                    <small>A PARTIR DE (TABELA ATIVA)</small>
                    <strong>
                      {lowestPriceUnit.priceCents !== null ? formatBRL(lowestPriceUnit.priceCents) : "Consultar tabela"}
                    </strong>
                    <span>
                      {lowestUnitGov ? lowestUnitGov.validityLabel : "Confirme disponibilidade no espelho"}
                    </span>
                  </div>
                </header>

                <div className="dossier-sheet-body">
                  <section>
                    <h3 className="dossier-section-title">
                      <Layers size={16} /> Ficha técnica
                    </h3>
                    <div className="dossier-specs-grid">
                      {TECHNICAL_FIELDS.map((field) => {
                        const item = dossier[field.key];
                        return (
                          <div key={field.key} className="dossier-spec-card">
                            <small>{field.label}</small>
                            <strong>{item.value || "Pendente de confirmação"}</strong>
                            <div className="dossier-spec-meta">
                              <span className={`governance-pill tone-${SOURCE_KIND_TONE[item.sourceKind]}`}>
                                {SOURCE_KIND_LABELS[item.sourceKind]}
                              </span>
                              {item.page ? <span>pág. {item.page}</span> : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  <section>
                    <h3 className="dossier-section-title">
                      <Building2 size={16} /> Tipologias, metragens e referências ({dossier.typologies.length})
                    </h3>
                    {dossier.typologies.length > 0 ? (
                      <div className="dossier-typology-grid">
                        {dossier.typologies.map((typ, idx) => (
                          <div key={`${typ.label}-${idx}`} className="dossier-typology-card">
                            <strong>{typ.label}</strong>
                            <span>
                              {[typ.areaM2, typ.bedrooms, typ.parking].filter(Boolean).join(" · ") || "Detalhes no book"}
                            </span>
                            {typ.priceFromCents !== null && typ.priceFromCents !== undefined && (
                              <em>Ref. {formatBRL(typ.priceFromCents)}</em>
                            )}
                            <small style={{ fontSize: 10.5, color: "var(--sc-text-muted)" }}>
                              Fonte: {typ.sourceName}
                              {typ.page ? ` (pág. ${typ.page})` : ""}
                            </small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="small-note">Nenhuma tipologia registrada ainda. Processe o book ou confira o catálogo.</p>
                    )}
                  </section>

                  <section className="dossier-two-cols">
                    <div>
                      <h3 className="dossier-section-title">
                        <Sparkles size={16} /> Lazer e infraestrutura ({dossier.amenities.length})
                      </h3>
                      {dossier.amenities.length > 0 ? (
                        <div className="dossier-chips-wrap">
                          {dossier.amenities.map((a, idx) => (
                            <span key={`${a.label}-${idx}`} className="dossier-feature-chip" title={`${a.sourceName}${a.page ? ` · pág. ${a.page}` : ""}`}>
                              <Check size={12} /> {a.label}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="small-note">Processe o book PDF na barra acima para extrair os itens de lazer.</p>
                      )}
                    </div>

                    <div>
                      <h3 className="dossier-section-title">
                        <ShieldCheck size={16} /> Diferenciais comerciais ({dossier.differentials.length})
                      </h3>
                      {dossier.differentials.length > 0 ? (
                        <div className="dossier-chips-wrap">
                          {dossier.differentials.map((d, idx) => (
                            <span key={`${d.label}-${idx}`} className="dossier-feature-chip" title={`${d.sourceName}${d.page ? ` · pág. ${d.page}` : ""}`}>
                              <CheckCircle2 size={12} /> {d.label}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="small-note">Processe o book PDF para identificar diferenciais das unidades.</p>
                      )}
                    </div>
                  </section>

                  <section className="dossier-two-cols">
                    <div>
                      <h3 className="dossier-section-title">
                        <MapPin size={16} /> Pontos de interesse próximos ({dossier.pointsOfInterest.length})
                      </h3>
                      {dossier.pointsOfInterest.length > 0 ? (
                        <div className="dossier-poi-list">
                          {dossier.pointsOfInterest.map((poi, idx) => (
                            <div key={`${poi.name}-${idx}`} className="dossier-poi-item">
                              <strong>{poi.name}</strong>
                              <small>
                                {poi.category.toUpperCase()} · {poi.sourceName} ({poi.consultedAt})
                              </small>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="small-note">
                          Clique em <strong>Entorno (Online)</strong> para consultar estações, mercados e parques próximos via OpenStreetMap.
                        </p>
                      )}
                    </div>

                    <div>
                      <h3 className="dossier-section-title">
                        <Compass size={16} /> Principais acessos e referências ({dossier.accessRoutes.length + dossier.externalReferences.length})
                      </h3>
                      <div className="dossier-poi-list">
                        {dossier.accessRoutes.map((acc, idx) => (
                          <div key={`${acc.name}-${idx}`} className="dossier-poi-item">
                            <strong>{acc.name}</strong>
                            <small>
                              {acc.sourceName} ({acc.consultedAt})
                            </small>
                          </div>
                        ))}
                        {dossier.externalReferences.map((ext, idx) => {
                          const safeUrl = sanitizeHttpUrl(ext.url);
                          const label = `${ext.sourceType === "cury_oficial" ? "Cury Oficial" : "Fonte Externa"} · ${ext.consultedAt}`;
                          return (
                            <div key={`${ext.url}-${idx}`} className="dossier-poi-item">
                              <strong>{ext.title}</strong>
                              <small>{ext.summary}</small>
                              {safeUrl ? (
                                <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="text-button" style={{ fontSize: 11.5 }}>
                                  <ExternalLink size={12} /> {label}
                                </a>
                              ) : (
                                <span className="small-note" style={{ fontSize: 11.5 }}>
                                  {label}
                                </span>
                              )}
                            </div>
                          );
                        })}
                        {dossier.accessRoutes.length === 0 && dossier.externalReferences.length === 0 && (
                          <p className="small-note">Sem acessos ou links externos registrados ainda.</p>
                        )}
                      </div>
                    </div>
                  </section>

                  {dossier.masterplan && (
                    <section className="panel" style={{ padding: 16 }}>
                      <div className="section-heading" style={{ marginBottom: 10 }}>
                        <div>
                          <span className="eyebrow">IMPLANTAÇÃO / MASTERPLAN</span>
                          <h3 className="dossier-section-title" style={{ margin: "4px 0 0" }}>
                            <MapIcon size={16} /> {dossier.masterplan.sourceName}
                          </h3>
                        </div>
                        <button
                          type="button"
                          className="button button-quiet button-small no-print"
                          onClick={() => setActiveTab("masterplan")}
                        >
                          Ampliar Masterplan
                        </button>
                      </div>
                      {masterplanPreviewUrl && (
                        <img
                          src={masterplanPreviewUrl}
                          alt={`Masterplan de ${dossier.projectName}`}
                          style={{ width: "100%", maxHeight: 320, objectFit: "contain", borderRadius: 10, border: "1px solid var(--sc-border)", marginBottom: 10 }}
                        />
                      )}
                      <div className="dossier-chips-wrap">
                        {dossier.masterplan.blocks.length > 0 && (
                          <span className="dossier-feature-chip">
                            {dossier.masterplan.blocks.length} bloco(s): {dossier.masterplan.blocks.map((b) => b.name).slice(0, 4).join(", ")}
                          </span>
                        )}
                        {dossier.masterplan.accessPoints.length > 0 && (
                          <span className="dossier-feature-chip">
                            Acessos: {dossier.masterplan.accessPoints.map((a) => a.label).slice(0, 3).join(", ")}
                          </span>
                        )}
                        {dossier.masterplan.sectorsOrPhases.length > 0 && (
                          <span className="dossier-feature-chip">
                            Fases: {dossier.masterplan.sectorsOrPhases.map((s) => s.label).join(", ")}
                          </span>
                        )}
                      </div>
                    </section>
                  )}

                  <div className="dashboard-disclaimer">
                    <span>
                      Material orientativo gerado a partir de {relatedMaterials.length} arquivo(s) da Biblioteca e{" "}
                      {relatedDocuments.length} tabela(s) importada(s). Preços, disponibilidade e condições comerciais devem
                      ser conferidos exclusivamente no espelho vigente da Cury.
                    </span>
                  </div>
                </div>
              </article>
            )}

            {activeTab === "masterplan" && (
              <div className="dossier-main">
                <MasterplanViewer
                  masterplan={dossier.masterplan}
                  previewUrl={masterplanPreviewUrl}
                  onAddManualNote={(note) => {
                    const currentMp = dossier.masterplan ?? {
                      sourceName: "Revisão manual",
                      pageCount: 1,
                      ocrUsed: false,
                      blocks: [],
                      accessPoints: [],
                      leisureZones: [],
                      parkingAndMobility: [],
                      commercialAreas: [],
                      sectorsOrPhases: [],
                      unidentifiedNotes: [],
                    };
                    saveDossier({
                      ...dossier,
                      masterplan: {
                        ...currentMp,
                        unidentifiedNotes: [...currentMp.unidentifiedNotes, note],
                      },
                      updatedAt: new Date().toISOString(),
                    });
                    onNotify?.({ kind: "success", text: "Observação adicionada à legenda da masterplan." });
                  }}
                  onRemoveManualNote={(index) => {
                    if (!dossier.masterplan) return;
                    saveDossier({
                      ...dossier,
                      masterplan: {
                        ...dossier.masterplan,
                        unidentifiedNotes: dossier.masterplan.unidentifiedNotes.filter((_, i) => i !== index),
                      },
                      updatedAt: new Date().toISOString(),
                    });
                  }}
                  onUpdateSpatialElement={(elementId, patch) => {
                    if (!dossier.masterplan?.spatialElements) return;
                    saveDossier({
                      ...dossier,
                      masterplan: {
                        ...dossier.masterplan,
                        spatialElements: dossier.masterplan.spatialElements.map((el) =>
                          el.id === elementId ? { ...el, ...patch } : el,
                        ),
                      },
                      updatedAt: new Date().toISOString(),
                    });
                  }}
                />

                {(dossier.floorPlans?.length ?? 0) > 0 && (
                  <section className="panel dossier-audit-panel">
                    <div className="section-heading">
                      <div>
                        <span className="eyebrow">LEITURA DE PLANTAS</span>
                        <h2>Plantas analisadas ({dossier.floorPlans!.length})</h2>
                      </div>
                    </div>
                    <div className="dossier-crossref-grid">
                      {dossier.floorPlans!.map((fp) => (
                        <div key={fp.id} className="dossier-crossref-row" style={{ alignItems: "flex-start" }}>
                          <div>
                            <strong style={{ fontSize: 13 }}>
                              {fp.typologyLabel || fp.sourceName} (pág. {fp.page})
                            </strong>
                            <small className="small-note" style={{ display: "block" }}>
                              {fp.sourceName} · {fp.ocrUsed ? "OCR" : "Texto PDF"}
                              {fp.statedAreaM2 ? ` · Área declarada: ${fp.statedAreaM2.toFixed(2).replace(".", ",")} m²` : ""}
                              {typeof fp.parkingSpots === "number" ? ` · ${fp.parkingSpots} vaga(s)` : ""}
                            </small>
                            {fp.rooms.length > 0 && (
                              <small className="small-note" style={{ display: "block", marginTop: 2 }}>
                                Cômodos: {fp.rooms.map((r) => r.name).join(", ")}
                              </small>
                            )}
                            {fp.dimensionsFound.length > 0 && (
                              <small className="small-note" style={{ display: "block", marginTop: 2 }}>
                                Cotas encontradas: {fp.dimensionsFound.join(" · ")}
                              </small>
                            )}
                          </div>
                          <span className="governance-pill tone-ok">
                            {fp.docType === "planta_area_comum" ? "Área comum" : "Planta unidade"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <section className="panel dossier-audit-panel">
                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">CRUZAMENTO DE FONTES</span>
                      <h2>Book × Masterplan × Catálogo ({crossRefItems.length})</h2>
                    </div>
                  </div>
                  {crossRefItems.length > 0 ? (
                    <div className="dossier-crossref-grid">
                      {crossRefItems.map((item, idx) => (
                        <div key={`${item.label}-${idx}`} className="dossier-crossref-row">
                          <div>
                            <strong style={{ fontSize: 13 }}>{item.label}</strong>
                            <small className="small-note" style={{ display: "block" }}>
                              {item.sources.join(" · ")}
                            </small>
                            {item.detail && (
                              <small className="small-note" style={{ display: "block", opacity: 0.85 }}>
                                {item.detail}
                              </small>
                            )}
                          </div>
                          <span
                            className={`governance-pill ${
                              item.status === "ambos"
                                ? "tone-ok"
                                : item.status === "divergencia"
                                  ? "tone-danger"
                                  : item.status === "apenas_masterplan" || item.status === "apenas_planta"
                                    ? "tone-warning"
                                    : "tone-neutral"
                            }`}
                          >
                            {item.status === "ambos"
                              ? "Confirmado em ambos"
                              : item.status === "divergencia"
                                ? "Divergência"
                                : item.status === "apenas_masterplan"
                                  ? "Apenas na Masterplan"
                                  : item.status === "apenas_planta"
                                    ? "Apenas na Planta"
                                    : "Apenas no Book"}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="small-note">
                      Processe o Book e/ou a Masterplan para visualizar o cruzamento automático entre os documentos.
                    </p>
                  )}
                </section>

                <section className="panel dossier-audit-panel">
                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">ANÁLISE DE LACUNAS DOCUMENTAIS</span>
                      <h2>Pendências e próximas ações ({gapItems.length})</h2>
                    </div>
                  </div>
                  {gapItems.length > 0 ? (
                    <div className="dossier-crossref-grid">
                      {gapItems.map((gap) => (
                        <div
                          key={gap.fieldKey}
                          className={`dossier-gap-card ${gap.reason === "divergencia" || gap.reason === "desatualizado" ? "is-warning" : ""}`}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                            <strong style={{ fontSize: 13 }}>{gap.label}</strong>
                            <span className="governance-pill tone-neutral">
                              {gap.reason === "ausencia_documental"
                                ? "Ausência documental"
                                : gap.reason === "falha_extracao"
                                  ? "Não reconhecido na extração"
                                  : gap.reason === "divergencia"
                                    ? "Divergência entre fontes"
                                    : "Tabela desatualizada"}
                            </span>
                          </div>
                          <small className="small-note">
                            Analisados: {gap.analyzedDocs.length ? gap.analyzedDocs.join(", ") : "apenas catálogo"} · Sugestão: {gap.suggestedSource}
                          </small>
                          <small style={{ fontSize: 12, color: "var(--sc-text)" }}>
                            <strong>Ação:</strong> {gap.recommendedAction}
                          </small>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="small-note">Nenhuma lacuna crítica detectada nos documentos analisados.</p>
                  )}
                </section>
              </div>
            )}

            {activeTab === "auditoria" && (
              <section className="panel dossier-audit-panel no-print">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">RASTREABILIDADE & APROVAÇÃO</span>
                    <h2>Revisar dados extraídos e incorporar ao catálogo</h2>
                  </div>
                  <button type="button" className="button button-primary button-small" onClick={handleApproveToCatalog}>
                    <Check size={14} /> Aprovar e atualizar catálogo
                  </button>
                </div>

                {TECHNICAL_FIELDS.map((field) => {
                  const trace = dossier[field.key];
                  return (
                    <div key={field.key} className={`dossier-audit-row ${trace.status === "divergent" ? "is-divergent" : ""}`}>
                      <div>
                        <strong style={{ fontSize: 13 }}>{field.label}</strong>
                        <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: 4 }}>
                          <span className={`governance-pill tone-${SOURCE_KIND_TONE[trace.sourceKind]}`}>
                            {SOURCE_KIND_LABELS[trace.sourceKind]}
                          </span>
                          {trace.status === "confirmed" && (
                            <span className="governance-pill tone-ok">Confirmado</span>
                          )}
                          {trace.status === "divergent" && (
                            <span className="governance-pill tone-warning">Divergente</span>
                          )}
                        </div>
                        <small className="small-note" style={{ display: "block", marginTop: 4 }}>
                          {trace.sourceName}
                          {trace.page ? ` · pág. ${trace.page}` : ""}
                          {trace.referenceDate ? ` · ${trace.referenceDate}` : ""}
                        </small>
                      </div>

                      <div>
                        <input
                          aria-label={field.label}
                          value={trace.value ?? ""}
                          placeholder={field.placeholder}
                          onChange={(e) => handleManualFieldSave(field.key, e.target.value, false)}
                          style={{ width: "100%", minHeight: 38, padding: "0 10px", borderRadius: 8, border: "1px solid var(--sc-border)", background: "var(--sc-surface)", color: "var(--sc-text)" }}
                        />
                        {trace.alternatives && trace.alternatives.length > 0 && (
                          <div className="dossier-alt-list">
                            {trace.alternatives.map((alt, idx) => (
                              <button
                                key={`${alt.value}-${idx}`}
                                type="button"
                                className="preset-chip"
                                onClick={() => handleChooseAlternative(field.key, idx)}
                              >
                                Usar "{alt.value}" ({alt.sourceName})
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        className="button button-quiet button-small"
                        disabled={!trace.value}
                        onClick={() => handleManualFieldSave(field.key, trace.value ?? "", true)}
                      >
                        <Check size={14} /> Confirmar
                      </button>
                    </div>
                  );
                })}

                {(dossier.processedDocsMeta?.length ?? 0) > 0 && (
                  <div className="panel" style={{ padding: 14 }}>
                    <h3 className="dossier-section-title">
                      <FileText size={15} /> Documentos processados ({dossier.processedDocsMeta!.length})
                    </h3>
                    <div className="dossier-crossref-grid">
                      {dossier.processedDocsMeta!.map((meta) => (
                        <div key={meta.id} className="dossier-crossref-row">
                          <div>
                            <strong style={{ fontSize: 13 }}>{meta.name}</strong>
                            <small className="small-note" style={{ display: "block" }}>
                              Tipo: {meta.docType} · {meta.pageCount} pág(s) · {meta.extractedItemCount} item(ns) · {meta.ocrUsed ? "OCR visual usado" : "Texto PDF"} · Hash {meta.contentHash.slice(0, 8)}
                            </small>
                          </div>
                          <button
                            type="button"
                            className="button button-quiet button-small"
                            disabled={processingBusy}
                            onClick={() => void processLocalMaterials(true, meta.id)}
                          >
                            <RefreshCw size={12} /> Reprocessar
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="panel" style={{ padding: 14, marginTop: 6 }}>
                  <h3 className="dossier-section-title">
                    <Wrench size={15} /> Registrar fonte oficial / URL externa manualmente
                  </h3>
                  <div className="form-grid">
                    <label className="form-field">
                      <span>Título da fonte</span>
                      <input value={extTitle} onChange={(e) => setExtTitle(e.target.value)} placeholder="Ex.: Página oficial Cury — Metrô Estação" />
                    </label>
                    <label className="form-field">
                      <span>Tipo de fonte</span>
                      <select value={extType} onChange={(e) => setExtType(e.target.value as DossierExternalRef["sourceType"])}>
                        <option value="cury_oficial">Site Oficial Cury</option>
                        <option value="fonte_publica">Fonte Pública Confiável</option>
                        <option value="outra_comercial">Outra Fonte Comercial</option>
                      </select>
                    </label>
                    <label className="form-field span-2">
                      <span>URL (https://)</span>
                      <input value={extUrl} onChange={(e) => setExtUrl(e.target.value)} placeholder="https://www.cury.net/..." />
                    </label>
                    <label className="form-field span-2">
                      <span>Observação / resumo factual</span>
                      <input value={extSummary} onChange={(e) => setExtSummary(e.target.value)} placeholder="Ex.: Endereço confirmado e acessos pela Av. Brasil" />
                    </label>
                  </div>
                  <div style={{ marginTop: 10, display: "flex", justifyContent: "flex-end" }}>
                    <button type="button" className="button button-quiet button-small" onClick={handleAddExternalRef}>
                      Registrar referência
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
