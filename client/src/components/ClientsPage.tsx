import { useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Calculator,
  CalendarDays,
  Check,
  ClipboardCheck,
  ClipboardPaste,
  FileImage,
  FileSpreadsheet,
  Info,
  MessageSquare,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  Users,
  Wallet,
  X,
} from "lucide-react";
import type { ClientPriceProfile, ClientProfile, SimulationRecord, WorkspaceData } from "../lib/models";
import type { Dispatch, SetStateAction } from "react";
import type { AppToast, PageKey } from "../pages/Home";
import { formatBRL } from "../lib/money";
import { createId } from "../lib/storage";
import { parseLeadForm, recommendUnitsForLead, type LeadDraft } from "../lib/leads";
import { makeNewSimulation } from "../lib/simulations";
import { clientPriceProfileToSimulation, projectClientPriceProfile } from "../lib/clientPriceProfile";
import { normalizeSimulationStatus, SIMULATION_STATUS_META } from "../lib/insights";
import CurrencyInput from "./CurrencyInput";
import { parseTableFile } from "../lib/importFiles";
import { parseGpmText } from "../lib/gpm";
import { buildStageWhatsappMessage, formatWhatsappHref, STAGE_WHATSAPP_TEMPLATES, type WhatsappStageTemplateKey } from "../lib/whatsapp";
import { evaluateClientPriority } from "../lib/crm";
import { downloadFollowUpIcs } from "../lib/calendar";
import { getImageFromClipboardData, readClipboardImage } from "../lib/clipboard";
import "../styles/modules.css";

interface Props {
  workspace: WorkspaceData;
  setWorkspace: Dispatch<SetStateAction<WorkspaceData>>;
  onSimulate: (clientId: string) => void;
  onSelectClient?: (clientId: string) => void;
  onLoadSimulation?: (simulation: SimulationRecord) => void;
  onNavigate?: (page: PageKey) => void;
  onNotify?: (toast: AppToast) => void;
}

type WalletFilter = "all" | "with-price" | "no-sim" | "with-fgts" | "stale";
type ProfileTab = "triagem" | "financeiro" | "preferencias" | "simulacoes";

const blankClient = (): ClientProfile => ({
  id: createId("client"),
  name: "",
  phone: "",
  incomeIndividualCents: null,
  incomeFamilyCents: null,
  incomeComposition: "",
  oldestBuyerAge: null,
  availableActCents: null,
  monthlyCapacityCents: null,
  annualCapacityCents: null,
  desiredTermMonths: null,
  fgtsBalanceCents: null,
  fgtsTimeYears: null,
  notes: "",
  updatedAt: new Date().toISOString(),
});

const blankPriceProfile = (): ClientPriceProfile => ({
  priceReferenceCents: null,
  financingAmountCents: null,
  firstPriceInstallmentCents: null,
  gpmReportedFinancingAmountCents: null,
  financingTermMonths: null,
  financingLine: "",
  financingSystem: "PRICE",
  financingRate: "",
  financingNotes: "",
  source: "",
  sourceDate: "",
  gpmReportedSubsidyCents: null,
  gpmReportedFees: "",
  gpmReportedQuotaPercent: null,
  gpmReportedIncomeCommitmentPercent: null,
  updatedAt: new Date().toISOString(),
});

const normalizePhone = (phone: string) => phone.replace(/\D/g, "").replace(/^0+/, "");

const whatsappHref = (phone: string, name: string): string => {
  const greeting = name ? `Olá, ${name.split(" ")[0]}!` : "Olá!";
  return formatWhatsappHref(phone, greeting);
};

const indicativeIncomeBand = (incomeCents: number | null): string | null => {
  if (!incomeCents || incomeCents <= 0) return null;
  const brl = incomeCents / 100;
  if (brl <= 2850) return "MCMV Faixa 1 (ref.)";
  if (brl <= 4700) return "MCMV Faixa 2 (ref.)";
  if (brl <= 8600) return "MCMV Faixa 3 (ref.)";
  if (brl <= 12000) return "MCMV Faixa 4 (ref.)";
  return "SBPE / Mercado (ref.)";
};

const MoneyInput = ({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  hint?: string;
}) => (
  <label className="form-field">
    <span>{label}</span>
    <div className="money-control">
      <span>R$</span>
      <CurrencyInput value={value} onChange={onChange} min="0" placeholder="0,00" />
    </div>
    {hint && <small>{hint}</small>}
  </label>
);

