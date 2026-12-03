import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Compass,
  Copy,
  Landmark,
  MapPin,
  RotateCcw,
  Sparkles,
  Tag,
  TrendingUp,
  UserCheck,
  UserPlus,
  Wallet,
} from "lucide-react";
import type { ClientProfile, SimulationRecord, WorkspaceData } from "../lib/models";
import type { PortfolioUnit } from "../data/portfolio";
import type { AppToast, PageKey } from "../pages/Home";
import { CATALOG_REGIONS, classifyRegion, type CatalogRegion } from "../lib/catalogFilters";
import { minimumActForPrice } from "../lib/calculator";
import { clientPriceProfileToSimulation } from "../lib/clientPriceProfile";
import {
  calculateAgeMaxTermMonths,
  calculateComfortMonthlyCents,
  classifyIncomeBracket,
  MCMV_SBPE_BRACKETS,
} from "../lib/insights";
import { recommendUnitsForLead, type LeadRecommendation } from "../lib/leads";
import { makeNewSimulation } from "../lib/simulations";
import { createId } from "../lib/storage";
import { formatBRL, formatNumber } from "../lib/money";
import CurrencyInput from "./CurrencyInput";
import "../styles/triage.css";

interface Props {
  workspace: WorkspaceData;
  activeClient?: ClientProfile | null;
  onCreateClient: (client: ClientProfile) => void;
  onUpdateClient?: (client: ClientProfile) => void;
  onSaveSimulationAndOpen: (simulation: SimulationRecord, client?: ClientProfile) => void;
  onNavigate?: (page: PageKey) => void;
  onNotify?: (toast: AppToast) => void;
}

const TRIAGE_DRAFT_KEY = "simulc-triage-draft-v1";

type TriageStep = 1 | 2 | 3 | 4;

interface TriageDraft {
  step: TriageStep;
  editingClientId: string | null;
  name: string;
  phone: string;
  incomeFamilyCents: number | null;
  oldestBuyerAge: number | null;
  availableActCents: number | null;
  fgtsBalanceCents: number | null;
  employmentRegime: string;
  threeYearsFgts: boolean | null;
  selectedRegions: CatalogRegion[];
  bedrooms: number | null;
  parking: boolean | null;
  deliveryYear: number | null;
  onlySelectedRegions: boolean;
}

interface TriageMatchItem extends LeadRecommendation {
  isFallbackRegion: boolean;
  isGeneralCatalog: boolean;
}

function clampTriageStep(raw: unknown): TriageStep {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1;
  const rounded = Math.round(raw);
  if (rounded <= 1) return 1;
  if (rounded >= 4) return 4;
  return rounded as TriageStep;
}

const EMPTY_DRAFT: TriageDraft = {
  step: 1,
  editingClientId: null,
  name: "",
  phone: "",
  incomeFamilyCents: null,
  oldestBuyerAge: null,
  availableActCents: null,
  fgtsBalanceCents: null,
  employmentRegime: "CLT",
  threeYearsFgts: null,
  selectedRegions: [],
  bedrooms: null,
  parking: null,
  deliveryYear: null,
  onlySelectedRegions: false,
};

const normalizeText = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

function parseRegionsFromDesiredAreas(desiredAreas?: string): CatalogRegion[] {
  if (!desiredAreas?.trim()) return [];
  const norm = normalizeText(desiredAreas);
  const regions: CatalogRegion[] = [];
  if (/\bzona\s*norte\b|sao\s*cristovao|olaria|iraja|piedade|ramos|cachambi|bonsucesso|rocha\s*miranda/.test(norm)) {
    regions.push("Zona Norte");
  }
  if (/\bzona\s*sudoeste\b|\bbarra\b|jacarepagua/.test(norm)) {
    regions.push("Zona Sudoeste");
  }
  if (/\bzona\s*oeste\b|\brecreio\b|pontal|campo\s*grande|vargem|guaratiba/.test(norm)) {
    regions.push("Zona Oeste");
  }
  if (/\bporto\b|\bcentro\b|porto\s*maravilha|santo\s*cristo/.test(norm)) {
    regions.push("Porto Maravilha/Centro");
  }
  if (/\bniteroi\b/.test(norm)) {
    regions.push("Niterói");
  }
  for (const reg of CATALOG_REGIONS) {
    if (norm.includes(normalizeText(reg)) && !regions.includes(reg)) {
      regions.push(reg);
    }
  }
  return regions;
}

