import { initialPortfolio, type PortfolioUnit } from "../data/portfolio";
import { formatShortIsoDate } from "./catalogGovernance";
import { normalizeSimulationStatus } from "./insights";
import type { ClientProfile, SimulationRecord } from "./models";

export type ClientPriorityLevel = "urgente" | "alta" | "normal" | "baixa";

export type ClientPriorityAssessment = {
  level: ClientPriorityLevel;
  score: number;
  reason: string;
  badgeTone: "danger" | "warning" | "ok" | "neutral";
  actionLabel: string;
};

export type CommercialFunnelReport = {
  totalClients: number;
  totalManualSimulations: number;
  overdueFollowUpsCount: number;
  todayFollowUpsCount: number;
  staleLeadsCount: number;
  clientsWithoutSimCount: number;
  activeNegotiationVgvCents: number;
  closedVgvCents: number;
  winRatePct: number;
  lossReasons: Array<{ reason: string; count: number }>;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const validIsoDate = (value?: string): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return ISO_DATE_RE.test(trimmed) ? trimmed : null;
};

const daysSince = (iso: string | undefined, nowMs: number): number => {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / DAY_MS));
};

const isQualifiedClientProfile = (client: ClientProfile): boolean => {
  const hasIncome =
    client.incomeFamilyCents !== null &&
    Number.isFinite(client.incomeFamilyCents) &&
    client.incomeFamilyCents > 0;
  const prefs = client.preferences;
  const hasPreferences = Boolean(
    prefs &&
      (prefs.desiredAreas.trim().length > 0 ||
        prefs.bedrooms !== null ||
        prefs.parking !== null ||
        prefs.deliveryYear !== null),
  );
  return hasIncome || hasPreferences;
};

const resolveSimulationPriceCents = (
  simulation: SimulationRecord,
  unitById: Map<string, PortfolioUnit>,
): number => {
  const unit = unitById.get(simulation.propertyId);
  const raw =
    simulation.priceOverrideCents ??
    unit?.priceCents ??
    unit?.priceLowCents ??
    simulation.gpmReportedPriceReferenceCents ??
    0;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
};

/**
 * Classifica a prioridade comercial de um cliente a partir de retornos agendados,
 * negociações paradas, qualificação sem simulação, encerramento e tempo sem atualização.
 */
export const evaluateClientPriority = (
  client: ClientProfile,
  clientSimulations: SimulationRecord[],
  nowMs = Date.now(),
): ClientPriorityAssessment => {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const todayIso = new Date(safeNowMs).toISOString().slice(0, 10);

  // Rascunhos automáticos de recomendação de lead não contam como simulações manuais.
  const manualSimulations = clientSimulations.filter((sim) => sim.origin !== "lead_recommendation");

  const followUpDates: string[] = [];
  const clientFollowUp = validIsoDate(client.followUpDate);
  if (clientFollowUp) followUpDates.push(clientFollowUp);

  for (const sim of manualSimulations) {
    const status = normalizeSimulationStatus(sim.status);
    if (status === "fechada" || status === "perdida") continue;
    const simFollowUp = validIsoDate(sim.followUpDate);
    if (simFollowUp) followUpDates.push(simFollowUp);
  }

  followUpDates.sort((a, b) => a.localeCompare(b));
  const earliestFollowUp = followUpDates[0] ?? null;

  if (earliestFollowUp !== null && earliestFollowUp < todayIso) {
    return {
      level: "urgente",
      score: 100,
      reason: `Retorno vencido (${formatShortIsoDate(earliestFollowUp)})`,
      badgeTone: "danger",
      actionLabel: "Fazer retorno",
    };
  }

  if (earliestFollowUp === todayIso) {
    return {
      level: "urgente",
      score: 90,
      reason: "Retorno agendado para hoje",
      badgeTone: "warning",
      actionLabel: "Contatar hoje",
    };
  }

  let maxStaleNegotiationDays = -1;
  for (const sim of manualSimulations) {
    const status = normalizeSimulationStatus(sim.status);
    if (status !== "negociacao" && status !== "pasta") continue;
    const age = daysSince(sim.updatedAt, safeNowMs);
    if (age >= 3 && age > maxStaleNegotiationDays) {
      maxStaleNegotiationDays = age;
    }
  }

  if (maxStaleNegotiationDays >= 3) {
    return {
      level: "alta",
      score: 80,
      reason: `Negociação parada há ${maxStaleNegotiationDays} dia(s)`,
      badgeTone: "warning",
      actionLabel: "Retomar negociação",
    };
  }

  if (manualSimulations.length === 0 && isQualifiedClientProfile(client)) {
    return {
      level: "alta",
      score: 70,
      reason: "Perfil qualificado sem simulação",
      badgeTone: "ok",
      actionLabel: "Gerar simulação",
    };
  }

  const allClosedOrLost =
    manualSimulations.length > 0 &&
    manualSimulations.every((sim) => {
      const status = normalizeSimulationStatus(sim.status);
      return status === "fechada" || status === "perdida";
    });
  const hasFutureFollowUp = followUpDates.some((dateIso) => dateIso > todayIso);

  if (allClosedOrLost && !hasFutureFollowUp) {
    return {
      level: "baixa",
      score: 10,
      reason: "Atendimento encerrado",
      badgeTone: "neutral",
      actionLabel: "Ver histórico",
    };
  }

  const clientAgeDays = daysSince(client.updatedAt, safeNowMs);
  if (clientAgeDays >= 7) {
    return {
      level: "alta",
      score: 60,
      reason: `Lead parado há ${clientAgeDays} dia(s)`,
      badgeTone: "warning",
      actionLabel: "Reaquecer contato",
    };
  }

  return {
    level: "normal",
    score: 40,
    reason: "Em acompanhamento",
    badgeTone: "neutral",
    actionLabel: "Abrir ficha",
  };
};

