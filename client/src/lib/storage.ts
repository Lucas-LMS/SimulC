import type {
  AnnualPayment,
  BankConditionStatus,
  BrokerFaqItem,
  BrokerProfile,
  BrokerStandItem,
  ClientContactEntry,
  ClientPriceProfile,
  ClientProfile,
  ImportedDocument,
  MaterialCategory,
  PaymentDate,
  PrivateDriveLinks,
  PrivateMaterialItem,
  ProjectDossier,
  SimulationRecord,
  SimulationStatus,
  WorkspaceData,
} from "./models";
import { initialPortfolio, type PortfolioUnit, type UnitAppraisalCents } from "../data/portfolio";
import { sanitizeExternalDriveUrl } from "./materials";

const STORAGE_KEY = "cury-fluxo-workspace-v1";
const CORRUPTED_KEY_PREFIX = "cury-fluxo-workspace-corrupted-";
const EXPORT_KIND = "cury-fluxo-backup";
const EXPORT_VERSION = 1;
export const MAX_BACKUP_FILE_BYTES = 20 * 1024 * 1024;

export interface BackupParseSummary {
  clients: number;
  portfolio: number;
  simulations: number;
  documents: number;
  materials: number;
  discardedCount: number;
}

export interface ParsedBackupResult {
  workspace: WorkspaceData;
  summary: BackupParseSummary;
  warnings: string[];
}

export interface SanitizeWorkspaceReport {
  workspace: WorkspaceData;
  discardedCount: number;
  warnings: string[];
}

export const emptyWorkspace = (): WorkspaceData => ({
  clients: [],
  portfolio: [...initialPortfolio],
  simulations: [],
  documents: [],
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const finiteOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const finiteOrUndefined = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const stringOrEmpty = (value: unknown): string => (typeof value === "string" ? value : "");

const validDateString = (value: unknown, fallback = new Date().toISOString()): string =>
  typeof value === "string" && value.trim().length > 0 && Number.isFinite(Date.parse(value)) ? value : fallback;

const CONTACT_CHANNELS = new Set<ClientContactEntry["channel"]>([
  "whatsapp",
  "ligacao",
  "visita",
  "simulacao",
  "outro",
]);

const SIMULATION_STATUSES = new Set<SimulationStatus>([
  "rascunho",
  "enviada",
  "negociacao",
  "pasta",
  "fechada",
  "perdida",
]);

const BANK_CONDITION_STATUSES = new Set<BankConditionStatus>([
  "pending",
  "proportional_estimate",
  "gpm_transcribed",
  "manual_override",
  "bank_confirmed",
]);

const MATERIAL_CATEGORIES = new Set<MaterialCategory>(["books", "masterplans", "tabelas", "videos", "outros"]);

const SAFE_MATERIAL_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "video/x-m4v",
  "video/ogg",
]);

const EXT_TO_SAFE_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
  ".mkv": "video/x-matroska",
};

const resolveSafeMaterialMime = (mimeType: string, fileName?: string): string | null => {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized && normalized !== "application/octet-stream") {
    return SAFE_MATERIAL_MIMES.has(normalized) ? normalized : null;
  }
  const cleanName = (fileName ?? "").trim().toLowerCase();
  const dotIdx = cleanName.lastIndexOf(".");
  if (dotIdx < 0) return null;
  const inferred = EXT_TO_SAFE_MIME[cleanName.slice(dotIdx)];
  return inferred && SAFE_MATERIAL_MIMES.has(inferred) ? inferred : null;
};

export const isSafeMaterialMime = (mimeType: string, fileName?: string): boolean =>
  resolveSafeMaterialMime(mimeType, fileName) !== null;

const isValidPaymentDate = (value: unknown): value is PaymentDate =>
  isRecord(value) &&
  typeof value.year === "number" &&
  Number.isFinite(value.year) &&
  typeof value.month === "number" &&
  Number.isFinite(value.month) &&
  value.month >= 1 &&
  value.month <= 12;

const sanitizeContactEntry = (value: unknown): ClientContactEntry | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !value.id.trim() ||
    typeof value.date !== "string" ||
    !value.date.trim() ||
    typeof value.summary !== "string" ||
    typeof value.channel !== "string" ||
    !CONTACT_CHANNELS.has(value.channel as ClientContactEntry["channel"])
  ) {
    return null;
  }
  return {
    id: value.id,
    date: validDateString(value.date),
    channel: value.channel as ClientContactEntry["channel"],
    summary: value.summary,
  };
};

