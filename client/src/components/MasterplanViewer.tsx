import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  Building2,
  Car,
  Compass,
  DoorOpen,
  FileImage,
  Layers,
  Map,
  Minus,
  Plus,
  RotateCcw,
  Store,
  StickyNote,
  Tag,
  Trash2,
  Trees,
  ZoomIn,
} from "lucide-react";
import type {
  DossierMasterplanAccess,
  DossierMasterplanAnalysis,
  DossierMasterplanZone,
} from "../lib/models";
import "../styles/dossier.css";

export interface MasterplanViewerProps {
  masterplan?: DossierMasterplanAnalysis;
  previewUrl: string | null;
  onAddManualNote?: (note: string) => void;
  onRemoveManualNote?: (index: number) => void;
}

const ZOOM_PRESETS = [100, 150, 225, 300] as const;
const MIN_ZOOM = 100;
const MAX_ZOOM = 300;

const ACCESS_KIND_LABELS: Record<DossierMasterplanAccess["kind"], string> = {
  portaria: "Portaria",
  pedestres: "Pedestres",
  veiculos: "Veículos",
  misto: "Misto",
};

const LEISURE_CATEGORY_LABELS: Record<DossierMasterplanZone["category"], string> = {
  piscina: "Piscina",
  quadra: "Quadra",
  playground: "Playground",
  churrasqueira: "Churrasqueira",
  verde: "Área verde",
  convivencia: "Convivência",
  pet: "Pet",
  lazer: "Lazer",
};

const MANUAL_NOTE_TAGS = ["Legenda #", "Bloco", "Acesso", "Lazer", "Confirmar"] as const;

interface NormalizedLegendEntry {
  key: string;
  title: string;
  badge?: string;
  badgeTone?: "ok" | "warning" | "neutral";
  subtitle?: string;
  page: number;
  sourceName: string;
}

interface LegendGroupConfig {
  id: string;
  title: string;
  icon: ReactNode;
  emptyMessage: string;
  entries: NormalizedLegendEntry[];
}

function LegendGroupSection({ title, icon, emptyMessage, entries }: Omit<LegendGroupConfig, "id">) {
  return (
    <section className="masterplan-legend-group" aria-label={title}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <h4 style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {icon}
          <span>{title}</span>
        </h4>
        <span className="governance-pill tone-neutral" style={{ fontSize: 10.5, padding: "2px 7px" }}>
          {entries.length}
        </span>
      </div>

      {entries.length > 0 ? (
        <div style={{ display: "grid", gap: 6 }}>
          {entries.map((entry) => (
            <div
              key={entry.key}
              className="dossier-poi-item"
              style={{ padding: "8px 10px", gap: 4 }}
              title={entry.sourceName}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  flexWrap: "wrap",
                }}
              >
                <strong style={{ fontSize: 12.5 }}>{entry.title}</strong>
                {entry.badge && (
                  <span
                    className={`governance-pill tone-${entry.badgeTone ?? "neutral"}`}
                    style={{ fontSize: 10, padding: "2px 7px" }}
                  >
                    {entry.badge}
                  </span>
                )}
              </div>
              {entry.subtitle && <small>{entry.subtitle}</small>}
              <small>
                {entry.sourceName} · pág. {entry.page}
              </small>
            </div>
          ))}
        </div>
      ) : (
        <p className="small-note" style={{ margin: 0, fontSize: 11.5 }}>
          {emptyMessage}
        </p>
      )}
    </section>
  );
}

