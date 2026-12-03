import { afterEach, describe, expect, it, vi } from "vitest";
import { initialPortfolio } from "../../data/portfolio";
import { buildFollowUpIcs, downloadFollowUpIcs } from "../calendar";
import { evaluateClientPriority, summarizeCommercialFunnel } from "../crm";
import type { BrokerProfile, ClientProfile, SimulationRecord } from "../models";
import { makeNewSimulation } from "../simulations";
import {
  STAGE_WHATSAPP_TEMPLATES,
  buildStageWhatsappMessage,
  type WhatsappStageTemplateKey,
} from "../whatsapp";

const NOW_ISO = "2026-12-03T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);

const daysAgoIso = (days: number): string =>
  new Date(NOW_MS - days * 86_400_000).toISOString();

const makeClient = (overrides: Partial<ClientProfile> = {}): ClientProfile => ({
  id: "cli-1",
  name: "Mariana Costa",
  phone: "21999990000",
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
  updatedAt: NOW_ISO,
  ...overrides,
});

const makeSim = (overrides: Partial<SimulationRecord> = {}): SimulationRecord => ({
  ...makeNewSimulation("cli-1", initialPortfolio[0].id),
  createdAt: NOW_ISO,
  updatedAt: NOW_ISO,
  ...overrides,
});

describe("CRM priority evaluation (evaluateClientPriority)", () => {
  it("flags overdue follow-up from client or active simulation as urgente (score 100) and ignores closed/lost sims", () => {
    const overdueClient = makeClient({ followUpDate: "2026-12-01" });
    const assessment = evaluateClientPriority(overdueClient, [], NOW_MS);
    expect(assessment).toEqual({
      level: "urgente",
      score: 100,
      reason: "Retorno vencido (01/12/2026)",
      badgeTone: "danger",
      actionLabel: "Fazer retorno",
    });

    // Active simulation overdue beats client today follow-up
    const clientToday = makeClient({ followUpDate: "2026-12-03" });
    const overdueSim = makeSim({ status: "negociacao", followUpDate: "2026-11-30" });
    const mixedAssessment = evaluateClientPriority(clientToday, [overdueSim], NOW_MS);
    expect(mixedAssessment.score).toBe(100);
    expect(mixedAssessment.reason).toBe("Retorno vencido (30/11/2026)");

    // Closed/lost simulation's old followUpDate must not trigger overdue
    const closedOldFollowUp = makeSim({
      status: "fechada",
      followUpDate: "2026-11-10",
      updatedAt: daysAgoIso(20),
    });
    const closedResult = evaluateClientPriority(makeClient({ updatedAt: daysAgoIso(20) }), [closedOldFollowUp], NOW_MS);
    expect(closedResult.level).toBe("baixa");
    expect(closedResult.score).toBe(10);
  });

  it("flags today follow-up as urgente (score 90)", () => {
    const client = makeClient();
    const todaySim = makeSim({ status: "enviada", followUpDate: "2026-12-03" });
    const assessment = evaluateClientPriority(client, [todaySim], NOW_MS);
    expect(assessment).toEqual({
      level: "urgente",
      score: 90,
      reason: "Retorno agendado para hoje",
      badgeTone: "warning",
      actionLabel: "Contatar hoje",
    });
  });

  it("flags active negociacao or pasta untouched >= 3 days as alta (score 80)", () => {
    const client = makeClient();
    const recentNegotiation = makeSim({ status: "negociacao", updatedAt: daysAgoIso(2) });
    expect(evaluateClientPriority(client, [recentNegotiation], NOW_MS).score).toBe(40);

    const staleNegotiation = makeSim({ status: "pasta", updatedAt: daysAgoIso(5) });
    const assessment = evaluateClientPriority(client, [staleNegotiation], NOW_MS);
    expect(assessment).toEqual({
      level: "alta",
      score: 80,
      reason: "Negociação parada há 5 dia(s)",
      badgeTone: "warning",
      actionLabel: "Retomar negociação",
    });
  });

  it("flags qualified clients with 0 manual simulations as alta (score 70) even when lead_recommendation drafts exist", () => {
    const qualifiedByIncome = makeClient({ incomeFamilyCents: 750_000 });
    const autoDraft = makeSim({
      origin: "lead_recommendation",
      status: "rascunho",
      updatedAt: daysAgoIso(10),
    });
    const incomeResult = evaluateClientPriority(qualifiedByIncome, [autoDraft], NOW_MS);
    expect(incomeResult).toEqual({
      level: "alta",
      score: 70,
      reason: "Perfil qualificado sem simulação",
      badgeTone: "ok",
      actionLabel: "Gerar simulação",
    });

    const qualifiedByPrefs = makeClient({
      preferences: {
        desiredAreas: "Zona Norte",
        bedrooms: 2,
        parking: null,
        deliveryYear: null,
      },
    });
    expect(evaluateClientPriority(qualifiedByPrefs, [], NOW_MS).score).toBe(70);
  });

  it("marks closed/lost clients without future follow-up as baixa (score 10), unless future follow-up exists", () => {
    const staleTimestampClient = makeClient({ updatedAt: daysAgoIso(30) });
    const lostSim = makeSim({ status: "perdida", lossReason: "Ato / entrada insuficiente" });
    const autoDraft = makeSim({ origin: "lead_recommendation", status: "rascunho" });

    const closed = evaluateClientPriority(staleTimestampClient, [lostSim, autoDraft], NOW_MS);
    expect(closed).toEqual({
      level: "baixa",
      score: 10,
      reason: "Atendimento encerrado",
      badgeTone: "neutral",
      actionLabel: "Ver histórico",
    });

    const withFutureFollowUp = evaluateClientPriority(
      makeClient({ followUpDate: "2026-12-20", updatedAt: NOW_ISO }),
      [lostSim],
      NOW_MS,
    );
    expect(withFutureFollowUp.level).toBe("normal");
    expect(withFutureFollowUp.score).toBe(40);
  });

  it("flags leads untouched >= 7 days as alta (score 60) and defaults recent active leads to normal (score 40)", () => {
    const staleLead = makeClient({ updatedAt: daysAgoIso(9) });
    expect(evaluateClientPriority(staleLead, [], NOW_MS)).toEqual({
      level: "alta",
      score: 60,
      reason: "Lead parado há 9 dia(s)",
      badgeTone: "warning",
      actionLabel: "Reaquecer contato",
    });

    const activeClient = makeClient({ updatedAt: daysAgoIso(1) });
    const sentSim = makeSim({ status: "enviada", updatedAt: daysAgoIso(1) });
    expect(evaluateClientPriority(activeClient, [sentSim], NOW_MS)).toEqual({
      level: "normal",
      score: 40,
      reason: "Em acompanhamento",
      badgeTone: "neutral",
      actionLabel: "Abrir ficha",
    });
  });
});