const sanitizePriceProfile = (value: unknown, fallbackUpdatedAt: string): ClientPriceProfile | undefined => {
  if (!isRecord(value)) return undefined;
  return {
    priceReferenceCents: finiteOrNull(value.priceReferenceCents),
    financingAmountCents: finiteOrNull(value.financingAmountCents),
    ...(value.gpmReportedFinancingAmountCents !== undefined
      ? { gpmReportedFinancingAmountCents: finiteOrNull(value.gpmReportedFinancingAmountCents) }
      : {}),
    firstPriceInstallmentCents: finiteOrNull(value.firstPriceInstallmentCents),
    ...(value.gpmReportedFirstPriceInstallmentCents !== undefined
      ? { gpmReportedFirstPriceInstallmentCents: finiteOrNull(value.gpmReportedFirstPriceInstallmentCents) }
      : {}),
    financingTermMonths: finiteOrNull(value.financingTermMonths),
    ...(typeof value.financingLine === "string" ? { financingLine: value.financingLine } : {}),
    ...(typeof value.financingSystem === "string" ? { financingSystem: value.financingSystem } : {}),
    ...(typeof value.financingRate === "string" ? { financingRate: value.financingRate } : {}),
    ...(typeof value.financingNotes === "string" ? { financingNotes: value.financingNotes } : {}),
    ...(typeof value.source === "string" ? { source: value.source } : {}),
    ...(typeof value.sourceDate === "string" ? { sourceDate: value.sourceDate } : {}),
    ...(value.gpmReportedSubsidyCents !== undefined
      ? { gpmReportedSubsidyCents: finiteOrNull(value.gpmReportedSubsidyCents) }
      : {}),
    ...(typeof value.gpmReportedFees === "string" ? { gpmReportedFees: value.gpmReportedFees } : {}),
    ...(value.gpmReportedQuotaPercent !== undefined
      ? { gpmReportedQuotaPercent: finiteOrNull(value.gpmReportedQuotaPercent) }
      : {}),
    ...(value.gpmReportedIncomeCommitmentPercent !== undefined
      ? { gpmReportedIncomeCommitmentPercent: finiteOrNull(value.gpmReportedIncomeCommitmentPercent) }
      : {}),
    updatedAt: validDateString(value.updatedAt, fallbackUpdatedAt),
  };
};

const isValidClient = (value: unknown): value is ClientProfile =>
  isRecord(value) && typeof value.id === "string" && value.id.trim().length > 0 && typeof value.name === "string";

const sanitizeClient = (value: unknown): ClientProfile | null => {
  if (!isValidClient(value)) return null;
  const raw = value as unknown as Record<string, unknown>;
  const updatedAt = validDateString(raw.updatedAt);

  let contactHistory: ClientContactEntry[] | undefined;
  if (Array.isArray(raw.contactHistory)) {
    contactHistory = raw.contactHistory
      .map(sanitizeContactEntry)
      .filter((entry): entry is ClientContactEntry => entry !== null);
  }

  let preferences: ClientProfile["preferences"];
  if (isRecord(raw.preferences)) {
    preferences = {
      desiredAreas: stringOrEmpty(raw.preferences.desiredAreas),
      bedrooms: finiteOrNull(raw.preferences.bedrooms),
      parking: typeof raw.preferences.parking === "boolean" ? raw.preferences.parking : null,
      deliveryYear: finiteOrNull(raw.preferences.deliveryYear),
    };
  }

  const priceProfile = sanitizePriceProfile(raw.priceProfile, updatedAt);

  return {
    id: value.id,
    name: value.name,
    phone: stringOrEmpty(raw.phone),
    incomeIndividualCents: finiteOrNull(raw.incomeIndividualCents),
    incomeFamilyCents: finiteOrNull(raw.incomeFamilyCents),
    incomeComposition: stringOrEmpty(raw.incomeComposition),
    oldestBuyerAge: finiteOrNull(raw.oldestBuyerAge),
    availableActCents: finiteOrNull(raw.availableActCents),
    monthlyCapacityCents: finiteOrNull(raw.monthlyCapacityCents),
    annualCapacityCents: finiteOrNull(raw.annualCapacityCents),
    desiredTermMonths: finiteOrNull(raw.desiredTermMonths),
    fgtsBalanceCents: finiteOrNull(raw.fgtsBalanceCents),
    fgtsTimeYears: finiteOrNull(raw.fgtsTimeYears),
    ...(typeof raw.employmentRegime === "string" ? { employmentRegime: raw.employmentRegime } : {}),
    ...(typeof raw.threeYearsWorkHistory === "boolean" || raw.threeYearsWorkHistory === null
      ? { threeYearsWorkHistory: raw.threeYearsWorkHistory }
      : {}),
    ...(preferences ? { preferences } : {}),
    notes: stringOrEmpty(raw.notes),
    updatedAt,
    ...(typeof raw.followUpDate === "string" ? { followUpDate: raw.followUpDate } : {}),
    ...(typeof raw.leadSource === "string" ? { leadSource: raw.leadSource } : {}),
    ...(contactHistory !== undefined ? { contactHistory } : {}),
    ...(priceProfile ? { priceProfile } : {}),
  };
};

