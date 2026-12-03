import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BellRing,
  Building2,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Copy,
  FileEdit,
  FileImage,
  FileSpreadsheet,
  FolderCheck,
  Info,
  MessageSquare,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import type { SimulationRecord, SimulationStatus, WorkspaceData } from "../lib/models";
import type { PageKey } from "../pages/Home";
import {
  normalizeSimulationStatus,
  SIMULATION_STATUS_META,
  SIMULATION_STATUS_ORDER,
} from "../lib/insights";
import { summarizeCatalogGovernance } from "../lib/catalogGovernance";
import { isParkingOnlyUnit, isUnitPromotional, unitBasePrice, unitPricePerM2Cents } from "../lib/catalogGroups";
import { formatBRL } from "../lib/money";
import { formatWhatsappHref } from "../lib/whatsapp";
import { summarizeCommercialFunnel } from "../lib/crm";

interface Props {
  workspace: WorkspaceData;
  onNavigate: (page: PageKey) => void;
  onNewSimulation: () => void;
  onSimulateUnit?: (propertyId: string) => void;
  onSimulateClient?: (clientId: string) => void;
  onLoadSimulation: (simulation: SimulationRecord) => void;
  onDuplicateSimulation: (simulation: SimulationRecord) => void;
  onDeleteSimulation: (simulationId: string) => void;
  onUpdateSimulationStatus?: (simulationId: string, status: SimulationStatus) => void;
}

const dateFormatter = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" });
const weekdayFormatter = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" });

const daysSince = (iso: string): number => {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((Date.now() - ts) / 86400000));
};

const whatsappLink = (phone: string, text: string): string => formatWhatsappHref(phone, text);