describe("Commercial funnel summary (summarizeCommercialFunnel)", () => {
  it("returns zeroed metrics for an empty workspace", () => {
    expect(summarizeCommercialFunnel([], [], NOW_MS)).toEqual({
      totalClients: 0,
      totalManualSimulations: 0,
      overdueFollowUpsCount: 0,
      todayFollowUpsCount: 0,
      staleLeadsCount: 0,
      clientsWithoutSimCount: 0,
      activeNegotiationVgvCents: 0,
      closedVgvCents: 0,
      winRatePct: 0,
      lossReasons: [],
    });
  });

  it("computes counts, VGV, win rate, and sorted lossReasons while excluding lead_recommendation drafts", () => {
    const c1 = makeClient({ id: "c1", followUpDate: "2026-12-01", updatedAt: daysAgoIso(8) }); // overdue + stale
    const c2 = makeClient({ id: "c2", followUpDate: "2026-12-03", updatedAt: daysAgoIso(1) }); // today follow-up
    const c3 = makeClient({ id: "c3", incomeFamilyCents: 800_000, updatedAt: daysAgoIso(10) }); // no manual sim + stale
    const c4 = makeClient({ id: "c4", updatedAt: daysAgoIso(25) }); // closed client (not stale)

    const simulations: SimulationRecord[] = [
      // c1: active negociacao (300k) + lost with reason A
      makeSim({
        id: "s1",
        clientId: "c1",
        status: "negociacao",
        priceOverrideCents: 300_000_00,
      }),
      makeSim({
        id: "s2",
        clientId: "c1",
        status: "perdida",
        lossReason: "Ato / entrada insuficiente",
        priceOverrideCents: 250_000_00,
      }),
      // c2: pasta (uses portfolio unit price 231.9k) + lost with reason A
      makeSim({
        id: "s3",
        clientId: "c2",
        propertyId: initialPortfolio[0].id,
        status: "pasta",
        priceOverrideCents: null,
      }),
      makeSim({
        id: "s4",
        clientId: "c2",
        status: "perdida",
        lossReason: "Ato / entrada insuficiente",
      }),
      // c3: only lead_recommendation draft -> must be excluded from manual metrics & VGV!
      makeSim({
        id: "s-auto",
        clientId: "c3",
        origin: "lead_recommendation",
        status: "rascunho",
        priceOverrideCents: 999_999_00,
      }),
      // c4: 1 fechada (400k), 1 perdida (reason B), 1 perdida (no reason -> "Não informado")
      makeSim({
        id: "s5",
        clientId: "c4",
        status: "fechada",
        priceOverrideCents: 400_000_00,
      }),
      makeSim({
        id: "s6",
        clientId: "c4",
        status: "perdida",
        lossReason: "Reprovação ou restrição de crédito",
      }),
      makeSim({
        id: "s7",
        clientId: "c4",
        status: "perdida",
        lossReason: "",
      }),
      // Manual draft shouldn't count in sentOrFurther denominator for winRatePct
      makeSim({
        id: "s8",
        clientId: "c1",
        status: "rascunho",
        lossReason: "Ignored draft reason",
      }),
    ];

    const report = summarizeCommercialFunnel([c1, c2, c3, c4], simulations, NOW_MS);

    expect(report.totalClients).toBe(4);
    expect(report.totalManualSimulations).toBe(8);
    expect(report.overdueFollowUpsCount).toBe(1);
    expect(report.todayFollowUpsCount).toBe(1);
    expect(report.staleLeadsCount).toBe(2); // c1 and c3 (c4 has only closed/lost sims)
    expect(report.clientsWithoutSimCount).toBe(1); // c3 only has lead_recommendation
    expect(report.activeNegotiationVgvCents).toBe(300_000_00 + (initialPortfolio[0].priceCents ?? 0));
    expect(report.closedVgvCents).toBe(400_000_00);
    // sentOrFurther = 7 (s1..s7, excluding rascunho s8); fechada = 1 -> Math.round(1/7 * 100) = 14
    expect(report.winRatePct).toBe(14);
    expect(report.lossReasons).toEqual([
      { reason: "Ato / entrada insuficiente", count: 2 },
      { reason: "Não informado", count: 1 },
      { reason: "Reprovação ou restrição de crédito", count: 1 },
    ]);
  });
});

