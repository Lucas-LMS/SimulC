import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeftRight,
  BookOpenCheck,
  Building2,
  Calculator,
  Check,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Cloud,
  FileSpreadsheet,
  FileSearch,
  FolderLock,
  Home as HomeIcon,
  Info,
  LoaderCircle,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  UserRound,
  Users,
  WalletCards,
  X,
} from "lucide-react";
import type { BrokerProfile, ClientProfile, PrivateMaterialItem, SimulationRecord, SimulationStatus, WorkspaceData } from "../lib/models";
import {
  consumeBackupParseWarnings,
  consumeLoadRecoveryWarning,
  downloadBackup,
  loadWorkspace,
  parseBackupFile,
  sanitizeWorkspace,
  saveWorkspace,
} from "../lib/storage";
import { clientPriceProfileToSimulation } from "../lib/clientPriceProfile";
import { duplicateSimulationRecord, makeNewSimulation } from "../lib/simulations";
import Dashboard from "../components/Dashboard";
import {
  getLocalMaterialBlob,
  listAutomaticBackups,
  listProjectCovers,
  saveAutomaticBackup,
  type AutomaticBackup,
} from "../lib/fileStore";
import type { User } from "firebase/auth";

const SimulatorPage = lazy(() => import("../components/SimulatorPage"));
const ClientsPage = lazy(() => import("../components/ClientsPage"));
const CatalogPage = lazy(() => import("../components/CatalogPage"));
const ImportPage = lazy(() => import("../components/ImportPage"));
const ComparePage = lazy(() => import("../components/ComparePage"));
const RecommendationsPage = lazy(() => import("../components/RecommendationsPage"));
const MaterialsPage = lazy(() => import("../components/MaterialsPage"));
const SupportHubPage = lazy(() => import("../components/SupportHubPage"));
const TriagePage = lazy(() => import("../components/TriagePage"));
const DossiePage = lazy(() => import("../components/DossiePage"));

export type PageKey =
  | "inicio"
  | "triagem"
  | "simulador"
  | "clientes"
  | "catalogo"
  | "dossie"
  | "importar"
  | "biblioteca"
  | "apoio"
  | "comparar"
  | "recomendacoes"
  | "configuracoes";

export interface AppToast {
  kind: "success" | "error" | "info";
  text: string;
}

const VALID_PAGES = new Set<PageKey>([
  "inicio",
  "triagem",
  "simulador",
  "clientes",
  "catalogo",
  "dossie",
  "importar",
  "biblioteca",
  "apoio",
  "comparar",
  "recomendacoes",
  "configuracoes",
]);

const CLOUD_CHOICE_KEY = "cury-cloud-first-choice-v1";
const CLOUD_EVER_CONNECTED_KEY = "cury-cloud-enabled-v1";
const AUTO_BACKUP_INTERVAL_MS = 5 * 60 * 1000;

const NAVIGATION = [
  { id: "inicio" as const, title: "Visão geral", icon: HomeIcon, group: "ATENDIMENTO" },
  { id: "triagem" as const, title: "Triagem guiada", icon: ClipboardList, group: "ATENDIMENTO" },
  { id: "simulador" as const, title: "Simular fluxo", icon: Calculator, group: "ATENDIMENTO" },
  { id: "clientes" as const, title: "Clientes", icon: Users, group: "ATENDIMENTO" },
  { id: "catalogo" as const, title: "Empreendimentos", icon: Building2, group: "PORTFÓLIO & BASE" },
  { id: "dossie" as const, title: "Dossiê inteligente", icon: FileSearch, group: "PORTFÓLIO & BASE" },
  { id: "importar" as const, title: "Importar tabela", icon: FileSpreadsheet, group: "PORTFÓLIO & BASE" },
  { id: "biblioteca" as const, title: "Biblioteca privada", icon: FolderLock, group: "PORTFÓLIO & BASE" },
  { id: "apoio" as const, title: "Apoio & Playbook", icon: BookOpenCheck, group: "PORTFÓLIO & BASE" },
  { id: "recomendacoes" as const, title: "Recomendações", icon: WalletCards, group: "DECISÃO" },
  { id: "comparar" as const, title: "Comparar simulações", icon: ArrowLeftRight, group: "DECISÃO" },
];

const NAV_GROUPS = ["ATENDIMENTO", "PORTFÓLIO & BASE", "DECISÃO"] as const;

const readPageFromHash = (): PageKey => {
  const hash = window.location.hash.replace(/^#\/?/, "") as PageKey;
  return VALID_PAGES.has(hash) ? hash : "inicio";
};

const brokerInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "CF";
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase("pt-BR");
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase("pt-BR");
};

function Logo() {
  return (
    <div className="brand-lockup" aria-label="SimulC — Real Estate Intelligence">
      <span className="brand-symbol" aria-hidden="true">
        <span />
        <i />
      </span>
      <span className="brand-wordmark">
        SIMUL<span>C</span>
        <small>REAL ESTATE INTELLIGENCE</small>
      </span>
    </div>
  );
}