export default function Dashboard({
  workspace,
  onNavigate,
  onNewSimulation,
  onSimulateUnit,
  onSimulateClient,
  onLoadSimulation,
  onDuplicateSimulation,
  onDeleteSimulation,
  onUpdateSimulationStatus,
}: Props) {
  const [showDrafts, setShowDrafts] = useState(false);
  const [statusFilter, setStatusFilter] = useState<SimulationStatus | "all">("all");
  const [simSearch, setSimSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const recommendedDrafts = useMemo(
    () => workspace.simulations.filter((item) => item.origin === "lead_recommendation").length,
    [workspace.simulations],
  );
  const manualSimulations = useMemo(
    () => workspace.simulations.filter((item) => item.origin !== "lead_recommendation"),
    [workspace.simulations],
  );
  const activePortfolioCount = useMemo(
    () => workspace.portfolio.filter((u) => u.active !== false).length,
    [workspace.portfolio],
  );
  const catalogHealth = useMemo(() => summarizeCatalogGovernance(workspace.portfolio), [workspace.portfolio]);

  const clientById = useMemo(() => new Map(workspace.clients.map((c) => [c.id, c])), [workspace.clients]);
  const unitById = useMemo(() => new Map(workspace.portfolio.map((u) => [u.id, u])), [workspace.portfolio]);

  const simulationPrice = (item: SimulationRecord) => {
    const unit = unitById.get(item.propertyId);
    return item.priceOverrideCents ?? unit?.priceCents ?? unit?.priceLowCents ?? null;
  };

  const statusCounts = useMemo(() => {
    const counts: Record<SimulationStatus, number> = {
      rascunho: 0,
      enviada: 0,
      negociacao: 0,
      pasta: 0,
      fechada: 0,
      perdida: 0,
    };
    const pool = showDrafts ? workspace.simulations : manualSimulations;
    pool.forEach((sim) => {
      counts[normalizeSimulationStatus(sim.status)] += 1;
    });
    return counts;
  }, [workspace.simulations, manualSimulations, showDrafts]);

  const pipelineMetrics = useMemo(() => {
    let activeVgvCents = 0;
    let sentVgvCents = 0;
    let closedVgvCents = 0;
    let pricedCount = 0;
    let totalPricedCents = 0;

    for (const sim of manualSimulations) {
      const price = simulationPrice(sim) ?? 0;
      const st = normalizeSimulationStatus(sim.status);
      if (price > 0) {
        pricedCount += 1;
        totalPricedCents += price;
      }
      if (st === "negociacao" || st === "pasta") activeVgvCents += price;
      if (st === "enviada") sentVgvCents += price;
      if (st === "fechada") closedVgvCents += price;
    }

    const sentOrFurther =
      statusCounts.enviada + statusCounts.negociacao + statusCounts.pasta + statusCounts.fechada + statusCounts.perdida;
    const winRatePct = sentOrFurther > 0 ? Math.round((statusCounts.fechada / sentOrFurther) * 100) : 0;

    return {
      activeVgvCents,
      sentVgvCents,
      closedVgvCents,
      avgTicketCents: pricedCount > 0 ? Math.round(totalPricedCents / pricedCount) : 0,
      inProgressCount: statusCounts.enviada + statusCounts.negociacao + statusCounts.pasta,
      winRatePct,
      sentOrFurther,
    };
  }, [manualSimulations, unitById, statusCounts]);

  const followUps = useMemo(() => {
    return manualSimulations
      .filter((sim) => {
        const st = normalizeSimulationStatus(sim.status);
        if (st === "fechada" || st === "perdida") return false;
        const client = clientById.get(sim.clientId);
        return Boolean(sim.followUpDate || client?.followUpDate || sim.nextStep?.trim() || daysSince(sim.updatedAt) >= 3);
      })
      .sort((a, b) => {
        const aDate = a.followUpDate || clientById.get(a.clientId)?.followUpDate || "9999-12-31";
        const bDate = b.followUpDate || clientById.get(b.clientId)?.followUpDate || "9999-12-31";
        if (aDate !== bDate) return aDate.localeCompare(bDate);
        const aHasStep = a.nextStep?.trim() ? 0 : 1;
        const bHasStep = b.nextStep?.trim() ? 0 : 1;
        if (aHasStep !== bHasStep) return aHasStep - bHasStep;
        return a.updatedAt.localeCompare(b.updatedAt);
      })
      .slice(0, 4);
  }, [manualSimulations, clientById]);

  const clientsWithoutSimulation = useMemo(() => {
    const withSim = new Set(manualSimulations.map((s) => s.clientId).filter(Boolean));
    return workspace.clients.filter((c) => !withSim.has(c.id));
  }, [workspace.clients, manualSimulations]);

  const staleClientsCount = useMemo(
    () => workspace.clients.filter((c) => daysSince(c.updatedAt) >= 7).length,
    [workspace.clients],
  );

  const commercialReport = useMemo(
    () => summarizeCommercialFunnel(workspace.clients, workspace.simulations, Date.now(), workspace.portfolio),
    [workspace.clients, workspace.simulations, workspace.portfolio],
  );

  const filteredSimulations = useMemo(() => {
    const term = simSearch.trim().toLocaleLowerCase("pt-BR");
    return [...workspace.simulations]
      .filter((item) => {
        if (!showDrafts && item.origin === "lead_recommendation") return false;
        if (statusFilter !== "all" && normalizeSimulationStatus(item.status) !== statusFilter) return false;
        if (!term) return true;
        const client = clientById.get(item.clientId);
        const unit = unitById.get(item.propertyId);
        return `${client?.name ?? ""} ${unit?.project ?? ""} ${unit?.typology ?? ""} ${unit?.neighborhood ?? ""} ${item.nextStep ?? ""}`
          .toLocaleLowerCase("pt-BR")
          .includes(term);
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [workspace.simulations, showDrafts, statusFilter, simSearch, clientById, unitById]);

  const visibleSimulations = showAll ? filteredSimulations : filteredSimulations.slice(0, 8);
  const currentDate = useMemo(() => weekdayFormatter.format(new Date()), []);
  const funnelTotal = Math.max(1, (showDrafts ? workspace.simulations : manualSimulations).length);

  const catalogHighlights = useMemo(() => {
    const residential = workspace.portfolio.filter((u) => u.active !== false && !isParkingOnlyUnit(u));
    const usedProjects = new Set<string>();
    const pickUnused = (list: typeof residential) => list.find((u) => !usedProjects.has(u.project));

    const promo = pickUnused(
      [...residential]
        .filter((u) => isUnitPromotional(u) && unitBasePrice(u) !== null)
        .sort((a, b) => (unitBasePrice(a) ?? Infinity) - (unitBasePrice(b) ?? Infinity)),
    );
    if (promo) usedProjects.add(promo.project);

    const bestM2 = pickUnused(
      [...residential]
        .filter((u) => unitPricePerM2Cents(u) !== null)
        .sort((a, b) => (unitPricePerM2Cents(a) ?? Infinity) - (unitPricePerM2Cents(b) ?? Infinity)),
    );
    if (bestM2) usedProjects.add(bestM2.project);

    const ready = pickUnused(
      [...residential]
        .filter((u) => /pronto/i.test(u.deliveryText) && unitBasePrice(u) !== null)
        .sort((a, b) => (unitBasePrice(a) ?? Infinity) - (unitBasePrice(b) ?? Infinity)),
    );
    if (ready) usedProjects.add(ready.project);

    const launch = pickUnused(
      [...residential]
        .filter((u) => (u.deliveryYear ?? 0) >= 2029 && unitBasePrice(u) !== null)
        .sort((a, b) => (unitBasePrice(a) ?? Infinity) - (unitBasePrice(b) ?? Infinity)),
    );
    if (launch) usedProjects.add(launch.project);

    const cards: Array<{ tag: string; unit: typeof residential[number]; sub: string }> = [];
    if (promo) cards.push({ tag: "OFERTA PROMO", unit: promo, sub: promo.typology });
    if (bestM2) {
      const m2 = unitPricePerM2Cents(bestM2);
      cards.push({ tag: "MENOR R$/M²", unit: bestM2, sub: m2 ? `${formatBRL(m2)}/m² · ${bestM2.typology}` : bestM2.typology });
    }
    if (ready) cards.push({ tag: "PRONTO P/ MORAR", unit: ready, sub: ready.typology });
    if (launch) cards.push({ tag: "FLUXO LONGO", unit: launch, sub: `${launch.deliveryText} · ${launch.typology}` });
    return cards.slice(0, 4);
  }, [workspace.portfolio]);

  const clientName = (id: string) => clientById.get(id)?.name || "Cliente sem identificação";
  const propertyLabel = (id: string) => {
    const property = unitById.get(id);
    return property ? `${property.project} · ${property.typology}` : "Imóvel removido do catálogo";
  };
  const dateLabel = (value: string) => {
    try {
      return dateFormatter.format(new Date(value));
    } catch {
      return value;
    }
  };

  return (
    <div className="page-stack dashboard-page">
      <section className="dashboard-welcome">
        <div className="welcome-copy">
          <div className="eyebrow">
            SUA MESA DE TRABALHO <span className="eyebrow-dot" /> {currentDate}
          </div>
          <h1>
            Feche as contas.
            <br />
            <em>Abra a conversa.</em>
          </h1>
          <p>Simule o fluxo, acompanhe o funil de propostas e apresente cada parcela com clareza editorial.</p>
          <div className="welcome-actions">
            <button className="button button-light" onClick={onNewSimulation}>
              <Plus size={17} /> Nova simulação
            </button>
            <button className="button button-welcome-ghost" onClick={() => onNavigate("triagem")}>
              <ClipboardList size={15} /> Triagem guiada
            </button>
            <button className="button button-welcome-ghost" onClick={() => onNavigate("catalogo")}>
              <Building2 size={15} /> Empreendimentos
            </button>
            <button className="button button-welcome-ghost" onClick={() => onNavigate("comparar")}>
              Comparar cenários <ArrowRight size={15} />
            </button>
          </div>
        </div>
        <div className="welcome-pipeline-card" aria-label="Resumo executivo do funil">
          <div className="welcome-pipeline-head">
            <span>PANORAMA DO FUNIL</span>
            <strong>{manualSimulations.length} {manualSimulations.length === 1 ? "proposta" : "propostas"}</strong>
          </div>
          <div className="welcome-pipeline-grid">
            <div className="welcome-pipe-metric">
              <small>EM NEGOCIAÇÃO / PASTA</small>
              <strong>{pipelineMetrics.activeVgvCents > 0 ? formatBRL(pipelineMetrics.activeVgvCents) : "R$ 0"}</strong>
              <span>{statusCounts.negociacao + statusCounts.pasta} proposta(s)</span>
            </div>
            <div className="welcome-pipe-metric">
              <small>PROPOSTAS ENVIADAS</small>
              <strong>{pipelineMetrics.sentVgvCents > 0 ? formatBRL(pipelineMetrics.sentVgvCents) : "R$ 0"}</strong>
              <span>{statusCounts.enviada} aguardando retorno</span>
            </div>
            <div className="welcome-pipe-metric">
              <small>VGV FECHADO</small>
              <strong>{pipelineMetrics.closedVgvCents > 0 ? formatBRL(pipelineMetrics.closedVgvCents) : "R$ 0"}</strong>
              <span>{statusCounts.fechada} fechada(s)</span>
            </div>
            <div className="welcome-pipe-metric">
              <small>TICKET MÉDIO</small>
              <strong>{pipelineMetrics.avgTicketCents > 0 ? formatBRL(pipelineMetrics.avgTicketCents) : "—"}</strong>
              <span>base simulada</span>
            </div>
          </div>
          <div className="welcome-pipeline-foot">
            <span>
              {pipelineMetrics.sentOrFurther > 0
                ? `CONVERSÃO ${pipelineMetrics.winRatePct}% (${statusCounts.fechada}/${pipelineMetrics.sentOrFurther})`
                : "CONTAS CLARAS · DECISÕES SEGURAS"}
              {commercialReport.overdueFollowUpsCount > 0 ? ` · ${commercialReport.overdueFollowUpsCount} RETORNO(S) VENCIDO(S)` : ""}
              {commercialReport.todayFollowUpsCount > 0 ? ` · ${commercialReport.todayFollowUpsCount} HOJE` : ""}
              {staleClientsCount > 0 ? ` · ${staleClientsCount} PARADO(S) ≥7D` : ""}
            </span>
          </div>
        </div>
      </section>

      <section className="metric-strip" aria-label="Resumo do espaço de trabalho">
        <button className="metric-card accent-ink" onClick={() => onNavigate("clientes")}>
          <span className="metric-icon ink">
            <Users size={17} />
          </span>
          <span className="metric-label">CLIENTES</span>
          <strong>{workspace.clients.length.toString().padStart(2, "0")}</strong>
          <small>
            {clientsWithoutSimulation.length > 0
              ? `${clientsWithoutSimulation.length} sem simulação`
              : "perfis cadastrados"}{" "}
            <ArrowUpRight size={13} />
          </small>
        </button>
        <button className="metric-card accent-teal" onClick={() => onNavigate("simulador")}>
          <span className="metric-icon teal">
            <Calculator size={17} />
          </span>
          <span className="metric-label">SIMULAÇÕES</span>
          <strong>{manualSimulations.length.toString().padStart(2, "0")}</strong>
          <small>
            {pipelineMetrics.inProgressCount > 0
              ? `${pipelineMetrics.inProgressCount} ativas no funil`
              : recommendedDrafts > 0
                ? `+ ${recommendedDrafts} rascunhos de lead`
                : "fluxos salvos"}{" "}
            <ArrowUpRight size={13} />
          </small>
        </button>
        <button className="metric-card accent-sand" onClick={() => onNavigate("catalogo")}>
          <span className="metric-icon sand">
            <Building2 size={17} />
          </span>
          <span className="metric-label">UNIDADES ATIVAS</span>
          <strong>{activePortfolioCount.toString().padStart(2, "0")}</strong>
          <small>
            de {workspace.portfolio.length} no catálogo <ArrowUpRight size={13} />
          </small>
        </button>
        <button
          className="metric-card accent-amber"
          onClick={() => onNavigate((workspace.materials?.length ?? 0) > 0 ? "biblioteca" : "importar")}
        >
          <span className="metric-icon amber">
            <FileImage size={17} />
          </span>
          <span className="metric-label">TABELAS & MATERIAIS</span>
          <strong>{(workspace.documents.length + (workspace.materials?.length ?? 0)).toString().padStart(2, "0")}</strong>
          <small>
            {workspace.materials?.length ? `${workspace.materials.length} na Biblioteca` : "arquivos no navegador"}{" "}
            <ArrowUpRight size={13} />
          </small>
        </button>
      </section>

      {catalogHighlights.length > 0 && (
        <section className="dashboard-highlights" aria-label="Destaques da base para atendimento rápido">
          <div className="dashboard-highlights-head">
            <div>
              <span className="eyebrow">VITRINE RÁPIDA · CLIQUE PARA SIMULAR</span>
              <h2>Destaques da base</h2>
            </div>
            <button type="button" className="text-button" onClick={() => onNavigate("catalogo")}>
              Ver todos os empreendimentos <ArrowRight size={14} />
            </button>
          </div>
          <div className="dashboard-highlights-grid">
            {catalogHighlights.map(({ tag, unit, sub }) => {
              const price = unitBasePrice(unit);
              return (
                <button
                  key={`${tag}-${unit.id}`}
                  type="button"
                  className="panel highlight-quick-card"
                  onClick={() => (onSimulateUnit ? onSimulateUnit(unit.id) : onNavigate("catalogo"))}
                >
                  <span className="highlight-tag">{tag}</span>
                  <strong>{unit.project}</strong>
                  <small>{sub}</small>
                  <div className="highlight-quick-foot">
                    <em>{price !== null ? formatBRL(price) : "Consultar"}</em>
                    <span>Simular →</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="dashboard-lower">
        <section className="panel recent-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">FUNIL E ACOMPANHAMENTO</div>
              <h2>Minhas simulações</h2>
            </div>
            <button className="text-button" onClick={onNewSimulation}>
              Nova simulação <ArrowRight size={15} />
            </button>
          </div>

          {workspace.simulations.length > 0 && (
            <>
              <div className="funnel-visual-bar" role="group" aria-label="Distribuição visual do funil">
                {SIMULATION_STATUS_ORDER.map((status) => {
                  const qty = statusCounts[status];
                  if (qty === 0) return null;
                  const meta = SIMULATION_STATUS_META[status];
                  const pct = Math.max(8, (qty / funnelTotal) * 100);
                  return (
                    <button
                      key={status}
                      type="button"
                      style={{ flexGrow: pct }}
                      className={`funnel-segment tone-${meta.tone} ${statusFilter === status ? "active" : ""}`}
                      title={`${meta.label}: ${qty} simulação(ões) — clique para filtrar`}
                      onClick={() => setStatusFilter(statusFilter === status ? "all" : status)}
                    >
                      <span>{meta.shortLabel}</span>
                      <strong>{qty}</strong>
                    </button>
                  );
                })}
              </div>

              <div className="status-filter-pills" role="group" aria-label="Filtrar por status comercial">
                <button
                  type="button"
                  className={`status-pill-btn ${statusFilter === "all" ? "active" : ""}`}
                  onClick={() => setStatusFilter("all")}
                >
                  Todas <span>{(showDrafts ? workspace.simulations : manualSimulations).length}</span>
                </button>
                {SIMULATION_STATUS_ORDER.map((status) => {
                  const meta = SIMULATION_STATUS_META[status];
                  const qty = statusCounts[status];
                  if (qty === 0 && statusFilter !== status) return null;
                  return (
                    <button
                      key={status}
                      type="button"
                      className={`status-pill-btn tone-${meta.tone} ${statusFilter === status ? "active" : ""}`}
                      onClick={() => setStatusFilter(status)}
                    >
                      {meta.shortLabel} <span>{qty}</span>
                    </button>
                  );
                })}
              </div>

              <div className="recent-controls">
                <div className="search-field">
                  <Search size={15} />
                  <input
                    value={simSearch}
                    onChange={(event) => setSimSearch(event.target.value)}
                    placeholder="Buscar por cliente, empreendimento ou próximo passo…"
                    aria-label="Buscar simulações salvas"
                  />
                </div>
                {recommendedDrafts > 0 && (
                  <label className="check-field compact-check">
                    <input
                      type="checkbox"
                      checked={showDrafts}
                      onChange={(event) => setShowDrafts(event.target.checked)}
                    />
                    <span>Mostrar rascunhos de lead ({recommendedDrafts})</span>
                  </label>
                )}
              </div>
            </>
          )}

          {visibleSimulations.length ? (
            <>
              <div className="recent-list">
                {visibleSimulations.map((item) => {
                  const price = simulationPrice(item);
                  const status = normalizeSimulationStatus(item.status);
                  const statusMeta = SIMULATION_STATUS_META[status];
                  const StatusIcon =
                    status === "enviada"
                      ? Send
                      : status === "negociacao"
                        ? MessageSquare
                        : status === "pasta"
                          ? FolderCheck
                          : status === "fechada"
                            ? CheckCircle2
                            : status === "perdida"
                              ? XCircle
                              : FileEdit;
                  return (
                    <div className="recent-row-wrap" key={item.id}>
                      <button className="recent-row" onClick={() => onLoadSimulation(item)}>
                        <span className={`recent-symbol tone-${statusMeta.tone}`}>
                          <StatusIcon size={17} />
                        </span>
                        <span className="recent-main">
                          <strong>
                            {clientName(item.clientId)}{" "}
                            <span className={`modality-pill ${item.includeDirect ? "both" : ""}`}>
                              {item.includeDirect ? "Caixa + Direta" : "Caixa"}
                            </span>
                            {item.origin === "lead_recommendation" && (
                              <span className="doc-status draft">LEAD</span>
                            )}
                          </strong>
                          <small>{propertyLabel(item.propertyId)}</small>
                          {item.nextStep?.trim() && (
                            <span className="recent-next-step">Próximo passo: {item.nextStep}</span>
                          )}
                        </span>
                        <span className="recent-meta-right">
                          <strong>{price !== null ? formatBRL(price) : "Preço a informar"}</strong>
                          <span className="recent-date">{dateLabel(item.updatedAt)}</span>
                        </span>
                      </button>
                      <div className="recent-row-actions">
                        {onUpdateSimulationStatus && (
                          <select
                            className={`inline-status-select tone-${statusMeta.tone}`}
                            aria-label={`Status da simulação de ${clientName(item.clientId)}`}
                            value={status}
                            onChange={(event) =>
                              onUpdateSimulationStatus(item.id, event.target.value as SimulationStatus)
                            }
                          >
                            {SIMULATION_STATUS_ORDER.map((key) => (
                              <option key={key} value={key}>
                                {SIMULATION_STATUS_META[key].shortLabel}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          className="icon-button"
                          title="Duplicar simulação como novo cenário"
                          aria-label={`Duplicar simulação de ${clientName(item.clientId)}`}
                          onClick={() => onDuplicateSimulation(item)}
                        >
                          <Copy size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-button danger-quiet"
                          title="Excluir simulação"
                          aria-label={`Excluir simulação de ${clientName(item.clientId)}`}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Excluir a simulação de ${clientName(item.clientId)} (${propertyLabel(item.propertyId)})?`,
                              )
                            ) {
                              onDeleteSimulation(item.id);
                            }
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {filteredSimulations.length > 8 && (
                <button
                  type="button"
                  className="button button-quiet button-small recent-show-more"
                  onClick={() => setShowAll((current) => !current)}
                >
                  {showAll ? "Mostrar menos" : `Ver todas as ${filteredSimulations.length} simulações`}
                </button>
              )}
            </>
          ) : (
            <div className="empty-state">
              <div className="empty-illustration">
                <Clock3 size={26} />
              </div>
              <strong>
                {workspace.simulations.length > 0 && !showDrafts && !simSearch && statusFilter === "all"
                  ? "Nenhuma simulação manual salva ainda."
                  : simSearch || statusFilter !== "all"
                    ? "Nenhuma simulação encontrada com este filtro."
                    : "Seu histórico começa aqui."}
              </strong>
              <p>
                {workspace.simulations.length > 0 && !showDrafts && !simSearch && statusFilter === "all"
                  ? `Existem ${recommendedDrafts} rascunho(s) de lead ocultos. Marque "Mostrar rascunhos de lead" acima ou crie uma nova simulação.`
                  : "Monte um primeiro fluxo para acompanhar a proposta e voltar a ela depois."}
              </p>
              <button className="button button-quiet" onClick={onNewSimulation}>
                <Plus size={16} /> Criar simulação
              </button>
            </div>
          )}
        </section>

        <aside className="dashboard-side">
          {followUps.length > 0 && (
            <section className="panel side-followup-panel">
              <div className="side-panel-head">
                <span className="side-note-icon accent-warm">
                  <BellRing size={16} />
                </span>
                <div>
                  <div className="eyebrow">RADAR DE RETORNO</div>
                  <h3>Próximos follow-ups</h3>
                </div>
              </div>
              <div className="followup-list">
                {followUps.map((sim) => {
                  const client = clientById.get(sim.clientId);
                  const age = daysSince(sim.updatedAt);
                  const unit = unitById.get(sim.propertyId);
                  const waText = `Olá${client?.name ? `, ${client.name.split(" ")[0]}` : ""}! Passando para saber se conseguiu analisar a simulação do ${unit?.project ?? "empreendimento"}. Posso ajustar ato ou prazo se precisar!`;
                  const followDate = sim.followUpDate || client?.followUpDate;
                  const todayIso = new Date().toISOString().slice(0, 10);
                  const followBadge = followDate
                    ? followDate < todayIso
                      ? { label: `Vencido ${followDate.split("-").reverse().join("/")}`, tone: "danger" }
                      : followDate === todayIso
                        ? { label: "Retorno hoje", tone: "warning" }
                        : { label: `Agendado ${followDate.split("-").reverse().join("/")}`, tone: "ok" }
                    : null;
                  return (
                    <div key={sim.id} className="followup-row">
                      <button type="button" className="followup-main" onClick={() => onLoadSimulation(sim)}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <strong>{clientName(sim.clientId)}</strong>
                          {followBadge && (
                            <span className={`governance-pill tone-${followBadge.tone}`} style={{ fontSize: 10, padding: "1px 6px" }}>
                              {followBadge.label}
                            </span>
                          )}
                        </div>
                        <span>{propertyLabel(sim.propertyId)}</span>
                        <small>
                          {sim.nextStep?.trim() ? sim.nextStep : `Sem atualização há ${age} dia(s)`}
                        </small>
                      </button>
                      {client?.phone && (
                        client.whatsappOptOut ? (
                          <button
                            type="button"
                            className="icon-button"
                            disabled
                            style={{ opacity: 0.45, cursor: "not-allowed" }}
                            title={`${client.name} pediu para não receber contato (opt-out)`}
                            aria-label={`WhatsApp bloqueado para ${client.name} (opt-out)`}
                          >
                            <MessageSquare size={14} />
                          </button>
                        ) : (
                          <a
                            href={whatsappLink(client.phone, waText)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="icon-button"
                            title={`Enviar follow-up no WhatsApp para ${client.name}`}
                            aria-label={`WhatsApp de ${client.name}`}
                          >
                            <MessageSquare size={14} />
                          </a>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {clientsWithoutSimulation.length > 0 && (
            <section className="panel side-followup-panel">
              <div className="side-panel-head">
                <span className="side-note-icon">
                  <UserPlus size={16} />
                </span>
                <div>
                  <div className="eyebrow">OPORTUNIDADE NA CARTEIRA</div>
                  <h3>Clientes sem simulação ({clientsWithoutSimulation.length})</h3>
                </div>
              </div>
              <div className="followup-list">
                {clientsWithoutSimulation.slice(0, 4).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="followup-row-btn"
                    onClick={() => (onSimulateClient ? onSimulateClient(c.id) : onNavigate("clientes"))}
                    title={`Iniciar simulação para ${c.name}`}
                  >
                    <span>
                      <strong>{c.name}</strong>
                      <small>
                        {c.incomeFamilyCents ? `Renda ${formatBRL(c.incomeFamilyCents)}` : c.phone || "Completar triagem"} ·{" "}
                        <em>Simular</em>
                      </small>
                    </span>
                    <ArrowRight size={14} />
                  </button>
                ))}
              </div>
            </section>
          )}

          {commercialReport.lossReasons.length > 0 && (
            <section className="panel side-followup-panel">
              <div className="side-panel-head">
                <span className="side-note-icon accent-warm">
                  <XCircle size={16} />
                </span>
                <div>
                  <div className="eyebrow">ANÁLISE DE PERDAS</div>
                  <h3>Motivos registrados</h3>
                </div>
              </div>
              <div className="followup-list">
                {commercialReport.lossReasons.slice(0, 4).map((item) => (
                  <div key={item.reason} className="followup-row" style={{ justifyContent: "space-between" }}>
                    <span style={{ fontSize: 12.5, color: "var(--sc-text)" }}>{item.reason}</span>
                    <span className="governance-pill tone-neutral">{item.count}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="side-note-panel">
            <span className="side-note-icon">
              <ShieldAlert size={17} />
            </span>
            <div className="eyebrow">REFERÊNCIA DO CATÁLOGO</div>
            <h3>Confirme antes de apresentar.</h3>
            <p>
              Os empreendimentos e valores iniciais têm referência de nov/2026. Disponibilidade, tabela e cronograma
              precisam ser confirmados no espelho oficial.
            </p>
            {(catalogHealth.attentionCount > 0 || catalogHealth.unverifiedCount > 0) && (
              <div className="catalog-health-pills">
                {catalogHealth.expiredCount > 0 && (
                  <span className="governance-pill tone-danger">{catalogHealth.expiredCount} vencida(s)</span>
                )}
                {catalogHealth.expiringCount > 0 && (
                  <span className="governance-pill tone-warning">{catalogHealth.expiringCount} vencendo</span>
                )}
                {catalogHealth.deliveryPendingCount > 0 && (
                  <span className="governance-pill tone-warning">
                    {catalogHealth.deliveryPendingCount} entrega(s) a confirmar
                  </span>
                )}
                {catalogHealth.unverifiedCount > 0 && (
                  <span className="governance-pill tone-neutral">
                    {catalogHealth.unverifiedCount} sem validade
                  </span>
                )}
              </div>
            )}
            <button className="text-button" onClick={() => onNavigate("catalogo")}>
              Revisar catálogo <ArrowRight size={15} />
            </button>
          </section>

          <section className="quick-card">
            <div className="quick-card-top">
              <span className="quick-icon">
                <FileSpreadsheet size={18} />
              </span>
              <span className="eyebrow">ATUALIZAÇÃO DE BASE</span>
            </div>
            <h3>
              Já tem a tabela?
              <br />
              <em>Importe e revise.</em>
            </h3>
            <p>Envie PDF, imagem ou cole um print. Os valores detectados ficam em rascunho até sua conferência.</p>
            <button className="button button-quiet" onClick={() => onNavigate("importar")}>
              Importar tabela <ArrowRight size={15} />
            </button>
          </section>
        </aside>
      </div>
      <div className="dashboard-disclaimer">
        <span className="disclaimer-lock">
          <Info size={14} />
        </span>
        <p>
          Simulação ilustrativa. Não representa aprovação, subsídio, uso de FGTS ou condição definitiva da Cury/Caixa.
        </p>
        <span>Fonte local · confira sempre o espelho oficial</span>
      </div>
    </div>
  );
}