describe("Stage WhatsApp templates (buildStageWhatsappMessage)", () => {
  it("exposes all 5 stage templates and builds sanitized, non-promissory messages", () => {
    const keys: WhatsappStageTemplateKey[] = [
      "primeiro_contato",
      "pos_triagem",
      "envio_proposta",
      "followup_negociacao",
      "reativacao",
    ];
    expect(STAGE_WHATSAPP_TEMPLATES.map((t) => t.key)).toEqual(keys);
    for (const tpl of STAGE_WHATSAPP_TEMPLATES) {
      expect(tpl.label.trim().length).toBeGreaterThan(0);
      expect(tpl.description.trim().length).toBeGreaterThan(0);
    }

    const dirtyClient = makeClient({
      name: "Carlos *VIP*\n_Injetado_",
      preferences: {
        desiredAreas: "Barra ~Sul~\n`Centro`",
        bedrooms: 2,
        parking: true,
        deliveryYear: 2029,
      },
    });
    const dirtyBroker: BrokerProfile = {
      name: "Ana *Corretora*\nTeste",
      creci: "CRECI _12345_\nRJ",
    };

    const messages = keys.map((stage) =>
      buildStageWhatsappMessage(stage, dirtyClient, dirtyBroker, "Trendy *Cachambi*\n2Q"),
    );

    expect(new Set(messages).size).toBe(5);

    for (const msg of messages) {
      expect(msg).toContain("Carlos VIP Injetado");
      expect(msg).toContain("Ana Corretora Teste");
      expect(msg).toContain("(CRECI 12345 RJ)");
      expect(msg).not.toContain("*VIP*");
      expect(msg).not.toContain("_Injetado_");
      expect(msg).not.toContain("~Sul~");
      expect(msg).not.toContain("`Centro`");
      expect(msg.toLowerCase()).not.toMatch(/crédito aprovado|pré-aprovado|aprovação garantida/);
    }

    expect(messages[0]).toContain("Barra Sul Centro");
    expect(messages[0]).toContain("Trendy Cachambi 2Q");
    expect(messages[2]).toContain("pré-simulação ilustrativa");
    expect(messages[2]).toContain("análise de crédito");
  });
});

