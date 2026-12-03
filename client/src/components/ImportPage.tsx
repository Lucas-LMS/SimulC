import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  ChevronDown,
  ClipboardPaste,
  FileImage,
  FileText,
  GitCompareArrows,
  Info,
  LoaderCircle,
  Plus,
  ScanText,
  ShieldCheck,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { ImportedDocument, WorkspaceData } from "../lib/models";
import type { PortfolioUnit } from "../data/portfolio";
import { parseTableFile, type ImportProgress } from "../lib/importFiles";
import { deleteOriginalFile, getOriginalFile, saveOriginalFile } from "../lib/fileStore";
import { compareTableDates, findCatalogVersionMatches, normalizeCatalogTypology } from "../lib/catalogVersion";
import {
  applyBatchCandidates,
  detectTableMetadata,
  evaluateCandidateDiff,
  summarizeDocumentDiff,
  type CandidateDiffItem,
} from "../lib/catalogDiff";
import { formatBRL, formatNumber } from "../lib/money";
import { createId } from "../lib/storage";
import { CATALOG_REGIONS, classifyRegion } from "../lib/catalogFilters";
import { matchMaterialToProject } from "../lib/materials";
import { getImageFromClipboardData, readClipboardImage } from "../lib/clipboard";
import CurrencyInput from "./CurrencyInput";
import "../styles/modules.css";

type DiffFilter = "all" | "changed" | "new" | "unchanged" | "other";

const REGIONS: PortfolioUnit["region"][] = [...CATALOG_REGIONS];
const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat("pt-BR", { month: "long" }).format(new Date(2026, i, 1)),
);

interface Props {
  workspace: WorkspaceData;
  setWorkspace: Dispatch<SetStateAction<WorkspaceData>>;
}

const bytesLabel = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
const dateLabel = (value: string) => {
  try {
    return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(new Date(value));
  } catch {
    return value;
  }
};

