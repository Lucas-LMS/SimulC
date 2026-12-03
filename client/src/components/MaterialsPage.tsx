import { useMemo, useRef, useState } from "react";
import {
  ExternalLink,
  FileText,
  Film,
  FolderLock,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  List,
  LoaderCircle,
  Lock,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { User } from "firebase/auth";
import type { MaterialCategory, PrivateMaterialItem, WorkspaceData } from "../lib/models";
import type { AppToast } from "../pages/Home";
import {
  detectMaterialCategory,
  matchMaterialToProject,
  MATERIAL_CATEGORY_META,
  normalizeCatalogKey,
  reclassifyMaterials,
  sanitizeExternalDriveUrl,
} from "../lib/materials";
import { extractCoversFromLocalMaterials } from "../lib/bookCovers";
import {
  deleteLocalMaterialEntry,
  getLocalMaterialBlob,
  saveLocalMaterialBatch,
  type LocalFileHandleLike,
  type StoredMaterialEntry,
} from "../lib/fileStore";
import { createId, isSafeMaterialMime } from "../lib/storage";
import "../styles/modules.css";

interface Props {
  workspace: WorkspaceData;
  setWorkspace: Dispatch<SetStateAction<WorkspaceData>>;
  cloudUser: User | null;
  onLogin: () => void;
  projectCovers?: Record<string, string>;
  onCoversUpdated?: () => void;
  onOpenMaterial?: (item: PrivateMaterialItem) => void;
  onNotify: (toast: AppToast) => void;
}

interface DirectoryHandleLike {
  kind: "directory";
  name: string;
  values: () => AsyncIterable<LocalFileHandleLike | DirectoryHandleLike>;
}

const ALLOWED_EXT_RE = /\.(pdf|jpe?g|png|webp|mp4|mov|webm|m4v)$/i;
const IGNORED_DIR_RE = /\b(crm|leads?|cliente|backup|old|lixo)\b/i;
const MAX_DIRECT_COPY_BYTES = 50 * 1024 * 1024;

const bytesLabel = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : bytes >= 1024 * 1024 * 1024
      ? `${(bytes / 1024 / 1024 / 1024).toFixed(2).replace(".", ",")} GB`
      : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;

const CATEGORY_OPTIONS: MaterialCategory[] = ["tabelas", "masterplans", "books", "videos", "outros"];

async function walkDirectoryHandles(
  dirHandle: DirectoryHandleLike,
  prefix = "",
  depth = 0,
): Promise<Array<{ handle: LocalFileHandleLike; relativePath: string }>> {
  if (depth > 4) return [];
  const results: Array<{ handle: LocalFileHandleLike; relativePath: string }> = [];
  for await (const entry of dirHandle.values()) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "directory") {
      if (IGNORED_DIR_RE.test(entry.name)) continue;
      const nested = await walkDirectoryHandles(entry, rel, depth + 1);
      results.push(...nested);
    } else if (entry.kind === "file" && ALLOWED_EXT_RE.test(entry.name)) {
      results.push({ handle: entry, relativePath: rel });
    }
  }
  return results;
}