export default function ClientsPage({
  workspace,
  setWorkspace,
  onSimulate,
  onSelectClient,
  onLoadSimulation,
  onNavigate,
  onNotify,
}: Props) {
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [walletFilter, setWalletFilter] = useState<WalletFilter>("all");
  const [profileTab, setProfileTab] = useState<ProfileTab>("triagem");
  const [draft, setDraft] = useState<ClientProfile | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [leadText, setLeadText] = useState("");
  const [leadReview, setLeadReview] = useState<LeadDraft | null>(null);
  const [leadError, setLeadError] = useState("");
  const [leadNotice, setLeadNotice] = useState("");
  const priceFileRef = useRef<HTMLInputElement>(null);
  const [priceImportBusy, setPriceImportBusy] = useState(false);
  const [priceImportNotice, setPriceImportNotice] = useState("");
  const [contactChannel, setContactChannel] = useState<"whatsapp" | "ligacao" | "visita" | "simulacao" | "outro">("whatsapp");
  const [contactSummary, setContactSummary] = useState("");
  const [showAllContacts, setShowAllContacts] = useState(false);
  const [sortByPriority, setSortByPriority] = useState(true);
  const [waStage, setWaStage] = useState<WhatsappStageTemplateKey>("primeiro_contato");

  const simCountByClientId = useMemo(() => {
    const map = new Map<string, number>();
    for (const sim of workspace.simulations) {
      if (!sim.clientId) continue;
      map.set(sim.clientId, (map.get(sim.clientId) ?? 0) + 1);
    }
    return map;
  }, [workspace.simulations]);

  const priorityByClientId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateClientPriority>>();
    for (const c of workspace.clients) {
      const sims = workspace.simulations.filter((s) => s.clientId === c.id);
      map.set(c.id, evaluateClientPriority(c, sims));
    }
    return map;
  }, [workspace.clients, workspace.simulations]);

  const clients = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    const list = workspace.clients.filter((client) => {
      if (query && !`${client.name} ${client.phone} ${client.preferences?.desiredAreas ?? ""}`.toLocaleLowerCase("pt-BR").includes(query)) {
        return false;
      }
      if (walletFilter === "with-price") return Boolean(client.priceProfile?.financingAmountCents);
      if (walletFilter === "no-sim") return (simCountByClientId.get(client.id) ?? 0) === 0;
      if (walletFilter === "with-fgts") return (client.fgtsBalanceCents ?? 0) > 0;
      if (walletFilter === "stale") {
        const ts = Date.parse(client.updatedAt);
        return Number.isFinite(ts) && Date.now() - ts >= 7 * 86400000;
      }
      return true;
    });
    if (sortByPriority) {
      return [...list].sort(
        (a, b) => (priorityByClientId.get(b.id)?.score ?? 0) - (priorityByClientId.get(a.id)?.score ?? 0),
      );
    }
    return list;
  }, [workspace.clients, search, walletFilter, simCountByClientId, sortByPriority, priorityByClientId]);

  const selected = workspace.clients.find((client) => client.id === selectedId);
  const fallbackBlank = useMemo(() => blankClient(), [selectedId]);
  const form = draft ?? selected ?? fallbackBlank;
  const leadRecommendations = useMemo(() => (leadReview ? recommendUnitsForLead(leadReview, workspace.portfolio) : []), [leadReview, workspace.portfolio]);
  const duplicateLead =
    leadReview && normalizePhone(leadReview.phone).length >= 8
      ? workspace.clients.find((client) => normalizePhone(client.phone) === normalizePhone(leadReview.phone))
      : undefined;

  const clientSims = useMemo(
    () =>
      selected
        ? workspace.simulations
            .filter((sim) => sim.clientId === selected.id)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        : [],
    [selected, workspace.simulations],
  );

  const profileMatches = useMemo(() => {
    const hasPrefs = Boolean(
      form.preferences?.desiredAreas?.trim() ||
        form.preferences?.bedrooms !== null ||
        form.preferences?.parking !== null ||
        form.preferences?.deliveryYear !== null,
    );
    if (!hasPrefs) return [];
    return recommendUnitsForLead(form, workspace.portfolio).filter((item) => item.reasons.length > 0);
  }, [form, workspace.portfolio]);

  const comfort30Cents = form.incomeFamilyCents && form.incomeFamilyCents > 0 ? Math.round(form.incomeFamilyCents * 0.3) : null;
  const ageTermRefMonths =
    form.oldestBuyerAge && form.oldestBuyerAge >= 18
      ? Math.min(420, Math.max(0, Math.floor((80.5 - form.oldestBuyerAge) * 12)))
      : null;
  const incomeBand = indicativeIncomeBand(form.incomeFamilyCents);

  const update = (patch: Partial<ClientProfile>) => {
    setSavedNotice(false);
    setDraft((current) => ({ ...(current ?? form), ...patch, updatedAt: new Date().toISOString() }));
  };
  const updatePriceProfile = (patch: Partial<ClientPriceProfile>) => {
    update({ priceProfile: { ...(form.priceProfile ?? blankPriceProfile()), ...patch, updatedAt: new Date().toISOString() } });
  };
  const importPriceDocument = async (file?: File) => {
    if (!file) return;
    setPriceImportBusy(true);
    setPriceImportNotice("");
    try {
      const parsed = await parseTableFile(file, true, () => undefined);
      const values = parseGpmText(parsed.rawText);
      if (!Object.values(values).some((value) => value !== null))
        throw new Error("Não encontrei campos PRICE/GPM. Confira se o documento está legível.");
      updatePriceProfile({
        ...(values.propertyPriceCents !== null ? { priceReferenceCents: values.propertyPriceCents } : {}),
        ...(values.financingAmountCents !== null
          ? { financingAmountCents: values.financingAmountCents, gpmReportedFinancingAmountCents: values.financingAmountCents }
          : {}),
        ...(values.firstInstallmentCents !== null
          ? { firstPriceInstallmentCents: values.firstInstallmentCents, gpmReportedFirstPriceInstallmentCents: values.firstInstallmentCents }
          : {}),
        ...(values.termMonths !== null ? { financingTermMonths: values.termMonths } : {}),
        ...(values.financingLine ? { financingLine: values.financingLine } : {}),
        ...(values.financingSystem ? { financingSystem: values.financingSystem } : {}),
        ...(values.rate ? { financingRate: values.rate } : {}),
        ...(values.subsidyCents !== null ? { gpmReportedSubsidyCents: values.subsidyCents } : {}),
        ...(values.fees ? { gpmReportedFees: values.fees } : {}),
        ...(values.quotaPercent !== null ? { gpmReportedQuotaPercent: values.quotaPercent } : {}),
        ...(values.incomeCommitmentPercent !== null ? { gpmReportedIncomeCommitmentPercent: values.incomeCommitmentPercent } : {}),
        source: file.name || "Imagem colada · PRICE/GPM",
        sourceDate: new Date().toISOString().slice(0, 10),
      });
      setPriceImportNotice("Dados identificados e preenchidos para revisão. Confira cada campo antes de salvar o perfil.");
    } catch (error) {
      setPriceImportNotice(error instanceof Error ? error.message : "Não foi possível ler o documento.");
    } finally {
      setPriceImportBusy(false);
      if (priceFileRef.current) priceFileRef.current.value = "";
    }
  };
  const handlePricePaste = (event: React.ClipboardEvent<HTMLElement>) => {
    const file = getImageFromClipboardData(event.clipboardData);
    if (file) {
      event.preventDefault();
      void importPriceDocument(new File([file], "imagem-colada.png", { type: file.type || "image/png" }));
    }
  };
  const pastePriceFromClipboard = async () => {
    setPriceImportNotice("");
    try {
      const file = await readClipboardImage();
      if (!file) {
        setPriceImportNotice("Não encontrei imagem na área de transferência. Copie uma imagem e tente novamente, ou use Ctrl+V nesta área.");
        return;
      }
      await importPriceDocument(file);
    } catch {
      setPriceImportNotice("O navegador não liberou a leitura direta. Copie a imagem, clique nesta área e use Ctrl+V.");
    }
  };
  const startNew = () => {
    const next = blankClient();
    setSelectedId("");
    setDraft(next);
    setProfileTab("triagem");
    setSavedNotice(false);
    setContactSummary("");
    setPriceImportNotice("");
    setShowAllContacts(false);
  };
  const open = (client: ClientProfile) => {
    setSelectedId(client.id);
    setDraft(client);
    setProfileTab("triagem");
    setSavedNotice(false);
    setContactSummary("");
    setPriceImportNotice("");
    setShowAllContacts(false);
  };
  const save = () => {
    if (!form.name.trim()) return;
    const normalizedPhone = normalizePhone(form.phone);
    const normalizedName = form.name.trim().toLocaleLowerCase("pt-BR");
    const duplicateClient = workspace.clients.find(
      (client) =>
        client.id !== form.id &&
        ((normalizedPhone.length >= 8 && normalizePhone(client.phone) === normalizedPhone) ||
          client.name.trim().toLocaleLowerCase("pt-BR") === normalizedName),
    );
    if (
      duplicateClient &&
      !window.confirm(
        `Já existe um perfil para "${duplicateClient.name}"${duplicateClient.phone ? ` (${duplicateClient.phone})` : ""}. Deseja salvar mesmo assim?`,
      )
    ) {
      return;
    }
    const next = { ...form, name: form.name.trim(), updatedAt: new Date().toISOString() };
    setWorkspace((current) => ({
      ...current,
      clients: current.clients.some((client) => client.id === next.id)
        ? current.clients.map((client) => (client.id === next.id ? next : client))
        : [next, ...current.clients],
    }));
    setSelectedId(next.id);
    setDraft(next);
    setSavedNotice(true);
    onNotify?.({ kind: "success", text: `Perfil de ${next.name} salvo.` });
  };
  const remove = () => {
    if (!selected || !window.confirm(`Excluir o perfil de ${selected.name}? Simulações existentes não serão apagadas.`)) return;
    setWorkspace((current) => ({ ...current, clients: current.clients.filter((client) => client.id !== selected.id) }));
    setSelectedId("");
    setDraft(null);
    onNotify?.({ kind: "info", text: `Perfil de ${selected.name} excluído.` });
  };
  const interpretLead = () => {
    if (!leadText.trim()) {
      setLeadError("Cole o texto completo do formulário para interpretar.");
      return;
    }
    const parsed = parseLeadForm(leadText);
    if (!parsed.name && !parsed.phone && !parsed.incomeFamilyCents && !parsed.preferences.desiredAreas) {
      setLeadError("Não encontrei campos reconhecíveis. Confira o texto e tente novamente.");
      setLeadReview(null);
      return;
    }
    setLeadError("");
    setLeadNotice("");
    setLeadReview(parsed);
  };
  const updateLead = (patch: Partial<LeadDraft>) => setLeadReview((current) => (current ? { ...current, ...patch } : current));
  const saveLead = (updateDuplicate = false) => {
    if (!leadReview?.name.trim()) {
      setLeadError("Informe o nome do cliente antes de salvar.");
      return;
    }
    const now = new Date().toISOString();
    setWorkspace((current) => {
      const existing = updateDuplicate ? current.clients.find((client) => client.id === duplicateLead?.id) : undefined;
      const profile: ClientProfile = existing
        ? {
            ...existing,
            name: leadReview.name.trim() || existing.name,
            phone: leadReview.phone.trim() || existing.phone,
            incomeFamilyCents: leadReview.incomeFamilyCents ?? existing.incomeFamilyCents,
            oldestBuyerAge: leadReview.oldestBuyerAge ?? existing.oldestBuyerAge,
            fgtsBalanceCents: leadReview.fgtsBalanceCents ?? existing.fgtsBalanceCents,
            employmentRegime: leadReview.employmentRegime || existing.employmentRegime,
            threeYearsWorkHistory: leadReview.threeYearsWorkHistory ?? existing.threeYearsWorkHistory,
            preferences: leadReview.preferences,
            updatedAt: now,
          }
        : {
            ...blankClient(),
            name: leadReview.name.trim(),
            phone: leadReview.phone.trim(),
            incomeFamilyCents: leadReview.incomeFamilyCents,
            oldestBuyerAge: leadReview.oldestBuyerAge,
            fgtsBalanceCents: leadReview.fgtsBalanceCents,
            employmentRegime: leadReview.employmentRegime,
            threeYearsWorkHistory: leadReview.threeYearsWorkHistory,
            preferences: leadReview.preferences,
            updatedAt: now,
          };
      const recommendations = recommendUnitsForLead(profile, current.portfolio);
      const existingRecommendations = new Set(
        current.simulations
          .filter((simulation) => simulation.clientId === profile.id && simulation.origin === "lead_recommendation")
          .map((simulation) => simulation.propertyId),
      );
      const newDrafts = recommendations
        .filter((item) => !existingRecommendations.has(item.unit.id))
        .slice(0, 5)
        .map((item) => {
          const targetPrice = item.unit.priceCents ?? item.unit.priceLowCents ?? null;
          const priceProjection = projectClientPriceProfile(profile.priceProfile, targetPrice);
          return {
            ...makeNewSimulation(profile.id, item.unit.id),
            ...clientPriceProfileToSimulation(profile.priceProfile, targetPrice),
            origin: "lead_recommendation" as const,
            recommendation: { score: item.score, reasons: item.reasons, mismatches: item.mismatches },
            internalNotes: profile.priceProfile
              ? `Rascunho recomendado por preferências do lead. ${priceProjection.message} Revise contra um GPM/PRICE atualizado; não representa aprovação ou disponibilidade.`
              : "Rascunho recomendado por preferências do lead. PRICE/GPM pendente; não contém análise financeira, condição bancária nem confirmação de disponibilidade.",
          };
        });
      return {
        ...current,
        clients: existing
          ? current.clients.map((client) => (client.id === existing.id ? profile : client))
          : [profile, ...current.clients],
        simulations: [...newDrafts, ...current.simulations],
      };
    });
    setSelectedId(duplicateLead && updateDuplicate ? duplicateLead.id : "");
    setDraft(null);
    setLeadNotice(
      `Perfil salvo${leadRecommendations.length ? `; ${leadRecommendations.length} opção(ões) recomendada(s) avaliada(s) e rascunhos criados` : "; nenhuma opção do catálogo correspondeu"}. Confira cada rascunho antes de simular.`,
    );
    setLeadReview(null);
    setLeadText("");
  };

  return (
    <div className="page-stack clients-page">
      <div className="page-heading page-heading-row">
        <div>
          <div className="eyebrow">RELACIONAMENTO & TRIAGEM</div>
          <h1>
            Perfis de <em>clientes</em>
          </h1>
          <p>Organize triagem, renda, FGTS e PRICE/GPM de referência para acelerar simulações e recomendações.</p>
        </div>
        <div className="form-actions">
          <button
            className="button button-quiet"
            onClick={() => {
              setLeadOpen((openState) => !openState);
              setLeadReview(null);
              setLeadError("");
              setLeadNotice("");
            }}
          >
            <ClipboardPaste size={15} /> Importar formulário
          </button>
          {selected && (
            <button className="button button-primary" onClick={startNew}>
              <Plus size={16} /> Novo perfil
            </button>
          )}
        </div>
      </div>

      {leadOpen && (
        <section className="panel lead-intake-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">PRÉVIA · NENHUM DADO SALVO AINDA</span>
              <h2>Interpretar formulário de lead</h2>
              <p>Cole as respostas rotuladas; confira e corrija os campos antes de salvar.</p>
            </div>
            <button className="icon-button" aria-label="Fechar importação de lead" onClick={() => setLeadOpen(false)}>
              <X size={16} />
            </button>
          </div>
          {!leadReview && (
            <>
              <label className="form-field">
                <span>Texto copiado do formulário</span>
                <textarea
                  rows={8}
                  value={leadText}
                  onChange={(event) => setLeadText(event.target.value)}
                  placeholder={"Qual região mais interessa?\nBarra / Recreio\nQuantos quartos?\n3 quartos com vaga\n…"}
                />
              </label>
              <div className="form-footer">
                <span className="form-privacy">Não salve CPF nem a data completa de nascimento.</span>
                <button className="button button-primary" onClick={interpretLead}>
                  <ClipboardPaste size={15} /> Interpretar respostas
                </button>
              </div>
            </>
          )}
          {leadReview && (
            <>
              <div className="form-grid lead-review-fields">
                <label className="form-field span-2">
                  <span>Nome</span>
                  <input value={leadReview.name} onChange={(event) => updateLead({ name: event.target.value })} />
                </label>
                <label className="form-field">
                  <span>WhatsApp / telefone</span>
                  <input type="tel" value={leadReview.phone} onChange={(event) => updateLead({ phone: event.target.value })} />
                </label>
                <MoneyInput label="Renda familiar mensal" value={leadReview.incomeFamilyCents} onChange={(value) => updateLead({ incomeFamilyCents: value })} />
                <label className="form-field">
                  <span>Idade derivada</span>
                  <div className="unit-control">
                    <input
                      type="number"
                      min="18"
                      max="110"
                      value={leadReview.oldestBuyerAge ?? ""}
                      onChange={(event) => updateLead({ oldestBuyerAge: event.target.value ? Number(event.target.value) : null })}
                      placeholder="Ex.: 34"
                    />
                    <span>anos</span>
                  </div>
                  <small>A data completa não é mantida no perfil.</small>
                </label>
                <label className="form-field">
                  <span>Regime trabalhista informado</span>
                  <input value={leadReview.employmentRegime} onChange={(event) => updateLead({ employmentRegime: event.target.value })} />
                </label>
                <label className="form-field">
                  <span>3+ anos de carteira?</span>
                  <select
                    value={leadReview.threeYearsWorkHistory === null ? "unknown" : leadReview.threeYearsWorkHistory ? "yes" : "no"}
                    onChange={(event) =>
                      updateLead({ threeYearsWorkHistory: event.target.value === "unknown" ? null : event.target.value === "yes" })
                    }
                  >
                    <option value="unknown">Não identificado</option>
                    <option value="yes">Sim</option>
                    <option value="no">Não</option>
                  </select>
                </label>
                <MoneyInput label="FGTS informado" value={leadReview.fgtsBalanceCents} onChange={(value) => updateLead({ fgtsBalanceCents: value })} hint="Não confirma elegibilidade de uso." />
                <label className="form-field">
                  <span>Região / bairros preferidos</span>
                  <input
                    value={leadReview.preferences.desiredAreas}
                    onChange={(event) => updateLead({ preferences: { ...leadReview.preferences, desiredAreas: event.target.value } })}
                  />
                </label>
                <label className="form-field">
                  <span>Quartos desejados</span>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    value={leadReview.preferences.bedrooms ?? ""}
                    onChange={(event) =>
                      updateLead({
                        preferences: { ...leadReview.preferences, bedrooms: event.target.value ? Number(event.target.value) : null },
                      })
                    }
                  />
                </label>
                <label className="form-field">
                  <span>Vaga desejada</span>
                  <select
                    value={leadReview.preferences.parking === null ? "unknown" : leadReview.preferences.parking ? "yes" : "no"}
                    onChange={(event) =>
                      updateLead({
                        preferences: {
                          ...leadReview.preferences,
                          parking: event.target.value === "unknown" ? null : event.target.value === "yes",
                        },
                      })
                    }
                  >
                    <option value="unknown">Não identificada</option>
                    <option value="yes">Com vaga</option>
                    <option value="no">Sem vaga</option>
                  </select>
                </label>
                <label className="form-field">
                  <span>Ano de entrega desejado</span>
                  <input
                    type="number"
                    min="2026"
                    max="2040"
                    value={leadReview.preferences.deliveryYear ?? ""}
                    onChange={(event) =>
                      updateLead({
                        preferences: { ...leadReview.preferences, deliveryYear: event.target.value ? Number(event.target.value) : null },
                      })
                    }
                  />
                </label>
              </div>
              {duplicateLead && (
                <div className="reference-alert">
                  <Users size={17} />
                  <div>
                    <strong>Este telefone já está em {duplicateLead.name}.</strong>
                    <p>Escolha explicitamente se deseja atualizar esse perfil ou salvar um cadastro separado. Não haverá atualização automática.</p>
                  </div>
                </div>
              )}
              <div className="lead-recommendations">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">CORRESPONDÊNCIA DE PREFERÊNCIAS</span>
                    <h3>
                      {leadRecommendations.length
                        ? `${leadRecommendations.length} opção(ões) sugerida(s)`
                        : "Sem correspondência clara no catálogo ativo"}
                    </h3>
                  </div>
                </div>
                {leadRecommendations.map((item) => (
                  <article className="lead-recommendation-card" key={item.unit.id}>
                    <div>
                      <strong>{item.unit.project}</strong>
                      <span>
                        {item.unit.typology} · {item.unit.neighborhood || item.unit.region}
                      </span>
                      <small>
                        {item.reasons.join(" ") || "Correspondência parcial."}
                        {item.mismatches.length ? ` ${item.mismatches.join(" ")}` : ""}
                      </small>
                    </div>
                    <div className="lead-recommendation-price">
                      <strong>{formatBRL(item.unit.priceCents ?? item.unit.priceLowCents ?? null)}</strong>
                      <span>
                        {item.unit.source} · {item.unit.sourceDate}
                      </span>
                      <span>{item.score}/100 de correspondência</span>
                    </div>
                  </article>
                ))}
                <p className="small-note">
                  Todas as opções compatíveis no catálogo aparecem sem limite por cliente. A correspondência reflete apenas
                  região, tipologia, vaga e entrega; cada simulação fica salva como rascunho com PRICE/GPM pendente, sem
                  análise financeira ou confirmação de disponibilidade.
                </p>
              </div>
              {leadError && <div className="inline-status error-status">{leadError}</div>}
              <div className="form-footer">
                <span className="form-privacy">Somente os campos revisados serão salvos; data completa e CPF não são persistidos.</span>
                <div className="form-actions">
                  <button className="button button-quiet" onClick={() => setLeadReview(null)}>
                    Voltar ao texto
                  </button>
                  {duplicateLead ? (
                    <>
                      <button className="button button-quiet" onClick={() => saveLead(false)}>
                        Salvar como novo
                      </button>
                      <button className="button button-primary" onClick={() => saveLead(true)}>
                        Atualizar perfil existente
                      </button>
                    </>
                  ) : (
                    <button className="button button-primary" onClick={() => saveLead(false)}>
                      <Check size={15} /> Salvar e criar rascunhos
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
          {leadError && !leadReview && <div className="inline-status error-status">{leadError}</div>}
          {leadNotice && (
            <div className="inline-status">
              <Check size={14} />
              {leadNotice}
            </div>
          )}
        </section>
      )}

      <div className="split-workspace clients-workspace">
        <section className="panel client-list-panel">
          <div className="list-panel-heading">
            <div>
              <span className="eyebrow">CARTEIRA</span>
              <strong>
                {workspace.clients.length} {workspace.clients.length === 1 ? "perfil" : "perfis"}
              </strong>
            </div>
            <div className="search-field">
              <Search size={15} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar cliente ou região" />
            </div>
          </div>

          <div className="wallet-filter-pills" role="group" aria-label="Filtrar carteira de clientes">
            {(
              [
                ["all", "Todos"],
                ["with-price", "Com PRICE"],
                ["no-sim", "Sem proposta"],
                ["with-fgts", "Com FGTS"],
                ["stale", "Parados ≥7d"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`catalog-filter-chip subtle ${walletFilter === key ? "active" : ""}`}
                onClick={() => setWalletFilter(key)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className={`catalog-filter-chip subtle ${sortByPriority ? "active" : ""}`}
              title="Ordenar clientes por urgência de retorno e potencial comercial"
              onClick={() => setSortByPriority((v) => !v)}
            >
              Prioridade
            </button>
          </div>

          {clients.length ? (
            <div className="client-list">
              {clients.map((client) => {
                const simsCount = simCountByClientId.get(client.id) ?? 0;
                const hasPrice = Boolean(client.priceProfile?.financingAmountCents);
                const hasFgts = (client.fgtsBalanceCents ?? 0) > 0;
                const priority = priorityByClientId.get(client.id);
                return (
                  <div key={client.id} className={`client-row-wrap ${form.id === client.id ? "selected" : ""}`}>
                    <button className="client-row" onClick={() => open(client)}>
                      <span className="client-avatar">
                        <UserRound size={17} />
                      </span>
                      <span className="client-row-copy">
                        <strong>{client.name || "Sem nome"}</strong>
                        <small>{client.phone || "Telefone não informado"}</small>
                        <span className="client-row-tags">
                          {priority && priority.score >= 60 && (
                            <span className={`governance-pill tone-${priority.badgeTone}`} style={{ fontSize: 10, padding: "1px 6px" }}>
                              {priority.reason}
                            </span>
                          )}
                          {hasPrice && <span className="client-tag tag-price">PRICE</span>}
                          {hasFgts && <span className="client-tag tag-fgts">FGTS</span>}
                          {simsCount > 0 && <span className="client-tag">{simsCount} sim.</span>}
                        </span>
                      </span>
                      <span className="client-income">
                        {client.incomeFamilyCents !== null ? formatBRL(client.incomeFamilyCents) : "Renda —"}
                        <small>familiar</small>
                      </span>
                    </button>
                    {normalizePhone(client.phone).length >= 8 && (
                      client.whatsappOptOut ? (
                        <button
                          type="button"
                          className="icon-button client-wa-btn"
                          disabled
                          style={{ opacity: 0.45, cursor: "not-allowed" }}
                          title={`${client.name} pediu para não receber contato (opt-out)`}
                          aria-label={`WhatsApp bloqueado para ${client.name} (opt-out)`}
                        >
                          <MessageSquare size={14} />
                        </button>
                      ) : (
                        <a
                          href={whatsappHref(client.phone, client.name)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="icon-button client-wa-btn"
                          title={`Abrir WhatsApp com ${client.name}`}
                          aria-label={`Abrir WhatsApp com ${client.name}`}
                        >
                          <MessageSquare size={14} />
                        </a>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="client-empty">
              <Users size={22} />
              <p>{search || walletFilter !== "all" ? "Nenhum perfil encontrado com este filtro." : "Nenhum cliente cadastrado ainda."}</p>
              <button
                className="text-button"
                onClick={() => {
                  if (search || walletFilter !== "all") {
                    setSearch("");
                    setWalletFilter("all");
                  } else {
                    startNew();
                  }
                }}
              >
                {search || walletFilter !== "all" ? "Limpar filtros" : "Criar o primeiro"} <ArrowRight size={14} />
              </button>
            </div>
          )}
        </section>

        <section className="panel client-form-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">{selected ? "FICHA DO CLIENTE" : "CADASTRO DE PERFIL"}</span>
              <h2>{selected ? selected.name : "Novo perfil"}</h2>
            </div>
            <div className="form-actions">
              {selected && normalizePhone(selected.phone).length >= 8 && !selected.whatsappOptOut && (
                <a
                  href={whatsappHref(selected.phone, selected.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="button button-quiet button-small"
                >
                  <MessageSquare size={14} /> WhatsApp
                </a>
              )}
              {selected && (
                <button className="icon-button danger-quiet" aria-label="Excluir cliente" title="Excluir cliente" onClick={remove}>
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>

          {(comfort30Cents !== null || ageTermRefMonths !== null || profileMatches.length > 0) && (
            <div className="client-diagnostic-strip" aria-label="Diagnóstico rápido do perfil">
              {comfort30Cents !== null && (
                <div className="diagnostic-pill">
                  <small>CONFORTO 30% DA RENDA</small>
                  <strong>{formatBRL(comfort30Cents)}/mês</strong>
                  <span>{incomeBand ?? "Referência indicativa"}</span>
                </div>
              )}
              {ageTermRefMonths !== null && (
                <div className="diagnostic-pill">
                  <small>PRAZO ETÁRIO REF. (80A6M)</small>
                  <strong>Até {ageTermRefMonths}m</strong>
                  <span>{form.oldestBuyerAge} anos · confirmar no GPM</span>
                </div>
              )}
              <div className="diagnostic-pill accent">
                <small>COMPATÍVEIS NO CATÁLOGO</small>
                <strong>{profileMatches.length} opção(ões)</strong>
                {onNavigate && profileMatches.length > 0 ? (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      if (selected) onSelectClient?.(selected.id);
                      onNavigate("recomendacoes");
                    }}
                  >
                    <Sparkles size={12} /> Ver recomendações
                  </button>
                ) : (
                  <span>Preencha preferências na aba 3</span>
                )}
              </div>
            </div>
          )}

          <div className="profile-tabs-bar" role="tablist" aria-label="Abas do perfil do cliente">
            <button
              type="button"
              role="tab"
              aria-selected={profileTab === "triagem"}
              className={`summary-tab-btn ${profileTab === "triagem" ? "active" : ""}`}
              onClick={() => setProfileTab("triagem")}
            >
              <ClipboardCheck size={14} /> 1. Triagem & Contato
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={profileTab === "financeiro"}
              className={`summary-tab-btn ${profileTab === "financeiro" ? "active" : ""}`}
              onClick={() => setProfileTab("financeiro")}
            >
              <Wallet size={14} /> 2. Financeiro & FGTS
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={profileTab === "preferencias"}
              className={`summary-tab-btn ${profileTab === "preferencias" ? "active" : ""}`}
              onClick={() => setProfileTab("preferencias")}
            >
              <FileSpreadsheet size={14} /> 3. Preferências & PRICE
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={profileTab === "simulacoes"}
              className={`summary-tab-btn ${profileTab === "simulacoes" ? "active" : ""}`}
              onClick={() => setProfileTab("simulacoes")}
            >
              <Calculator size={14} /> 4. Simulações ({clientSims.length})
            </button>
          </div>

          {profileTab === "triagem" && (
            <div className="form-grid">
              <label className="form-field span-2">
                <span>
                  Nome do cliente <b>*</b>
                </span>
                <input value={form.name} onChange={(event) => update({ name: event.target.value })} placeholder="Nome e sobrenome" />
              </label>
              <label className="form-field">
                <span>WhatsApp / telefone</span>
                <input type="tel" value={form.phone} onChange={(event) => update({ phone: event.target.value })} placeholder="(21) 99999-0000" />
              </label>
              <label className="form-field span-2" style={{ flexDirection: "row", alignItems: "center", gap: 10, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={Boolean(form.whatsappOptOut)}
                  onChange={(event) => update({ whatsappOptOut: event.target.checked })}
                  style={{ width: "auto" }}
                />
                <span>Cliente pediu para não receber contato (opt-out)</span>
              </label>
              <label className="form-field">
                <span>Idade do comprador mais velho</span>
                <div className="unit-control">
                  <input
                    type="number"
                    min="18"
                    max="100"
                    value={form.oldestBuyerAge ?? ""}
                    onChange={(event) => update({ oldestBuyerAge: event.target.value ? Number(event.target.value) : null })}
                    placeholder="Ex.: 34"
                  />
                  <span>anos</span>
                </div>
                <small>Referência para revisar prazo Caixa informado.</small>
              </label>
              <label className="form-field">
                <span>Regime trabalhista informado</span>
                <input
                  value={form.employmentRegime ?? ""}
                  onChange={(event) => update({ employmentRegime: event.target.value })}
                  placeholder="Ex.: CLT, Servidor, Autônomo/MEI, PJ"
                />
              </label>
              <label className="form-field">
                <span>3+ anos de carteira / FGTS?</span>
                <select
                  value={form.threeYearsWorkHistory === undefined || form.threeYearsWorkHistory === null ? "unknown" : form.threeYearsWorkHistory ? "yes" : "no"}
                  onChange={(event) =>
                    update({ threeYearsWorkHistory: event.target.value === "unknown" ? null : event.target.value === "yes" })
                  }
                >
                  <option value="unknown">Não informado</option>
                  <option value="yes">Sim (referência taxa cotista)</option>
                  <option value="no">Não</option>
                </select>
              </label>
              <label className="form-field">
                <span>Próximo retorno (follow-up)</span>
                <div className="select-with-action">
                  <input
                    type="date"
                    value={form.followUpDate ?? ""}
                    onChange={(event) => update({ followUpDate: event.target.value || undefined })}
                  />
                  {form.followUpDate && (
                    <button
                      type="button"
                      className="button button-quiet button-small"
                      title="Exportar lembrete (.ics) para Google Calendar / Outlook"
                      onClick={() => {
                        downloadFollowUpIcs({
                          title: `Follow-up SimulC · ${form.name || "Cliente"}`,
                          description: `${form.notes ? `${form.notes} — ` : ""}Telefone: ${form.phone || "não informado"}`,
                          dateIso: form.followUpDate!,
                          uid: `client-${form.id}-${form.followUpDate}`,
                        });
                        onNotify?.({ kind: "success", text: "Lembrete (.ics) baixado para sua agenda." });
                      }}
                    >
                      <CalendarDays size={14} /> Agenda
                    </button>
                  )}
                </div>
              </label>
              <label className="form-field">
                <span>Origem do lead</span>
                <input
                  value={form.leadSource ?? ""}
                  onChange={(event) => update({ leadSource: event.target.value || undefined })}
                  placeholder="Ex.: Indicação, Stand, Instagram, Roleta"
                />
              </label>
              <label className="form-field span-2">
                <span>Observações / restrições informadas</span>
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(event) => update({ notes: event.target.value })}
                  placeholder="Ex.: cliente pediu cenário para maio/2029; anotar apenas fatos informados."
                />
              </label>
              <div className="form-field span-2">
                <span>WhatsApp rápido por estágio</span>
                {form.whatsappOptOut && (
                  <div className="inline-status warning-status" style={{ marginBottom: 6 }}>
                    Cliente marcado com opt-out de WhatsApp — envio desabilitado até nova autorização.
                  </div>
                )}
                <div className="select-with-action" style={{ flexWrap: "wrap", gap: 8 }}>
                  <select
                    aria-label="Modelo de mensagem por estágio"
                    value={waStage}
                    onChange={(e) => setWaStage(e.target.value as WhatsappStageTemplateKey)}
                    style={{ flex: "1 1 220px" }}
                  >
                    {STAGE_WHATSAPP_TEMPLATES.map((tpl) => (
                      <option key={tpl.key} value={tpl.key}>
                        {tpl.label} — {tpl.description}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    disabled={Boolean(form.whatsappOptOut)}
                    title={
                      form.whatsappOptOut
                        ? "Cliente pediu para não receber contato (opt-out)"
                        : "Abrir WhatsApp com rascunho da mensagem"
                    }
                    onClick={() => {
                      const latestSim = clientSims[0];
                      const unit = latestSim ? workspace.portfolio.find((u) => u.id === latestSim.propertyId) : undefined;
                      const unitLabel = unit ? `${unit.project} (${unit.typology})` : undefined;
                      const text = buildStageWhatsappMessage(waStage, form, workspace.brokerProfile, unitLabel);
                      const href = formatWhatsappHref(form.phone, text);
                      window.open(href, "_blank", "noopener,noreferrer");
                      onNotify?.({
                        kind: "info",
                        text: "WhatsApp aberto com rascunho — registre o contato se o envio foi concluído",
                      });
                    }}
                  >
                    <MessageSquare size={14} /> Abrir WhatsApp
                  </button>
                </div>
              </div>
              <div className="form-field span-2">
                <span>Linha do tempo de atendimento ({form.contactHistory?.length ?? 0})</span>
                <div className="select-with-action" style={{ flexWrap: "wrap", gap: 8 }}>
                  <select
                    aria-label="Canal do atendimento"
                    value={contactChannel}
                    onChange={(e) => setContactChannel(e.target.value as typeof contactChannel)}
                    style={{ maxWidth: 145 }}
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="ligacao">Ligação</option>
                    <option value="visita">Visita / Stand</option>
                    <option value="simulacao">Simulação</option>
                    <option value="outro">Outro</option>
                  </select>
                  <input
                    value={contactSummary}
                    onChange={(e) => setContactSummary(e.target.value)}
                    placeholder="Registrar interação (ex.: Enviado fluxo 2Q Porto Maravilha)…"
                    style={{ flex: "1 1 200px" }}
                  />
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    disabled={!contactSummary.trim()}
                    onClick={() => {
                      const now = new Date().toISOString();
                      const entry = {
                        id: createId("contact"),
                        date: now,
                        channel: contactChannel,
                        summary: contactSummary.trim(),
                      };
                      const nextHistory = [entry, ...(form.contactHistory ?? [])].slice(0, 50);
                      update({ contactHistory: nextHistory });
                      if (selected) {
                        setWorkspace((current) => ({
                          ...current,
                          clients: current.clients.map((c) =>
                            c.id === selected.id ? { ...c, contactHistory: nextHistory, updatedAt: now } : c,
                          ),
                        }));
                        onNotify?.({ kind: "success", text: "Interação registrada na linha do tempo." });
                      }
                      setContactSummary("");
                    }}
                  >
                    Registrar
                  </button>
                </div>
                {(form.contactHistory?.length ?? 0) > 0 && (
                  <>
                    <div className="contact-timeline-list" style={{ marginTop: 8 }}>
                      {(showAllContacts ? form.contactHistory! : form.contactHistory!.slice(0, 8)).map((entry) => (
                        <div key={entry.id} className="contact-timeline-row">
                          <span className="governance-pill tone-neutral contact-channel-pill">
                            {entry.channel}
                          </span>
                          <div className="contact-timeline-body">
                            <strong>{entry.summary}</strong>
                            <small>{new Date(entry.date).toLocaleString("pt-BR")}</small>
                          </div>
                          <button
                            type="button"
                            className="icon-button danger-quiet"
                            aria-label="Remover registro"
                            title="Remover registro"
                            onClick={() => {
                              const nextHistory = (form.contactHistory ?? []).filter((e) => e.id !== entry.id);
                              update({ contactHistory: nextHistory });
                              if (selected) {
                                setWorkspace((current) => ({
                                  ...current,
                                  clients: current.clients.map((c) =>
                                    c.id === selected.id ? { ...c, contactHistory: nextHistory, updatedAt: new Date().toISOString() } : c,
                                  ),
                                }));
                              }
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                    {form.contactHistory!.length > 8 && (
                      <button
                        type="button"
                        className="text-button"
                        style={{ marginTop: 6 }}
                        onClick={() => setShowAllContacts((v) => !v)}
                      >
                        {showAllContacts ? "Mostrar menos" : `Ver todos os ${form.contactHistory!.length} registros`}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {profileTab === "financeiro" && (
            <div className="form-grid">
              <MoneyInput label="Renda individual" value={form.incomeIndividualCents} onChange={(value) => update({ incomeIndividualCents: value })} />
              <MoneyInput
                label="Renda familiar mensal"
                value={form.incomeFamilyCents}
                onChange={(value) => update({ incomeFamilyCents: value })}
                hint="Base para calcular o percentual da mensal."
              />
              <label className="form-field span-2">
                <span>Composição da renda</span>
                <input
                  value={form.incomeComposition}
                  onChange={(event) => update({ incomeComposition: event.target.value })}
                  placeholder="Ex.: cliente + cônjuge (até 3 participantes)"
                />
              </label>
              <MoneyInput label="Ato disponível informado" value={form.availableActCents} onChange={(value) => update({ availableActCents: value })} />
              <MoneyInput label="Capacidade mensal informada" value={form.monthlyCapacityCents} onChange={(value) => update({ monthlyCapacityCents: value })} />
              <MoneyInput label="Capacidade anual informada" value={form.annualCapacityCents} onChange={(value) => update({ annualCapacityCents: value })} />
              <label className="form-field">
                <span>Prazo desejado</span>
                <div className="unit-control">
                  <input
                    type="number"
                    min="1"
                    value={form.desiredTermMonths ?? ""}
                    onChange={(event) => update({ desiredTermMonths: event.target.value ? Number(event.target.value) : null })}
                    placeholder="Ex.: 420"
                  />
                  <span>meses</span>
                </div>
              </label>
              <MoneyInput label="Saldo FGTS (se informado)" value={form.fgtsBalanceCents} onChange={(value) => update({ fgtsBalanceCents: value })} />
              <label className="form-field">
                <span>Tempo com FGTS informado</span>
                <div className="unit-control">
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={form.fgtsTimeYears ?? ""}
                    onChange={(event) => update({ fgtsTimeYears: event.target.value ? Number(event.target.value) : null })}
                    placeholder="Ex.: 4"
                  />
                  <span>anos</span>
                </div>
                <small>Não confirma elegibilidade para uso.</small>
              </label>
            </div>
          )}

          {profileTab === "preferencias" && (
            <div className="form-grid">
              <label className="form-field">
                <span>Região/bairros pretendidos</span>
                <input
                  value={form.preferences?.desiredAreas ?? ""}
                  onChange={(event) =>
                    update({
                      preferences: {
                        desiredAreas: event.target.value,
                        bedrooms: form.preferences?.bedrooms ?? null,
                        parking: form.preferences?.parking ?? null,
                        deliveryYear: form.preferences?.deliveryYear ?? null,
                      },
                    })
                  }
                  placeholder="Ex.: Barra / Recreio, Porto, Zona Norte"
                />
              </label>
              <label className="form-field">
                <span>Quartos pretendidos</span>
                <input
                  type="number"
                  min="0"
                  max="10"
                  value={form.preferences?.bedrooms ?? ""}
                  onChange={(event) =>
                    update({
                      preferences: {
                        desiredAreas: form.preferences?.desiredAreas ?? "",
                        bedrooms: event.target.value ? Number(event.target.value) : null,
                        parking: form.preferences?.parking ?? null,
                        deliveryYear: form.preferences?.deliveryYear ?? null,
                      },
                    })
                  }
                  placeholder="Ex.: 2"
                />
              </label>
              <label className="form-field">
                <span>Vaga pretendida</span>
                <select
                  value={
                    form.preferences?.parking === undefined || form.preferences?.parking === null
                      ? "unknown"
                      : form.preferences.parking
                        ? "yes"
                        : "no"
                  }
                  onChange={(event) =>
                    update({
                      preferences: {
                        desiredAreas: form.preferences?.desiredAreas ?? "",
                        bedrooms: form.preferences?.bedrooms ?? null,
                        parking: event.target.value === "unknown" ? null : event.target.value === "yes",
                        deliveryYear: form.preferences?.deliveryYear ?? null,
                      },
                    })
                  }
                >
                  <option value="unknown">Não informado</option>
                  <option value="yes">Com vaga</option>
                  <option value="no">Sem vaga</option>
                </select>
              </label>
              <label className="form-field">
                <span>Ano de entrega pretendido</span>
                <input
                  type="number"
                  min="2026"
                  max="2040"
                  value={form.preferences?.deliveryYear ?? ""}
                  onChange={(event) =>
                    update({
                      preferences: {
                        desiredAreas: form.preferences?.desiredAreas ?? "",
                        bedrooms: form.preferences?.bedrooms ?? null,
                        parking: form.preferences?.parking ?? null,
                        deliveryYear: event.target.value ? Number(event.target.value) : null,
                      },
                    })
                  }
                  placeholder="Ex.: 2028"
                />
              </label>
              <section className="client-price-profile span-2" aria-labelledby="client-price-profile-title" onPaste={handlePricePaste}>
                <div className="client-price-profile-heading">
                  <div>
                    <span className="eyebrow">DADOS FINANCEIROS INFORMADOS</span>
                    <h3 id="client-price-profile-title">PRICE / GPM de referência</h3>
                    <p>
                      Guarde a origem, a data, o preço-base e os valores recebidos. A projeção para outra unidade será
                      identificada como estimativa proporcional.
                    </p>
                  </div>
                  {form.priceProfile && (
                    <button className="text-button danger-text" onClick={() => update({ priceProfile: undefined })}>
                      Limpar PRICE
                    </button>
                  )}
                </div>
                <div className="form-grid profile-price-grid">
                  <div className="profile-price-group-label">Valores de referência</div>
                  <MoneyInput
                    label="Preço-base da simulação PRICE"
                    value={form.priceProfile?.priceReferenceCents ?? null}
                    onChange={(value) => updatePriceProfile({ priceReferenceCents: value })}
                    hint="Necessário para projetar os valores para outro imóvel."
                  />
                  <MoneyInput
                    label="Financiamento estimado informado"
                    value={form.priceProfile?.gpmReportedFinancingAmountCents ?? form.priceProfile?.financingAmountCents ?? null}
                    onChange={(value) => updatePriceProfile({ financingAmountCents: value, gpmReportedFinancingAmountCents: value })}
                  />
                  <MoneyInput
                    label="1ª parcela PRICE informada"
                    value={form.priceProfile?.gpmReportedFirstPriceInstallmentCents ?? form.priceProfile?.firstPriceInstallmentCents ?? null}
                    onChange={(value) => updatePriceProfile({ firstPriceInstallmentCents: value, gpmReportedFirstPriceInstallmentCents: value })}
                  />
                  <div className="profile-price-group-label">Condições &amp; origem</div>
                  <label className="form-field">
                    <span>Prazo informado</span>
                    <div className="unit-control">
                      <input
                        type="number"
                        min="1"
                        value={form.priceProfile?.financingTermMonths ?? ""}
                        onChange={(event) => updatePriceProfile({ financingTermMonths: event.target.value ? Number(event.target.value) : null })}
                        placeholder="420"
                      />
                      <span>meses</span>
                    </div>
                  </label>
                  <label className="form-field">
                    <span>Linha / faixa</span>
                    <input
                      value={form.priceProfile?.financingLine ?? ""}
                      onChange={(event) => updatePriceProfile({ financingLine: event.target.value })}
                      placeholder="Se constar no GPM"
                    />
                  </label>
                  <label className="form-field">
                    <span>Sistema</span>
                    <input
                      value={form.priceProfile?.financingSystem ?? "PRICE"}
                      onChange={(event) => updatePriceProfile({ financingSystem: event.target.value })}
                    />
                  </label>
                  <label className="form-field">
                    <span>Taxa informada</span>
                    <input
                      value={form.priceProfile?.financingRate ?? ""}
                      onChange={(event) => updatePriceProfile({ financingRate: event.target.value })}
                      placeholder="Somente se constar"
                    />
                  </label>
                  <label className="form-field">
                    <span>Fonte / documento</span>
                    <input
                      value={form.priceProfile?.source ?? ""}
                      onChange={(event) => updatePriceProfile({ source: event.target.value })}
                      placeholder="Ex.: GPM, nome do arquivo"
                    />
                  </label>
                  <label className="form-field">
                    <span>Data da PRICE</span>
                    <input
                      type="date"
                      value={form.priceProfile?.sourceDate ?? ""}
                      onChange={(event) => updatePriceProfile({ sourceDate: event.target.value })}
                    />
                  </label>
                  <label className="form-field span-2">
                    <span>Observações do GPM/PRICE</span>
                    <textarea
                      rows={2}
                      value={form.priceProfile?.financingNotes ?? ""}
                      onChange={(event) => updatePriceProfile({ financingNotes: event.target.value })}
                      placeholder="Dados transcritos; não representam aprovação."
                    />
                  </label>
                </div>
                <div className="price-profile-import">
                  <input
                    ref={priceFileRef}
                    type="file"
                    accept="application/pdf,image/*,.pdf"
                    hidden
                    onChange={(event) => void importPriceDocument(event.target.files?.[0])}
                  />
                  <span className="price-profile-import-icon">
                    <FileImage size={18} />
                  </span>
                  <div>
                    <strong>Preencher a partir de uma imagem ou PDF</strong>
                    <small>
                      Extração local no navegador; revise os campos reconhecidos antes de salvar. Cole com o botão ou use
                      Ctrl+V nesta área.
                    </small>
                  </div>
                  <button type="button" className="button button-quiet button-small" disabled={priceImportBusy} onClick={() => void pastePriceFromClipboard()}>
                    <ClipboardPaste size={14} /> Colar imagem
                  </button>
                  <button type="button" className="button button-quiet button-small" disabled={priceImportBusy} onClick={() => priceFileRef.current?.click()}>
                    {priceImportBusy ? "Lendo…" : (
                      <>
                        <Upload size={14} /> Importar arquivo
                      </>
                    )}
                  </button>
                </div>
                {priceImportNotice && (
                  <div
                    className={`inline-status ${
                      /^(não|erro|arquivo|formato|o navegador)/i.test(priceImportNotice.trim()) ? "error-status" : ""
                    }`}
                  >
                    {priceImportNotice}
                  </div>
                )}
                <div className="field-note">
                  <Info size={14} />
                  <span>
                    A simulação de origem permanece salva como informada. Recomendações podem estimar valores proporcionais
                    quando o preço-base estiver preenchido; confirme sempre com um GPM/PRICE atualizado.
                  </span>
                </div>
              </section>
            </div>
          )}

          {profileTab === "simulacoes" && (
            <div className="client-simulations-tab">
              {selected && clientSims.length > 0 ? (
                <div className="recent-list">
                  {clientSims.map((sim) => {
                    const unit = workspace.portfolio.find((u) => u.id === sim.propertyId);
                    const simPrice = sim.priceOverrideCents ?? unit?.priceCents ?? unit?.priceLowCents ?? null;
                    const st = normalizeSimulationStatus(sim.status);
                    const meta = SIMULATION_STATUS_META[st];
                    return (
                      <button
                        key={sim.id}
                        type="button"
                        className="recent-row"
                        onClick={() => onLoadSimulation?.(sim)}
                      >
                        <span className="recent-symbol">
                          <Calculator size={16} />
                        </span>
                        <span className="recent-main">
                          <strong>
                            {unit ? `${unit.project} · ${unit.typology}` : "Imóvel removido"}{" "}
                            <span className={`governance-pill tone-${meta.tone === "green" || meta.tone === "teal" ? "ok" : meta.tone === "amber" ? "warning" : "neutral"}`}>
                              {meta.shortLabel}
                            </span>
                            {sim.origin === "lead_recommendation" && <span className="doc-status draft">LEAD</span>}
                          </strong>
                          <small>{simPrice !== null ? formatBRL(simPrice) : "Preço a informar"}</small>
                          {sim.nextStep?.trim() && <span className="recent-next-step">Próximo passo: {sim.nextStep}</span>}
                        </span>
                        <ArrowRight size={15} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="client-empty">
                  <Calculator size={22} />
                  <p>
                    {selected
                      ? `Nenhuma simulação vinculada a ${selected.name} ainda.`
                      : "Salve este perfil primeiro para iniciar simulações vinculadas."}
                  </p>
                  {selected && (
                    <button type="button" className="button button-primary button-small" onClick={() => onSimulate(selected.id)}>
                      <Plus size={14} /> Criar primeira simulação
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="form-footer">
            <span className="form-privacy">Dados mantidos neste navegador / conta.</span>
            <div className="form-actions">
              {selected && (
                <button className="button button-quiet" onClick={() => onSimulate(selected.id)}>
                  <ArrowRight size={15} /> Nova simulação
                </button>
              )}
              <button className="button button-primary" disabled={!form.name.trim()} onClick={save}>
                {savedNotice ? <Check size={16} /> : selected ? <Save size={16} /> : <Plus size={16} />}
                {savedNotice ? "Salvo" : selected ? "Salvar alterações" : "Salvar perfil"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