const sanitizeAppraisal = (value: unknown): UnitAppraisalCents | undefined => {
  if (!isRecord(value)) return undefined;
  const mcmv = finiteOrUndefined(value.mcmv);
  const mcmv3 = finiteOrUndefined(value.mcmv3);
  const mcmv4 = finiteOrUndefined(value.mcmv4);
  const sbpe = finiteOrUndefined(value.sbpe);
  if (mcmv === undefined && mcmv3 === undefined && mcmv4 === undefined && sbpe === undefined) return undefined;
  return {
    ...(mcmv !== undefined ? { mcmv } : {}),
    ...(mcmv3 !== undefined ? { mcmv3 } : {}),
    ...(mcmv4 !== undefined ? { mcmv4 } : {}),
    ...(sbpe !== undefined ? { sbpe } : {}),
  };
};

const isValidUnit = (value: unknown): value is PortfolioUnit =>
  isRecord(value) &&
  typeof value.id === "string" &&
  value.id.trim().length > 0 &&
  typeof value.project === "string" &&
  value.project.trim().length > 0 &&
  typeof value.typology === "string" &&
  value.typology.trim().length > 0;

const sanitizeUnit = (value: unknown): PortfolioUnit | null => {
  if (!isValidUnit(value)) return null;
  const raw = value as unknown as Record<string, unknown>;
  const parking: PortfolioUnit["parking"] =
    typeof raw.parking === "boolean" || raw.parking === "unknown" ? raw.parking : "unknown";
  const bedrooms = finiteOrUndefined(raw.bedrooms);
  const areaM2 = finiteOrUndefined(raw.areaM2);
  const priceCents = finiteOrUndefined(raw.priceCents);
  const priceLowCents = finiteOrUndefined(raw.priceLowCents);
  const priceHighCents = finiteOrUndefined(raw.priceHighCents);
  const deliveryMonth = finiteOrUndefined(raw.deliveryMonth);
  const deliveryYear = finiteOrUndefined(raw.deliveryYear);
  const appraisalCents = sanitizeAppraisal(raw.appraisalCents);

  return {
    id: value.id,
    project: value.project,
    neighborhood: typeof raw.neighborhood === "string" ? raw.neighborhood : "Não informado",
    region: (typeof raw.region === "string" ? raw.region : "Zona Norte") as PortfolioUnit["region"],
    typology: value.typology,
    ...(bedrooms !== undefined ? { bedrooms } : {}),
    parking,
    ...(areaM2 !== undefined ? { areaM2 } : {}),
    ...(typeof raw.areaText === "string" ? { areaText: raw.areaText } : {}),
    ...(priceCents !== undefined ? { priceCents } : {}),
    ...(priceLowCents !== undefined ? { priceLowCents } : {}),
    ...(priceHighCents !== undefined ? { priceHighCents } : {}),
    ...(deliveryMonth !== undefined && deliveryMonth >= 1 && deliveryMonth <= 12 ? { deliveryMonth } : {}),
    ...(deliveryYear !== undefined ? { deliveryYear } : {}),
    ...(raw.deliveryDateSource === "simulation" || raw.deliveryDateSource === "manual"
      ? { deliveryDateSource: raw.deliveryDateSource }
      : {}),
    deliveryText: stringOrEmpty(raw.deliveryText),
    source: stringOrEmpty(raw.source),
    sourceDate: stringOrEmpty(raw.sourceDate),
    ...(typeof raw.tableType === "string" ? { tableType: raw.tableType } : {}),
    ...(typeof raw.validUntil === "string" ? { validUntil: raw.validUntil } : {}),
    ...(typeof raw.lastVerifiedAt === "string" ? { lastVerifiedAt: raw.lastVerifiedAt } : {}),
    ...(appraisalCents ? { appraisalCents } : {}),
    ...(raw.deliveryStatus === "confirmed" || raw.deliveryStatus === "preliminary" || raw.deliveryStatus === "delivered"
      ? { deliveryStatus: raw.deliveryStatus }
      : {}),
    ...(typeof raw.internalNote === "string" ? { internalNote: raw.internalNote } : {}),
    ...(typeof raw.active === "boolean" ? { active: raw.active } : {}),
    ...(typeof raw.versionGroupId === "string" ? { versionGroupId: raw.versionGroupId } : {}),
    ...(typeof raw.replacedById === "string" ? { replacedById: raw.replacedById } : {}),
  };
};