export default function MaterialsPage({
  workspace,
  setWorkspace,
  cloudUser,
  projectCovers = {},
  onCoversUpdated,
  onOpenMaterial,
  onNotify,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [categoryFilter, setCategoryFilter] = useState<MaterialCategory | "all">("all");
  const [projectFilter, setProjectFilter] = useState("");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [uploadCategory, setUploadCategory] = useState<MaterialCategory | "auto">("auto");
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [openingId, setOpeningId] = useState<string | null>(null);

  const [booksUrl, setBooksUrl] = useState(workspace.driveLinks?.booksUrl ?? "");
  const [tabelasUrl, setTabelasUrl] = useState(workspace.driveLinks?.tabelasUrl ?? "");
  const [masterplansUrl, setMasterplansUrl] = useState(workspace.driveLinks?.masterplansUrl ?? "");
  const [videosUrl, setVideosUrl] = useState(workspace.driveLinks?.videosUrl ?? "");

  const supportsDirectoryPicker = typeof window !== "undefined" && "showDirectoryPicker" in window;
  const materials = workspace.materials ?? [];
  const projectOptions = useMemo(
    () => ["Geral", ...[...new Set(workspace.portfolio.map((u) => u.project))].sort((a, b) => a.localeCompare(b, "pt-BR"))],
    [workspace.portfolio],
  );

  const counts = useMemo(() => {
    const map: Record<MaterialCategory, number> = { tabelas: 0, masterplans: 0, books: 0, videos: 0, outros: 0 };
    for (const item of materials) map[item.category] += 1;
    return map;
  }, [materials]);

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return materials
      .filter((item) => {
        if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
        if (projectFilter && item.projectKey !== projectFilter) return false;
        if (!term) return true;
        return `${item.name} ${item.projectKey} ${MATERIAL_CATEGORY_META[item.category].label}`
          .toLocaleLowerCase("pt-BR")
          .includes(term);
      })
      .sort(
        (a, b) =>
          MATERIAL_CATEGORY_META[a.category].order - MATERIAL_CATEGORY_META[b.category].order ||
          a.projectKey.localeCompare(b.projectKey, "pt-BR") ||
          b.uploadedAt.localeCompare(a.uploadedAt),
      );
  }, [materials, categoryFilter, projectFilter, search]);

  const linkLocalDirectory = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: (opts?: { mode?: "read" }) => Promise<DirectoryHandleLike> })
      .showDirectoryPicker;
    if (!picker) {
      onNotify({ kind: "info", text: "Seu navegador não suporta vínculo de pasta; use 'Adicionar arquivos locais'." });
      return;
    }
    setBusy(true);
    setStatusText("Lendo arquivos da pasta selecionada…");
    try {
      const dir = await picker({ mode: "read" });
      const found = await walkDirectoryHandles(dir, dir.name);
      if (!found.length) {
        onNotify({ kind: "info", text: "Nenhum PDF ou imagem encontrado nessa pasta." });
        return;
      }

      const existingKeys = new Set(materials.map((item) => `${item.name.toLowerCase()}|${item.category}`));
      const newItems: PrivateMaterialItem[] = [];
      const handleEntries: Array<{ id: string; entry: StoredMaterialEntry }> = [];

      for (let i = 0; i < found.length; i += 1) {
        const { handle, relativePath } = found[i];
        const category = uploadCategory === "auto" ? detectMaterialCategory(handle.name, relativePath) : uploadCategory;
        const dedupKey = `${handle.name.toLowerCase()}|${category}`;
        if (existingKeys.has(dedupKey)) continue;
        existingKeys.add(dedupKey);

        setStatusText(`Indexando ${i + 1}/${found.length}: ${handle.name}…`);
        let sizeBytes = 0;
        let mimeType = handle.name.toLowerCase().endsWith(".pdf")
          ? "application/pdf"
          : /\.(mp4|m4v)$/i.test(handle.name)
            ? "video/mp4"
            : /\.webm$/i.test(handle.name)
              ? "video/webm"
              : /\.mov$/i.test(handle.name)
                ? "video/quicktime"
                : "image/jpeg";
        try {
          const file = await handle.getFile();
          sizeBytes = file.size;
          if (file.type) mimeType = file.type;
        } catch {
          // Mantém tamanho 0 se não puder ler metadados agora.
        }
        if (!isSafeMaterialMime(mimeType, handle.name)) continue;

        const id = createId("mat");
        handleEntries.push({ id, entry: handle });
        newItems.push({
          id,
          name: handle.name,
          category,
          projectKey: matchMaterialToProject(handle.name, workspace.portfolio),
          storagePath: `local:${id}`,
          sizeBytes,
          mimeType,
          uploadedAt: new Date().toISOString(),
        });
      }

      if (handleEntries.length) {
        await saveLocalMaterialBatch(handleEntries);
        const merged = [...newItems, ...(workspace.materials ?? [])];
        setWorkspace((current) => ({
          ...current,
          materials: [...newItems, ...(current.materials ?? [])],
        }));
        const createdCovers = await extractCoversFromLocalMaterials(merged, projectCovers, setStatusText);
        if (Object.keys(createdCovers).length) onCoversUpdated?.();
      }

      onNotify({
        kind: "success",
        text: newItems.length
          ? `${newItems.length} material(is) vinculado(s) direto do disco com capas de Books extraídas localmente.`
          : "Todos os arquivos dessa pasta já estavam vinculados na biblioteca.",
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      onNotify({
        kind: "error",
        text: error instanceof Error ? error.message : "Não foi possível vincular a pasta local.",
      });
    } finally {
      setBusy(false);
      setStatusText("");
    }
  };

  const addLocalFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    const files = Array.from(fileList).filter((file) => ALLOWED_EXT_RE.test(file.name));
    if (!files.length) {
      onNotify({ kind: "error", text: "Selecione apenas arquivos PDF, imagem ou vídeo (MP4, MOV, WebM)." });
      return;
    }
    const oversized = files.filter((file) => file.size > MAX_DIRECT_COPY_BYTES);
    const smallFiles = files.filter((file) => file.size <= MAX_DIRECT_COPY_BYTES);
    if (!smallFiles.length && oversized.length) {
      onNotify({
        kind: "info",
        text: "Vídeos grandes (>50 MB) devem ser adicionados via 'Vincular pasta local' para rodar direto do disco sem ocupar espaço no navegador.",
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setBusy(true);
    setStatusText(`Salvando ${smallFiles.length} arquivo(s) localmente no navegador…`);
    try {
      const newItems: PrivateMaterialItem[] = [];
      const entries: Array<{ id: string; entry: StoredMaterialEntry }> = [];
      for (const file of smallFiles) {
        const id = createId("mat");
        const category = uploadCategory === "auto" ? detectMaterialCategory(file.name) : uploadCategory;
        entries.push({ id, entry: file });
        newItems.push({
          id,
          name: file.name,
          category,
          projectKey: matchMaterialToProject(file.name, workspace.portfolio),
          storagePath: `local:${id}`,
          sizeBytes: file.size,
          mimeType: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "video/mp4"),
          uploadedAt: new Date().toISOString(),
        });
      }
      await saveLocalMaterialBatch(entries);
      const merged = [...newItems, ...(workspace.materials ?? [])];
      setWorkspace((current) => ({
        ...current,
        materials: [...newItems, ...(current.materials ?? [])],
      }));
      const createdCovers = await extractCoversFromLocalMaterials(merged, projectCovers, setStatusText);
      if (Object.keys(createdCovers).length) onCoversUpdated?.();
      onNotify({
        kind: "success",
        text: oversized.length
          ? `${newItems.length} arquivo(s) salvo(s); ${oversized.length} vídeo(s) >50 MB ignorado(s) (use 'Vincular pasta local').`
          : `${newItems.length} arquivo(s) adicionado(s) à biblioteca local.`,
      });
    } catch (error) {
      onNotify({
        kind: "error",
        text: error instanceof Error ? error.message : "Não foi possível salvar os arquivos localmente.",
      });
    } finally {
      setBusy(false);
      setStatusText("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const fallbackDriveUrlFor = (category: MaterialCategory): string | undefined => {
    if (category === "books") return workspace.driveLinks?.booksUrl;
    if (category === "masterplans") return workspace.driveLinks?.masterplansUrl;
    if (category === "videos") return workspace.driveLinks?.videosUrl;
    if (category === "tabelas") return workspace.driveLinks?.tabelasUrl;
    return workspace.driveLinks?.tabelasUrl ?? workspace.driveLinks?.booksUrl;
  };

  const openMaterial = async (item: PrivateMaterialItem) => {
    if (onOpenMaterial) {
      onOpenMaterial(item);
      return;
    }
    setOpeningId(item.id);
    try {
      if (item.storagePath.startsWith("local:")) {
        const localId = item.storagePath.slice("local:".length);
        const blob = await getLocalMaterialBlob(localId, item.mimeType, item.name);
        if (blob) {
          const url = URL.createObjectURL(blob);
          window.open(url, "_blank", "noopener,noreferrer");
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
          return;
        }
        const driveFallback = fallbackDriveUrlFor(item.category);
        if (driveFallback) {
          window.open(driveFallback, "_blank", "noopener,noreferrer");
          onNotify({
            kind: "info",
            text: "Arquivo vinculado em outro dispositivo; abrindo sua pasta privada do Google Drive.",
          });
          return;
        }
        onNotify({
          kind: "info",
          text: "Este arquivo está vinculado no computador de origem. Vincule a pasta neste dispositivo ou salve seus links do Google Drive acima.",
        });
        return;
      }

      if (!cloudUser) {
        onNotify({ kind: "error", text: "Conecte sua conta Google para abrir arquivos da nuvem." });
        return;
      }
      const firebase = await import("../lib/firebase");
      const url = await firebase.getPrivateMaterialUrl(item.storagePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      onNotify({
        kind: "error",
        text: error instanceof Error ? error.message : "Não foi possível abrir este material.",
      });
    } finally {
      setOpeningId(null);
    }
  };

  const removeMaterial = async (item: PrivateMaterialItem) => {
    if (!window.confirm(`Remover "${item.name}" da sua biblioteca privada? (O arquivo no seu computador NÃO é apagado.)`)) return;
    try {
      if (item.storagePath.startsWith("local:")) {
        await deleteLocalMaterialEntry(item.storagePath.slice("local:".length)).catch(() => undefined);
      } else if (cloudUser) {
        const firebase = await import("../lib/firebase");
        await firebase.deletePrivateMaterial(item.storagePath).catch(() => undefined);
      }
      setWorkspace((current) => ({
        ...current,
        materials: (current.materials ?? []).filter((entry) => entry.id !== item.id),
      }));
      onNotify({ kind: "info", text: `"${item.name}" removido da biblioteca.` });
    } catch {
      onNotify({ kind: "error", text: "Não foi possível remover este material." });
    }
  };

  const updateProjectKey = (id: string, projectKey: string) => {
    setWorkspace((current) => ({
      ...current,
      materials: (current.materials ?? []).map((item) => (item.id === id ? { ...item, projectKey } : item)),
    }));
  };

  const handleReclassify = () => {
    if (!materials.length) return;
    const next = reclassifyMaterials(materials, workspace.portfolio);
    setWorkspace((current) => ({ ...current, materials: next }));
    onNotify({ kind: "success", text: "Vínculos de empreendimentos e categorias recalculados sem falsos positivos." });
  };

  const handleGenerateCovers = async () => {
    if (!materials.length) return;
    setBusy(true);
    setStatusText("Extraindo capas (página 1) dos Books locais…");
    try {
      const created = await extractCoversFromLocalMaterials(materials, projectCovers, setStatusText);
      const count = Object.keys(created).length;
      if (count > 0) {
        onCoversUpdated?.();
        onNotify({
          kind: "success",
          text: `${count} capa(s) de empreendimento extraída(s) dos Books locais para a vitrine.`,
        });
      } else {
        onNotify({
          kind: "info",
          text: "Todas as capas disponíveis nos Books vinculados já estão salvas localmente.",
        });
      }
    } finally {
      setBusy(false);
      setStatusText("");
    }
  };

  const saveDriveLinks = () => {
    const next = {
      ...(sanitizeExternalDriveUrl(booksUrl) ? { booksUrl: sanitizeExternalDriveUrl(booksUrl) } : {}),
      ...(sanitizeExternalDriveUrl(tabelasUrl) ? { tabelasUrl: sanitizeExternalDriveUrl(tabelasUrl) } : {}),
      ...(sanitizeExternalDriveUrl(masterplansUrl) ? { masterplansUrl: sanitizeExternalDriveUrl(masterplansUrl) } : {}),
      ...(sanitizeExternalDriveUrl(videosUrl) ? { videosUrl: sanitizeExternalDriveUrl(videosUrl) } : {}),
    };
    setWorkspace((current) => ({
      ...current,
      driveLinks: Object.keys(next).length ? next : undefined,
    }));
    onNotify({ kind: "success", text: "Atalhos privados do Google Drive salvos (sincronizam no Plano Spark gratuito)." });
  };

  return (
    <div className="page-stack materials-page">
      <div className="page-heading page-heading-row">
        <div>
          <div className="eyebrow">BIBLIOTECA PRIVADA · 100% GRATUITA (PLANO SPARK)</div>
          <h1>
            Books, Masterplans, Tabelas <em>e Vídeos</em>
          </h1>
          <p>
            No PC, vincule suas pastas locais direto do disco (inclusive vídeos MP4 em alta sem copiar nem ocupar o
            navegador). No celular, use seus atalhos privados do Google Drive sincronizados na conta Google.
          </p>
        </div>
      </div>

      <div className="catalog-caveat">
        <span className="caveat-stamp">
          <Lock size={14} />
        </span>
        <div>
          <strong>Uso interno e sigilo comercial preservados (sem custo de Storage).</strong>
          <p>
            Nenhum PDF é enviado ao GitHub Pages nem a servidores públicos. O vínculo local lê direto do seu disco no
            navegador (ignorando pastas de CRM/leads e planilhas) e os links do Drive ficam apenas no seu espaço
            privado. Nada entra no Modo Apresentação, Card PNG ou WhatsApp do cliente.
          </p>
        </div>
      </div>

      <section className="panel materials-upload-panel">
        <div className="materials-upload-controls">
          <label className="form-field">
            <span>Categoria ao vincular</span>
            <select
              value={uploadCategory}
              onChange={(event) => setUploadCategory(event.target.value as MaterialCategory | "auto")}
            >
              <option value="auto">Detectar automaticamente pelo nome/pasta</option>
              <option value="books">Books</option>
              <option value="masterplans">Masterplans</option>
              <option value="tabelas">Tabelas e Campanhas</option>
              <option value="videos">Vídeos</option>
              <option value="outros">Outros materiais</option>
            </select>
          </label>
          <div className="materials-upload-trigger">
            <div className="diff-batch-actions">
              {supportsDirectoryPicker && (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={busy}
                  onClick={() => void linkLocalDirectory()}
                >
                  {busy ? <LoaderCircle size={15} className="spin" /> : <FolderOpen size={15} />}
                  {busy ? "Indexando…" : "Vincular pasta local (recomendado)"}
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,.pdf,.mp4,.mov,.webm,.m4v"
                multiple
                hidden
                onChange={(event) => void addLocalFiles(event.target.files)}
              />
              <button
                type="button"
                className={supportsDirectoryPicker ? "button button-quiet" : "button button-primary"}
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} /> Selecionar arquivos
              </button>
              {materials.length > 0 && (
                <>
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={busy}
                    onClick={handleReclassify}
                    title="Corrige vínculos antigos de empreendimento com o algoritmo mais preciso"
                  >
                    <RefreshCw size={14} /> Reclassificar vínculos
                  </button>
                  <button
                    type="button"
                    className="button button-quiet"
                    disabled={busy}
                    onClick={() => void handleGenerateCovers()}
                    title="Renderiza localmente a página 1 dos Books para ilustrar os cards de Empreendimentos"
                  >
                    <ImageIcon size={14} /> Capas dos Books ({Object.keys(projectCovers).length})
                  </button>
                </>
              )}
            </div>
            <small>
              Aponte para a pasta <code>Cury Construtora</code> (ou <code>Books</code>, <code>Masterplans</code>,{" "}
              <code>Tabelas</code>). Cada PDF é associado automaticamente ao empreendimento.
            </small>
          </div>
        </div>
        {statusText && (
          <div className="field-note">
            <LoaderCircle size={14} className="spin" />
            <span>{statusText}</span>
          </div>
        )}
      </section>

      <section className="panel materials-drive-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">ACESSO NO CELULAR E EM STAND (GRATUITO NO SPARK)</span>
            <h2>Atalhos privados do Google Drive</h2>
          </div>
          <button type="button" className="button button-primary button-small" onClick={saveDriveLinks}>
            Salvar atalhos
          </button>
        </div>
        <p className="small-note">
          Salvos apenas no seu workspace privado (sincronizam no Firestore gratuito do Plano Spark) — nunca no código
          público. Se abrir um material no celular, o SimulC usa automaticamente a pasta correspondente do Drive.
        </p>
        <div className="form-grid materials-drive-grid">
          <label className="form-field">
            <span>Pasta de Books (HTTPS)</span>
            <div className="drive-input-row">
              <input
                type="url"
                value={booksUrl}
                onChange={(e) => setBooksUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
              />
              {workspace.driveLinks?.booksUrl && (
                <a
                  className="button button-quiet button-small"
                  href={workspace.driveLinks.booksUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Abrir <ExternalLink size={13} />
                </a>
              )}
            </div>
          </label>
          <label className="form-field">
            <span>Pasta de Tabelas (HTTPS)</span>
            <div className="drive-input-row">
              <input
                type="url"
                value={tabelasUrl}
                onChange={(e) => setTabelasUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
              />
              {workspace.driveLinks?.tabelasUrl && (
                <a
                  className="button button-quiet button-small"
                  href={workspace.driveLinks.tabelasUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Abrir <ExternalLink size={13} />
                </a>
              )}
            </div>
          </label>
          <label className="form-field">
            <span>Pasta de Masterplans (HTTPS)</span>
            <div className="drive-input-row">
              <input
                type="url"
                value={masterplansUrl}
                onChange={(e) => setMasterplansUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
              />
              {workspace.driveLinks?.masterplansUrl && (
                <a
                  className="button button-quiet button-small"
                  href={workspace.driveLinks.masterplansUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Abrir <ExternalLink size={13} />
                </a>
              )}
            </div>
          </label>
          <label className="form-field">
            <span>Pasta de Vídeos (HTTPS)</span>
            <div className="drive-input-row">
              <input
                type="url"
                value={videosUrl}
                onChange={(e) => setVideosUrl(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
              />
              {workspace.driveLinks?.videosUrl && (
                <a
                  className="button button-quiet button-small"
                  href={workspace.driveLinks.videosUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Abrir <ExternalLink size={13} />
                </a>
              )}
            </div>
          </label>
        </div>
      </section>

      <div className="catalog-toolbar panel materials-toolbar">
        <div className="materials-category-pills">
          <div className="materials-category-pills" role="tablist" aria-label="Filtrar por categoria">
            <button
              type="button"
              role="tab"
              aria-selected={categoryFilter === "all"}
              className={`mode-pill ${categoryFilter === "all" ? "active" : ""}`}
              onClick={() => setCategoryFilter("all")}
            >
              Todas ({materials.length})
            </button>
            {CATEGORY_OPTIONS.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={categoryFilter === cat}
                className={`mode-pill ${categoryFilter === cat ? "active" : ""}`}
                onClick={() => setCategoryFilter(cat)}
              >
                {MATERIAL_CATEGORY_META[cat].shortLabel} ({counts[cat]})
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={projectFilter === "Geral"}
            className={`mode-pill ${projectFilter === "Geral" ? "active" : ""}`}
            onClick={() => setProjectFilter((current) => (current === "Geral" ? "" : "Geral"))}
          >
            Sem empreendimento (Geral)
          </button>
        </div>
        <div className="materials-toolbar-controls">
          <div className="search-field catalog-search">
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar material por nome ou empreendimento…"
              aria-label="Buscar na biblioteca privada"
            />
          </div>
          <label className="filter-select">
            <select
              aria-label="Filtrar por empreendimento"
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
            >
              <option value="">Todos os empreendimentos</option>
              {projectOptions.map((proj) => (
                <option key={proj} value={proj}>
                  {proj}
                </option>
              ))}
            </select>
          </label>
          <div className="catalog-view-toggle" role="group" aria-label="Modo de visualização">
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === "grid" ? "active" : ""}`}
              onClick={() => setViewMode("grid")}
              title="Visualização em galeria"
            >
              <LayoutGrid size={14} /> Galeria
            </button>
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === "table" ? "active" : ""}`}
              onClick={() => setViewMode("table")}
              title="Visualização em tabela"
            >
              <List size={14} /> Lista
            </button>
          </div>
          <span className="result-count">{filtered.length} arquivo(s)</span>
        </div>
      </div>

      {filtered.length ? (
        viewMode === "grid" ? (
          <div className="materials-gallery-grid">
            {filtered.map((item) => {
              const coverUrl =
                item.projectKey && item.projectKey !== "Geral"
                  ? projectCovers[normalizeCatalogKey(item.projectKey)]
                  : undefined;
              const isVideo = item.category === "videos";
              return (
                <article key={item.id} className="panel material-gallery-card">
                  <button
                    type="button"
                    className={`material-card-thumb ${isVideo ? "is-video" : ""}`}
                    disabled={openingId === item.id}
                    onClick={() => void openMaterial(item)}
                  >
                    {coverUrl && !isVideo ? (
                      <img src={coverUrl} alt={item.name} loading="lazy" />
                    ) : (
                      <div className="material-thumb-placeholder">
                        {isVideo ? <Film size={26} /> : item.mimeType.startsWith("image/") ? <ImageIcon size={24} /> : <FileText size={24} />}
                      </div>
                    )}
                    <span className={`governance-pill material-thumb-badge ${isVideo ? "tone-promo" : "tone-neutral"}`}>
                      {isVideo && <Play size={10} />}
                      {MATERIAL_CATEGORY_META[item.category].shortLabel}
                    </span>
                    {isVideo && (
                      <span className="material-play-overlay" aria-hidden="true">
                        <Play size={18} />
                      </span>
                    )}
                  </button>
                  <div className="material-card-body">
                    <strong title={item.name}>{item.name}</strong>
                    <small>
                      {item.storagePath.startsWith("local:") ? "Pasta local" : "Nuvem"} ·{" "}
                      {item.sizeBytes > 0 ? bytesLabel(item.sizeBytes) : "—"} ·{" "}
                      {new Date(item.uploadedAt).toLocaleDateString("pt-BR")}
                    </small>
                    <select
                      aria-label={`Empreendimento de ${item.name}`}
                      className="material-project-select"
                      value={item.projectKey}
                      onChange={(event) => updateProjectKey(item.id, event.target.value)}
                    >
                      {projectOptions.map((proj) => (
                        <option key={proj} value={proj}>
                          {proj}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="material-card-actions">
                    <button
                      type="button"
                      className="button button-quiet button-small"
                      disabled={openingId === item.id}
                      onClick={() => void openMaterial(item)}
                    >
                      {openingId === item.id ? (
                        <LoaderCircle size={13} className="spin" />
                      ) : isVideo ? (
                        <Play size={13} />
                      ) : (
                        <FileText size={13} />
                      )}
                      {isVideo ? "Assistir" : "Abrir"}
                    </button>
                    <button
                      type="button"
                      className="icon-button danger-quiet"
                      aria-label={`Remover ${item.name}`}
                      onClick={() => void removeMaterial(item)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
        <div className="panel catalog-table-panel">
          <div className="compare-table-wrap">
            <table className="compare-table catalog-list-table">
              <thead>
                <tr>
                  <th>Categoria</th>
                  <th>Arquivo</th>
                  <th>Empreendimento vinculado</th>
                  <th>Tamanho</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span className={`governance-pill ${item.category === "videos" ? "tone-promo" : "tone-neutral"}`}>
                        {item.category === "videos" && <Film size={11} />}
                        {MATERIAL_CATEGORY_META[item.category].shortLabel}
                      </span>
                    </td>
                    <td>
                      <strong>{item.name}</strong>
                      <small>
                        {item.storagePath.startsWith("local:") ? "Pasta local" : "Nuvem"} ·{" "}
                        {new Date(item.uploadedAt).toLocaleDateString("pt-BR")}
                      </small>
                    </td>
                    <td>
                      <select
                        aria-label={`Empreendimento de ${item.name}`}
                        className="material-project-select"
                        value={item.projectKey}
                        onChange={(event) => updateProjectKey(item.id, event.target.value)}
                      >
                        {projectOptions.map((proj) => (
                          <option key={proj} value={proj}>
                            {proj}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>{item.sizeBytes > 0 ? bytesLabel(item.sizeBytes) : "—"}</td>
                    <td>
                      <div className="catalog-table-actions">
                        <button
                          type="button"
                          className="button button-quiet button-small"
                          disabled={openingId === item.id}
                          onClick={() => void openMaterial(item)}
                        >
                          {openingId === item.id ? (
                            <LoaderCircle size={13} className="spin" />
                          ) : item.category === "videos" ? (
                            <Play size={13} />
                          ) : (
                            <FileText size={13} />
                          )}
                          {item.category === "videos" ? "Assistir" : "Abrir"}
                        </button>
                        <button
                          type="button"
                          className="icon-button danger-quiet"
                          aria-label={`Remover ${item.name}`}
                          onClick={() => void removeMaterial(item)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        )
      ) : (
        <section className="panel catalog-empty">
          <FolderLock size={20} />
          <p>
            {materials.length
              ? "Nenhum material corresponde aos filtros selecionados."
              : "Sua biblioteca privada ainda está vazia. Vincule sua pasta local para indexar Books, Masterplans e Tabelas instantaneamente."}
          </p>
          {!materials.length && (
            <button
              type="button"
              className="button button-primary button-small"
              onClick={() => (supportsDirectoryPicker ? void linkLocalDirectory() : fileInputRef.current?.click())}
            >
              <FolderOpen size={14} /> {supportsDirectoryPicker ? "Vincular pasta local" : "Selecionar arquivos"}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