function AppSidebar({
  page,
  setPage,
  compact,
  onClose,
  cloudUser,
  brokerProfile,
  counts,
  isOnline,
}: {
  page: PageKey;
  setPage: (page: PageKey) => void;
  compact?: boolean;
  onClose?: () => void;
  cloudUser: User | null;
  brokerProfile?: BrokerProfile;
  counts?: Partial<Record<PageKey, number>>;
  isOnline: boolean;
}) {
  const brokerName = brokerProfile?.name?.trim() || "Lucas Silva";
  const brokerSubtitle = brokerProfile?.creci?.trim() || "Consultoria imobiliária";

  return (
    <aside
      className={`app-sidebar ${compact ? "compact" : ""}`}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="sidebar-top">
        <Logo />
        <button className="icon-button sidebar-close" aria-label="Fechar menu" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <nav className="sidebar-nav" aria-label="Navegação principal">
        {NAV_GROUPS.map((group) => (
          <div className="sidebar-group" key={group}>
            <div className="sidebar-group-label">{group}</div>
            {NAVIGATION.filter((item) => item.group === group).map(({ id, title, icon: Icon }) => {
              const badge = counts?.[id];
              return (
                <button
                  key={id}
                  className={`nav-item ${page === id ? "active" : ""}`}
                  aria-current={page === id ? "page" : undefined}
                  onClick={() => setPage(id)}
                >
                  <Icon size={17} strokeWidth={1.85} />
                  <span>{title}</span>
                  {badge !== undefined && badge > 0 && <span className="nav-badge">{badge}</span>}
                  {page === id && <span className="nav-current" />}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="local-status" role={!isOnline ? "status" : undefined}>
          <ShieldCheck size={16} />
          <span>
            {!isOnline
              ? "Offline (modo local ativo)"
              : cloudUser
                ? `Conta Google: ${cloudUser.email ?? "conectada"}`
                : "Dados salvos neste dispositivo"}
          </span>
        </div>
        <button
          className={`nav-item ${page === "configuracoes" ? "active" : ""}`}
          aria-current={page === "configuracoes" ? "page" : undefined}
          onClick={() => setPage("configuracoes")}
        >
          <Settings2 size={17} strokeWidth={1.85} />
          <span>Dados e backup</span>
          {page === "configuracoes" && <span className="nav-current" />}
        </button>
        <button
          type="button"
          className="consultant-card consultant-card-button"
          title="Editar perfil do corretor em Dados e backup"
          onClick={() => setPage("configuracoes")}
        >
          <div className="consultant-avatar">{brokerInitials(brokerName)}</div>
          <div>
            <strong>{brokerName}</strong>
            <small>{brokerSubtitle}</small>
          </div>
          <span
            className="online-dot"
            style={isOnline ? undefined : { background: "#d97706", boxShadow: "none" }}
            title={isOnline ? "Online" : "Offline (modo local ativo)"}
            aria-label={isOnline ? "Online" : "Offline (modo local ativo)"}
          />
        </button>
        <div
          className="sidebar-version"
          style={{ fontSize: 11, color: "var(--ink-muted, #64748b)", padding: "2px 10px 0", opacity: 0.78 }}
        >
          SimulC v1.0.0
        </div>
      </div>
    </aside>
  );
}

function SettingsPage({
  workspace,
  setWorkspace,
  onReplaceWorkspace,
  cloudUser,
  cloudStatus,
  cloudError,
  firebaseConfigured,
  onLogin,
  onLogout,
  onNotify,
}: {
  workspace: WorkspaceData;
  setWorkspace: React.Dispatch<React.SetStateAction<WorkspaceData>>;
  onReplaceWorkspace: (incoming: WorkspaceData) => void;
  cloudUser: User | null;
  cloudStatus: "off" | "loading" | "syncing" | "synced" | "error";
  cloudError: string;
  firebaseConfigured: boolean;
  onLogin: () => void;
  onLogout: () => void;
  onNotify: (toast: AppToast) => void;
}) {
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [backups, setBackups] = useState<AutomaticBackup[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const [brokerName, setBrokerName] = useState(workspace.brokerProfile?.name ?? "Lucas Silva");
  const [brokerCreci, setBrokerCreci] = useState(workspace.brokerProfile?.creci ?? "");
  const [brokerPhone, setBrokerPhone] = useState(workspace.brokerProfile?.phone ?? "");

  useEffect(() => {
    void listAutomaticBackups()
      .then(setBackups)
      .catch(() => setBackups([]));
  }, []);

  const saveBrokerProfile = () => {
    const cleanName = brokerName.trim() || "Lucas Silva";
    setWorkspace((current) => ({
      ...current,
      brokerProfile: {
        name: cleanName,
        creci: brokerCreci.trim() || undefined,
        phone: brokerPhone.trim() || undefined,
      },
    }));
    onNotify({ kind: "success", text: "Perfil do corretor atualizado para WhatsApp e propostas." });
  };

  const restoreAutomatic = async (backup: AutomaticBackup) => {
    try {
      const incoming = sanitizeWorkspace(JSON.parse(backup.workspaceJson));
      if (
        !window.confirm(
          `Restaurar cópia automática de ${new Date(backup.createdAt).toLocaleString("pt-BR")} e substituir os dados atuais? (Uma cópia de segurança do estado atual será salva antes.)`,
        )
      ) {
        return;
      }
      await saveAutomaticBackup(JSON.stringify(workspace)).catch(() => {});
      onReplaceWorkspace(incoming);
      onNotify({ kind: "success", text: "Cópia automática restaurada neste navegador." });
    } catch {
      onNotify({ kind: "error", text: "Não foi possível restaurar esta cópia automática." });
    }
  };

  const restore = async (file: File | undefined) => {
    if (!file) return;
    setRestoreBusy(true);
    try {
      const incoming = await parseBackupFile(file);
      const proceed = window.confirm(
        `Este backup tem ${incoming.clients.length} clientes, ${incoming.portfolio.length} unidades, ${incoming.simulations.length} simulações e ${incoming.documents.length} documentos. Substituir os dados atuais? (Uma cópia de segurança do estado atual será salva antes.)`,
      );
      if (!proceed) return;
      await saveAutomaticBackup(JSON.stringify(workspace)).catch(() => {});
      onReplaceWorkspace(incoming);
      const warnings = consumeBackupParseWarnings();
      onNotify({
        kind: warnings.length ? "info" : "success",
        text: warnings.length ? `Backup restaurado com avisos: ${warnings[0]}` : "Backup JSON restaurado com sucesso.",
      });
    } catch (error) {
      onNotify({
        kind: "error",
        text: error instanceof Error ? error.message : "Não foi possível ler o backup.",
      });
    } finally {
      setRestoreBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="page-stack settings-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PREFERÊNCIAS E PORTABILIDADE</div>
          <h1>Seus dados, sob seu controle.</h1>
          <p>
            {cloudUser
              ? "Seu espaço de trabalho está associado à sua conta Google e protegido por regras individuais de acesso."
              : "Personalize sua assinatura, exporte backups JSON ou conecte sua conta Google para sincronizar entre dispositivos."}
          </p>
        </div>
      </div>

      <section className="panel settings-panel settings-broker-panel">
        <div className="settings-icon">
          <UserRound size={20} />
        </div>
        <div className="settings-copy">
          <h2>Perfil do corretor (assinatura)</h2>
          <p>Usado nas mensagens de WhatsApp, na barra lateral e no cabeçalho de impressão/PDF das propostas.</p>
          <div className="form-grid broker-profile-grid">
            <label className="form-field">
              <span>Nome completo</span>
              <input
                value={brokerName}
                onChange={(event) => setBrokerName(event.target.value)}
                placeholder="Ex.: Lucas Silva"
              />
            </label>
            <label className="form-field">
              <span>CRECI (opcional)</span>
              <input
                value={brokerCreci}
                onChange={(event) => setBrokerCreci(event.target.value)}
                placeholder="Ex.: CRECI-RJ 00000"
              />
            </label>
            <label className="form-field">
              <span>Telefone / WhatsApp (opcional)</span>
              <input
                type="tel"
                value={brokerPhone}
                onChange={(event) => setBrokerPhone(event.target.value)}
                placeholder="(21) 99999-0000"
              />
            </label>
          </div>
          <div className="broker-profile-actions">
            <button type="button" className="button button-primary button-small" onClick={saveBrokerProfile}>
              <Check size={14} /> Salvar perfil do corretor
            </button>
          </div>
        </div>
      </section>

      <section className="panel settings-panel">
        <div className="settings-icon">
          <Cloud size={20} />
        </div>
        <div className="settings-copy">
          <h2>Sincronização privada entre dispositivos</h2>
          <p>
            Guarde uma cópia privada na sua conta Google para continuar o trabalho em outro computador ou celular.
            Somente a sua conta autenticada tem acesso.
          </p>
          <span className="privacy-note">
            {!firebaseConfigured
              ? "Aguardando configuração do Firebase do projeto."
              : cloudUser
                ? `Conectado como ${cloudUser.email ?? "conta Google"} · ${
                    cloudStatus === "synced"
                      ? "sincronizado"
                      : cloudStatus === "error"
                        ? "erro de sincronização"
                        : cloudStatus === "loading"
                          ? "carregando dados…"
                          : cloudStatus === "syncing"
                            ? "sincronizando…"
                            : "pronto"
                  }`
                : "Entre com Google para ativar a sincronização privada."}
          </span>
          {cloudError && <div className="inline-status error-status">{cloudError}</div>}
        </div>
        {cloudUser ? (
          <button className="button button-quiet" onClick={onLogout}>
            Sair da conta
          </button>
        ) : (
          <button
            className="button button-primary"
            disabled={!firebaseConfigured}
            title={!firebaseConfigured ? "Configure o Firebase para habilitar esta opção" : "Entrar com Google"}
            onClick={onLogin}
          >
            <Cloud size={16} /> Conectar Google
          </button>
        )}
      </section>

      <section className="panel settings-panel">
        <div className="settings-icon">
          <ShieldCheck size={20} />
        </div>
        <div className="settings-copy">
          <h2>Armazenamento local</h2>
          <p>
            Clientes, unidades, simulações e rascunhos importados ficam salvos neste dispositivo. Limpar os dados do
            navegador pode removê-los.
          </p>
          <span className="privacy-note">Funciona 100% offline sem precisar de conta conectada.</span>
        </div>
      </section>

      <section className="panel settings-panel">
        <div className="settings-icon amber">
          <ArrowDownToLine size={20} />
        </div>
        <div className="settings-copy">
          <h2>Exportar um backup</h2>
          <p>Salve um arquivo JSON com clientes, catálogo, simulações, perfil e textos extraídos.</p>
          <p className="small-note">PDFs e imagens originais não entram no JSON; guarde-os separadamente.</p>
        </div>
        <button
          className="button button-primary"
          onClick={() => {
            downloadBackup(workspace);
            onNotify({ kind: "success", text: "Backup JSON baixado." });
          }}
        >
          <ArrowDownToLine size={16} /> Exportar backup
        </button>
      </section>

      <section className="panel settings-panel">
        <div className="settings-icon">
          <RefreshCw size={20} />
        </div>
        <div className="settings-copy">
          <h2>Cópias automáticas neste navegador</h2>
          <p>
            Até 10 pontos de restauração automáticos são guardados localmente para recuperação rápida em caso de
            alteração acidental. Para segurança definitiva entre aparelhos, use o backup JSON ou a conta Google.
          </p>
          {backups.length === 0 ? (
            <small>Nenhuma cópia automática registrada ainda.</small>
          ) : (
            backups.map((backup) => (
              <div className="backup-row" key={backup.key}>
                <span>{new Date(backup.createdAt).toLocaleString("pt-BR")}</span>
                <button className="text-button" onClick={() => restoreAutomatic(backup)}>
                  Restaurar
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="panel settings-panel">
        <div className="settings-icon">
          <RefreshCw size={20} />
        </div>
        <div className="settings-copy">
          <h2>Restaurar um backup</h2>
          <p>Importar um arquivo JSON substitui os dados atuais deste navegador após sua confirmação.</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(event) => void restore(event.target.files?.[0])}
        />
        <button className="button button-quiet" disabled={restoreBusy} onClick={() => inputRef.current?.click()}>
          {restoreBusy ? "Lendo…" : "Escolher backup"}
        </button>
      </section>

      <section className="reference-alert">
        <CircleHelp size={18} />
        <div>
          <strong>Sobre a base Cury · SimulC v1.0.0</strong>
          <p>
            O catálogo inicial está marcado como referência de nov/2026. Confirme preço, unidade, tabela e entrega no
            espelho oficial antes de usar com o cliente. Este aplicativo não consulta disponibilidade ao vivo nem
            substitui contrato ou aprovação.
          </p>
        </div>
      </section>
    </div>
  );
}

export default function Home() {
  const [workspace, setWorkspace] = useState<WorkspaceData>(() => loadWorkspace());
  const [page, setPageState] = useState<PageKey>(() => readPageFromHash());
  const [activeClientId, setActiveClientId] = useState("");
  const [activeSimulation, setActiveSimulation] = useState<SimulationRecord | null>(null);
  const [dossierProjectName, setDossierProjectName] = useState<string>("");
  const [mobileNav, setMobileNav] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [dark, setDark] = useState(() => window.localStorage.getItem("cury-fluxo-theme") === "dark");
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudWatchEnabled, setCloudWatchEnabled] = useState(
    () => window.localStorage.getItem(CLOUD_EVER_CONNECTED_KEY) === "1",
  );
  const [firebaseConfigured, setFirebaseConfigured] = useState(true);
  const [cloudStatus, setCloudStatus] = useState<"off" | "loading" | "syncing" | "synced" | "error">("off");
  const [cloudError, setCloudError] = useState("");
  const [toast, setToast] = useState<AppToast | null>(null);
  const [projectCovers, setProjectCovers] = useState<Record<string, string>>({});
  const toastTimerRef = useRef<number | null>(null);
  const skipNextCloudWriteRef = useRef(false);

  const reloadProjectCovers = useCallback(() => {
    void listProjectCovers()
      .then(setProjectCovers)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    reloadProjectCovers();
  }, [reloadProjectCovers]);
  const lastAutoBackupRef = useRef<number>(0);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const notify = useCallback((next: AppToast) => {
    setToast(next);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, next.kind === "error" ? 6000 : 3500);
  }, []);

  useEffect(() => {
    const recoveryWarning = consumeLoadRecoveryWarning();
    if (recoveryWarning) notify({ kind: "error", text: recoveryWarning });
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, [notify]);

  const setPage = useCallback((next: PageKey) => {
    setPageState(next);
    const targetHash = `#${next}`;
    if (window.location.hash !== targetHash) {
      window.history.pushState(null, "", targetHash);
    }
    if (next === "configuracoes" || next === "biblioteca") setCloudWatchEnabled(true);
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setPageState(readPageFromHash());
      setMobileNav(false);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    setMobileNav(false);
  }, [page]);

  useEffect(() => {
    if (!mobileNav) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileNav(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileNav]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const replaceWorkspaceCleanly = useCallback((incoming: WorkspaceData) => {
    setWorkspace(incoming);
    setActiveClientId("");
    setActiveSimulation(null);
    window.localStorage.removeItem("simulc-triage-draft-v1");
  }, []);

  useEffect(() => {
    if (!cloudWatchEnabled) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    let readyTimer: number | null = null;
    void import("../lib/firebase")
      .then((firebase) => {
        if (!active) return;
        setFirebaseConfigured(firebase.firebaseConfigured);
        unsubscribe = firebase.watchCloudAuth((user) => {
          if (!active) return;
          setCloudUser(user);
          setCloudError("");
          if (!user) {
            if (readyTimer !== null) {
              window.clearTimeout(readyTimer);
              readyTimer = null;
            }
            skipNextCloudWriteRef.current = false;
            setCloudReady(false);
            setCloudStatus("off");
            return;
          }
          window.localStorage.setItem(CLOUD_EVER_CONNECTED_KEY, "1");
          setCloudReady(false);
          setCloudStatus("loading");
          void firebase
            .readCloudWorkspace(user.uid)
            .then(async (remote) => {
              if (!active) return;
              const local = workspaceRef.current;
              const hasLocalData =
                local.clients.length > 0 ||
                local.simulations.length > 0 ||
                local.documents.length > 0 ||
                (local.materials?.length ?? 0) > 0 ||
                (local.stands?.length ?? 0) > 0 ||
                (local.faq?.length ?? 0) > 0 ||
                Boolean(local.brokerProfile?.name);
              const choiceKey = `${CLOUD_CHOICE_KEY}:${user.uid}`;
              const hasChosenCloudSource = window.localStorage.getItem(choiceKey) === "done";
              if (remote) {
                const latestTs = (w: WorkspaceData): number => {
                  let max = 0;
                  const check = (iso?: string) => {
                    if (!iso) return;
                    const t = Date.parse(iso);
                    if (Number.isFinite(t) && t > max) max = t;
                  };
                  for (const c of w.clients) check(c.updatedAt);
                  for (const s of w.simulations) check(s.updatedAt);
                  for (const d of w.documents) check(d.importedAt);
                  for (const m of w.materials ?? []) check(m.uploadedAt);
                  return max;
                };
                const localNewer = hasLocalData && latestTs(local) > latestTs(remote);
                const shouldLoadRemote =
                  !hasLocalData ||
                  (hasChosenCloudSource &&
                    (!localNewer ||
                      window.confirm(
                        "Este navegador possui alterações locais mais recentes que a nuvem. Carregar a nuvem mesmo assim e substituir as alterações locais?",
                      ))) ||
                  (!hasChosenCloudSource &&
                    window.confirm(
                      "Encontramos dados nesta conta Google. Carregar a nuvem e substituir o espaço de trabalho local?",
                    ));

                if (shouldLoadRemote) {
                  if (hasLocalData) {
                    await saveAutomaticBackup(JSON.stringify(local)).catch(() => {});
                  }
                  const mergedRemote = firebase.mergeRemotePreservingLocalRawText
                    ? firebase.mergeRemotePreservingLocalRawText(remote, local)
                    : remote;
                  skipNextCloudWriteRef.current = true;
                  replaceWorkspaceCleanly(mergedRemote);
                  if (readyTimer !== null) window.clearTimeout(readyTimer);
                  readyTimer = window.setTimeout(() => {
                    if (active) setCloudReady(true);
                  }, 250);
                  setCloudStatus("synced");
                  window.localStorage.setItem(choiceKey, "done");
                } else if (
                  window.confirm(
                    "Enviar os dados locais para esta conta Google e substituir os dados que já estão na nuvem?",
                  )
                ) {
                  setCloudReady(true);
                  setCloudStatus("syncing");
                  window.localStorage.setItem(choiceKey, "done");
                } else {
                  setCloudReady(false);
                  setCloudStatus("off");
                  await firebase.logoutCloud();
                }
              } else if (
                hasLocalData &&
                !hasChosenCloudSource &&
                !window.confirm(
                  "Esta conta ainda não tem dados. Enviar o espaço de trabalho deste navegador para a nuvem privada?",
                )
              ) {
                setCloudReady(false);
                setCloudStatus("off");
                await firebase.logoutCloud();
              } else {
                setCloudReady(true);
                setCloudStatus("synced");
                window.localStorage.setItem(choiceKey, "done");
              }
            })
            .catch((error) => {
              if (!active) return;
              console.error("Falha ao carregar dados da nuvem", error);
              const msg = error instanceof Error ? error.message : "Falha ao carregar dados da nuvem.";
              setCloudError(msg);
              setCloudStatus("error");
            });
        });
      })
      .catch((error) => {
        if (!active) return;
        console.error("Firebase indisponível; o app continuará no armazenamento local.", error);
        setCloudStatus("error");
      });
    return () => {
      active = false;
      if (readyTimer !== null) window.clearTimeout(readyTimer);
      unsubscribe?.();
    };
  }, [cloudWatchEnabled, replaceWorkspaceCleanly]);

  useEffect(() => {
    if (!cloudUser || !cloudReady) {
      if (cloudUser && !cloudReady && skipNextCloudWriteRef.current) {
        // Only consume skipNextCloudWriteRef if we just applied remote; if user edits before 250ms,
        // keep cloud sync responsive once readyTimer fires by clearing skip only when no local edit occurred.
      }
      return;
    }
    if (skipNextCloudWriteRef.current) {
      skipNextCloudWriteRef.current = false;
      return;
    }
    let active = true;
    setCloudStatus("syncing");
    const timer = window.setTimeout(() => {
      void import("../lib/firebase")
        .then((firebase) => firebase.writeCloudWorkspace(cloudUser.uid, workspace))
        .then(() => {
          if (!active) return;
          setCloudError("");
          setCloudStatus("synced");
        })
        .catch((error) => {
          if (!active) return;
          console.error("Falha ao sincronizar dados", error);
          const msg = error instanceof Error ? error.message : "Erro ao sincronizar com a nuvem.";
          setCloudError(msg);
          setCloudStatus("error");
          notify({ kind: "error", text: msg });
        });
    }, 900);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [workspace, cloudUser, cloudReady, notify]);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    window.localStorage.setItem("cury-fluxo-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      const saved = saveWorkspace(workspace);
      setSaveState(saved ? "saved" : "error");
      const now = Date.now();
      if (saved && now - lastAutoBackupRef.current >= AUTO_BACKUP_INTERVAL_MS) {
        lastAutoBackupRef.current = now;
        void saveAutomaticBackup(JSON.stringify(workspace)).catch((error) =>
          console.warn("Snapshot automático indisponível", error),
        );
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [workspace]);

  const updateClient = (client: ClientProfile) => {
    setWorkspace((current) => {
      const exists = current.clients.some((item) => item.id === client.id);
      return {
        ...current,
        clients: exists ? current.clients.map((item) => (item.id === client.id ? client : item)) : [client, ...current.clients],
      };
    });
  };

  const startSimulation = (clientId = activeClientId, propertyId = workspace.portfolio[0]?.id ?? "") => {
    const client = workspace.clients.find((c) => c.id === clientId);
    const unit = workspace.portfolio.find((u) => u.id === propertyId);
    const basePrice = unit?.priceCents ?? unit?.priceLowCents ?? null;
    const simulation: SimulationRecord = {
      ...makeNewSimulation(clientId, propertyId),
      ...(client?.priceProfile ? clientPriceProfileToSimulation(client.priceProfile, basePrice) : {}),
    };
    setActiveSimulation(simulation);
    setActiveClientId(clientId);
    setPage("simulador");
  };

  const addSimulationToComparison = (clientId: string, propertyId: string, comparisonGroupId?: string) => {
    const simulation = makeNewSimulation(clientId, propertyId, comparisonGroupId);
    setActiveSimulation(simulation);
    setActiveClientId(clientId);
    setPage("simulador");
  };

  const loadSimulation = (simulation: SimulationRecord) => {
    setActiveSimulation(simulation);
    setActiveClientId(simulation.clientId);
    setPage("simulador");
  };

  const saveSimulation = (simulation: SimulationRecord) => {
    setWorkspace((current) => {
      const exists = current.simulations.some((item) => item.id === simulation.id);
      return {
        ...current,
        simulations: exists
          ? current.simulations.map((item) => (item.id === simulation.id ? simulation : item))
          : [simulation, ...current.simulations],
      };
    });
    setActiveSimulation(simulation);
    setActiveClientId(simulation.clientId);
  };

  const duplicateSimulation = (simulation: SimulationRecord) => {
    const copy = duplicateSimulationRecord(simulation);
    setWorkspace((current) => ({ ...current, simulations: [copy, ...current.simulations] }));
    setActiveSimulation(copy);
    setActiveClientId(copy.clientId);
    setPage("simulador");
    notify({ kind: "success", text: "Simulação duplicada como novo cenário." });
  };

  const deleteSimulation = (simulationId: string) => {
    setWorkspace((current) => ({
      ...current,
      simulations: current.simulations.filter((item) => item.id !== simulationId),
    }));
    if (activeSimulation?.id === simulationId) setActiveSimulation(null);
    notify({ kind: "info", text: "Simulação excluída." });
  };

  const updateSimulationStatus = (simulationId: string, status: SimulationStatus) => {
    const now = new Date().toISOString();
    setWorkspace((current) => ({
      ...current,
      simulations: current.simulations.map((item) =>
        item.id === simulationId
          ? {
              ...item,
              status,
              updatedAt: now,
              origin: status !== "rascunho" ? undefined : item.origin,
              lossReason: status === "perdida" ? item.lossReason : undefined,
            }
          : item,
      ),
    }));
    if (activeSimulation?.id === simulationId) {
      setActiveSimulation((current) =>
        current
          ? {
              ...current,
              status,
              updatedAt: now,
              origin: status !== "rascunho" ? undefined : current.origin,
              lossReason: status === "perdida" ? current.lossReason : undefined,
            }
          : current,
      );
    }
  };

  const sidebarCounts = useMemo(
    () => ({
      clientes: workspace.clients.length,
      catalogo: workspace.portfolio.filter((u) => u.active !== false).length,
      biblioteca: workspace.materials?.length ?? 0,
      comparar: workspace.simulations.filter((s) => s.origin !== "lead_recommendation").length,
    }),
    [workspace.clients.length, workspace.portfolio, workspace.materials, workspace.simulations],
  );

  const [activeVideo, setActiveVideo] = useState<{ item: PrivateMaterialItem; url: string } | null>(null);

  const closeActiveVideo = useCallback(() => {
    setActiveVideo((current) => {
      if (current?.url.startsWith("blob:")) URL.revokeObjectURL(current.url);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!activeVideo) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeActiveVideo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeVideo, closeActiveVideo]);

  const openPrivateMaterial = useCallback(
    (item: PrivateMaterialItem) => {
      const isVideo = item.category === "videos" || /\.(mp4|mov|webm|m4v|mkv)$/i.test(item.name);
      if (item.storagePath.startsWith("local:")) {
        const localId = item.storagePath.slice("local:".length);
        void getLocalMaterialBlob(localId, item.mimeType, item.name)
          .then((blob) => {
            if (blob) {
              const url = URL.createObjectURL(blob);
              if (isVideo) {
                setActiveVideo((prev) => {
                  if (prev?.url.startsWith("blob:")) URL.revokeObjectURL(prev.url);
                  return { item, url };
                });
                return;
              }
              window.open(url, "_blank", "noopener,noreferrer");
              window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
              return;
            }
            const driveLinks = workspaceRef.current.driveLinks;
            const driveUrl =
              item.category === "books"
                ? driveLinks?.booksUrl
                : item.category === "masterplans"
                  ? driveLinks?.masterplansUrl
                  : item.category === "videos"
                    ? driveLinks?.videosUrl
                    : item.category === "tabelas"
                      ? driveLinks?.tabelasUrl
                      : driveLinks?.tabelasUrl ?? driveLinks?.booksUrl;
            if (driveUrl) {
              window.open(driveUrl, "_blank", "noopener,noreferrer");
              notify({ kind: "info", text: "Abrindo sua pasta privada do Google Drive neste dispositivo." });
              return;
            }
            notify({
              kind: "info",
              text: "Material vinculado em outro dispositivo. Abra pela Biblioteca privada ou salve seus atalhos do Google Drive.",
            });
          })
          .catch((error) => {
            notify({
              kind: "error",
              text: error instanceof Error ? error.message : "Não foi possível abrir o arquivo local.",
            });
          });
        return;
      }

      if (!cloudUser) {
        notify({ kind: "error", text: "Conecte sua conta Google em Biblioteca privada para abrir este PDF." });
        return;
      }
      void import("../lib/firebase")
        .then((firebase) => firebase.getPrivateMaterialUrl(item.storagePath))
        .then((url) => {
          window.open(url, "_blank", "noopener,noreferrer");
        })
        .catch((error) => {
          notify({
            kind: "error",
            text: error instanceof Error ? error.message : "Não foi possível abrir o material privado.",
          });
        });
    },
    [cloudUser, notify],
  );

  const connectGoogle = () => {
    setCloudWatchEnabled(true);
    void import("../lib/firebase")
      .then((firebase) => firebase.loginWithGoogle())
      .catch((error) =>
        notify({
          kind: "error",
          text: error instanceof Error ? error.message : "Não foi possível entrar com Google.",
        }),
      );
  };

  const disconnectGoogle = () => {
    const uid = cloudUser?.uid;
    void import("../lib/firebase").then((firebase) => firebase.logoutCloud());
    window.localStorage.removeItem(CLOUD_EVER_CONNECTED_KEY);
    if (uid) window.localStorage.removeItem(`${CLOUD_CHOICE_KEY}:${uid}`);
    setCloudWatchEnabled(false);
    setCloudReady(false);
    setCloudStatus("off");
    notify({ kind: "info", text: "Conta Google desconectada. Os dados locais continuam neste navegador." });
  };

  const pageTitle = NAVIGATION.find((item) => item.id === page)?.title ?? "Dados e backup";
  const latestUpdate = useMemo(() => {
    const date = new Date();
    return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(date);
  }, []);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const activeClient = useMemo(
    () => workspace.clients.find((c) => c.id === activeClientId) ?? null,
    [workspace.clients, activeClientId],
  );

  useEffect(() => {
    const onGlobalKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCmdOpen((open) => !open);
        setCmdQuery("");
        return;
      }
      if (event.key === "Escape" && cmdOpen) {
        setCmdOpen(false);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [cmdOpen]);

  const cmdResults = useMemo(() => {
    const term = cmdQuery.trim().toLocaleLowerCase("pt-BR");
    const pages = NAVIGATION.filter((n) => !term || n.title.toLocaleLowerCase("pt-BR").includes(term)).slice(0, 5);
    const clients = workspace.clients
      .filter((c) => !term || `${c.name} ${c.phone}`.toLocaleLowerCase("pt-BR").includes(term))
      .slice(0, 4);
    const projects = [...new Map(workspace.portfolio.filter((u) => u.active !== false).map((u) => [u.project, u])).values()]
      .filter((u) => !term || `${u.project} ${u.neighborhood} ${u.region}`.toLocaleLowerCase("pt-BR").includes(term))
      .slice(0, 5);
    return { pages, clients, projects };
  }, [cmdQuery, workspace.clients, workspace.portfolio]);

  return (
    <div className="app-shell">
      <AppSidebar
        page={page}
        cloudUser={cloudUser}
        brokerProfile={workspace.brokerProfile}
        counts={sidebarCounts}
        isOnline={isOnline}
        setPage={(next) => {
          setPage(next);
          setMobileNav(false);
        }}
      />
      {mobileNav && (
        <div
          className="mobile-scrim"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
          onClick={() => setMobileNav(false)}
        >
          <AppSidebar
            page={page}
            cloudUser={cloudUser}
            brokerProfile={workspace.brokerProfile}
            counts={sidebarCounts}
            isOnline={isOnline}
            setPage={(next) => {
              setPage(next);
              setMobileNav(false);
            }}
            onClose={() => setMobileNav(false)}
            compact
          />
        </div>
      )}
      <main className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button mobile-menu" aria-label="Abrir menu" onClick={() => setMobileNav(true)}>
              <Menu size={20} />
            </button>
            <span className="breadcrumb-root">SimulC</span>
            <ChevronRight size={14} />
            <span className="breadcrumb-current">{pageTitle}</span>
          </div>
          <div className="topbar-right">
            {activeClient && (
              <span className="active-client-pill" title="Cliente selecionado para atendimento">
                <UserRound size={13} strokeWidth={1.85} />
                <span>{activeClient.name.split(" ")[0]}</span>
                <button
                  type="button"
                  aria-label="Limpar cliente ativo"
                  onClick={() => setActiveClientId("")}
                >
                  <X size={12} />
                </button>
              </span>
            )}
            <button
              type="button"
              className="topbar-cmd-btn"
              title="Busca rápida (Ctrl+K)"
              onClick={() => {
                setCmdOpen(true);
                setCmdQuery("");
              }}
            >
              <Search size={14} strokeWidth={1.85} />
              <span className="cmd-btn-label">Buscar</span>
              <kbd>Ctrl+K</kbd>
            </button>
            <button
              type="button"
              className="button button-primary button-small topbar-sim-btn"
              onClick={() => startSimulation(activeClientId)}
            >
              <Plus size={14} /> Simular
            </button>
            <span className="save-indicator">
              <span
                className={`save-dot ${
                  saveState === "saving" || cloudStatus === "syncing"
                    ? "saving"
                    : saveState === "error" || cloudStatus === "error"
                      ? "error"
                      : ""
                }`}
              />
              <span className="save-indicator-text">
                {cloudUser
                  ? cloudStatus === "synced"
                    ? "Nuvem sincronizada"
                    : cloudStatus === "error"
                      ? "Erro nuvem · local"
                      : cloudStatus === "loading"
                        ? "Carregando…"
                        : "Sincronizando…"
                  : "Salvo localmente"}
              </span>
            </span>
            <button
              className="icon-button theme-toggle"
              title={dark ? "Ativar tema claro" : "Ativar tema escuro"}
              aria-label={dark ? "Ativar tema claro" : "Ativar tema escuro"}
              onClick={() => setDark((current) => !current)}
            >
              {dark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <span className="topbar-date">{latestUpdate}</span>
          </div>
        </header>

        <div className="main-content">
          <Suspense
            fallback={
              <div className="page-stack" aria-busy="true" aria-label="Carregando módulo">
                <div className="panel page-loading-fallback">
                  <LoaderCircle size={20} className="spin" />
                  <span>Carregando módulo…</span>
                </div>
                <div className="metric-strip">
                  <div className="sc-skeleton" style={{ height: 108 }} />
                  <div className="sc-skeleton" style={{ height: 108 }} />
                  <div className="sc-skeleton" style={{ height: 108 }} />
                  <div className="sc-skeleton" style={{ height: 108 }} />
                </div>
                <div className="sc-skeleton" style={{ height: 260 }} />
              </div>
            }
          >
            {page === "inicio" && (
              <Dashboard
                workspace={workspace}
                onNavigate={setPage}
                onNewSimulation={() => startSimulation()}
                onSimulateUnit={(propertyId) => startSimulation(activeClientId, propertyId)}
                onSimulateClient={(clientId) => startSimulation(clientId)}
                onLoadSimulation={loadSimulation}
                onDuplicateSimulation={duplicateSimulation}
                onDeleteSimulation={deleteSimulation}
                onUpdateSimulationStatus={updateSimulationStatus}
              />
            )}
            {page === "triagem" && (
              <TriagePage
                workspace={workspace}
                activeClient={activeClient}
                onCreateClient={(client) => {
                  updateClient(client);
                  setActiveClientId(client.id);
                }}
                onUpdateClient={(client) => {
                  updateClient(client);
                  setActiveClientId(client.id);
                }}
                onSaveSimulationAndOpen={(simulation, client) => {
                  if (client) {
                    updateClient(client);
                    setActiveClientId(client.id);
                  }
                  setWorkspace((current) => {
                    const exists = current.simulations.some((s) => s.id === simulation.id);
                    return {
                      ...current,
                      simulations: exists
                        ? current.simulations.map((s) => (s.id === simulation.id ? simulation : s))
                        : [simulation, ...current.simulations],
                    };
                  });
                  setActiveSimulation(simulation);
                  setPage("simulador");
                }}
                onNavigate={setPage}
                onNotify={notify}
              />
            )}
            {page === "simulador" && (
              <SimulatorPage
                workspace={workspace}
                setWorkspace={setWorkspace}
                activeSimulation={activeSimulation}
                setActiveSimulation={setActiveSimulation}
                onSave={saveSimulation}
                onDuplicate={duplicateSimulation}
                onDelete={deleteSimulation}
                onClientSelected={setActiveClientId}
                onAddSimulation={addSimulationToComparison}
                onCreateClient={(client) => {
                  updateClient(client);
                  setActiveClientId(client.id);
                }}
                onOpenMaterial={openPrivateMaterial}
                onNavigate={setPage}
                projectCovers={projectCovers}
                onNotify={notify}
              />
            )}
            {page === "clientes" && (
              <ClientsPage
                workspace={workspace}
                setWorkspace={setWorkspace}
                onSimulate={(clientId) => startSimulation(clientId)}
                onSelectClient={setActiveClientId}
                onLoadSimulation={loadSimulation}
                onNavigate={setPage}
                onNotify={notify}
              />
            )}
            {page === "catalogo" && (
              <CatalogPage
                workspace={workspace}
                setWorkspace={setWorkspace}
                onSimulate={(propertyId) => startSimulation(activeClientId, propertyId)}
                onOpenMaterial={openPrivateMaterial}
                onOpenDossier={(projectName) => {
                  setDossierProjectName(projectName);
                  setPage("dossie");
                }}
                projectCovers={projectCovers}
                onNavigate={setPage}
                onNotify={notify}
              />
            )}
            {page === "dossie" && (
              <DossiePage
                workspace={workspace}
                setWorkspace={setWorkspace}
                initialProjectName={dossierProjectName}
                onSimulateUnit={(propertyId) => startSimulation(activeClientId, propertyId)}
                onNavigate={setPage}
                onNotify={notify}
              />
            )}
            {page === "importar" && <ImportPage workspace={workspace} setWorkspace={setWorkspace} />}
            {page === "biblioteca" && (
              <MaterialsPage
                workspace={workspace}
                setWorkspace={setWorkspace}
                cloudUser={cloudUser}
                onLogin={connectGoogle}
                projectCovers={projectCovers}
                onCoversUpdated={reloadProjectCovers}
                onOpenMaterial={openPrivateMaterial}
                onNotify={notify}
              />
            )}
            {page === "apoio" && (
              <SupportHubPage
                workspace={workspace}
                setWorkspace={setWorkspace}
                onNotify={notify}
              />
            )}
            {page === "recomendacoes" && (
              <RecommendationsPage
                workspace={workspace}
                activeClientId={activeClientId}
                onLoadSimulation={loadSimulation}
                onNavigate={setPage}
              />
            )}
            {page === "comparar" && (
              <ComparePage
                workspace={workspace}
                onLoadSimulation={loadSimulation}
                onNotify={notify}
                onNavigate={setPage}
              />
            )}
            {page === "configuracoes" && (
              <SettingsPage
                workspace={workspace}
                setWorkspace={setWorkspace}
                onReplaceWorkspace={replaceWorkspaceCleanly}
                cloudUser={cloudUser}
                cloudStatus={cloudStatus}
                cloudError={cloudError}
                firebaseConfigured={firebaseConfigured}
                onLogin={connectGoogle}
                onLogout={disconnectGoogle}
                onNotify={notify}
              />
            )}
          </Suspense>
        </div>

        <footer className="app-footer">
          <span>
            SIMULC <i>·</i> Real Estate Intelligence
          </span>
          <span>Base de catálogo: referência fornecida em nov/2026</span>
        </footer>
      </main>

      <nav className="mobile-bottom-nav no-print" aria-label="Atalhos rápidos mobile">
        {[
          { id: "inicio" as const, label: "Início", icon: HomeIcon },
          { id: "triagem" as const, label: "Triagem", icon: ClipboardList },
          { id: "simulador" as const, label: "Simular", icon: Calculator },
          { id: "catalogo" as const, label: "Imóveis", icon: Building2 },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`mobile-bottom-item ${page === id ? "active" : ""}`}
            aria-current={page === id ? "page" : undefined}
            onClick={() => setPage(id)}
          >
            <Icon size={18} strokeWidth={1.85} />
            <span>{label}</span>
          </button>
        ))}
        <button
          type="button"
          className={`mobile-bottom-item ${mobileNav ? "active" : ""}`}
          aria-expanded={mobileNav}
          aria-label="Abrir menu de navegação"
          onClick={() => setMobileNav(true)}
        >
          <Menu size={18} strokeWidth={1.85} />
          <span>Menu</span>
        </button>
      </nav>

      {cmdOpen && (
        <div className="cmd-backdrop no-print" role="dialog" aria-modal="true" aria-label="Busca rápida" onClick={() => setCmdOpen(false)}>
          <div className="cmd-palette" onClick={(e) => e.stopPropagation()}>
            <div className="cmd-input-row">
              <Search size={16} />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Ir para página, cliente ou empreendimento…"
              />
              <button type="button" className="icon-button" aria-label="Fechar busca" onClick={() => setCmdOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="cmd-results">
              {cmdResults.pages.length > 0 && (
                <div className="cmd-group">
                  <small>PÁGINAS</small>
                  {cmdResults.pages.map((p) => {
                    const Icon = p.icon;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className="cmd-item"
                        onClick={() => {
                          setPage(p.id);
                          setCmdOpen(false);
                        }}
                      >
                        <Icon size={15} /> <span>{p.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {cmdResults.clients.length > 0 && (
                <div className="cmd-group">
                  <small>CLIENTES (SELECIONAR & SIMULAR)</small>
                  {cmdResults.clients.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="cmd-item"
                      onClick={() => {
                        setActiveClientId(c.id);
                        setCmdOpen(false);
                        startSimulation(c.id);
                      }}
                    >
                      <UserRound size={15} /> <span>{c.name}</span>
                      <em>{c.phone || "Sem fone"}</em>
                    </button>
                  ))}
                </div>
              )}
              {cmdResults.projects.length > 0 && (
                <div className="cmd-group">
                  <small>EMPREENDIMENTOS (SIMULAR)</small>
                  {cmdResults.projects.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      className="cmd-item"
                      onClick={() => {
                        setCmdOpen(false);
                        startSimulation(activeClientId, u.id);
                      }}
                    >
                      <Building2 size={15} /> <span>{u.project}</span>
                      <em>{u.neighborhood || u.region}</em>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeVideo && (
        <div
          className="video-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="video-modal-title"
          onClick={closeActiveVideo}
        >
          <div className="video-modal-sheet" onClick={(event) => event.stopPropagation()}>
            <header className="video-modal-head">
              <div>
                <span className="eyebrow">{activeVideo.item.projectKey || "VÍDEO DO EMPREENDIMENTO"}</span>
                <h2 id="video-modal-title">{activeVideo.item.name}</h2>
              </div>
              <button
                type="button"
                className="drawer-close-pill"
                aria-label="Fechar player de vídeo"
                onClick={closeActiveVideo}
              >
                <X size={18} />
              </button>
            </header>
            <div className="video-modal-player-wrap">
              <video
                key={activeVideo.url}
                src={activeVideo.url}
                controls
                autoPlay
                playsInline
                className="video-modal-player"
              />
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`app-toast app-toast-${toast.kind}`}
          role="status"
          aria-live="polite"
        >
          {toast.kind === "error" ? (
            <AlertCircle size={16} />
          ) : toast.kind === "info" ? (
            <Info size={16} />
          ) : (
            <Check size={16} />
          )}
          <span>{toast.text}</span>
          <button
            type="button"
            className="icon-button"
            aria-label="Fechar notificação"
            onClick={() => setToast(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