const sanitizeAnnualDates = (value: unknown): AnnualPayment[] | null => {
  if (!Array.isArray(value)) return null;
  const items: AnnualPayment[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id.trim() || !isValidPaymentDate(item)) continue;
    items.push({
      id: item.id,
      year: item.year,
      month: item.month,
      amountCents: finiteOrNull(item.amountCents),
    });
  }
  return items;
};

const sanitizeManualRecord = (value: unknown): Record<string, number> | undefined => {
  if (!isRecord(value)) return undefined;
  const result: Record<string, number> = {};
  let hasEntry = false;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      result[key] = entry;
      hasEntry = true;
    }
  }
  return hasEntry ? result : undefined;
};

const sanitizeManualAmounts = (value: unknown): SimulationRecord["manualAmounts"] => {
  if (!isRecord(value)) return {};
  const caixaMonthlyCents = finiteOrUndefined(value.caixaMonthlyCents);
  const caixaAnnualCents = sanitizeManualRecord(value.caixaAnnualCents);
  const directMonthlyCents = finiteOrUndefined(value.directMonthlyCents);
  const directAnnualCents = sanitizeManualRecord(value.directAnnualCents);
  return {
    ...(caixaMonthlyCents !== undefined ? { caixaMonthlyCents } : {}),
    ...(caixaAnnualCents ? { caixaAnnualCents } : {}),
    ...(directMonthlyCents !== undefined ? { directMonthlyCents } : {}),
    ...(directAnnualCents ? { directAnnualCents } : {}),
  };
};

const isValidSimulation = (value: unknown): value is SimulationRecord =>
  isRecord(value) &&
  typeof value.id === "string" &&
  value.id.trim().length > 0 &&
  isValidPaymentDate(value.actDate);