describe("Follow-up calendar (.ics) generation and download", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("builds valid RFC 5545 VCALENDAR/VEVENT with all-day VALUE=DATE and escaped text", () => {
    const ics = buildFollowUpIcs({
      title: "Retorno: João, Maria; proposta",
      description: "Ligar para confirmar ato\nVerificar holerite; enviar tabela, se atualizada\\nova",
      dateIso: "2026-12-31",
      uid: "followup-123@simulc",
    });

    const lines = ics.split("\r\n");
    expect(lines).toContain("BEGIN:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("PRODID:-//SimulC//Real Estate Intelligence//PT");
    expect(lines).toContain("BEGIN:VEVENT");
    expect(lines).toContain("UID:followup-123@simulc");
    expect(lines).toContain("DTSTART;VALUE=DATE:20261231");
    expect(lines).toContain("DTEND;VALUE=DATE:20270101");
    expect(lines).toContain("SUMMARY:Retorno: João\\, Maria\\; proposta");
    expect(lines).toContain(
      "DESCRIPTION:Ligar para confirmar ato\\nVerificar holerite\\; enviar tabela\\, se atualizada\\\\nova",
    );
    expect(lines).toContain("END:VEVENT");
    expect(lines).toContain("END:VCALENDAR");
    expect(lines.some((line) => /^DTSTAMP:\d{8}T\d{6}Z$/.test(line))).toBe(true);
  });

  it("handles leap-year dates and rejects invalid dateIso inputs", () => {
    const leap = buildFollowUpIcs({
      title: "Follow-up",
      dateIso: "2028-02-29",
      uid: "leap-1",
    });
    expect(leap).toContain("DTSTART;VALUE=DATE:20280229");
    expect(leap).toContain("DTEND;VALUE=DATE:20280301");

    expect(() => buildFollowUpIcs({ title: "X", dateIso: "2026-02-30" })).toThrow();
    expect(() => buildFollowUpIcs({ title: "X", dateIso: "03/12/2026" })).toThrow();
  });

  it("triggers a browser Blob download with expected filename and revokes the object URL", () => {
    const click = vi.fn();
    const remove = vi.fn();
    const appendChild = vi.fn();
    const anchorMock = { href: "", download: "", click, remove };

    const createObjectURL = vi.fn(() => "blob:simulc-test-url");
    const revokeObjectURL = vi.fn();
    const setTimeoutMock = vi.fn((cb: () => void) => {
      cb();
      return 1;
    });

    vi.stubGlobal("document", {
      createElement: vi.fn(() => anchorMock),
      body: { appendChild },
    });
    vi.stubGlobal("window", { setTimeout: setTimeoutMock });
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

    downloadFollowUpIcs({
      title: "Retorno Carlos",
      description: "Enviar comparativo",
      dateIso: "2026-12-05",
      uid: "dl-1",
    });

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blobArg = (createObjectURL.mock.calls as unknown[][])[0][0] as Blob;
    expect(blobArg).toBeInstanceOf(Blob);
    expect(blobArg.type).toContain("text/calendar");
    expect(anchorMock.href).toBe("blob:simulc-test-url");
    expect(anchorMock.download).toBe("simulc-followup-2026-12-05.ics");
    expect(appendChild).toHaveBeenCalledWith(anchorMock);
    expect(click).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:simulc-test-url");
  });
});