/**
 * Consolida indicadores reais do funil comercial a partir da carteira de clientes
 * e das simulações manuais (excluindo rascunhos automáticos de recomendação).
 */
export const summarizeCommercialFunnel = (
  clients: ClientProfile[],
  simulations: SimulationRecord[],
  nowMs = Date.now(),
  portfolio: PortfolioUnit[] = initialPortfolio,
): CommercialFunnelReport => {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const manualSimulations = simulations.filter((sim) => sim.origin !== "lead_recommendation");
  const unitById = new Map(portfolio.map((unit) => [unit.id, unit]));

  const manualSimsByClient = new Map<string, SimulationRecord[]>();
  for (const sim of manualSimulations) {
    if (!sim.clientId) continue;
    const list = manualSimsByClient.get(sim.clientId);
    if (list) list.push(sim);
    else manualSimsByClient.set(sim.clientId, [sim]);
  }

  let overdueFollowUpsCount = 0;
  let todayFollowUpsCount = 0;
  let staleLeadsCount = 0;
  let clientsWithoutSimCount = 0;

  for (const client of clients) {
    const clientSims = manualSimsByClient.get(client.id) ?? [];
    if (clientSims.length === 0) {
      clientsWithoutSimCount += 1;
    }

    const priority = evaluateClientPriority(client, clientSims, safeNowMs);
    if (priority.score === 100) {
      overdueFollowUpsCount += 1;
    } else if (priority.score === 90) {
      todayFollowUpsCount += 1;
    }

    const isClosedClient =
      clientSims.length > 0 &&
      clientSims.every((sim) => {
        const status = normalizeSimulationStatus(sim.status);
        return status === "fechada" || status === "perdida";
      });
    if (!isClosedClient && daysSince(client.updatedAt, safeNowMs) >= 7) {
      staleLeadsCount += 1;
    }
  }

  let activeNegotiationVgvCents = 0;
  let closedVgvCents = 0;
  let sentOrFurtherCount = 0;
  let closedCount = 0;
  const lossReasonCounts = new Map<string, number>();

  for (const sim of manualSimulations) {
    const status = normalizeSimulationStatus(sim.status);
    const priceCents = resolveSimulationPriceCents(sim, unitById);

    if (status === "negociacao" || status === "pasta") {
      activeNegotiationVgvCents += priceCents;
    }
    if (status === "fechada") {
      closedVgvCents += priceCents;
      closedCount += 1;
    }
    if (status !== "rascunho") {
      sentOrFurtherCount += 1;
    }
    if (status === "perdida") {
      const reason = sim.lossReason?.trim() || "Não informado";
      lossReasonCounts.set(reason, (lossReasonCounts.get(reason) ?? 0) + 1);
    }
  }

  const winRatePct = sentOrFurtherCount > 0 ? Math.round((closedCount / sentOrFurtherCount) * 100) : 0;
  const lossReasons = Array.from(lossReasonCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, "pt-BR"));

  return {
    totalClients: clients.length,
    totalManualSimulations: manualSimulations.length,
    overdueFollowUpsCount,
    todayFollowUpsCount,
    staleLeadsCount,
    clientsWithoutSimCount,
    activeNegotiationVgvCents,
    closedVgvCents,
    winRatePct,
    lossReasons,
  };
};