const sanitizeSimulation = (value: unknown): SimulationRecord | null => {
  if (!isValidSimulation(value)) return null;
  const raw = value as unknown as Record<string, unknown>;
  const updatedAt = validDateString(raw.updatedAt);
  const createdAt = validDateString(raw.createdAt, updatedAt);
  const annualFactor =
    typeof raw.annualFactor === "number" && Number.isFinite(raw.annualFactor) && raw.annualFactor > 0
      ? raw.annualFactor
      : 4;
  const directPrePercent =
    typeof raw.directPrePercent === "number" &&
    Number.isFinite(raw.directPrePercent) &&
    raw.directPrePercent >= 0 &&
    raw.directPrePercent <= 100
      ? raw.directPrePercent
      : 55;

  let recommendation: SimulationRecord["recommendation"];
  if (isRecord(raw.recommendation) && typeof raw.recommendation.score === "number" && Number.isFinite(raw.recommendation.score)) {
    recommendation = {
      score: raw.recommendation.score,
      reasons: Array.isArray(raw.recommendation.reasons)
        ? raw.recommendation.reasons.filter((r): r is string => typeof r === "string")
        : [],
      mismatches: Array.isArray(raw.recommendation.mismatches)
        ? raw.recommendation.mismatches.filter((m): m is string => typeof m === "string")
        : [],
    };
  }

  return {
    id: value.id,
    createdAt,
    updatedAt,
    ...(typeof raw.status === "string" && SIMULATION_STATUSES.has(raw.status as SimulationStatus)
      ? { status: raw.status as SimulationStatus }
      : {}),
    ...(typeof raw.nextStep === "string" ? { nextStep: raw.nextStep } : {}),
    ...(typeof raw.followUpDate === "string" ? { followUpDate: raw.followUpDate } : {}),
    ...(typeof raw.lossReason === "string" ? { lossReason: raw.lossReason } : {}),
    ...(typeof raw.bankConditionStatus === "string" &&
    BANK_CONDITION_STATUSES.has(raw.bankConditionStatus as BankConditionStatus)
      ? { bankConditionStatus: raw.bankConditionStatus as BankConditionStatus }
      : {}),
    clientId: stringOrEmpty(raw.clientId),
    propertyId: stringOrEmpty(raw.propertyId),
    ...(typeof raw.comparisonGroupId === "string" || raw.comparisonGroupId === null
      ? { comparisonGroupId: raw.comparisonGroupId }
      : {}),
    priceOverrideCents: finiteOrNull(raw.priceOverrideCents),
    actDate: { year: value.actDate.year, month: value.actDate.month },
    deliveryOverride: isValidPaymentDate(raw.deliveryOverride)
      ? { year: raw.deliveryOverride.year, month: raw.deliveryOverride.month }
      : null,
    financingAmountCents: finiteOrNull(raw.financingAmountCents),
    ...(raw.gpmReportedFinancingAmountCents !== undefined
      ? { gpmReportedFinancingAmountCents: finiteOrNull(raw.gpmReportedFinancingAmountCents) }
      : {}),
    ...(raw.gpmReportedPriceReferenceCents !== undefined
      ? { gpmReportedPriceReferenceCents: finiteOrNull(raw.gpmReportedPriceReferenceCents) }
      : {}),
    ...(typeof raw.financingManualOverride === "boolean"
      ? { financingManualOverride: raw.financingManualOverride }
      : {}),
    firstPriceInstallmentCents: finiteOrNull(raw.firstPriceInstallmentCents),
    ...(raw.gpmReportedFirstPriceInstallmentCents !== undefined
      ? { gpmReportedFirstPriceInstallmentCents: finiteOrNull(raw.gpmReportedFirstPriceInstallmentCents) }
      : {}),
    financingTermMonths: finiteOrNull(raw.financingTermMonths),
    financingLine: stringOrEmpty(raw.financingLine),
    financingSystem: stringOrEmpty(raw.financingSystem),
    financingRate: stringOrEmpty(raw.financingRate),
    financingNotes: stringOrEmpty(raw.financingNotes),
    ...(raw.gpmReportedSubsidyCents !== undefined
      ? { gpmReportedSubsidyCents: finiteOrNull(raw.gpmReportedSubsidyCents) }
      : {}),
    ...(typeof raw.gpmReportedFees === "string" ? { gpmReportedFees: raw.gpmReportedFees } : {}),
    ...(raw.gpmReportedQuotaPercent !== undefined
      ? { gpmReportedQuotaPercent: finiteOrNull(raw.gpmReportedQuotaPercent) }
      : {}),
    ...(raw.gpmReportedIncomeCommitmentPercent !== undefined
      ? { gpmReportedIncomeCommitmentPercent: finiteOrNull(raw.gpmReportedIncomeCommitmentPercent) }
      : {}),
    annualFactor,
    monthlyCountOverride: finiteOrNull(raw.monthlyCountOverride),
    annualDatesOverride: sanitizeAnnualDates(raw.annualDatesOverride),
    robustActCents: finiteOrNull(raw.robustActCents),
    directPrePercent,
    directMonthlyCountOverride: finiteOrNull(raw.directMonthlyCountOverride),
    directAnnualDatesOverride: sanitizeAnnualDates(raw.directAnnualDatesOverride),
    manualAmounts: sanitizeManualAmounts(raw.manualAmounts),
    includeDirect: Boolean(raw.includeDirect),
    fgtsUseAuthorized: Boolean(raw.fgtsUseAuthorized),
    actualShortFlowConfirmed: Boolean(raw.actualShortFlowConfirmed),
    internalNotes: stringOrEmpty(raw.internalNotes),
    ...(raw.origin === "lead_recommendation" ? { origin: raw.origin } : {}),
    ...(recommendation ? { recommendation } : {}),
  };
};