function loadTriageDraft(): TriageDraft {
  if (typeof window === "undefined") return EMPTY_DRAFT;
  try {
    const raw = window.localStorage.getItem(TRIAGE_DRAFT_KEY);
    if (!raw) return EMPTY_DRAFT;
    const parsed = JSON.parse(raw) as Partial<TriageDraft> | null;
    if (!parsed || typeof parsed !== "object") return EMPTY_DRAFT;

    const validNonNeg = (val: unknown): number | null =>
      typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : null;

    const regions = Array.isArray(parsed.selectedRegions)
      ? parsed.selectedRegions.filter((r): r is CatalogRegion =>
          CATALOG_REGIONS.includes(r as CatalogRegion),
        )
      : [];

    return {
      step: clampTriageStep(parsed.step),
      editingClientId:
        typeof parsed.editingClientId === "string" && parsed.editingClientId ? parsed.editingClientId : null,
      name: typeof parsed.name === "string" ? parsed.name : "",
      phone: typeof parsed.phone === "string" ? parsed.phone : "",
      incomeFamilyCents: validNonNeg(parsed.incomeFamilyCents),
      oldestBuyerAge: validNonNeg(parsed.oldestBuyerAge),
      availableActCents: validNonNeg(parsed.availableActCents),
      fgtsBalanceCents: validNonNeg(parsed.fgtsBalanceCents),
      employmentRegime:
        typeof parsed.employmentRegime === "string" && parsed.employmentRegime
          ? parsed.employmentRegime
          : "CLT",
      threeYearsFgts: typeof parsed.threeYearsFgts === "boolean" ? parsed.threeYearsFgts : null,
      selectedRegions: regions,
      bedrooms:
        typeof parsed.bedrooms === "number" && Number.isFinite(parsed.bedrooms) ? parsed.bedrooms : null,
      parking: typeof parsed.parking === "boolean" ? parsed.parking : null,
      deliveryYear:
        typeof parsed.deliveryYear === "number" && Number.isFinite(parsed.deliveryYear)
          ? parsed.deliveryYear
          : null,
      onlySelectedRegions:
        typeof parsed.onlySelectedRegions === "boolean" ? parsed.onlySelectedRegions : false,
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

function isDefaultDraft(draft: TriageDraft): boolean {
  return (
    draft.step === 1 &&
    draft.editingClientId === null &&
    draft.name === "" &&
    draft.phone === "" &&
    draft.incomeFamilyCents === null &&
    draft.oldestBuyerAge === null &&
    draft.availableActCents === null &&
    draft.fgtsBalanceCents === null &&
    draft.employmentRegime === "CLT" &&
    draft.threeYearsFgts === null &&
    draft.selectedRegions.length === 0 &&
    draft.bedrooms === null &&
    draft.parking === null &&
    draft.deliveryYear === null &&
    draft.onlySelectedRegions === false
  );
}

function getUnitBedrooms(unit: PortfolioUnit): number | null {
  if (typeof unit.bedrooms === "number" && Number.isFinite(unit.bedrooms)) return unit.bedrooms;
  const match = unit.typology.toLocaleLowerCase("pt-BR").match(/\b([1-9])\s*(?:quartos?|q(?:tos?)?)\b/);
  if (match) return Number(match[1]);
  if (/\bstudio\b|\bloft\b/i.test(unit.typology) && !/\bdouble\b/i.test(unit.typology)) return 1;
  return null;
}

function getUnitDeliveryInfo(unit: PortfolioUnit): { years: number[]; maxYear: number | null; isReady: boolean } {
  const isReady =
    unit.deliveryStatus === "delivered" ||
    (!unit.deliveryDateSource && /\b(pronto|entregue|imediata)\b/i.test(unit.deliveryText));
  const textYears = (unit.deliveryText.match(/\b20\d{2}\b/g) ?? []).map(Number);
  const years = [...new Set([...(unit.deliveryYear ? [unit.deliveryYear] : []), ...textYears])].sort((a, b) => a - b);
  const maxYear = years.length ? years[years.length - 1] : null;
  return { years, maxYear, isReady };
}

function matchesDeliveryPreference(unit: PortfolioUnit, prefYear: number | null): boolean {
  if (prefYear === null) return true;
  const { years, maxYear, isReady } = getUnitDeliveryInfo(unit);
  if (prefYear === 2027) {
    return isReady || years.some((y) => y <= 2027);
  }
  if (prefYear >= 2029) {
    return (maxYear !== null && maxYear >= 2029) || years.some((y) => y >= 2029);
  }
  return years.includes(prefYear);
}

function formatDeliveryPreferenceLabel(deliveryYear: number | null): string {
  if (deliveryYear === null) return "Qualquer prazo";
  if (deliveryYear === 2027) return "Até 2027 (curto)";
  if (deliveryYear >= 2029) return "2029+";
  return String(deliveryYear);
}

function getInitials(rawName: string): string {
  const parts = rawName.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "NC";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function TriagePage({
  workspace,
  activeClient,
  onCreateClient,
  onUpdateClient,
  onSaveSimulationAndOpen,
  onNavigate,
  onNotify,
}: Props) {
  const [initialDraft] = useState<TriageDraft>(() => loadTriageDraft());

  const [step, setStep] = useState<TriageStep>(initialDraft.step);
  const [editingClientId, setEditingClientId] = useState<string | null>(initialDraft.editingClientId);
  const [name, setName] = useState(initialDraft.name);
  const [nameError, setNameError] = useState(false);
  const [phone, setPhone] = useState(initialDraft.phone);
  const [incomeFamilyCents, setIncomeFamilyCents] = useState<number | null>(initialDraft.incomeFamilyCents);
  const [oldestBuyerAge, setOldestBuyerAge] = useState<number | null>(initialDraft.oldestBuyerAge);
  const [availableActCents, setAvailableActCents] = useState<number | null>(initialDraft.availableActCents);
  const [fgtsBalanceCents, setFgtsBalanceCents] = useState<number | null>(initialDraft.fgtsBalanceCents);
  const [employmentRegime, setEmploymentRegime] = useState(initialDraft.employmentRegime);
  const [threeYearsFgts, setThreeYearsFgts] = useState<boolean | null>(initialDraft.threeYearsFgts);

  const [selectedRegions, setSelectedRegions] = useState<CatalogRegion[]>(initialDraft.selectedRegions);
  const [bedrooms, setBedrooms] = useState<number | null>(initialDraft.bedrooms);
  const [parking, setParking] = useState<boolean | null>(initialDraft.parking);
  const [deliveryYear, setDeliveryYear] = useState<number | null>(initialDraft.deliveryYear);
  const [onlySelectedRegions, setOnlySelectedRegions] = useState<boolean>(initialDraft.onlySelectedRegions);

  const editingClient = useMemo(
    () => (editingClientId ? workspace.clients.find((c) => c.id === editingClientId) ?? null : null),
    [editingClientId, workspace.clients],
  );

  useEffect(() => {
    const payload: TriageDraft = {
      step,
      editingClientId,
      name,
      phone,
      incomeFamilyCents,
      oldestBuyerAge,
      availableActCents,
      fgtsBalanceCents,
      employmentRegime,
      threeYearsFgts,
      selectedRegions,
      bedrooms,
      parking,
      deliveryYear,
      onlySelectedRegions,
    };
    try {
      if (isDefaultDraft(payload)) {
        window.localStorage.removeItem(TRIAGE_DRAFT_KEY);
      } else {
        window.localStorage.setItem(TRIAGE_DRAFT_KEY, JSON.stringify(payload));
      }
    } catch {
      // ignora quota/modo privado
    }
  }, [
    step,
    editingClientId,
    name,
    phone,
    incomeFamilyCents,
    oldestBuyerAge,
    availableActCents,
    fgtsBalanceCents,
    employmentRegime,
    threeYearsFgts,
    selectedRegions,
    bedrooms,
    parking,
    deliveryYear,
    onlySelectedRegions,
  ]);

  const handleNonNegativeCents =
    (setter: (value: number | null) => void) => (value: number | null) => {
      setter(value === null ? null : Math.max(0, value));
    };

  const toggleRegion = (reg: CatalogRegion) => {
    setSelectedRegions((cur) => (cur.includes(reg) ? cur.filter((r) => r !== reg) : [...cur, reg]));
  };

  const loadExistingClient = (client: ClientProfile) => {
    setEditingClientId(client.id);
    setName(client.name ?? "");
    setNameError(false);
    setPhone(client.phone ?? "");
    setIncomeFamilyCents(
      client.incomeFamilyCents !== null && client.incomeFamilyCents >= 0 ? client.incomeFamilyCents : null,
    );
    setOldestBuyerAge(
      client.oldestBuyerAge !== null && client.oldestBuyerAge >= 0 ? client.oldestBuyerAge : null,
    );
    setAvailableActCents(
      client.availableActCents !== null && client.availableActCents >= 0 ? client.availableActCents : null,
    );
    setFgtsBalanceCents(
      client.fgtsBalanceCents !== null && client.fgtsBalanceCents >= 0 ? client.fgtsBalanceCents : null,
    );
    setEmploymentRegime(client.employmentRegime || "CLT");
    setThreeYearsFgts(
      client.threeYearsWorkHistory ??
        (client.fgtsTimeYears !== null && client.fgtsTimeYears !== undefined
          ? client.fgtsTimeYears >= 3
          : null),
    );
    setSelectedRegions(parseRegionsFromDesiredAreas(client.preferences?.desiredAreas));
    setBedrooms(client.preferences?.bedrooms ?? null);
    setParking(client.preferences?.parking ?? null);
    setDeliveryYear(client.preferences?.deliveryYear ?? null);
    setOnlySelectedRegions(false);
    onNotify?.({ kind: "info", text: `Perfil de ${client.name} carregado para atualização.` });
  };

  const clearTriage = () => {
    setStep(1);
    setEditingClientId(null);
    setName("");
    setNameError(false);
    setPhone("");
    setIncomeFamilyCents(null);
    setOldestBuyerAge(null);
    setAvailableActCents(null);
    setFgtsBalanceCents(null);
    setEmploymentRegime("CLT");
    setThreeYearsFgts(null);
    setSelectedRegions([]);
    setBedrooms(null);
    setParking(null);
    setDeliveryYear(null);
    setOnlySelectedRegions(false);
    try {
      window.localStorage.removeItem(TRIAGE_DRAFT_KEY);
    } catch {
      // ignora quota/modo privado
    }
    onNotify?.({ kind: "info", text: "Triagem limpa. Pronto para um novo atendimento." });
  };

  const comfort30Cents = calculateComfortMonthlyCents(incomeFamilyCents);
  const ageTermRefMonths = calculateAgeMaxTermMonths(oldestBuyerAge);
  const ageUnder18 = oldestBuyerAge !== null && oldestBuyerAge < 18;
  const ageAtOrOver80 = oldestBuyerAge !== null && oldestBuyerAge >= 80;
  const bracket = useMemo(() => classifyIncomeBracket(incomeFamilyCents), [incomeFamilyCents]);

  const readinessPct = useMemo(() => {
    const checks = [
      Boolean(name.trim()),
      Boolean(phone.trim()),
      Boolean(incomeFamilyCents && incomeFamilyCents > 0),
      Boolean(oldestBuyerAge !== null && oldestBuyerAge >= 18 && oldestBuyerAge < 80),
      availableActCents !== null,
      fgtsBalanceCents !== null,
      threeYearsFgts !== null,
      selectedRegions.length > 0,
      bedrooms !== null || parking !== null || deliveryYear !== null,
    ];
    const doneCount = checks.filter(Boolean).length;
    return Math.round((doneCount / checks.length) * 100);
  }, [
    name,
    phone,
    incomeFamilyCents,
    oldestBuyerAge,
    availableActCents,
    fgtsBalanceCents,
    threeYearsFgts,
    selectedRegions,
    bedrooms,
    parking,
    deliveryYear,
  ]);

  const draftProfile: ClientProfile = useMemo(
    () => ({
      id: editingClientId ?? "draft-triage-client",
      name: name.trim() || "Cliente em triagem",
      phone: phone.trim(),
      incomeIndividualCents: editingClient?.incomeIndividualCents ?? null,
      incomeFamilyCents,
      incomeComposition: editingClient?.incomeComposition ?? "",
      oldestBuyerAge,
      availableActCents,
      monthlyCapacityCents: comfort30Cents,
      annualCapacityCents: editingClient?.annualCapacityCents ?? null,
      desiredTermMonths: ageTermRefMonths,
      fgtsBalanceCents,
      fgtsTimeYears: threeYearsFgts ? 3 : null,
      employmentRegime,
      threeYearsWorkHistory: threeYearsFgts,
      preferences: {
        desiredAreas: selectedRegions.join(", "),
        bedrooms,
        parking,
        deliveryYear,
      },
      notes: editingClient?.notes || "Criado via Triagem Guiada.",
      updatedAt: new Date().toISOString(),
    }),
    [
      editingClientId,
      editingClient,
      name,
      phone,
      incomeFamilyCents,
      oldestBuyerAge,
      availableActCents,
      comfort30Cents,
      ageTermRefMonths,
      fgtsBalanceCents,
      threeYearsFgts,
      employmentRegime,
      selectedRegions,
      bedrooms,
      parking,
      deliveryYear,
    ],
  );

  const matchedUnits = useMemo<TriageMatchItem[]>(() => {
    const residential = workspace.portfolio.filter(
      (u) => u.active !== false && !/\bvaga\s+avulsa\b/i.test(u.typology),
    );
    const hasRegionFilter = selectedRegions.length > 0;
    const hasTypologyPref = bedrooms !== null || parking !== null;
    const hasAnyPreference = hasRegionFilter || hasTypologyPref || deliveryYear !== null;

    const unitPrice = (u: PortfolioUnit) => u.priceCents ?? u.priceLowCents ?? Number.POSITIVE_INFINITY;
    const ceilingCents = bracket?.propertyCeilingCents ?? null;
    const withinCeiling = (u: PortfolioUnit) => {
      if (!ceilingCents) return 0;
      const p = u.priceCents ?? u.priceLowCents ?? null;
      return p !== null && p <= ceilingCents ? 0 : 1;
    };

    if (!hasAnyPreference) {
      return [...residential]
        .sort((a, b) => withinCeiling(a) - withinCeiling(b) || unitPrice(a) - unitPrice(b))
        .slice(0, 6)
        .map((unit) => ({
          unit,
          score: withinCeiling(unit) === 0 && ceilingCents ? 75 : 55,
          tier: "other-relevant" as const,
          reasons: [
            withinCeiling(unit) === 0 && ceilingCents
              ? `Compatível com teto ref. ${bracket?.label}`
              : "Catálogo ativo (refine filtros na Etapa 2)",
          ],
          mismatches: [],
          isFallbackRegion: false,
          isGeneralCatalog: true,
        }));
    }

    const baseRanked = recommendUnitsForLead(draftProfile, residential);
    const seenIds = new Set(baseRanked.map((item) => item.unit.id));

    // When only deliveryYear is selected (or deliveryYear is 2027/2029+), include matching units (e.g. ready or 2030+)
    const extraDeliveryMatches: LeadRecommendation[] = [];
    if (deliveryYear !== null && !hasRegionFilter && !hasTypologyPref) {
      for (const unit of residential) {
        if (seenIds.has(unit.id)) continue;
        if (matchesDeliveryPreference(unit, deliveryYear)) {
          const hasPrice = unit.priceCents !== undefined || unit.priceLowCents !== undefined;
          extraDeliveryMatches.push({
            unit,
            score: 40 + (hasPrice ? 5 : 0),
            tier: "other-relevant",
            reasons: [
              deliveryYear === 2027 && getUnitDeliveryInfo(unit).isReady
                ? "Pronto para morar (atende prazo até 2027)."
                : `Entrega compatível com ${formatDeliveryPreferenceLabel(deliveryYear)}.`,
            ],
            mismatches: hasPrice ? [] : ["Preço não informado."],
          });
        }
      }
    }

    const adjusted: TriageMatchItem[] = [...baseRanked, ...extraDeliveryMatches].map((item) => {
      const regionMatch = !hasRegionFilter || selectedRegions.includes(classifyRegion(item.unit));
      let nextScore = item.score;
      let nextReasons = [...item.reasons];
      let nextMismatches = [...item.mismatches];

      if (deliveryYear !== null && matchesDeliveryPreference(item.unit, deliveryYear)) {
        const hadDeliveryReason = nextReasons.some((r) => /entrega|pronto/i.test(r));
        const removedDeliveryMismatch = nextMismatches.some((m) => /entrega/i.test(m));
        if (removedDeliveryMismatch) {
          nextMismatches = nextMismatches.filter((m) => !/entrega/i.test(m));
          nextScore = Math.min(100, nextScore + 15);
        }
        if (!hadDeliveryReason) {
          nextReasons.push(
            deliveryYear === 2027 && getUnitDeliveryInfo(item.unit).isReady
              ? "Pronto para morar (atende prazo até 2027)."
              : `Entrega compatível com ${formatDeliveryPreferenceLabel(deliveryYear)}.`,
          );
        }
      }

      return {
        ...item,
        score: nextScore,
        reasons: nextReasons,
        mismatches: nextMismatches,
        isFallbackRegion: hasRegionFilter && !regionMatch,
        isGeneralCatalog: false,
      };
    });

    const regionMatches = adjusted
      .filter((item) => !item.isFallbackRegion)
      .sort(
        (a, b) =>
          b.score - a.score ||
          withinCeiling(a.unit) - withinCeiling(b.unit) ||
          unitPrice(a.unit) - unitPrice(b.unit),
      );

    if (onlySelectedRegions || !hasRegionFilter) {
      return regionMatches.slice(0, 6);
    }

    const fallbackMatches = adjusted
      .filter((item) => item.isFallbackRegion)
      .sort(
        (a, b) =>
          b.score - a.score ||
          withinCeiling(a.unit) - withinCeiling(b.unit) ||
          unitPrice(a.unit) - unitPrice(b.unit),
      );

    const primaryCount = regionMatches.length;
    const hasExactRegionTypology =
      !hasTypologyPref ||
      regionMatches
        .slice(0, 6)
        .some(
          (item) =>
            (bedrooms === null || getUnitBedrooms(item.unit) === bedrooms) &&
            (parking === null || item.unit.parking === parking),
        );

    if (primaryCount < 6) {
      return [...regionMatches, ...fallbackMatches.slice(0, 6 - primaryCount)];
    }
    if (!hasExactRegionTypology && fallbackMatches.length > 0) {
      return [...regionMatches.slice(0, 4), ...fallbackMatches.slice(0, 2)];
    }
    return regionMatches.slice(0, 6);
  }, [
    workspace.portfolio,
    draftProfile,
    selectedRegions,
    bedrooms,
    parking,
    deliveryYear,
    onlySelectedRegions,
    bracket,
  ]);

  const fallbackCount = useMemo(
    () => matchedUnits.filter((item) => item.isFallbackRegion).length,
    [matchedUnits],
  );

  const matchHighlights = useMemo(() => {
    if (!matchedUnits.length) {
      return {
        bestMatchItem: null as TriageMatchItem | null,
        lowestPriceItem: null as TriageMatchItem | null,
        lowestPriceCents: null as number | null,
        lowestActItem: null as TriageMatchItem | null,
        lowestActCents: null as number | null,
      };
    }

    let bestMatchItem: TriageMatchItem | null = null;
    for (const item of matchedUnits) {
      if (!bestMatchItem || item.score > bestMatchItem.score) {
        bestMatchItem = item;
      }
    }

    const priced = matchedUnits
      .map((item) => {
        const price = item.unit.priceCents ?? item.unit.priceLowCents ?? null;
        return price !== null && price > 0 ? { item, price, minAct: minimumActForPrice(price) } : null;
      })
      .filter((entry): entry is { item: TriageMatchItem; price: number; minAct: number } => entry !== null);

    let lowestPriceEntry: { item: TriageMatchItem; price: number; minAct: number } | null = null;
    let lowestActEntry: { item: TriageMatchItem; price: number; minAct: number } | null = null;
    if (priced.length >= 2) {
      for (const entry of priced) {
        if (!lowestPriceEntry || entry.price < lowestPriceEntry.price) {
          lowestPriceEntry = entry;
        }
        if (!lowestActEntry || entry.minAct < lowestActEntry.minAct) {
          lowestActEntry = entry;
        }
      }
    }

    return {
      bestMatchItem,
      lowestPriceItem: lowestPriceEntry?.item ?? null,
      lowestPriceCents: lowestPriceEntry?.price ?? null,
      lowestActItem: lowestActEntry?.item ?? null,
      lowestActCents: lowestActEntry?.minAct ?? null,
    };
  }, [matchedUnits]);

  const buildClientToSave = (resolvedName: string): ClientProfile => {
    const preservedMonthly =
      editingClient &&
      editingClient.incomeFamilyCents === incomeFamilyCents &&
      editingClient.monthlyCapacityCents !== null
        ? editingClient.monthlyCapacityCents
        : comfort30Cents;
    const preservedTerm =
      editingClient &&
      editingClient.oldestBuyerAge === oldestBuyerAge &&
      editingClient.desiredTermMonths !== null
        ? editingClient.desiredTermMonths
        : ageTermRefMonths;
    const resolvedFgtsYears =
      threeYearsFgts === true
        ? Math.max(3, editingClient?.fgtsTimeYears ?? 3)
        : threeYearsFgts === false
          ? editingClient?.fgtsTimeYears !== null &&
            editingClient?.fgtsTimeYears !== undefined &&
            editingClient.fgtsTimeYears < 3
            ? editingClient.fgtsTimeYears
            : null
          : editingClient?.fgtsTimeYears ?? null;
    const resolvedAreas = selectedRegions.join(", ");

    if (editingClient) {
      return {
        ...editingClient,
        id: editingClient.id,
        name: resolvedName,
        phone: phone.trim(),
        incomeFamilyCents,
        oldestBuyerAge,
        availableActCents,
        monthlyCapacityCents: preservedMonthly,
        desiredTermMonths: preservedTerm,
        fgtsBalanceCents,
        fgtsTimeYears: resolvedFgtsYears,
        employmentRegime,
        threeYearsWorkHistory: threeYearsFgts,
        preferences: {
          desiredAreas: resolvedAreas,
          bedrooms,
          parking,
          deliveryYear,
        },
        notes: editingClient.notes || "Atualizado via Triagem Guiada.",
        updatedAt: new Date().toISOString(),
      };
    }

    return {
      ...draftProfile,
      id: createId("client"),
      name: resolvedName,
      updatedAt: new Date().toISOString(),
    };
  };

  const persistDraftWithClientId = (clientId: string | null) => {
    try {
      const payload: TriageDraft = {
        step,
        editingClientId: clientId,
        name,
        phone,
        incomeFamilyCents,
        oldestBuyerAge,
        availableActCents,
        fgtsBalanceCents,
        employmentRegime,
        threeYearsFgts,
        selectedRegions,
        bedrooms,
        parking,
        deliveryYear,
        onlySelectedRegions,
      };
      window.localStorage.setItem(TRIAGE_DRAFT_KEY, JSON.stringify(payload));
    } catch {
      // ignora quota/modo privado
    }
  };

  const saveClientOnly = () => {
    if (!name.trim()) {
      setNameError(true);
      setStep(1);
      onNotify?.({ kind: "error", text: "Informe o nome do cliente para salvar o perfil." });
      return;
    }
    const clientToSave = buildClientToSave(name.trim());
    if (editingClient) {
      if (onUpdateClient) {
        onUpdateClient(clientToSave);
      } else {
        onCreateClient(clientToSave);
      }
      persistDraftWithClientId(clientToSave.id);
      onNotify?.({ kind: "success", text: `Perfil de ${clientToSave.name} atualizado na carteira!` });
    } else {
      onCreateClient(clientToSave);
      setEditingClientId(clientToSave.id);
      persistDraftWithClientId(clientToSave.id);
      onNotify?.({ kind: "success", text: `Perfil de ${clientToSave.name} salvo na carteira!` });
    }
    onNavigate?.("clientes");
  };

  const saveAndOpenRecommendations = () => {
    const hasTypedName = Boolean(name.trim());
    const fallbackLabel = `Cliente em triagem (${new Date().toLocaleDateString("pt-BR")})`;
    const resolvedName = hasTypedName ? name.trim() : editingClient?.name || fallbackLabel;
    const clientToSave = buildClientToSave(resolvedName);
    if (editingClient) {
      if (onUpdateClient) {
        onUpdateClient(clientToSave);
      } else {
        onCreateClient(clientToSave);
      }
    } else {
      onCreateClient(clientToSave);
      setEditingClientId(clientToSave.id);
    }
    persistDraftWithClientId(clientToSave.id);
    onNotify?.({ kind: "success", text: `Perfil de ${clientToSave.name} salvo — abrindo recomendações.` });
    onNavigate?.("recomendacoes");
  };

  const saveAndSimulateUnit = (unit: PortfolioUnit) => {
    const hasTypedName = Boolean(name.trim());
    const fallbackLabel = `Cliente em triagem (${new Date().toLocaleDateString("pt-BR")})`;
    const resolvedName = hasTypedName ? name.trim() : editingClient?.name || fallbackLabel;
    const clientToSave = buildClientToSave(resolvedName);
    const unitPriceCents = unit.priceCents ?? unit.priceLowCents ?? null;
    const sim: SimulationRecord = {
      ...makeNewSimulation(clientToSave.id, unit.id),
      ...(clientToSave.priceProfile
        ? clientPriceProfileToSimulation(clientToSave.priceProfile, unitPriceCents)
        : {}),
    };

    if (!hasTypedName && !editingClient) {
      setName(resolvedName);
      onNotify?.({
        kind: "info",
        text: `Perfil salvo como "${resolvedName}" para preservar os dados financeiros na simulação.`,
      });
    }

    if (editingClient && onUpdateClient) {
      onUpdateClient(clientToSave);
      persistDraftWithClientId(clientToSave.id);
      onSaveSimulationAndOpen(sim, clientToSave);
      return;
    }

    setEditingClientId(clientToSave.id);
    persistDraftWithClientId(clientToSave.id);
    onSaveSimulationAndOpen(sim, clientToSave);
  };

  const copySummaryText = async () => {
    const ageLine =
      oldestBuyerAge !== null
        ? ageUnder18
          ? `• Idade ref.: ${oldestBuyerAge} anos (abaixo da idade mínima de 18 anos)`
          : ageAtOrOver80 && (ageTermRefMonths === null || ageTermRefMonths === 0)
            ? `• Idade ref.: ${oldestBuyerAge} anos (acima de 80a6m o prazo Caixa é zerado)`
            : ageAtOrOver80
              ? `• Idade ref.: ${oldestBuyerAge} anos (limite 80a6m; prazo ref. ~${ageTermRefMonths}m)`
              : `• Idade ref.: ${oldestBuyerAge} anos (prazo etário ref. ~${ageTermRefMonths}m)`
        : "";

    const lines = [
      `Triagem · ${name.trim() || "Cliente"}`,
      incomeFamilyCents
        ? `• Renda familiar: ${formatBRL(incomeFamilyCents)}/mês (conforto ref. 30%: ${formatBRL(comfort30Cents)})`
        : "• Renda: não informada",
      bracket ? `• Enquadramento indicativo: ${bracket.label}` : "",
      ageLine,
      availableActCents !== null ? `• Ato disponível: ${formatBRL(availableActCents)}` : "",
      fgtsBalanceCents !== null ? `• Saldo FGTS informado: ${formatBRL(fgtsBalanceCents)}` : "",
      employmentRegime ? `• Regime de trabalho: ${employmentRegime}` : "",
      `• 3+ anos de FGTS: ${
        threeYearsFgts === true
          ? "Sim (ref. taxa cotista)"
          : threeYearsFgts === false
            ? "Não"
            : "A confirmar"
      }`,
      selectedRegions.length ? `• Regiões: ${selectedRegions.join(", ")}` : "",
      bedrooms ? `• Quartos: ${bedrooms}` : "",
      `• Vaga de garagem: ${parking === true ? "Com vaga" : parking === false ? "Sem vaga" : "Indiferente"}`,
      `• Previsão de entrega: ${formatDeliveryPreferenceLabel(deliveryYear)}`,
      "",
      ...(matchedUnits.length
        ? [
            "Opções sugeridas para avaliação:",
            ...matchedUnits.slice(0, 3).map((m, i) => {
              const p = m.unit.priceCents ?? m.unit.priceLowCents ?? null;
              const regNote = m.isFallbackRegion ? ` [${classifyRegion(m.unit)} · outra região]` : "";
              return `${i + 1}. ${m.unit.project} (${m.unit.typology})${regNote} — Ref.: ${formatBRL(p)}`;
            }),
          ]
        : []),
      "",
      "_(Referência orientativa — sujeita à análise GPM/Caixa e disponibilidade no espelho vigente.)_",
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      onNotify?.({ kind: "success", text: "Resumo da triagem copiado!" });
    } catch {
      onNotify?.({ kind: "error", text: "Não foi possível copiar automaticamente." });
    }
  };

  const steps: Array<{
    num: TriageStep;
    title: string;
    subtitle: string;
    count?: number;
    icon: typeof UserCheck;
  }> = [
    {
      num: 1,
      title: "Perfil",
      subtitle: "Cliente e idade",
      icon: UserCheck,
    },
    {
      num: 2,
      title: "Preferências",
      subtitle: "Região e imóvel",
      icon: Compass,
    },
    {
      num: 3,
      title: "Capacidade",
      subtitle: "Renda, ato e faixa",
      icon: Wallet,
    },
    {
      num: 4,
      title: "Match",
      subtitle: `${matchedUnits.length} ${matchedUnits.length === 1 ? "opção" : "opções"} no catálogo`,
      count: matchedUnits.length,
      icon: Sparkles,
    },
  ];

  return (
    <div className="page-stack triage-page">
      <div className="page-heading page-heading-row">
        <div>
          <div className="eyebrow">ATENDIMENTO AO VIVO · FLUXO EM 4 ETAPAS</div>
          <h1>
            Triagem <em>guiada</em>
          </h1>
          <p>
            Qualifique o perfil do cliente na mesa ou no WhatsApp em 4 passos rápidos, estime a faixa indicativa e abra
            a simulação na hora.
          </p>
        </div>
        <div className="triage-header-actions">
          <button type="button" className="button button-quiet button-small" onClick={clearTriage}>
            <RotateCcw size={14} /> Limpar triagem
          </button>
          <button type="button" className="button button-quiet button-small" onClick={() => void copySummaryText()}>
            <Copy size={14} /> Copiar resumo
          </button>
          <button type="button" className="button button-primary button-small" onClick={saveClientOnly}>
            <UserPlus size={14} /> {editingClient ? "Atualizar perfil" : "Salvar só no CRM"}
          </button>
        </div>
      </div>

      <div className="triage-stepper-shell">
        <div className="triage-stepper" role="tablist" aria-label="Etapas da triagem">
          {steps.map((item) => {
            const active = step === item.num;
            const done = step > item.num;
            const stepAriaLabel =
              typeof item.count === "number"
                ? `${String(item.num).padStart(2, "0")} ${item.title} (${item.count})`
                : `${String(item.num).padStart(2, "0")} ${item.title}`;
            return (
              <button
                key={item.num}
                id={`triage-tab-${item.num}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="triage-step-panel"
                aria-label={stepAriaLabel}
                className={`triage-step-btn ${active ? "active" : ""} ${done ? "done" : ""}`}
                onClick={() => setStep(item.num)}
              >
                <span className="triage-step-badge">
                  {done ? <Check size={14} /> : String(item.num).padStart(2, "0")}
                </span>
                <span className="triage-step-copy">
                  <span className="triage-step-title">
                    {item.title}
                    {typeof item.count === "number" && (
                      <span className="triage-step-count">({item.count})</span>
                    )}
                  </span>
                  <span className="triage-step-sub">{item.subtitle}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="triage-progress-track" aria-hidden="true">
          <div className="triage-progress-fill" style={{ width: `${(step / 4) * 100}%` }} />
        </div>
      </div>

      <div className="triage-mobile-pill" aria-label="Resumo rápido ao vivo">
        <div className="triage-mobile-pill-top">
          <div className="triage-mobile-pill-client">
            <span className="triage-mobile-avatar" aria-hidden="true">
              {getInitials(name)}
            </span>
            <strong>{name.trim() || "Novo cliente"}</strong>
          </div>
          <span className="triage-mobile-readiness" title="Completude do perfil">
            {readinessPct}% pronto
          </span>
        </div>
        <div className="triage-mobile-pill-metrics">
          <span className="triage-mobile-stat">
            <TrendingUp size={12} />
            <span>
              30% conf.:{" "}
              <strong>{comfort30Cents ? `${formatBRL(comfort30Cents)}/mês` : "Renda pendente"}</strong>
            </span>
          </span>
          <button
            type="button"
            className="triage-mobile-match-btn"
            onClick={() => setStep(4)}
          >
            <Sparkles size={12} />
            <span>
              {matchedUnits.length} {matchedUnits.length === 1 ? "match" : "matches"}
            </span>
          </button>
        </div>
      </div>

      {step !== 1 && activeClient && editingClientId !== activeClient.id && (
        <div className="reference-alert triage-resume-alert">
          <span>
            Cliente ativo na sessão: <strong>{activeClient.name}</strong>. Deseja carregar este perfil na triagem?
          </span>
          <button
            type="button"
            className="button button-quiet button-small"
            onClick={() => {
              loadExistingClient(activeClient);
              setStep(1);
            }}
          >
            <UserCheck size={14} /> Retomar {activeClient.name}
          </button>
        </div>
      )}

      <div className="triage-layout">
        <section
          id="triage-step-panel"
          role="tabpanel"
          aria-labelledby={`triage-tab-${step}`}
          className="panel triage-main-panel"
        >
          {step === 1 && (
            <div key={1} className="triage-step-body">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ETAPA 01 · PERFIL</span>
                  <h2>Quem está comprando?</h2>
                </div>
                <span className="governance-pill tone-neutral">Passo 1 de 4</span>
              </div>

              {(workspace.clients.length > 0 || activeClient) && (
                <div className="triage-form-card">
                  <div className="triage-card-head">
                    <span className="triage-card-icon">
                      <UserCheck size={16} />
                    </span>
                    <div>
                      <h3>Carregar ou retomar cliente existente</h3>
                      <p>
                        {editingClient
                          ? `Editando perfil salvo (${editingClient.name}) — o ID será preservado ao salvar.`
                          : "Opcional: selecione um cliente da carteira para pré-preencher e atualizar a triagem."}
                      </p>
                    </div>
                  </div>
                  <div className="triage-client-resume-controls">
                    {activeClient && editingClientId !== activeClient.id && (
                      <button
                        type="button"
                        className="triage-choice-pill"
                        onClick={() => loadExistingClient(activeClient)}
                      >
                        <UserCheck size={13} />
                        <span>Retomar cliente ativo: {activeClient.name}</span>
                      </button>
                    )}
                    {workspace.clients.length > 0 && (
                      <label className="form-field triage-client-select-wrap">
                        <select
                          aria-label="Selecionar cliente existente"
                          value={editingClient ? editingClient.id : ""}
                          onChange={(e) => {
                            const id = e.target.value;
                            if (!id) {
                              setEditingClientId(null);
                              onNotify?.({
                                kind: "info",
                                text: "Desvinculado: os dados atuais serão salvos como novo cliente.",
                              });
                              return;
                            }
                            const found = workspace.clients.find((c) => c.id === id);
                            if (found) loadExistingClient(found);
                          }}
                        >
                          <option value="">Novo cliente (criar novo perfil)</option>
                          {workspace.clients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {c.phone ? ` · ${c.phone}` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {editingClient && (
                      <>
                        <span className="governance-pill tone-ok">Atualizando: {editingClient.name}</span>
                        <button
                          type="button"
                          className="triage-choice-pill"
                          onClick={() => setEditingClientId(null)}
                        >
                          <span>Desvincular (salvar como novo)</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className="triage-form-groups">
                <div className="triage-form-card">
                  <div className="triage-card-head">
                    <span className="triage-card-icon">
                      <UserCheck size={16} />
                    </span>
                    <div>
                      <h3>Identificação e prazo etário</h3>
                      <p>Dados essenciais para atendimento, retorno no WhatsApp e referência Caixa (80a6m).</p>
                    </div>
                  </div>
                  <div className="form-grid">
                    <label className="form-field span-2">
                      <span>Nome do cliente *</span>
                      <input
                        className={nameError && !name.trim() ? "is-invalid" : ""}
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (nameError && e.target.value.trim()) setNameError(false);
                        }}
                        placeholder="Ex.: Ana Paula e Marcos"
                      />
                      {nameError && !name.trim() && (
                        <span className="triage-field-error">
                          <AlertCircle size={13} /> Informe o nome para salvar o cliente na carteira.
                        </span>
                      )}
                    </label>
                    <label className="form-field">
                      <span>WhatsApp / telefone</span>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="(21) 99999-0000"
                      />
                    </label>
                    <label className="form-field">
                      <span>Idade do comprador mais velho</span>
                      <div className="unit-control">
                        <input
                          type="number"
                          min="0"
                          max="120"
                          className={ageUnder18 || ageAtOrOver80 ? "is-invalid" : ""}
                          value={oldestBuyerAge ?? ""}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (!raw) {
                              setOldestBuyerAge(null);
                              return;
                            }
                            const parsed = Number(raw);
                            if (!Number.isFinite(parsed)) return;
                            setOldestBuyerAge(Math.max(0, parsed));
                          }}
                          placeholder="Ex.: 34"
                        />
                        <span>anos</span>
                      </div>
                      {ageUnder18 ? (
                        <span className="triage-field-error">
                          <AlertCircle size={13} /> Idade mínima para financiamento é 18 anos
                        </span>
                      ) : ageAtOrOver80 ? (
                        <span className="triage-field-error">
                          <AlertCircle size={13} /> Acima de 80 anos e 6 meses o prazo Caixa é zerado
                          {ageTermRefMonths !== null && ageTermRefMonths > 0
                            ? ` (aos ${oldestBuyerAge} anos, limite residual ~${ageTermRefMonths} meses)`
                            : ""}
                        </span>
                      ) : ageTermRefMonths !== null ? (
                        <span className="triage-field-hint">
                          <Clock size={12} /> Prazo etário ref. (80a6m): até {ageTermRefMonths} meses
                        </span>
                      ) : (
                        <span className="triage-field-muted">
                          Referência para teto etário Caixa de 80a6m (até 420 meses).
                        </span>
                      )}
                    </label>
                  </div>
                </div>
              </div>

              <div className="form-footer">
                <span className="small-note">Não colete CPF nem data completa de nascimento aqui.</span>
                <button type="button" className="button button-primary" onClick={() => setStep(2)}>
                  Avançar para preferências <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div key={2} className="triage-step-body">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ETAPA 02 · PREFERÊNCIAS</span>
                  <h2>O que o cliente procura no imóvel?</h2>
                </div>
                <span className="governance-pill tone-neutral">
                  {matchedUnits.length} {matchedUnits.length === 1 ? "opção" : "opções"}
                </span>
              </div>

              <div className="triage-form-groups">
                <div className="triage-form-card">
                  <div className="triage-card-head">
                    <span className="triage-card-icon">
                      <Compass size={16} />
                    </span>
                    <div>
                      <h3>Região, tipologia e entrega</h3>
                      <p>Selecione os filtros desejados para ranquear as melhores opções do catálogo.</p>
                    </div>
                  </div>
                  <div className="form-grid">
                    <div className="form-field span-2">
                      <span>Regiões de interesse (selecione uma ou mais)</span>
                      <div className="triage-region-grid">
                        {CATALOG_REGIONS.map((reg) => {
                          const selected = selectedRegions.includes(reg);
                          return (
                            <button
                              key={reg}
                              type="button"
                              aria-pressed={selected}
                              className={`triage-region-card ${selected ? "active" : ""}`}
                              onClick={() => toggleRegion(reg)}
                            >
                              <span className="triage-region-label">
                                <MapPin size={13} />
                                <span>{reg}</span>
                              </span>
                              {selected && <Check size={14} />}
                            </button>
                          );
                        })}
                      </div>
                      {selectedRegions.length > 0 && (
                        <div className="triage-choice-row triage-region-filter-row">
                          <button
                            type="button"
                            aria-pressed={onlySelectedRegions}
                            className={`triage-choice-pill ${onlySelectedRegions ? "active" : ""}`}
                            onClick={() => setOnlySelectedRegions((v) => !v)}
                          >
                            {onlySelectedRegions && <Check size={13} />}
                            <span>Somente regiões selecionadas</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="form-field">
                      <span>Tipologia / quartos</span>
                      <div className="triage-choice-row">
                        {[
                          { val: null, label: "Indiferente" },
                          { val: 1, label: "Studio / 1Q" },
                          { val: 2, label: "2 Quartos" },
                          { val: 3, label: "3 Quartos" },
                        ].map((opt) => {
                          const isSelected = bedrooms === opt.val;
                          return (
                            <button
                              key={String(opt.val)}
                              type="button"
                              aria-pressed={isSelected}
                              className={`triage-choice-pill ${isSelected ? "active" : ""}`}
                              onClick={() => setBedrooms(opt.val)}
                            >
                              {isSelected && <Check size={13} />}
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="form-field">
                      <span>Vaga de garagem</span>
                      <div className="triage-choice-row">
                        {[
                          { val: null, label: "Indiferente" },
                          { val: true, label: "Com vaga" },
                          { val: false, label: "Sem vaga" },
                        ].map((opt) => {
                          const isSelected = parking === opt.val;
                          return (
                            <button
                              key={String(opt.val)}
                              type="button"
                              aria-pressed={isSelected}
                              className={`triage-choice-pill ${isSelected ? "active" : ""}`}
                              onClick={() => setParking(opt.val)}
                            >
                              {isSelected && <Check size={13} />}
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="form-field span-2">
                      <span>Previsão de entrega desejada</span>
                      <div className="triage-choice-row">
                        {[
                          { val: null, label: "Qualquer prazo" },
                          { val: 2027, label: "Até 2027 (curto)" },
                          { val: 2028, label: "2028" },
                          { val: 2029, label: "2029+" },
                        ].map((opt) => {
                          const isSelected =
                            opt.val === 2029
                              ? deliveryYear !== null && deliveryYear >= 2029
                              : deliveryYear === opt.val;
                          return (
                            <button
                              key={String(opt.val)}
                              type="button"
                              aria-pressed={isSelected}
                              className={`triage-choice-pill ${isSelected ? "active" : ""}`}
                              onClick={() => setDeliveryYear(opt.val)}
                            >
                              {isSelected && <Check size={13} />}
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="form-footer">
                <button type="button" className="button button-quiet" onClick={() => setStep(1)}>
                  <ArrowLeft size={15} /> Voltar para perfil
                </button>
                <button type="button" className="button button-primary" onClick={() => setStep(3)}>
                  Avançar para capacidade <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div key={3} className="triage-step-body">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ETAPA 03 · CAPACIDADE & ENQUADRAMENTO</span>
                  <h2>Qual a capacidade financeira e faixa indicativa?</h2>
                </div>
                <span className="governance-pill tone-neutral">Passo 3 de 4</span>
              </div>

              <div className="triage-form-groups">
                <div className="triage-form-card">
                  <div className="triage-card-head">
                    <span className="triage-card-icon">
                      <Wallet size={16} />
                    </span>
                    <div>
                      <h3>Capacidade financeira & FGTS</h3>
                      <p>Base para estimar parcela de conforto (30%), ato e enquadramento MCMV / SBPE.</p>
                    </div>
                  </div>
                  <div className="form-grid">
                    <label className="form-field">
                      <span>Renda familiar bruta mensal</span>
                      <div className="money-control">
                        <span>R$</span>
                        <CurrencyInput
                          value={incomeFamilyCents}
                          onChange={handleNonNegativeCents(setIncomeFamilyCents)}
                          min="0"
                          placeholder="0,00"
                        />
                      </div>
                      {comfort30Cents !== null ? (
                        <span className="triage-field-hint">
                          <TrendingUp size={12} /> Conforto 30%: {formatBRL(comfort30Cents)}/mês
                          {bracket ? ` · ${bracket.label}` : ""}
                        </span>
                      ) : (
                        <span className="triage-field-muted">
                          Pré-visualiza o limite de 30% e a faixa MCMV/SBPE ao informar a renda.
                        </span>
                      )}
                    </label>
                    <label className="form-field">
                      <span>Ato disponível hoje</span>
                      <div className="money-control">
                        <span>R$</span>
                        <CurrencyInput
                          value={availableActCents}
                          onChange={handleNonNegativeCents(setAvailableActCents)}
                          min="0"
                          placeholder="0,00"
                        />
                      </div>
                    </label>
                    <label className="form-field">
                      <span>Saldo FGTS aproximado</span>
                      <div className="money-control">
                        <span>R$</span>
                        <CurrencyInput
                          value={fgtsBalanceCents}
                          onChange={handleNonNegativeCents(setFgtsBalanceCents)}
                          min="0"
                          placeholder="0,00"
                        />
                      </div>
                    </label>
                    <label className="form-field">
                      <span>Regime de trabalho</span>
                      <select value={employmentRegime} onChange={(e) => setEmploymentRegime(e.target.value)}>
                        <option value="CLT">CLT</option>
                        <option value="Servidor Público">Servidor Público</option>
                        <option value="Autônomo / MEI">Autônomo / MEI</option>
                        <option value="Empresário / PJ">Empresário / PJ</option>
                        <option value="Aposentado / Pensionista">Aposentado / Pensionista</option>
                      </select>
                    </label>
                    <div className="form-field span-2">
                      <span>3+ anos sob regime do FGTS?</span>
                      <div className="triage-choice-row">
                        {[
                          { val: true, label: "Sim (ref. taxa cotista)" },
                          { val: false, label: "Não" },
                          { val: null, label: "A confirmar" },
                        ].map((opt) => {
                          const isSelected = threeYearsFgts === opt.val;
                          return (
                            <button
                              key={String(opt.val)}
                              type="button"
                              aria-pressed={isSelected}
                              className={`triage-choice-pill ${isSelected ? "active" : ""}`}
                              onClick={() => setThreeYearsFgts(opt.val)}
                            >
                              {isSelected && <Check size={13} />}
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="triage-brackets-box">
                  <div className="triage-card-head">
                    <span className="triage-card-icon">
                      <Landmark size={16} />
                    </span>
                    <div>
                      <h3>Referência indicativa de enquadramento (MCMV / SBPE)</h3>
                      <p>
                        {bracket
                          ? `Perfil estimado em ${bracket.label} (${bracket.typicalQuotaLabel}). Confirmar no GPM/Caixa.`
                          : "Comparativo automático com base na renda familiar informada."}
                      </p>
                    </div>
                  </div>
                  <div className="triage-brackets-list">
                    {MCMV_SBPE_BRACKETS.map((b) => {
                      const isActive = bracket?.id === b.id;
                      return (
                        <div key={b.id} className={`triage-bracket-row ${isActive ? "active" : ""}`}>
                          <div className="triage-bracket-left">
                            <strong>
                              {b.label}
                              {isActive && <span className="governance-pill tone-ok">Faixa do perfil</span>}
                            </strong>
                            <small>{b.note}</small>
                          </div>
                          <div className="triage-bracket-right">
                            <span>{b.incomeRangeLabel}</span>
                            <small>
                              {b.propertyCeilingCents ? `Teto ref. ${formatBRL(b.propertyCeilingCents)}` : "Sem teto MCMV"} ·{" "}
                              {b.typicalQuotaLabel}
                            </small>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="form-footer">
                <button type="button" className="button button-quiet" onClick={() => setStep(2)}>
                  <ArrowLeft size={15} /> Voltar para preferências
                </button>
                <button type="button" className="button button-primary" onClick={() => setStep(4)}>
                  Ver recomendações ({matchedUnits.length}) <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div key={4} className="triage-step-body">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ETAPA 04 · RECOMENDAÇÕES & AÇÃO</span>
                  <h2>Opções recomendadas para abrir simulação</h2>
                </div>
                {selectedRegions.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={onlySelectedRegions}
                    className={`triage-choice-pill ${onlySelectedRegions ? "active" : ""}`}
                    onClick={() => setOnlySelectedRegions((v) => !v)}
                  >
                    {onlySelectedRegions && <Check size={13} />}
                    <span>Somente regiões selecionadas</span>
                  </button>
                )}
              </div>

              {matchedUnits.length > 0 && (
                <div className="triage-highlights-strip" aria-label="Destaques estimados da seleção">
                  {matchHighlights.bestMatchItem && (
                    <div className="triage-highlight-card is-best">
                      <div className="triage-highlight-head">
                        <span className="triage-highlight-label">
                          <Sparkles size={13} /> Melhor correspondência
                        </span>
                        <span className="triage-estimate-badge">Estimativa</span>
                      </div>
                      <strong>{matchHighlights.bestMatchItem.unit.project}</strong>
                      <small>
                        {formatNumber(matchHighlights.bestMatchItem.score, 0)}% match ·{" "}
                        {classifyRegion(matchHighlights.bestMatchItem.unit)}
                      </small>
                    </div>
                  )}
                  {matchHighlights.lowestPriceItem && matchHighlights.lowestPriceCents !== null && (
                    <div className="triage-highlight-card">
                      <div className="triage-highlight-head">
                        <span className="triage-highlight-label">
                          <Tag size={13} /> Menor preço
                        </span>
                        <span className="triage-estimate-badge">Estimativa</span>
                      </div>
                      <strong>{matchHighlights.lowestPriceItem.unit.project}</strong>
                      <small>Ref. {formatBRL(matchHighlights.lowestPriceCents)}</small>
                    </div>
                  )}
                  {matchHighlights.lowestActItem && matchHighlights.lowestActCents !== null && (
                    <div className="triage-highlight-card">
                      <div className="triage-highlight-head">
                        <span className="triage-highlight-label">
                          <Award size={13} /> Menor entrada est.
                        </span>
                        <span className="triage-estimate-badge">Estimativa</span>
                      </div>
                      <strong>{matchHighlights.lowestActItem.unit.project}</strong>
                      <small>Ato mín. 2,5%: {formatBRL(matchHighlights.lowestActCents)}</small>
                    </div>
                  )}
                </div>
              )}

              {fallbackCount > 0 && (
                <p className="small-note triage-fallback-note">
                  Unidades das regiões escolhidas aparecem primeiro; sugestões marcadas como{" "}
                  <strong>Outra região · sugestão</strong> atendem à tipologia desejada fora das regiões selecionadas.
                </p>
              )}

              {matchedUnits.length ? (
                <div className="triage-matches-grid">
                  {matchedUnits.map((item, idx) => {
                    const p = item.unit.priceCents ?? item.unit.priceLowCents ?? null;
                    const isBestMatch = matchHighlights.bestMatchItem?.unit.id === item.unit.id;
                    const isLowestPrice = matchHighlights.lowestPriceItem?.unit.id === item.unit.id;
                    const isLowestAct = matchHighlights.lowestActItem?.unit.id === item.unit.id;
                    const hasAnyAngle = isBestMatch || isLowestPrice || isLowestAct;

                    return (
                      <article
                        key={item.unit.id}
                        className={`triage-match-card ${isBestMatch ? "is-best-match" : hasAnyAngle ? "is-angle-winner" : ""}`}
                      >
                        <div className="triage-match-top">
                          <span className="triage-match-rank">{String(idx + 1).padStart(2, "0")}</span>
                          <span className="governance-pill tone-neutral">{classifyRegion(item.unit)}</span>
                          {item.isFallbackRegion && (
                            <span className="governance-pill tone-warning">Outra região · sugestão</span>
                          )}
                          {item.isGeneralCatalog && (
                            <span className="governance-pill tone-neutral">Catálogo geral</span>
                          )}
                          <span className="triage-match-score">{formatNumber(item.score, 0)}% match</span>
                        </div>

                        {hasAnyAngle && (
                          <div className="triage-angle-row">
                            {isBestMatch && (
                              <span
                                className="triage-angle-pill tone-best"
                                title="Maior aderência estimada às preferências e faixa do perfil (estimativa)."
                              >
                                <Sparkles size={11} /> Melhor correspondência · estimativa
                              </span>
                            )}
                            {isLowestPrice && (
                              <span
                                className="triage-angle-pill tone-price"
                                title="Menor preço de referência entre as opções exibidas (estimativa)."
                              >
                                <Tag size={11} /> Menor preço · estimativa
                              </span>
                            )}
                            {isLowestAct && (
                              <span
                                className="triage-angle-pill tone-act"
                                title="Menor entrada mínima estimada de 2,5% sobre o preço de referência."
                              >
                                <Award size={11} /> Menor entrada est.
                              </span>
                            )}
                          </div>
                        )}

                        <h3>{item.unit.project}</h3>
                        <p className="triage-match-meta">
                          <strong>{item.unit.typology}</strong> · {item.unit.deliveryText}
                        </p>
                        <div className="triage-match-price">
                          <div>
                            <small>REFERÊNCIA (ESTIMATIVA)</small>
                            <strong>{formatBRL(p)}</strong>
                          </div>
                          {p !== null && (
                            <span className="triage-match-act">
                              Ato mín. est. 2,5%: {formatBRL(minimumActForPrice(p))}
                            </span>
                          )}
                        </div>
                        {item.reasons.length > 0 && (
                          <div className="triage-match-reasons">
                            {item.reasons.slice(0, 3).map((reason) => (
                              <span key={reason} className="triage-reason-tag">
                                <Check size={11} /> {reason}
                              </span>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          className="button button-primary button-small"
                          onClick={() => saveAndSimulateUnit(item.unit)}
                        >
                          <Calculator size={14} />{" "}
                          {editingClient ? "Atualizar e simular" : "Salvar cliente e simular"}
                        </button>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="triage-empty-state">
                  <Building2 size={28} />
                  <h3>Nenhuma unidade encontrada para esses filtros</h3>
                  <p>Ajuste as regiões, tipologia ou previsão de entrega na etapa de preferências para ampliar o match.</p>
                  <button type="button" className="button button-primary button-small" onClick={() => setStep(2)}>
                    <ArrowLeft size={14} /> Voltar para preferências
                  </button>
                </div>
              )}

              <div className="form-footer triage-step4-footer">
                <button type="button" className="button button-quiet" onClick={() => setStep(3)}>
                  <ArrowLeft size={15} /> Ajustar capacidade
                </button>
                <div className="triage-footer-actions">
                  <button type="button" className="button button-quiet" onClick={() => void copySummaryText()}>
                    <Copy size={14} /> Copiar resumo WhatsApp
                  </button>
                  <button type="button" className="button button-quiet" onClick={saveAndOpenRecommendations}>
                    <Sparkles size={14} /> Ver recomendações
                  </button>
                  <button type="button" className="button button-editorial-gold" onClick={saveClientOnly}>
                    <UserPlus size={14} /> Salvar só no CRM
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        <aside className="triage-side-summary" aria-label="Resumo ao vivo da triagem">
          <div className="triage-side-client">
            <span className="triage-client-avatar" aria-hidden="true">
              {getInitials(name)}
            </span>
            <div className="triage-side-head">
              <span className="eyebrow">
                {editingClient ? "TERMÔMETRO · EDITANDO PERFIL" : "TERMÔMETRO DE TRIAGEM"}
              </span>
              <h3>{name.trim() || "Novo cliente"}</h3>
              <p>{phone.trim() || "WhatsApp não informado"}</p>
            </div>
          </div>

          <div className="triage-readiness">
            <div className="triage-readiness-head">
              <span>Completude do perfil</span>
              <strong>{readinessPct}%</strong>
            </div>
            <div className="triage-readiness-bar" aria-hidden="true">
              <div className="triage-readiness-fill" style={{ width: `${readinessPct}%` }} />
            </div>
          </div>

          <div className="triage-kpi-list">
            <div className="triage-kpi-card">
              <span className="triage-kpi-label">
                <TrendingUp size={12} /> Conforto 30% da renda
              </span>
              <strong>{comfort30Cents ? `${formatBRL(comfort30Cents)}/mês` : "Informar renda"}</strong>
              <span>{bracket ? bracket.label : "Faixa pendente"}</span>
            </div>

            <div className="triage-kpi-card">
              <span className="triage-kpi-label">
                <Clock size={12} /> Prazo etário ref. (80a6m)
              </span>
              {ageUnder18 ? (
                <>
                  <strong>Idade &lt; 18 anos</strong>
                  <span>Idade mínima para financiamento é 18 anos</span>
                </>
              ) : ageAtOrOver80 && (ageTermRefMonths === null || ageTermRefMonths === 0) ? (
                <>
                  <strong>Prazo zerado</strong>
                  <span>Acima de 80 anos e 6 meses o prazo Caixa é zerado</span>
                </>
              ) : (
                <>
                  <strong>{ageTermRefMonths !== null ? `Até ${ageTermRefMonths} meses` : "Informar idade"}</strong>
                  <span>
                    {ageAtOrOver80
                      ? "Acima de 80 anos e 6 meses o prazo Caixa é zerado"
                      : "Confirmar prazo efetivo no GPM"}
                  </span>
                </>
              )}
            </div>

            <div className="triage-kpi-card accent">
              <span className="triage-kpi-label">
                <Wallet size={12} /> Ato + FGTS informados
              </span>
              <strong>{availableActCents !== null ? formatBRL(availableActCents) : "Ato a informar"}</strong>
              <span>
                {fgtsBalanceCents !== null ? `FGTS ref.: ${formatBRL(fgtsBalanceCents)}` : "FGTS não informado"}
              </span>
            </div>
          </div>

          <div className="triage-side-prefs">
            <span className="triage-pref-chip">
              <MapPin size={13} /> {selectedRegions.length ? selectedRegions.join(", ") : "Todas as regiões"}
            </span>
            <span className="triage-pref-chip">
              <ClipboardCheck size={13} />{" "}
              {bedrooms ? `${bedrooms} quarto(s)` : "Quartos livres"} ·{" "}
              {parking === true ? "Com vaga" : parking === false ? "Sem vaga" : "Vaga livre"}
              {deliveryYear !== null ? ` · ${formatDeliveryPreferenceLabel(deliveryYear)}` : ""}
            </span>
            <span className="triage-pref-chip">
              <CheckCircle2 size={13} /> {matchedUnits.length} unidade(s) compatível(is)
            </span>
          </div>

          <p className="small-note">
            Referência indicativa para agilizar o atendimento; não substitui a simulação oficial GPM/Caixa.
          </p>
        </aside>
      </div>
    </div>
  );
}