export default function ImportPage({ workspace, setWorkspace }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [versionSelections, setVersionSelections] = useState<Record<string, string>>({});
  const [diffFilter, setDiffFilter] = useState<DiffFilter>("all");
  const [expandedCandidateIdx, setExpandedCandidateIdx] = useState<Record<string, boolean>>({});
  const [bulkProject, setBulkProject] = useState("");
  const [bulkNeighborhood, setBulkNeighborhood] = useState("");
  const [bulkRegion, setBulkRegion] = useState<PortfolioUnit["region"] | "">("");
  const [bulkDeliveryMonth, setBulkDeliveryMonth] = useState<number | "">("");
  const [bulkDeliveryYear, setBulkDeliveryYear] = useState<number | "">("");

  const selected = workspace.documents.find((item) => item.id === selectedId) ?? workspace.documents[0] ?? null;

  const projectNames = useMemo(
    () => [...new Set(workspace.portfolio.map((u) => u.project.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")),
    [workspace.portfolio],
  );

  const diffRows = useMemo<CandidateDiffItem[]>(() => {
    if (!selected) return [];
    return selected.candidatePrices.map((candidate, index) =>
      evaluateCandidateDiff(
        candidate,
        index,
        workspace.portfolio,
        selected.tableDate,
        versionSelections[`${selected.id}:${index}`],
      ),
    );
  }, [selected, workspace.portfolio, versionSelections]);

  const diffSummary = useMemo(() => summarizeDocumentDiff(diffRows), [diffRows]);

  const filteredDiffRows = useMemo(() => {
    if (diffFilter === "all") return diffRows;
    return diffRows.filter((row) => {
      if (diffFilter === "changed") {
        return row.kind === "price_changed" || row.kind === "delivery_changed" || row.kind === "price_and_delivery_changed";
      }
      if (diffFilter === "new") return row.kind === "new";
      if (diffFilter === "unchanged") return row.kind === "unchanged";
      return row.kind === "historical" || row.kind === "incomplete" || row.kind === "added";
    });
  }, [diffRows, diffFilter]);

  const saveDocument = (document: ImportedDocument) => {
    setWorkspace((current) => ({
      ...current,
      documents: current.documents.some((item) => item.id === document.id)
        ? current.documents.map((item) => (item.id === document.id ? document : item))
        : [document, ...current.documents],
    }));
  };

  const addFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setError("");
    setNotice("");
    setProgress({ stage: "reading", progress: 0, detail: "Preparando arquivo no navegador." });
    try {
      const parsed = await parseTableFile(file, true, setProgress);
      const detectedMeta = detectTableMetadata(parsed.rawText);
      const inferredProject = matchMaterialToProject(
        `${file.name} ${parsed.rawText.slice(0, 320)}`,
        workspace.portfolio,
      );
      const matchedUnit =
        inferredProject && inferredProject !== "Geral"
          ? workspace.portfolio.find((u) => u.project === inferredProject)
          : undefined;

      const enrichedCandidates = parsed.candidatePrices.map((cand) => ({
        ...cand,
        project: cand.project || matchedUnit?.project || undefined,
        neighborhood: cand.neighborhood || (matchedUnit && !/^n[aã]o\s+informado$/i.test(matchedUnit.neighborhood) ? matchedUnit.neighborhood : undefined),
        region: cand.region || (matchedUnit ? classifyRegion(matchedUnit) : undefined),
        deliveryMonth: cand.deliveryMonth ?? matchedUnit?.deliveryMonth,
        deliveryYear: cand.deliveryYear ?? matchedUnit?.deliveryYear,
        deliveryText: cand.deliveryText || matchedUnit?.deliveryText || "",
      }));

      const record: ImportedDocument = {
        id: parsed.id,
        name: parsed.name,
        mimeType: parsed.mimeType,
        sizeBytes: parsed.sizeBytes,
        importedAt: parsed.importedAt,
        tableDate: detectedMeta.tableDate ?? "",
        tableType: detectedMeta.tableType,
        validUntil: detectedMeta.validUntil,
        source: parsed.source,
        rawText: parsed.rawText,
        note: parsed.note,
        status: "draft",
        candidatePrices: enrichedCandidates,
        pagesProcessed: parsed.pagesProcessed,
        pagesTotal: parsed.pagesTotal,
      };
      await saveOriginalFile(record.id, file);
      saveDocument(record);
      setSelectedId(record.id);
      setExpandedCandidateIdx({ [`${record.id}:0`]: true });
      setNotice(
        parsed.rawText
          ? `${enrichedCandidates.length} valor(es) candidato(s) detectado(s)${matchedUnit ? ` (pré-sugestão: ${matchedUnit.project})` : ""}. Revise contra o arquivo antes de cadastrar.`
          : "Arquivo recebido, mas não foi possível extrair texto. Faça cadastro manual ou tente uma imagem mais nítida.",
      );
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : "Não foi possível ler o arquivo.");
    } finally {
      setBusy(false);
      setProgress(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLElement>) => {
    const img = getImageFromClipboardData(event.clipboardData);
    if (img) {
      event.preventDefault();
      void addFile(new File([img], `print-tabela-${new Date().toISOString().slice(0, 10)}.png`, { type: img.type || "image/png" }));
    }
  };

  const pasteFromClipboard = async () => {
    setError("");
    try {
      const img = await readClipboardImage();
      if (!img) {
        setNotice("Não encontrei imagem na área de transferência. Copie o print da tabela e clique novamente (ou use Ctrl+V).");
        return;
      }
      await addFile(img);
    } catch {
      setNotice("O navegador bloqueou a leitura direta. Clique na área pontilhada e pressione Ctrl+V para colar o print.");
    }
  };

  const patchDocument = (id: string, patch: Partial<ImportedDocument>) => {
    const current = workspace.documents.find((item) => item.id === id);
    if (current) saveDocument({ ...current, ...patch });
  };

  const patchCandidate = (doc: ImportedDocument, index: number, patch: Partial<ImportedDocument["candidatePrices"][number]>) => {
    const rows = doc.candidatePrices.map((candidate, rowIndex) =>
      rowIndex === index ? { ...candidate, ...(Object.hasOwn(patch, "confirmed") ? {} : { confirmed: false }), ...patch } : candidate,
    );
    saveDocument({ ...doc, candidatePrices: rows, status: "draft" });
  };

  const applyBulkFill = (doc: ImportedDocument, overwriteExisting = false) => {
    if (!bulkProject.trim() && !bulkNeighborhood.trim() && !bulkRegion && !bulkDeliveryMonth && !bulkDeliveryYear) {
      setNotice("Preencha ao menos um campo na barra de preenchimento rápido antes de aplicar.");
      return;
    }
    const matchedUnit = bulkProject.trim()
      ? workspace.portfolio.find((u) => u.project.toLocaleLowerCase("pt-BR") === bulkProject.trim().toLocaleLowerCase("pt-BR"))
      : undefined;
    let updatedCount = 0;
    const rows = doc.candidatePrices.map((cand) => {
      if (cand.addedUnitId) return cand;
      const next = { ...cand };
      let changed = false;
      if (bulkProject.trim() && (overwriteExisting || !next.project?.trim())) {
        next.project = bulkProject.trim();
        changed = true;
      }
      const targetNeighborhood = bulkNeighborhood.trim() || (matchedUnit && !/^n[aã]o\s+informado$/i.test(matchedUnit.neighborhood) ? matchedUnit.neighborhood : "");
      if (targetNeighborhood && (overwriteExisting || !next.neighborhood?.trim())) {
        next.neighborhood = targetNeighborhood;
        changed = true;
      }
      const targetRegion = bulkRegion || (matchedUnit ? classifyRegion(matchedUnit) : "");
      if (targetRegion && (overwriteExisting || !next.region)) {
        next.region = targetRegion;
        changed = true;
      }
      if (bulkDeliveryMonth && (overwriteExisting || !next.deliveryMonth)) {
        next.deliveryMonth = Number(bulkDeliveryMonth);
        changed = true;
      }
      if (bulkDeliveryYear && (overwriteExisting || !next.deliveryYear)) {
        next.deliveryYear = Number(bulkDeliveryYear);
        changed = true;
      }
      if (changed) {
        if (next.deliveryYear && !next.deliveryText.trim()) {
          next.deliveryText = next.deliveryMonth
            ? `${String(next.deliveryMonth).padStart(2, "0")}/${next.deliveryYear}`
            : `Entrega ${next.deliveryYear}`;
        }
        next.confirmed = false;
        updatedCount += 1;
      }
      return next;
    });
    saveDocument({ ...doc, candidatePrices: rows, status: "draft" });
    setNotice(
      updatedCount > 0
        ? `Campos aplicados a ${updatedCount} candidato(s). Revise antes de marcar como conferido.`
        : "Todos os candidatos já tinham esses campos preenchidos (use “Sobrescrever todos” se quiser trocar).",
    );
  };

  const addCandidateToCatalog = (doc: ImportedDocument, index: number, mode: "new" | "supersede", supersedeId?: string) => {
    if (!doc.tableDate) {
      setNotice("Confirme a data real da tabela/campanha no documento antes de cadastrar no catálogo.");
      return;
    }
    const candidate = doc.candidatePrices[index];
    if (!candidate?.confirmed || !candidate.project?.trim() || !candidate.typology?.trim() || candidate.priceCents === null) return;
    const versions = findCatalogVersionMatches(workspace.portfolio, candidate);
    const exact = versions.find((unit) => normalizeCatalogTypology(unit.typology) === normalizeCatalogTypology(candidate.typology ?? ""));
    const activeExact = versions.find(
      (unit) => normalizeCatalogTypology(unit.typology) === normalizeCatalogTypology(candidate.typology ?? "") && unit.active !== false,
    );
    const currentExact = activeExact ?? exact;
    const previous = mode === "supersede" ? versions.find((unit) => unit.id === supersedeId) : undefined;
    if (mode === "supersede" && !previous) {
      setNotice("Selecione explicitamente uma versão anterior para substituir.");
      return;
    }
    if (mode === "new" && activeExact && compareTableDates(activeExact.sourceDate ?? "", doc.tableDate) === "newer") {
      setNotice("Já existe uma versão ativa desta mesma variante. Use ‘Confirmar atualização e inativar anterior’ para não criar uma duplicata ativa.");
      return;
    }
    if (previous && compareTableDates(previous.sourceDate, doc.tableDate) !== "newer") {
      setNotice("A data desta tabela não é posterior à versão selecionada. A versão ativa foi preservada; registre como variação separada se realmente for outra unidade.");
      return;
    }
    if (
      previous &&
      !window.confirm(
        `Confirme a nova versão de ${candidate.project} — ${candidate.typology}.\n\nAnterior: ${previous.sourceDate} · ${previous.source} · ${formatBRL(previous.priceCents ?? previous.priceLowCents ?? null)}\nNova: ${doc.tableDate} · ${doc.name} · ${formatBRL(candidate.priceCents)}\n\nA anterior ficará INATIVA e preservada no histórico. Prosseguir?`,
      )
    )
      return;
    const historicalOnly = mode === "new" && Boolean(exact && compareTableDates(currentExact?.sourceDate ?? "", doc.tableDate) !== "newer");
    if (
      historicalOnly &&
      !window.confirm(
        `Registrar como histórico INATIVO para ${candidate.project} — ${candidate.typology}?\n\nVersão existente: ${currentExact?.sourceDate} · ${formatBRL(currentExact?.priceCents ?? currentExact?.priceLowCents ?? null)}\nDocumento: ${doc.tableDate} · ${formatBRL(candidate.priceCents)}\n\nA versão ativa permanecerá inalterada.`,
      )
    )
      return;
    const unitId = createId("unit");
    const versionAnchor = previous ?? currentExact;
    const versionGroupId = versionAnchor?.versionGroupId ?? (versionAnchor ? createId("catalog-version") : undefined);
    const unit: PortfolioUnit = {
      id: unitId,
      project: candidate.project.trim(),
      neighborhood: candidate.neighborhood?.trim() || "Não informado",
      region: candidate.region ?? "Zona Norte",
      typology: candidate.typology.trim(),
      bedrooms: candidate.bedrooms,
      parking: candidate.parking ?? "unknown",
      areaM2: candidate.areaM2,
      priceCents: candidate.priceCents,
      deliveryMonth: candidate.deliveryMonth,
      deliveryYear: candidate.deliveryYear,
      deliveryText: candidate.deliveryText.trim() || "Entrega a confirmar",
      source: doc.name,
      sourceDate: doc.tableDate,
      tableType: doc.tableType?.trim() || undefined,
      validUntil: doc.validUntil?.trim() || undefined,
      appraisalCents: candidate.appraisalCents ?? previous?.appraisalCents,
      internalNote: `Valor extraído e revisado manualmente no Cury Fluxo. Confirme unidade, tabela e disponibilidade no espelho oficial. Trecho de origem: ${candidate.label}`,
      active: !historicalOnly,
      versionGroupId,
    };
    setWorkspace((current) => ({
      ...current,
      portfolio: [
        unit,
        ...current.portfolio.map((item) =>
          item.id === previous?.id
            ? {
                ...item,
                active: false,
                versionGroupId,
                replacedById: unit.id,
                internalNote: `${item.internalNote ? `${item.internalNote} ` : ""}Versão substituída manualmente em ${doc.tableDate} por ${doc.name}; preservada como inativa.`,
              }
            : item,
        ),
      ],
    }));
    patchCandidate(doc, index, { project: candidate.project, typology: candidate.typology, confirmed: false, addedUnitId: unit.id });
    setNotice(
      previous
        ? `Nova versão de ${unit.project} ativada; a versão de ${previous.sourceDate} foi inativada e preservada no histórico.`
        : historicalOnly
          ? `Versão histórica de ${unit.project} registrada como inativa. O catálogo ativo não foi alterado.`
          : `${unit.project} foi cadastrado como referência local sem substituir registros existentes. Confirme no espelho oficial antes de usar.`,
    );
  };

  const openOriginal = async (doc: ImportedDocument) => {
    try {
      const blob = await getOriginalFile(doc.id);
      if (!blob) {
        setError("Arquivo original não está salvo neste navegador; reimporte-o se precisar abrir.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = doc.name;
      anchor.target = "_blank";
      anchor.rel = "noopener";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setError("Não foi possível abrir o arquivo original local.");
    }
  };

  const removeDocument = async (doc: ImportedDocument) => {
    if (!window.confirm(`Remover “${doc.name}” e o original salvo neste navegador? Unidades que você já cadastrou não serão removidas.`))
      return;
    setWorkspace((current) => ({ ...current, documents: current.documents.filter((item) => item.id !== doc.id) }));
    await deleteOriginalFile(doc.id).catch(() => undefined);
    setSelectedId("");
    setNotice("Documento removido.");
  };

  const markVisibleReadyConfirmed = (doc: ImportedDocument) => {
    const eligibleIndices = new Set(
      filteredDiffRows.filter((row) => !row.candidate.addedUnitId && row.batchMode !== "none").map((row) => row.index),
    );
    if (!eligibleIndices.size) {
      setNotice("Nenhum item visível está completo e elegível para confirmação em lote (preencha empreendimento, tipologia, preço e data posterior).");
      return;
    }
    const rows = doc.candidatePrices.map((candidate, idx) =>
      eligibleIndices.has(idx) ? { ...candidate, confirmed: true } : candidate,
    );
    saveDocument({ ...doc, candidatePrices: rows, status: "draft" });
    setNotice(`${eligibleIndices.size} item(ns) marcado(s) como conferido(s). Revise o resumo de diferenças e clique em Aplicar em lote.`);
  };

  const applyConfirmedBatch = (doc: ImportedDocument) => {
    if (!doc.tableDate) {
      setNotice("Confirme a data real da tabela/campanha antes de aplicar atualizações em lote.");
      return;
    }
    const readyRows = diffRows.filter((row) => row.canApplyInBatch);
    if (!readyRows.length) {
      setNotice("Nenhum item conferido e elegível para aplicação em lote.");
      return;
    }
    const newItems = readyRows.filter((row) => row.batchMode === "new").length;
    const supersedeItems = readyRows.filter((row) => row.batchMode === "supersede").length;
    const confirmed = window.confirm(
      `Aplicar ${readyRows.length} item(ns) da tabela "${doc.name}" (${doc.tableDate}) no catálogo local?\n\n` +
        `• Novas unidades / variações: ${newItems}\n` +
        `• Atualizações de versão (anteriores preservadas como INATIVAS): ${supersedeItems}\n` +
        `${doc.validUntil ? `• Validade aplicada: ${doc.validUntil}\n` : ""}` +
        `\nProsseguir?`,
    );
    if (!confirmed) return;

    const result = applyBatchCandidates(workspace.portfolio, doc, versionSelections);
    setWorkspace((current) => ({
      ...current,
      portfolio: result.nextPortfolio,
      documents: current.documents.map((item) =>
        item.id === doc.id ? { ...item, candidatePrices: result.nextCandidates } : item,
      ),
    }));
    setNotice(
      `Lote aplicado: ${result.createdCount} nova(s) unidade(s) e ${result.supersededCount} atualização(ões) de versão (anteriores preservadas como inativas).`,
    );
  };

  const markReviewed = (doc: ImportedDocument) => {
    patchDocument(doc.id, {
      status: "reviewed",
      note: "Texto extraído revisado pelo consultor. Isso não confirma preço, disponibilidade ou condição comercial vigente.",
    });
    setNotice("Documento marcado como revisado localmente. Confirme a tabela vigente no espelho oficial.");
  };

  const rows = workspace.documents;

  return (
    <div className="page-stack import-page" onPaste={handlePaste}>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ENTRADA E VERSIONAMENTO DE TABELAS</div>
          <h1>
            Receba o arquivo. <em>Revise os dados.</em>
          </h1>
          <p>
            Importe tabelas Cury em PDF, imagem ou cole um print (Ctrl+V). Compare o diff contra o catálogo atual e
            aplique em lote com histórico preservado.
          </p>
        </div>
      </div>

      <section
        className={`upload-zone ${dragOver ? "drag-over" : ""} ${busy ? "is-busy" : ""}`}
        tabIndex={0}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          void addFile(event.dataTransfer.files[0]);
        }}
      >
        <input ref={fileRef} type="file" accept="application/pdf,image/*,.pdf" hidden onChange={(event) => void addFile(event.target.files?.[0])} />
        <div className="upload-symbol">{busy ? <LoaderCircle size={24} className="spin" /> : <Upload size={24} />}</div>
        <div className="upload-copy">
          <strong>{busy ? "Lendo a tabela no navegador…" : "Solte um PDF, imagem ou pressione Ctrl+V aqui"}</strong>
          <p>Extração 100% local · PDF, JPG, PNG e WebP · até 25 MB</p>
        </div>
        <div className="upload-zone-actions">
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => void pasteFromClipboard()}>
            <ClipboardPaste size={15} /> Colar print
          </button>
          <button type="button" className="button button-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
            {busy ? "Processando" : "Selecionar arquivo"}
          </button>
        </div>
        {progress && (
          <div className="upload-progress">
            <div>
              <span>{progress.detail}</span>
              <strong>{Math.round(progress.progress * 100)}%</strong>
            </div>
            <div className="progress-track">
              <span style={{ width: `${Math.max(5, progress.progress * 100)}%` }} />
            </div>
          </div>
        )}
      </section>

      <div className="import-feature-row">
        <div>
          <FileText size={17} />
          <span>
            <strong>PDF pesquisável</strong>
            <small>Detecta preços, plantas, metragens e validade sem enviar o arquivo.</small>
          </span>
        </div>
        <div>
          <ScanText size={17} />
          <span>
            <strong>Print e PDF digitalizado</strong>
            <small>Cole com Ctrl+V ou envie imagem; OCR em português roda localmente.</small>
          </span>
        </div>
        <div>
          <ShieldCheck size={17} />
          <span>
            <strong>Diff e revisão obrigatória</strong>
            <small>Versões anteriores ficam preservadas como inativas no histórico.</small>
          </span>
        </div>
      </div>

      {(error || notice) && (
        <div className={`import-message ${error ? "error" : "success"}`}>
          {error ? <AlertCircle size={15} /> : <Check size={15} />}
          {error || notice}
          <button
            className="icon-button"
            onClick={() => {
              setError("");
              setNotice("");
            }}
            aria-label="Fechar"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="import-layout">
        <section className="panel imported-list">
          <div className="section-heading">
            <div>
              <span className="eyebrow">ARQUIVOS NESTE NAVEGADOR</span>
              <h2>Documentos recebidos</h2>
            </div>
            <span className="count-badge">{rows.length}</span>
          </div>
          {rows.length ? (
            <div className="import-doc-list">
              {rows.map((doc) => (
                <button
                  key={doc.id}
                  className={`import-doc-row ${selected?.id === doc.id ? "active" : ""}`}
                  onClick={() => setSelectedId(doc.id)}
                >
                  <span className="doc-icon">
                    {/\.pdf$/i.test(doc.name) || doc.mimeType === "application/pdf" ? <FileText size={17} /> : <FileImage size={17} />}
                  </span>
                  <span className="doc-main">
                    <strong>{doc.name}</strong>
                    <small>
                      {dateLabel(doc.importedAt)} · {bytesLabel(doc.sizeBytes)} · {doc.candidatePrices.length} item(ns)
                    </small>
                  </span>
                  <span className={`doc-status ${doc.status}`}>{doc.status === "reviewed" ? "REVISADO" : "RASCUNHO"}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="client-empty">
              <FileText size={22} />
              <p>Seus arquivos importados aparecerão aqui.</p>
              <small>O arquivo original e o texto extraído ficam neste navegador.</small>
              <button type="button" className="button button-quiet button-small" onClick={() => fileRef.current?.click()}>
                <Upload size={14} /> Selecionar tabela
              </button>
            </div>
          )}
        </section>

        <section className="panel document-review">
          {selected ? (
            <>
              <div className="section-heading">
                <div>
                  <span className="eyebrow">REVISÃO DO RASCUNHO</span>
                  <h2>{selected.name}</h2>
                </div>
                <button
                  className="icon-button danger-quiet"
                  title="Remover documento"
                  aria-label={`Remover documento ${selected.name}`}
                  onClick={() => void removeDocument(selected)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
              <div className="document-meta">
                <span>Importado {dateLabel(selected.importedAt)}</span>
                <span>{bytesLabel(selected.sizeBytes)}</span>
                <span>Origem: {selected.source}</span>
                <button className="text-button" onClick={() => void openOriginal(selected)}>
                  <ArrowDownToLine size={13} /> Abrir original
                </button>
              </div>
              <div className="form-grid document-meta-fields">
                <label className="form-field">
                  <span>Data da tabela / campanha</span>
                  <input
                    type="date"
                    value={selected.tableDate}
                    onChange={(event) => patchDocument(selected.id, { tableDate: event.target.value, source: selected.name })}
                  />
                  <small>Não é a data de importação; confirme no documento antes de cadastrar.</small>
                </label>
                <label className="form-field">
                  <span>Validade da tabela (opcional)</span>
                  <input
                    type="date"
                    value={selected.validUntil ?? ""}
                    onChange={(event) => patchDocument(selected.id, { validUntil: event.target.value || undefined })}
                  />
                  <small>Aplicada automaticamente às unidades cadastradas/atualizadas deste arquivo.</small>
                </label>
                <label className="form-field">
                  <span>Tipo / modalidade da tabela</span>
                  <input
                    value={selected.tableType ?? ""}
                    onChange={(event) => patchDocument(selected.id, { tableType: event.target.value || undefined })}
                    placeholder="Ex.: Tabela Financiada Repasse Imediato"
                  />
                </label>
                <label className="form-field">
                  <span>Nota interna</span>
                  <input value={selected.note} onChange={(event) => patchDocument(selected.id, { note: event.target.value })} />
                </label>
              </div>

              {selected.candidatePrices.length > 0 && (
                <section className="bulk-fill-bar" aria-label="Preenchimento rápido em lote">
                  <div className="bulk-fill-head">
                    <strong>
                      <Wand2 size={14} /> Preencher campos comuns nos candidatos
                    </strong>
                    <small>Aplica empreendimento, região ou entrega nos itens em branco sem marcar como conferido.</small>
                  </div>
                  <div className="bulk-fill-grid">
                    <input
                      list="simulc-projects-datalist"
                      value={bulkProject}
                      onChange={(e) => setBulkProject(e.target.value)}
                      placeholder="Empreendimento"
                      aria-label="Empreendimento para preenchimento rápido"
                    />
                    <datalist id="simulc-projects-datalist">
                      {projectNames.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                    <input
                      value={bulkNeighborhood}
                      onChange={(e) => setBulkNeighborhood(e.target.value)}
                      placeholder="Bairro"
                      aria-label="Bairro para preenchimento rápido"
                    />
                    <select
                      value={bulkRegion}
                      onChange={(e) => setBulkRegion(e.target.value as PortfolioUnit["region"] | "")}
                      aria-label="Região para preenchimento rápido"
                    >
                      <option value="">Região…</option>
                      {REGIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <select
                      value={bulkDeliveryMonth}
                      onChange={(e) => setBulkDeliveryMonth(e.target.value ? Number(e.target.value) : "")}
                      aria-label="Mês de entrega"
                    >
                      <option value="">Mês entrega…</option>
                      {MONTHS.map((m, idx) => (
                        <option key={idx + 1} value={idx + 1}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="2026"
                      max="2040"
                      value={bulkDeliveryYear}
                      onChange={(e) => setBulkDeliveryYear(e.target.value ? Number(e.target.value) : "")}
                      placeholder="Ano"
                      aria-label="Ano de entrega"
                    />
                  </div>
                  <div className="bulk-fill-actions">
                    <button type="button" className="button button-quiet button-small" onClick={() => applyBulkFill(selected, false)}>
                      Aplicar aos em branco
                    </button>
                    <button type="button" className="text-button" onClick={() => applyBulkFill(selected, true)}>
                      Sobrescrever todos os pendentes
                    </button>
                  </div>
                </section>
              )}

              {selected.pagesTotal !== undefined && (
                <div className="field-note">
                  <Info size={14} />
                  <span>
                    {selected.pagesProcessed ?? 0} de {selected.pagesTotal} páginas processadas.{" "}
                    {selected.pagesTotal > (selected.pagesProcessed ?? 0)
                      ? "As páginas restantes não foram processadas para controlar o tempo de OCR."
                      : ""}
                  </span>
                </div>
              )}

              {selected.candidatePrices.length > 0 && (
                <section className="diff-summary-panel" aria-label="Comparação com o catálogo atual">
                  <div className="diff-summary-head">
                    <div>
                      <span className="eyebrow">
                        <GitCompareArrows size={12} /> DIFF CONTRA O CATÁLOGO ATUAL
                      </span>
                      <h3>Revisão em lote antes de salvar</h3>
                    </div>
                    <div className="diff-batch-actions">
                      <button
                        type="button"
                        className="button button-quiet button-small"
                        onClick={() => markVisibleReadyConfirmed(selected)}
                      >
                        Marcar prontos como conferidos
                      </button>
                      <button
                        type="button"
                        className="button button-primary button-small"
                        disabled={!selected.tableDate || diffSummary.readyForBatchCount === 0}
                        onClick={() => applyConfirmedBatch(selected)}
                      >
                        <Check size={14} /> Aplicar {diffSummary.readyForBatchCount} em lote
                      </button>
                    </div>
                  </div>
                  <div className="catalog-health-pills">
                    <span className="governance-pill tone-ok">{diffSummary.newCount} nova(s)</span>
                    <span className="governance-pill tone-warning">{diffSummary.changedCount} alterada(s)</span>
                    <span className="governance-pill tone-neutral">{diffSummary.unchangedCount} sem alteração</span>
                    {diffSummary.historicalCount > 0 && (
                      <span className="governance-pill tone-neutral">{diffSummary.historicalCount} mesma data/anterior</span>
                    )}
                    {diffSummary.incompleteCount > 0 && (
                      <span className="governance-pill tone-neutral">{diffSummary.incompleteCount} a completar</span>
                    )}
                    {diffSummary.addedCount > 0 && (
                      <span className="governance-pill tone-ok">{diffSummary.addedCount} aplicada(s)</span>
                    )}
                  </div>
                  <div className="diff-filter-pills" role="group" aria-label="Filtrar diferenças">
                    {(
                      [
                        ["all", `Todos (${diffSummary.total})`],
                        ["changed", `Alteradas (${diffSummary.changedCount})`],
                        ["new", `Novas (${diffSummary.newCount})`],
                        ["unchanged", `Sem alteração (${diffSummary.unchangedCount})`],
                        ["other", `Pendentes / Histórico (${diffSummary.incompleteCount + diffSummary.historicalCount + diffSummary.addedCount})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`status-pill-btn ${diffFilter === key ? "active" : ""}`}
                        onClick={() => setDiffFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="compare-table-wrap diff-table-wrap">
                    <table className="compare-table diff-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Unidade</th>
                          <th>Status</th>
                          <th>Catálogo atual</th>
                          <th>Nova tabela (Δ)</th>
                          <th>Conferido</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredDiffRows.map((row) => (
                          <tr
                            key={`diff-${selected.id}-${row.index}`}
                            className="diff-clickable-row"
                            onClick={() => {
                              const key = `${selected.id}:${row.index}`;
                              setExpandedCandidateIdx((cur) => ({ ...cur, [key]: true }));
                            }}
                          >
                            <td>{String(row.index + 1).padStart(2, "0")}</td>
                            <td>
                              <strong>{row.candidate.project || "Projeto pendente"}</strong>
                              <small>{row.candidate.typology || row.candidate.label.slice(0, 60)}</small>
                            </td>
                            <td>
                              <span className={`governance-pill tone-${row.tone}`}>{row.kindLabel}</span>
                            </td>
                            <td>
                              {row.previousPriceCents !== null ? formatBRL(row.previousPriceCents) : "—"}
                              {row.chosenMatch && <small>{row.chosenMatch.sourceDate}</small>}
                            </td>
                            <td>
                              <strong>{formatBRL(row.candidate.priceCents)}</strong>
                              {row.priceDeltaCents !== null && row.priceDeltaCents !== 0 && (
                                <small className={row.priceDeltaCents > 0 ? "diff-delta-up" : "diff-delta-down"}>
                                  {row.priceDeltaCents > 0 ? "+" : ""}
                                  {formatBRL(row.priceDeltaCents)}
                                  {row.priceDeltaPercent !== null
                                    ? ` (${row.priceDeltaPercent > 0 ? "+" : ""}${formatNumber(row.priceDeltaPercent, 1)}%)`
                                    : ""}
                                </small>
                              )}
                            </td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`Confirmar item ${row.index + 1} para lote`}
                                checked={row.candidate.confirmed}
                                disabled={Boolean(row.candidate.addedUnitId) || row.kind === "incomplete"}
                                onChange={(event) => patchCandidate(selected, row.index, { confirmed: event.target.checked })}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              <div className="candidate-section">
                <div className="candidate-heading">
                  <div>
                    <h3>Candidatos filtrados ({filteredDiffRows.length})</h3>
                    <p>Clique em um item para expandir e editar campos, avaliação ou confirmar manualmente.</p>
                  </div>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      const anyOpen = filteredDiffRows.some((r) => expandedCandidateIdx[`${selected.id}:${r.index}`]);
                      const next: Record<string, boolean> = {};
                      if (!anyOpen) {
                        filteredDiffRows.slice(0, 20).forEach((r) => {
                          next[`${selected.id}:${r.index}`] = true;
                        });
                      }
                      setExpandedCandidateIdx(next);
                    }}
                  >
                    {filteredDiffRows.some((r) => expandedCandidateIdx[`${selected.id}:${r.index}`])
                      ? "Recolher todos"
                      : "Expandir visíveis"}
                  </button>
                </div>

                {filteredDiffRows.length ? (
                  <div className="candidate-list">
                    {filteredDiffRows.map((row) => {
                      const { candidate, index, matches, chosenMatch, exactVariant, activeExactMatch, dateComparison } = row;
                      const selectionKey = `${selected.id}:${index}`;
                      const isExpanded = Boolean(expandedCandidateIdx[selectionKey]);
                      const comparison = activeExactMatch ? compareTableDates(activeExactMatch.sourceDate, selected.tableDate) : dateComparison;
                      const canSupersede = Boolean(exactVariant && activeExactMatch && chosenMatch?.id === activeExactMatch.id && comparison === "newer");
                      const canAdd = Boolean(
                        selected.tableDate &&
                          candidate.confirmed &&
                          !candidate.addedUnitId &&
                          candidate.project?.trim() &&
                          candidate.typology?.trim() &&
                          candidate.priceCents !== null,
                      );

                      return (
                        <div className={`candidate-card ${isExpanded ? "is-expanded" : "is-compact"}`} key={`${selected.id}-${index}`}>
                          <button
                            type="button"
                            className="candidate-accordion-head"
                            aria-expanded={isExpanded}
                            onClick={() => setExpandedCandidateIdx((cur) => ({ ...cur, [selectionKey]: !cur[selectionKey] }))}
                          >
                            <span className="candidate-number">{String(index + 1).padStart(2, "0")}</span>
                            <span className="candidate-accordion-copy">
                              <strong>
                                {candidate.project || "Empreendimento pendente"} · {candidate.typology || "Tipologia pendente"}
                              </strong>
                              <small>{candidate.label}</small>
                            </span>
                            <span className="candidate-accordion-right">
                              <span className={`governance-pill tone-${row.tone}`}>{row.kindLabel}</span>
                              <strong>{formatBRL(candidate.priceCents)}</strong>
                              <ChevronDown size={15} className={isExpanded ? "rotate" : ""} />
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="candidate-accordion-body">
                              <div className="candidate-source">
                                <label className="form-field span-2">
                                  <span>Trecho extraído do documento</span>
                                  <input value={candidate.label} onChange={(event) => patchCandidate(selected, index, { label: event.target.value })} />
                                </label>
                              </div>
                              <div className="form-grid candidate-grid">
                                <label className="form-field">
                                  <span>Preço detectado</span>
                                  <div className="money-control">
                                    <span>R$</span>
                                    <CurrencyInput
                                      value={candidate.priceCents}
                                      onChange={(value) => patchCandidate(selected, index, { priceCents: value })}
                                      min="0"
                                      placeholder="0,00"
                                    />
                                  </div>
                                </label>
                                <label className="form-field">
                                  <span>Empreendimento *</span>
                                  <input
                                    list="simulc-projects-datalist"
                                    value={candidate.project ?? ""}
                                    onChange={(event) => patchCandidate(selected, index, { project: event.target.value })}
                                    placeholder="Preencher após conferir"
                                  />
                                </label>
                                <label className="form-field">
                                  <span>Tipologia / variante *</span>
                                  <input
                                    value={candidate.typology ?? ""}
                                    onChange={(event) => patchCandidate(selected, index, { typology: event.target.value })}
                                    placeholder="Ex.: 2Q s/ vaga"
                                  />
                                </label>
                                <label className="form-field">
                                  <span>Quartos</span>
                                  <input
                                    type="number"
                                    min="0"
                                    max="10"
                                    value={candidate.bedrooms ?? ""}
                                    onChange={(event) =>
                                      patchCandidate(selected, index, { bedrooms: event.target.value ? Number(event.target.value) : undefined })
                                    }
                                  />
                                </label>
                                <label className="form-field">
                                  <span>Vaga</span>
                                  <select
                                    value={candidate.parking === undefined || candidate.parking === "unknown" ? "unknown" : candidate.parking ? "yes" : "no"}
                                    onChange={(event) =>
                                      patchCandidate(selected, index, {
                                        parking: event.target.value === "unknown" ? "unknown" : event.target.value === "yes",
                                      })
                                    }
                                  >
                                    <option value="unknown">A confirmar</option>
                                    <option value="yes">Com vaga</option>
                                    <option value="no">Sem vaga</option>
                                  </select>
                                </label>
                                <label className="form-field">
                                  <span>Bairro</span>
                                  <input
                                    value={candidate.neighborhood ?? ""}
                                    onChange={(event) => patchCandidate(selected, index, { neighborhood: event.target.value })}
                                    placeholder="Confirmar"
                                  />
                                </label>
                                <label className="form-field">
                                  <span>Região</span>
                                  <select
                                    value={candidate.region ?? "Zona Norte"}
                                    onChange={(event) =>
                                      patchCandidate(selected, index, { region: event.target.value as PortfolioUnit["region"] })
                                    }
                                  >
                                    {REGIONS.map((item) => (
                                      <option key={item}>{item}</option>
                                    ))}
                                  </select>
                                </label>
                                <label className="form-field">
                                  <span>Área (m²), se constar</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.1"
                                    value={candidate.areaM2 ?? ""}
                                    onChange={(event) =>
                                      patchCandidate(selected, index, { areaM2: event.target.value ? Number(event.target.value) : undefined })
                                    }
                                  />
                                </label>
                                <label className="form-field">
                                  <span>Entrega informada</span>
                                  <input
                                    value={candidate.deliveryText}
                                    onChange={(event) => patchCandidate(selected, index, { deliveryText: event.target.value })}
                                    placeholder="Ex.: Entrega 2028"
                                  />
                                </label>
                                <label className="form-field">
                                  <span>Mês (se constar)</span>
                                  <select
                                    value={candidate.deliveryMonth ?? ""}
                                    onChange={(event) =>
                                      patchCandidate(selected, index, {
                                        deliveryMonth: event.target.value ? Number(event.target.value) : undefined,
                                      })
                                    }
                                  >
                                    <option value="">Não informado</option>
                                    {MONTHS.map((name, i) => (
                                      <option key={i + 1} value={i + 1}>
                                        {name}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className="form-field">
                                  <span>Ano (se constar)</span>
                                  <input
                                    type="number"
                                    min="2026"
                                    max="2040"
                                    value={candidate.deliveryYear ?? ""}
                                    onChange={(event) =>
                                      patchCandidate(selected, index, {
                                        deliveryYear: event.target.value ? Number(event.target.value) : undefined,
                                      })
                                    }
                                    placeholder="—"
                                  />
                                </label>
                                <label className="form-field">
                                  <span>Avaliação MCMV ref. (opcional)</span>
                                  <div className="money-control">
                                    <span>R$</span>
                                    <CurrencyInput
                                      value={candidate.appraisalCents?.mcmv ?? null}
                                      onChange={(value) =>
                                        patchCandidate(selected, index, {
                                          appraisalCents: value
                                            ? { ...(candidate.appraisalCents ?? {}), mcmv: value }
                                            : undefined,
                                        })
                                      }
                                      min="0"
                                      placeholder="0,00"
                                    />
                                  </div>
                                </label>
                              </div>

                              {matches.length > 0 && (
                                <div className="version-review-panel">
                                  <div className="section-heading">
                                    <div>
                                      <span className="eyebrow">POSSÍVEL VERSÃO JÁ CADASTRADA</span>
                                      <h4>Compare antes de decidir</h4>
                                    </div>
                                  </div>
                                  {matches.length > 1 && (
                                    <label className="form-field">
                                      <span>Escolha qual registro substituir (se for a mesma variante)</span>
                                      <select
                                        value={chosenMatch?.id ?? ""}
                                        onChange={(event) =>
                                          setVersionSelections((current) => ({ ...current, [selectionKey]: event.target.value }))
                                        }
                                      >
                                        {matches.map((unit) => (
                                          <option key={unit.id} value={unit.id}>
                                            {unit.typology} · {unit.sourceDate} · {unit.active === false ? "inativa" : "ativa"} · {unit.source}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  )}
                                  <div className="version-compare-row">
                                    <div>
                                      <strong>Nova tabela · aguardando confirmação</strong>
                                      <span>
                                        {selected.tableDate || "Data não confirmada"} · {selected.name}
                                      </span>
                                      <b>{formatBRL(candidate.priceCents)}</b>
                                    </div>
                                    {chosenMatch && (
                                      <div>
                                        <strong>Versão cadastrada · {chosenMatch.active === false ? "INATIVA" : "ATIVA"}</strong>
                                        <span>
                                          {chosenMatch.sourceDate} · {chosenMatch.source}
                                        </span>
                                        <b>{formatBRL(chosenMatch.priceCents ?? chosenMatch.priceLowCents ?? null)}</b>
                                      </div>
                                    )}
                                  </div>
                                  {!exactVariant && (
                                    <p className="small-note">
                                      O projeto parece coincidir, mas a tipologia não é exatamente equivalente; cadastre como
                                      variação separada para não inativar outra planta.
                                    </p>
                                  )}
                                  {exactVariant && comparison !== "newer" && (
                                    <p className="small-note">
                                      A data desta importação não é posterior à versão ativa mais recente. A versão ativa não
                                      será substituída.
                                    </p>
                                  )}
                                </div>
                              )}

                              <div className="candidate-footer">
                                <label className="check-field">
                                  <input
                                    type="checkbox"
                                    checked={candidate.confirmed}
                                    disabled={Boolean(candidate.addedUnitId)}
                                    onChange={(event) => patchCandidate(selected, index, { confirmed: event.target.checked })}
                                  />
                                  <span>
                                    {candidate.addedUnitId
                                      ? "Unidade cadastrada no catálogo local."
                                      : "Conferi preço, variante, data e identificação no arquivo original."}
                                  </span>
                                </label>
                                {candidate.addedUnitId ? (
                                  <button className="button button-quiet button-small" disabled>
                                    <Check size={13} /> Adicionado
                                  </button>
                                ) : (
                                  <div className="form-actions">
                                    {matches.length === 0 ? (
                                      <button
                                        className="button button-quiet button-small"
                                        disabled={!canAdd}
                                        onClick={() => addCandidateToCatalog(selected, index, "new")}
                                      >
                                        <Plus size={13} /> Cadastrar nova unidade
                                      </button>
                                    ) : (
                                      <>
                                        {canSupersede && chosenMatch && (
                                          <button
                                            className="button button-primary button-small"
                                            disabled={!canAdd}
                                            onClick={() => addCandidateToCatalog(selected, index, "supersede", chosenMatch.id)}
                                          >
                                            Confirmar atualização e inativar anterior
                                          </button>
                                        )}
                                        {!exactVariant && (
                                          <button
                                            className="button button-quiet button-small"
                                            disabled={!canAdd}
                                            onClick={() => addCandidateToCatalog(selected, index, "new")}
                                          >
                                            <Plus size={13} /> Cadastrar como variação separada
                                          </button>
                                        )}
                                        {exactVariant && comparison !== "newer" && (
                                          <button
                                            className="button button-quiet button-small"
                                            disabled={!canAdd}
                                            onClick={() => addCandidateToCatalog(selected, index, "new")}
                                          >
                                            <Plus size={13} /> Registrar apenas no histórico (inativa)
                                          </button>
                                        )}
                                        {exactVariant && chosenMatch?.active === false && dateComparison === "newer" && !activeExactMatch && (
                                          <button
                                            className="button button-primary button-small"
                                            disabled={!canAdd}
                                            onClick={() => addCandidateToCatalog(selected, index, "new")}
                                          >
                                            <Plus size={13} /> Ativar versão mais nova
                                          </button>
                                        )}
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      className="button button-quiet button-small danger-quiet"
                                      onClick={() => {
                                        patchDocument(selected.id, {
                                          candidatePrices: selected.candidatePrices.filter((_, i) => i !== index),
                                        });
                                      }}
                                    >
                                      <Trash2 size={13} /> Descartar linha
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="no-candidates">
                    <AlertCircle size={18} />
                    <div>
                      <strong>{selected.candidatePrices.length ? "Nenhum item neste filtro." : "Nenhum valor detectável."}</strong>
                      <p>
                        {selected.candidatePrices.length
                          ? "Altere o filtro acima para ver os demais candidatos."
                          : "Confira o original e cadastre a unidade manualmente no Catálogo. Nenhum preço foi inventado."}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <details className="raw-text-details">
                <summary>Ver / corrigir texto extraído</summary>
                <textarea
                  rows={11}
                  value={selected.rawText}
                  onChange={(event) => patchDocument(selected.id, { rawText: event.target.value, status: "draft" })}
                  placeholder="O texto extraído aparecerá aqui."
                />
              </details>
              <div className="form-footer">
                <span className="small-note">Revisão local não confirma preço vigente ou disponibilidade.</span>
                <button className="button button-primary" onClick={() => markReviewed(selected)}>
                  <Check size={15} /> Marcar revisão concluída
                </button>
              </div>
            </>
          ) : (
            <div className="document-empty">
              <div className="empty-illustration">
                <FileText size={25} />
              </div>
              <strong>Escolha ou importe um documento para revisar.</strong>
              <p>Os valores detectados nunca são adicionados automaticamente ao catálogo.</p>
              <button type="button" className="button button-primary button-small" onClick={() => fileRef.current?.click()}>
                <Upload size={14} /> Selecionar PDF ou imagem
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