const sanitizeCandidatePrice = (
  value: unknown,
): ImportedDocument["candidatePrices"][number] | null => {
  if (!isRecord(value) || typeof value.label !== "string") return null;
  const bedrooms = finiteOrUndefined(value.bedrooms);
  const areaM2 = finiteOrUndefined(value.areaM2);
  const deliveryMonth = finiteOrUndefined(value.deliveryMonth);
  const deliveryYear = finiteOrUndefined(value.deliveryYear);
  const appraisalCents = sanitizeAppraisal(value.appraisalCents);
  return {
    label: value.label,
    priceCents: finiteOrNull(value.priceCents),
    deliveryText: stringOrEmpty(value.deliveryText),
    confirmed: Boolean(value.confirmed),
    ...(typeof value.project === "string" ? { project: value.project } : {}),
    ...(typeof value.typology === "string" ? { typology: value.typology } : {}),
    ...(typeof value.neighborhood === "string" ? { neighborhood: value.neighborhood } : {}),
    ...(typeof value.region === "string"
      ? { region: value.region as ImportedDocument["candidatePrices"][number]["region"] }
      : {}),
    ...(bedrooms !== undefined ? { bedrooms } : {}),
    ...(typeof value.parking === "boolean" || value.parking === "unknown" ? { parking: value.parking } : {}),
    ...(areaM2 !== undefined ? { areaM2 } : {}),
    ...(deliveryMonth !== undefined && deliveryMonth >= 1 && deliveryMonth <= 12 ? { deliveryMonth } : {}),
    ...(deliveryYear !== undefined ? { deliveryYear } : {}),
    ...(appraisalCents ? { appraisalCents } : {}),
    ...(typeof value.addedUnitId === "string" ? { addedUnitId: value.addedUnitId } : {}),
  };
};

const isValidDocument = (value: unknown): value is ImportedDocument =>
  isRecord(value) &&
  typeof value.id === "string" &&
  value.id.trim().length > 0 &&
  typeof value.name === "string" &&
  value.name.trim().length > 0;

const sanitizeDocument = (value: unknown): ImportedDocument | null => {
  if (!isValidDocument(value)) return null;
  const raw = value as unknown as Record<string, unknown>;
  const pagesProcessed = finiteOrUndefined(raw.pagesProcessed);
  const pagesTotal = finiteOrUndefined(raw.pagesTotal);
  const candidatePrices = Array.isArray(raw.candidatePrices)
    ? raw.candidatePrices
        .map(sanitizeCandidatePrice)
        .filter((item): item is ImportedDocument["candidatePrices"][number] => item !== null)
    : [];

  return {
    id: value.id,
    name: value.name,
    mimeType: stringOrEmpty(raw.mimeType),
    sizeBytes: typeof raw.sizeBytes === "number" && Number.isFinite(raw.sizeBytes) && raw.sizeBytes >= 0 ? raw.sizeBytes : 0,
    importedAt: stringOrEmpty(raw.importedAt),
    tableDate: stringOrEmpty(raw.tableDate),
    ...(typeof raw.tableType === "string" ? { tableType: raw.tableType } : {}),
    ...(typeof raw.validUntil === "string" ? { validUntil: raw.validUntil } : {}),
    source: stringOrEmpty(raw.source),
    rawText: stringOrEmpty(raw.rawText),
    note: stringOrEmpty(raw.note),
    status: raw.status === "reviewed" ? "reviewed" : "draft",
    candidatePrices,
    ...(pagesProcessed !== undefined ? { pagesProcessed } : {}),
    ...(pagesTotal !== undefined ? { pagesTotal } : {}),
  };
};

const sanitizeBrokerProfile = (value: unknown): BrokerProfile | undefined => {
  if (!isRecord(value) || typeof value.name !== "string") return undefined;
  return {
    name: value.name,
    phone: typeof value.phone === "string" ? value.phone : undefined,
    creci: typeof value.creci === "string" ? value.creci : undefined,
  };
};

const sanitizeMaterial = (value: unknown): PrivateMaterialItem | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !value.id.trim() ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    typeof value.storagePath !== "string" ||
    !value.storagePath.trim() ||
    typeof value.projectKey !== "string" ||
    typeof value.category !== "string" ||
    !MATERIAL_CATEGORIES.has(value.category as MaterialCategory) ||
    typeof value.uploadedAt !== "string" ||
    !value.uploadedAt.trim() ||
    typeof value.sizeBytes !== "number" ||
    !Number.isFinite(value.sizeBytes) ||
    value.sizeBytes < 0 ||
    typeof value.mimeType !== "string"
  ) {
    return null;
  }
  const mimeType = resolveSafeMaterialMime(value.mimeType, value.name);
  if (!mimeType) return null;
  return {
    id: value.id,
    name: value.name,
    category: value.category as MaterialCategory,
    projectKey: value.projectKey,
    storagePath: value.storagePath,
    sizeBytes: value.sizeBytes,
    mimeType,
    uploadedAt: value.uploadedAt,
  };
};