export function MasterplanViewer({
  masterplan,
  previewUrl,
  onAddManualNote,
  onRemoveManualNote,
}: MasterplanViewerProps) {
  const [zoom, setZoom] = useState<number>(MIN_ZOOM);
  const [isPanning, setIsPanning] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [selectedTag, setSelectedTag] = useState<string>("");

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const noteInputRef = useRef<HTMLInputElement | null>(null);
  const panRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });

  useEffect(() => {
    setZoom(MIN_ZOOM);
    setIsPanning(false);
    setNoteDraft("");
    setSelectedTag("");
    panRef.current.active = false;
    panRef.current.pointerId = null;
    if (viewportRef.current) {
      viewportRef.current.scrollTop = 0;
      viewportRef.current.scrollLeft = 0;
    }
  }, [previewUrl, masterplan?.sourceName]);

  const blocks = masterplan?.blocks ?? [];
  const accessPoints = masterplan?.accessPoints ?? [];
  const leisureZones = masterplan?.leisureZones ?? [];
  const parkingAndMobility = masterplan?.parkingAndMobility ?? [];
  const commercialAreas = masterplan?.commercialAreas ?? [];
  const sectorsOrPhases = masterplan?.sectorsOrPhases ?? [];
  const unidentifiedNotes = masterplan?.unidentifiedNotes ?? [];

  const totalIdentifiedCount =
    blocks.length +
    accessPoints.length +
    leisureZones.length +
    parkingAndMobility.length +
    commercialAreas.length +
    sectorsOrPhases.length;

  const legendGroups: LegendGroupConfig[] = useMemo(
    () => [
      {
        id: "blocks",
        title: "Blocos / Torres",
        icon: <Building2 size={13} aria-hidden="true" />,
        emptyMessage: "Nenhum bloco ou torre identificado automaticamente.",
        entries: blocks.map((block, idx) => ({
          key: `block-${block.name}-${block.page}-${idx}`,
          title: block.name,
          subtitle: block.floors ? `Pavimentos: ${block.floors}` : undefined,
          page: block.page,
          sourceName: block.sourceName,
        })),
      },
      {
        id: "accessPoints",
        title: "Acessos & Portarias",
        icon: <DoorOpen size={13} aria-hidden="true" />,
        emptyMessage: "Nenhum acesso ou portaria identificado automaticamente.",
        entries: accessPoints.map((access, idx) => ({
          key: `access-${access.label}-${access.page}-${idx}`,
          title: access.label,
          badge: ACCESS_KIND_LABELS[access.kind] ?? access.kind,
          badgeTone: access.kind === "portaria" ? "ok" : "neutral",
          page: access.page,
          sourceName: access.sourceName,
        })),
      },
      {
        id: "leisureZones",
        title: "Áreas de Lazer & Verde",
        icon: <Trees size={13} aria-hidden="true" />,
        emptyMessage: "Nenhuma área de lazer ou verde identificada automaticamente.",
        entries: leisureZones.map((zone, idx) => ({
          key: `leisure-${zone.label}-${zone.page}-${idx}`,
          title: zone.label,
          badge: LEISURE_CATEGORY_LABELS[zone.category] ?? zone.category,
          badgeTone: zone.category === "verde" ? "ok" : "neutral",
          page: zone.page,
          sourceName: zone.sourceName,
        })),
      },
      {
        id: "parkingAndMobility",
        title: "Estacionamento & Mobilidade",
        icon: <Car size={13} aria-hidden="true" />,
        emptyMessage: "Nenhum item de estacionamento ou mobilidade identificado.",
        entries: parkingAndMobility.map((item, idx) => ({
          key: `parking-${item.label}-${item.page}-${idx}`,
          title: item.label,
          page: item.page,
          sourceName: item.sourceName,
        })),
      },
      {
        id: "commercialAreas",
        title: "Áreas Comerciais",
        icon: <Store size={13} aria-hidden="true" />,
        emptyMessage: "Nenhuma área comercial identificada automaticamente.",
        entries: commercialAreas.map((item, idx) => ({
          key: `commercial-${item.label}-${item.page}-${idx}`,
          title: item.label,
          page: item.page,
          sourceName: item.sourceName,
        })),
      },
      {
        id: "sectorsOrPhases",
        title: "Fases / Setores",
        icon: <Layers size={13} aria-hidden="true" />,
        emptyMessage: "Nenhuma fase ou setor identificado automaticamente.",
        entries: sectorsOrPhases.map((item, idx) => ({
          key: `sector-${item.label}-${item.page}-${idx}`,
          title: item.label,
          page: item.page,
          sourceName: item.sourceName,
        })),
      },
    ],
    [blocks, accessPoints, leisureZones, parkingAndMobility, commercialAreas, sectorsOrPhases],
  );

  if (!masterplan && !previewUrl) {
    return (
      <div className="panel empty-state" role="status" aria-label="Implantação não processada">
        <Map size={28} style={{ color: "var(--sc-emerald-600)", opacity: 0.85 }} aria-hidden="true" />
        <strong>Nenhuma implantação / masterplan processada ainda</strong>
        <p>
          Vincule o PDF da implantação ou masterplan na Biblioteca e processe os materiais do empreendimento para
          inspecionar a planta com zoom e consultar a legenda estruturada.
        </p>
      </div>
    );
  }

  const applyZoom = (nextZoom: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    const viewport = viewportRef.current;
    if (!viewport || clamped === zoom) {
      setZoom(clamped);
      return;
    }

    const prevScrollW = viewport.scrollWidth;
    const prevScrollH = viewport.scrollHeight;
    const centerRatioX =
      prevScrollW > 0 ? (viewport.scrollLeft + viewport.clientWidth / 2) / prevScrollW : 0;
    const centerRatioY =
      prevScrollH > 0 ? (viewport.scrollTop + viewport.clientHeight / 2) / prevScrollH : 0;

    setZoom(clamped);

    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        const vp = viewportRef.current;
        if (!vp) return;
        vp.scrollLeft = Math.max(0, centerRatioX * vp.scrollWidth - vp.clientWidth / 2);
        vp.scrollTop = Math.max(0, centerRatioY * vp.scrollHeight - vp.clientHeight / 2);
      });
    }
  };

  const stepZoom = (direction: 1 | -1) => {
    if (direction > 0) {
      const nextPreset = ZOOM_PRESETS.find((level) => level > zoom);
      applyZoom(nextPreset ?? MAX_ZOOM);
      return;
    }
    const prevPresets = ZOOM_PRESETS.filter((level) => level < zoom);
    applyZoom(prevPresets.length ? prevPresets[prevPresets.length - 1] : MIN_ZOOM);
  };

  const handleResetZoom = () => {
    setZoom(MIN_ZOOM);
    if (viewportRef.current) {
      viewportRef.current.scrollTop = 0;
      viewportRef.current.scrollLeft = 0;
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !previewUrl) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const isScrollable =
      zoom > MIN_ZOOM ||
      viewport.scrollWidth > viewport.clientWidth ||
      viewport.scrollHeight > viewport.clientHeight;
    if (!isScrollable) return;

    panRef.current = {
      active: true,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: viewport.scrollLeft,
      scrollTop: viewport.scrollTop,
    };
    setIsPanning(true);

    if (typeof viewport.setPointerCapture === "function") {
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
        // Ignore in environments without full pointer capture support
      }
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const viewport = viewportRef.current;
    if (!pan.active || !viewport) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    viewport.scrollLeft = pan.scrollLeft - dx;
    viewport.scrollTop = pan.scrollTop - dy;
  };

  const endPan = () => {
    const pan = panRef.current;
    if (!pan.active) return;
    const pointerId = pan.pointerId;
    pan.active = false;
    pan.pointerId = null;
    setIsPanning(false);

    const viewport = viewportRef.current;
    if (viewport && pointerId !== null && typeof viewport.releasePointerCapture === "function") {
      try {
        if (viewport.hasPointerCapture?.(pointerId)) {
          viewport.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore in environments without full pointer capture support
      }
    }
  };

  const handleViewportKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!previewUrl) return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      stepZoom(1);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      stepZoom(-1);
    } else if (event.key === "0") {
      event.preventDefault();
      handleResetZoom();
    }
  };

  const handleSubmitNote = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!onAddManualNote) return;
    const trimmed = noteDraft.trim();
    if (!trimmed) return;
    const formatted =
      selectedTag && !trimmed.startsWith("[") ? `[${selectedTag}] ${trimmed}` : trimmed;
    onAddManualNote(formatted);
    setNoteDraft("");
    setSelectedTag("");
  };

  const handleSelectTag = (tag: string) => {
    setSelectedTag((current) => (current === tag ? "" : tag));
    noteInputRef.current?.focus();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {masterplan?.isConceptual && (
        <div className="reference-alert" role="alert">
          <AlertTriangle size={17} aria-hidden="true" />
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              width: "100%",
            }}
          >
            <div>
              <strong>Implantação preliminar / ilustrativa — confirmar versão definitiva</strong>
              <p>
                Esta implantação foi sinalizada como preliminar ou ilustrativa. Valide blocos, portarias e dimensões no
                book executivo ou memorial descritivo antes da venda.
              </p>
            </div>
            <span className="governance-pill tone-warning">Versão preliminar</span>
          </div>
        </div>
      )}

      <div className="masterplan-viewer">
        <div className="panel masterplan-stage-card">
          <div className="masterplan-toolbar">
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minWidth: 0 }}>
              <span
                className="eyebrow"
                style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--sc-text)" }}
              >
                <Compass size={14} aria-hidden="true" style={{ color: "var(--sc-emerald-600)" }} />
                <span>{masterplan?.sourceName || "Planta de Implantação"}</span>
              </span>
              {masterplan && (
                <>
                  <span className="governance-pill tone-neutral">
                    {masterplan.pageCount} {masterplan.pageCount === 1 ? "pág." : "págs."}
                  </span>
                  <span className="governance-pill tone-neutral">
                    {masterplan.ocrUsed ? "OCR aplicado" : "Texto vetorial"}
                  </span>
                  {masterplan.sourceDate && (
                    <span className="governance-pill tone-neutral">{masterplan.sourceDate}</span>
                  )}
                </>
              )}
              {masterplan?.isConceptual && (
                <span className="governance-pill tone-warning">Preliminar / ilustrativa</span>
              )}
            </div>

            <div className="masterplan-zoom-group" role="group" aria-label="Controles de zoom da implantação">
              <button
                type="button"
                className="icon-button"
                style={{ width: 28, height: 28 }}
                aria-label="Diminuir zoom (-)"
                title="Diminuir zoom (-)"
                disabled={!previewUrl || zoom <= MIN_ZOOM}
                onClick={() => stepZoom(-1)}
              >
                <Minus size={14} aria-hidden="true" />
              </button>

              {ZOOM_PRESETS.map((preset) => {
                const isActive = zoom === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    className={`button button-small ${isActive ? "button-primary" : "button-quiet"}`}
                    style={{ minHeight: 28, padding: "0 9px", fontSize: 11.5 }}
                    aria-pressed={isActive}
                    disabled={!previewUrl}
                    onClick={() => applyZoom(preset)}
                  >
                    {preset}%
                  </button>
                );
              })}

              <button
                type="button"
                className="icon-button"
                style={{ width: 28, height: 28 }}
                aria-label="Aumentar zoom (+)"
                title="Aumentar zoom (+)"
                disabled={!previewUrl || zoom >= MAX_ZOOM}
                onClick={() => stepZoom(1)}
              >
                <Plus size={14} aria-hidden="true" />
              </button>

              <button
                type="button"
                className="button button-quiet button-small"
                style={{ minHeight: 28, padding: "0 9px", fontSize: 11.5 }}
                aria-label="Resetar zoom"
                title="Voltar zoom para 100%"
                disabled={!previewUrl || zoom === MIN_ZOOM}
                onClick={handleResetZoom}
              >
                <RotateCcw size={12} aria-hidden="true" /> Reset
              </button>
            </div>
          </div>

          {previewUrl ? (
            <div
              ref={viewportRef}
              className="masterplan-canvas-viewport"
              tabIndex={0}
              role="region"
              aria-label={`Viewport interativo da implantação (${zoom}%)`}
              style={{
                cursor: isPanning ? "grabbing" : zoom > MIN_ZOOM ? "grab" : "default",
                userSelect: isPanning ? "none" : undefined,
                touchAction: zoom > MIN_ZOOM ? "none" : "pan-x pan-y",
              }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={endPan}
              onPointerCancel={endPan}
              onKeyDown={handleViewportKeyDown}
            >
              <img
                src={previewUrl}
                alt={`Implantação do empreendimento — ${masterplan?.sourceName || "Masterplan"}`}
                draggable={false}
                style={{
                  width: `${zoom}%`,
                  height: "auto",
                }}
              />
            </div>
          ) : (
            <div
              className="masterplan-canvas-viewport"
              style={{
                minHeight: 260,
                alignItems: "center",
                justifyContent: "center",
                padding: 24,
                textAlign: "center",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, maxWidth: 360 }}>
                <FileImage size={26} style={{ color: "var(--sc-text-muted)" }} aria-hidden="true" />
                <strong style={{ fontSize: 13, color: "var(--sc-text)" }}>
                  Pré-visualização visual indisponível nesta sessão
                </strong>
                <p className="small-note" style={{ margin: 0 }}>
                  A legenda estruturada foi preservada no dossiê. Para habilitar o zoom visual sem alterar o arquivo
                  original, reprocesse o PDF da implantação na Biblioteca local.
                </p>
              </div>
            </div>
          )}

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <small className="small-note" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ZoomIn size={13} aria-hidden="true" />
              <span>
                Zoom atual: <strong>{zoom}%</strong> · Role ou arraste a imagem para inspecionar legendas numeradas (arquivo
                original preservado).
              </span>
            </small>
          </div>
        </div>

        <aside className="panel masterplan-legend-panel" aria-label="Legenda estruturada da implantação">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingBottom: 10,
              borderBottom: "1px solid var(--sc-border)",
            }}
          >
            <div>
              <span className="eyebrow">LEGENDA & ZONEAMENTO</span>
              <strong style={{ display: "block", marginTop: 3, fontSize: 14, color: "var(--sc-text)" }}>
                Elementos identificados
              </strong>
            </div>
            <span className="governance-pill tone-ok">{totalIdentifiedCount} item(ns)</span>
          </div>

          {legendGroups.map((group) => (
            <LegendGroupSection
              key={group.id}
              title={group.title}
              icon={group.icon}
              emptyMessage={group.emptyMessage}
              entries={group.entries}
            />
          ))}

          <section className="masterplan-legend-group" aria-label="Itens não identificados e notas manuais">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <h4 style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <StickyNote size={13} aria-hidden="true" />
                <span>Itens não identificados / Notas manuais</span>
              </h4>
              <span className="governance-pill tone-neutral" style={{ fontSize: 10.5, padding: "2px 7px" }}>
                {unidentifiedNotes.length}
              </span>
            </div>

            {unidentifiedNotes.length > 0 ? (
              <div style={{ display: "grid", gap: 6 }}>
                {unidentifiedNotes.map((note, index) => (
                  <div
                    key={`${index}-${note}`}
                    className="dossier-poi-item"
                    style={{
                      padding: "8px 10px",
                      flexDirection: "row",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12.5,
                        color: "var(--sc-text)",
                        lineHeight: 1.4,
                        overflowWrap: "anywhere",
                      }}
                    >
                      {note}
                    </span>
                    {onRemoveManualNote && (
                      <button
                        type="button"
                        className="icon-button danger-quiet"
                        style={{ width: 26, height: 26, flexShrink: 0 }}
                        aria-label={`Remover nota manual ${index + 1}`}
                        title="Remover observação"
                        onClick={() => onRemoveManualNote(index)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="small-note" style={{ margin: 0, fontSize: 11.5 }}>
                Nenhum item pendente ou observação manual registrada.
              </p>
            )}

            {onAddManualNote && (
              <form
                onSubmit={handleSubmitNote}
                style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
                  <span
                    className="small-note"
                    style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, marginRight: 2 }}
                  >
                    <Tag size={11} aria-hidden="true" /> Etiqueta:
                  </span>
                  {MANUAL_NOTE_TAGS.map((tag) => {
                    const active = selectedTag === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        className={`preset-chip ${active ? "active" : ""}`}
                        style={{ minHeight: 24, padding: "2px 8px", fontSize: 11 }}
                        aria-pressed={active}
                        onClick={() => handleSelectTag(tag)}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    ref={noteInputRef}
                    type="text"
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder={
                      selectedTag
                        ? `Descrever ${selectedTag.toLowerCase()} identificado na planta…`
                        : "Ex.: Item 12 = Praça Pet (confirmar no book)…"
                    }
                    aria-label="Adicionar observação manual da implantação"
                    style={{
                      flex: "1 1 auto",
                      minWidth: 0,
                      minHeight: 34,
                      padding: "0 10px",
                      borderRadius: "var(--sc-radius-sm)",
                      border: "1px solid var(--sc-border)",
                      background: "var(--sc-surface)",
                      color: "var(--sc-text)",
                      fontSize: 12.5,
                    }}
                  />
                  <button
                    type="submit"
                    className="button button-primary button-small"
                    disabled={!noteDraft.trim()}
                  >
                    <Plus size={13} aria-hidden="true" /> Adicionar
                  </button>
                </div>
              </form>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

export default MasterplanViewer;
