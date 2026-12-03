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
  DossierSourceKind,
  ProjectDossier,
  WorkspaceData,
} from "../lib/models";
import type { Dispatch, SetStateAction } from "react";
import type { AppToast, PageKey } from "../pages/Home";
import { groupCatalogByProject, unitBasePrice } from "../lib/catalogGroups";
import { materialsForProject, normalizeCatalogKey } from "../lib/materials";
import { getLocalMaterialBlob } from "../lib/fileStore";
import {
  applyDossierToPortfolioUnits,
  createEmptyDossier,
  enrichDossierWithPublicOsm,
  extractDossierFactsFromPages,
  extractPdfPagesText,
  findRelatedDocuments,
  mergeDossierExtraction,
} from "../lib/dossier";
import {
  buildDossierWhatsappSummary,
  copyDossierCardPng,
  downloadDossierCardPng,
} from "../lib/dossierCard";
import { evaluateUnitGovernance, type UnitGovernanceReport } from "../lib/catalogGovernance";
import { formatBRL } from "../lib/money";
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
  const [activeTab, setActiveTab] = useState<"ficha" | "auditoria">("ficha");
  const [processingBusy, setProcessingBusy] = useState(false);
  const [osmBusy, setOsmBusy] = useState(false);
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

  const saveDossier = (next: ProjectDossier) => {
    setWorkspace((current) => ({
      ...current,
      dossiers: {
        ...(current.dossiers ?? {}),
        [next.projectKey]: next,
      },
    }));
  };

  const processLocalMaterials = async () => {
    if (!selectedGroup || !dossier) return;
    setProcessingBusy(true);
    try {
      let working: ProjectDossier = savedDossier
        ? { ...savedDossier }
        : createEmptyDossier(selectedGroup.project, projectUnits);
      let processedCount = 0;

      // 1. Process PDFs from Biblioteca Privada (IndexedDB)
      for (const mat of relatedMaterials) {
        if (!/pdf/i.test(mat.mimeType) && !/\.pdf$/i.test(mat.name)) continue;
        try {
          const blob = await getLocalMaterialBlob(mat.storagePath);
          if (!blob) continue;
          const pages = await extractPdfPagesText(blob, 24);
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
          processedCount += 1;
        } catch (err) {
          console.warn("Falha ao ler PDF local para dossiê:", mat.name, err);
        }
      }

      // 2. Process Imported OCR Documents
      for (const doc of relatedDocuments) {
        if (!doc.rawText.trim()) continue;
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
        processedCount += 1;
      }

      working.updatedAt = new Date().toISOString();
      saveDossier(working);
      onNotify?.({
        kind: processedCount > 0 ? "success" : "info",
        text:
          processedCount > 0
            ? `Dossiê atualizado a partir de ${processedCount} documento(s)/book(s) locais.`
            : "Nenhum PDF ou texto OCR adicional encontrado; dossiê inicializado com os dados do catálogo.",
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
                    await navigator.clipboard.writeText(txt);
                    onNotify?.({ kind: "success", text: "Resumo do dossiê copiado para WhatsApp!" });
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
                        {dossier.externalReferences.map((ext, idx) => (
                          <div key={`${ext.url}-${idx}`} className="dossier-poi-item">
                            <strong>{ext.title}</strong>
                            <small>{ext.summary}</small>
                            <a href={ext.url} target="_blank" rel="noopener noreferrer" className="text-button" style={{ fontSize: 11.5 }}>
                              <ExternalLink size={12} /> {ext.sourceType === "cury_oficial" ? "Cury Oficial" : "Fonte Externa"} · {ext.consultedAt}
                            </a>
                          </div>
                        ))}
                        {dossier.accessRoutes.length === 0 && dossier.externalReferences.length === 0 && (
                          <p className="small-note">Sem acessos ou links externos registrados ainda.</p>
                        )}
                      </div>
                    </div>
                  </section>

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