const sanitizeDriveLinks = (value: unknown): PrivateDriveLinks | undefined => {
  if (!isRecord(value)) return undefined;
  const clean = (entry: unknown) => (typeof entry === "string" ? sanitizeExternalDriveUrl(entry) : undefined);
  const booksUrl = clean(value.booksUrl);
  const tabelasUrl = clean(value.tabelasUrl);
  const masterplansUrl = clean(value.masterplansUrl);
  const videosUrl = clean(value.videosUrl);
  if (!booksUrl && !tabelasUrl && !masterplansUrl && !videosUrl) return undefined;
  return {
    ...(booksUrl ? { booksUrl } : {}),
    ...(tabelasUrl ? { tabelasUrl } : {}),
    ...(masterplansUrl ? { masterplansUrl } : {}),
    ...(videosUrl ? { videosUrl } : {}),
  };
};

const isValidStand = (value: unknown): value is BrokerStandItem =>
  isRecord(value) &&
  typeof value.id === "string" &&
  value.id.trim().length > 0 &&
  typeof value.name === "string" &&
  value.name.trim().length > 0 &&
  typeof value.region === "string" &&
  typeof value.address === "string";

const isValidFaq = (value: unknown): value is BrokerFaqItem =>
  isRecord(value) &&
  typeof value.id === "string" &&
  value.id.trim().length > 0 &&
  typeof value.category === "string" &&
  typeof value.question === "string" &&
  value.question.trim().length > 0 &&
  typeof value.answer === "string" &&
  value.answer.trim().length > 0;

/** Valida e higieniza um objeto parcial de WorkspaceData, contabilizando itens descartados. */
export const sanitizeWorkspaceDetailed = (value: unknown): SanitizeWorkspaceReport => {
  if (!isRecord(value)) {
    return {
      workspace: emptyWorkspace(),
      discardedCount: 0,
      warnings: ["Estrutura do espaço de trabalho inválida; usando base inicial."],
    };
  }

  let discardedCount = 0;
  const warnings: string[] = [];

  const sanitizeArray = <T>(
    raw: unknown,
    mapper: (item: unknown) => T | null,
    label: string,
  ): T[] => {
    if (!Array.isArray(raw)) return [];
    const out: T[] = [];
    for (const item of raw) {
      const cleaned = mapper(item);
      if (cleaned !== null) out.push(cleaned);
    }
    const dropped = raw.length - out.length;
    if (dropped > 0) {
      discardedCount += dropped;
      warnings.push(`${dropped} item(ns) inválido(s) descartado(s) em ${label}.`);
    }
    return out;
  };

  const clients = sanitizeArray(value.clients, sanitizeClient, "clientes");
  const rawPortfolio = sanitizeArray(value.portfolio, sanitizeUnit, "portfólio");
  const simulations = sanitizeArray(value.simulations, sanitizeSimulation, "simulações");
  const documents = sanitizeArray(value.documents, sanitizeDocument, "documentos");
  const brokerProfile = sanitizeBrokerProfile(value.brokerProfile);
  const materials = sanitizeArray(value.materials, sanitizeMaterial, "materiais");
  const driveLinks = sanitizeDriveLinks(value.driveLinks);
  const stands = sanitizeArray(value.stands, (item) => (isValidStand(item) ? item : null), "stands");
  const faq = Array.isArray(value.faq)
    ? sanitizeArray(value.faq, (item) => (isValidFaq(item) ? item : null), "FAQ")
    : undefined;

  const dossiers: Record<string, ProjectDossier> | undefined = (() => {
    if (!isRecord(value.dossiers)) return undefined;
    const out: Record<string, ProjectDossier> = {};
    for (const [key, entry] of Object.entries(value.dossiers)) {
      if (
        isRecord(entry) &&
        typeof entry.projectKey === "string" &&
        entry.projectKey.trim().length > 0 &&
        typeof entry.projectName === "string" &&
        entry.projectName.trim().length > 0
      ) {
        out[key] = entry as unknown as ProjectDossier;
      }
    }
    return Object.keys(out).length ? out : undefined;
  })();

  return {
    workspace: {
      clients,
      portfolio: rawPortfolio.length ? rawPortfolio : [...initialPortfolio],
      simulations,
      documents,
      ...(brokerProfile ? { brokerProfile } : {}),
      ...(materials.length ? { materials } : {}),
      ...(driveLinks ? { driveLinks } : {}),
      ...(stands.length ? { stands } : {}),
      ...(faq !== undefined ? { faq } : {}),
      ...(dossiers ? { dossiers } : {}),
    },
    discardedCount,
    warnings,
  };
};

/** Valida e higieniza um objeto parcial de WorkspaceData, descartando itens corrompidos. */
export const sanitizeWorkspace = (value: unknown): WorkspaceData => sanitizeWorkspaceDetailed(value).workspace;

let lastLoadRecoveryWarning = "";
export const consumeLoadRecoveryWarning = (): string => {
  const warning = lastLoadRecoveryWarning;
  lastLoadRecoveryWarning = "";
  return warning;
};

let lastBackupParseWarnings: string[] = [];
export const consumeBackupParseWarnings = (): string[] => {
  const warnings = lastBackupParseWarnings;
  lastBackupParseWarnings = [];
  return warnings;
};

export const loadWorkspace = (): WorkspaceData => {
  if (typeof window === "undefined") return emptyWorkspace();
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return emptyWorkspace();
  try {
    const parsed: unknown = JSON.parse(raw);
    return sanitizeWorkspace(parsed);
  } catch (error) {
    console.error("Dados locais corrompidos ao carregar workspace; preservando cópia em quarentena.", error);
    try {
      window.localStorage.setItem(`${CORRUPTED_KEY_PREFIX}${Date.now()}`, raw);
    } catch {
      // Sem espaço para quarentena; segue com fallback seguro.
    }
    lastLoadRecoveryWarning =
      "Os dados locais estavam corrompidos e foram preservados em quarentena no navegador. Restaure um backup JSON ou automático em Dados e backup.";
    return emptyWorkspace();
  }
};

export const saveWorkspace = (workspace: WorkspaceData): boolean => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
    return true;
  } catch (error) {
    console.error("Não foi possível salvar o espaço de trabalho local.", error);
    return false;
  }
};

export const createId = (prefix: string): string => {
  const uuid = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${uuid}`;
};

export const downloadBackup = (workspace: WorkspaceData): void => {
  const backup = {
    kind: EXPORT_KIND,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    note: "Backup local Cury Fluxo. Arquivos binários originais não são incluídos; mantenha os originais separados.",
    workspace,
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `cury-fluxo-backup-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export const parseBackupFileDetailed = async (file: File): Promise<ParsedBackupResult> => {
  if (file.size > MAX_BACKUP_FILE_BYTES) {
    throw new Error("O arquivo de backup excede o limite máximo de 20 MB.");
  }
  let content: unknown;
  try {
    content = JSON.parse(await file.text());
  } catch {
    throw new Error("O arquivo selecionado não é um JSON válido.");
  }
  if (!isRecord(content) || content.kind !== EXPORT_KIND || content.version !== EXPORT_VERSION || !isRecord(content.workspace)) {
    throw new Error("Este arquivo não parece ser um backup válido do Cury Fluxo.");
  }
  const value = content.workspace;
  if (
    !Array.isArray(value.clients) ||
    !Array.isArray(value.portfolio) ||
    !Array.isArray(value.simulations) ||
    !Array.isArray(value.documents)
  ) {
    throw new Error("Backup incompleto: confira os dados antes de restaurar.");
  }
  const { workspace, discardedCount, warnings } = sanitizeWorkspaceDetailed(value);
  return {
    workspace,
    summary: {
      clients: workspace.clients.length,
      portfolio: workspace.portfolio.length,
      simulations: workspace.simulations.length,
      documents: workspace.documents.length,
      materials: workspace.materials?.length ?? 0,
      discardedCount,
    },
    warnings,
  };
};

export const parseBackupFile = async (file: File): Promise<WorkspaceData> => {
  const result = await parseBackupFileDetailed(file);
  lastBackupParseWarnings = result.warnings;
  return result.workspace;
};
