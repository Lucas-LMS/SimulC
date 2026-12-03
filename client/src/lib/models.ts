import type { PortfolioUnit } from "../data/portfolio";

export interface ClientContactEntry {
  id: string;
  date: string;
  channel: "whatsapp" | "ligacao" | "visita" | "simulacao" | "outro";
  summary: string;
}

export interface ClientProfile {
  id: string;
  name: string;
  phone: string;
  incomeIndividualCents: number | null;
  incomeFamilyCents: number | null;
  incomeComposition: string;
  oldestBuyerAge: number | null;
  availableActCents: number | null;
  monthlyCapacityCents: number | null;
  annualCapacityCents: number | null;
  desiredTermMonths: number | null;
  fgtsBalanceCents: number | null;
  fgtsTimeYears: number | null;
  employmentRegime?: string;
  threeYearsWorkHistory?: boolean | null;
  preferences?: {
    desiredAreas: string;
    bedrooms: number | null;
    parking: boolean | null;
    deliveryYear: number | null;
  };
  notes: string;
  updatedAt: string;
  followUpDate?: string;
  leadSource?: string;
  whatsappOptOut?: boolean;
  contactHistory?: ClientContactEntry[];
  priceProfile?: ClientPriceProfile;
}

export interface ClientPriceProfile {
  priceReferenceCents: number | null;
  financingAmountCents: number | null;
  /** Original financing value reported by the source, before an automatic 80% cap. */
  gpmReportedFinancingAmountCents?: number | null;
  firstPriceInstallmentCents: number | null;
  /** Original first installment reported by the source, separate from any proportional estimate. */
  gpmReportedFirstPriceInstallmentCents?: number | null;
  financingTermMonths: number | null;
  financingLine?: string;
  financingSystem?: string;
  financingRate?: string;
  financingNotes?: string;
  source?: string;
  sourceDate?: string;
  gpmReportedSubsidyCents?: number | null;
  gpmReportedFees?: string;
  gpmReportedQuotaPercent?: number | null;
  gpmReportedIncomeCommitmentPercent?: number | null;
  updatedAt: string;
}

export interface PaymentDate {
  year: number;
  month: number;
}

export interface AnnualPayment extends PaymentDate {
  id: string;
  amountCents: number | null;
}

export type SimulationStatus = "rascunho" | "enviada" | "negociacao" | "pasta" | "fechada" | "perdida";

export type BankConditionStatus =
  | "pending"
  | "proportional_estimate"
  | "gpm_transcribed"
  | "manual_override"
  | "bank_confirmed";

export interface SimulationRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  status?: SimulationStatus;
  nextStep?: string;
  followUpDate?: string;
  lossReason?: string;
  bankConditionStatus?: BankConditionStatus;
  clientId: string;
  propertyId: string;
  comparisonGroupId?: string | null;
  priceOverrideCents: number | null;
  actDate: PaymentDate;
  deliveryOverride: PaymentDate | null;
  financingAmountCents: number | null;
  /** Original GPM value and source price, preserved when the simulation uses an 80% cap/projection. */
  gpmReportedFinancingAmountCents?: number | null;
  gpmReportedPriceReferenceCents?: number | null;
  /** True only when the consultant intentionally edits this scenario above the indicative 80% cap. */
  financingManualOverride?: boolean;
  firstPriceInstallmentCents: number | null;
  /** Original GPM first installment and source price, separate from proportional estimates. */
  gpmReportedFirstPriceInstallmentCents?: number | null;
  financingTermMonths: number | null;
  financingLine: string;
  financingSystem: string;
  financingRate: string;
  financingNotes: string;
  gpmReportedSubsidyCents?: number | null;
  gpmReportedFees?: string;
  gpmReportedQuotaPercent?: number | null;
  gpmReportedIncomeCommitmentPercent?: number | null;
  annualFactor: number;
  monthlyCountOverride: number | null;
  annualDatesOverride: AnnualPayment[] | null;
  robustActCents: number | null;
  directPrePercent: number;
  directMonthlyCountOverride: number | null;
  directAnnualDatesOverride: AnnualPayment[] | null;
  manualAmounts: {
    caixaMonthlyCents?: number;
    caixaAnnualCents?: Record<string, number>;
    directMonthlyCents?: number;
    directAnnualCents?: Record<string, number>;
  };
  includeDirect: boolean;
  fgtsUseAuthorized: boolean;
  actualShortFlowConfirmed: boolean;
  internalNotes: string;
  origin?: "lead_recommendation";
  recommendation?: { score: number; reasons: string[]; mismatches: string[] };
}

export interface ImportedDocument {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  importedAt: string;
  tableDate: string;
  tableType?: string;
  validUntil?: string;
  source: string;
  rawText: string;
  note: string;
  status: "draft" | "reviewed";
  candidatePrices: Array<{
    label: string;
    priceCents: number | null;
    deliveryText: string;
    confirmed: boolean;
    project?: string;
    typology?: string;
    neighborhood?: string;
    region?: "Zona Norte" | "Zona Sudoeste" | "Zona Oeste" | "Niterói" | "Porto/Centro" | "Porto Maravilha/Centro" | "Sudoeste/Oeste";
    bedrooms?: number;
    parking?: boolean | "unknown";
    areaM2?: number;
    deliveryMonth?: number;
    deliveryYear?: number;
    appraisalCents?: import("../data/portfolio").UnitAppraisalCents;
    addedUnitId?: string;
  }>;
  pagesProcessed?: number;
  pagesTotal?: number;
}

export type MaterialCategory = "books" | "masterplans" | "tabelas" | "videos" | "outros";

export interface PrivateMaterialItem {
  id: string;
  name: string;
  category: MaterialCategory;
  projectKey: string;
  storagePath: string;
  sizeBytes: number;
  mimeType: string;
  uploadedAt: string;
}

export interface PrivateDriveLinks {
  booksUrl?: string;
  tabelasUrl?: string;
  masterplansUrl?: string;
  videosUrl?: string;
}

export interface BrokerStandItem {
  id: string;
  name: string;
  region: string;
  address: string;
  notes?: string;
}

export interface BrokerFaqItem {
  id: string;
  category: string;
  question: string;
  answer: string;
}

export interface BrokerProfile {
  name: string;
  phone?: string;
  creci?: string;
}

export type DossierSourceKind =
  | "book_pdf"
  | "commercial_table"
  | "catalog"
  | "web_reference"
  | "manual_estimate"
  | "pending";

export type DossierValidationStatus = "confirmed" | "extracted" | "divergent" | "pending";

export interface DossierFieldAlternative<T = string> {
  value: T;
  sourceKind: DossierSourceKind;
  sourceName: string;
  sourceUrl?: string;
  page?: number;
  referenceDate?: string;
}

export interface DossierFieldTrace<T = string> {
  value: T | null;
  sourceKind: DossierSourceKind;
  sourceName: string;
  sourceUrl?: string;
  page?: number;
  referenceDate?: string;
  confidence: "alta" | "media" | "baixa";
  status: DossierValidationStatus;
  alternatives?: Array<DossierFieldAlternative<T>>;
}

export interface DossierTypologyItem {
  label: string;
  areaM2?: string;
  bedrooms?: string;
  parking?: string;
  priceFromCents?: number | null;
  sourceName: string;
  sourceKind: DossierSourceKind;
  page?: number;
}

export interface DossierFeatureItem {
  label: string;
  sourceName: string;
  sourceKind: DossierSourceKind;
  page?: number;
}

export interface DossierPoiItem {
  name: string;
  category: "transporte" | "acesso" | "cultura" | "servico" | "outro";
  sourceName: string;
  sourceUrl?: string;
  consultedAt: string;
}

export interface DossierExternalRef {
  title: string;
  url: string;
  sourceType: "cury_oficial" | "fonte_publica" | "outra_comercial";
  consultedAt: string;
  summary: string;
}

export type DossierDocumentType =
  | "book"
  | "masterplan"
  | "planta_unidade"
  | "planta_area_comum"
  | "ficha_tecnica"
  | "tabela_comercial"
  | "implantacao"
  | "institucional";

export interface DossierProcessedDocMeta {
  id: string;
  name: string;
  docType: DossierDocumentType;
  contentHash: string;
  processedAt: string;
  documentDate?: string;
  pageCount: number;
  ocrUsed: boolean;
  extractedItemCount: number;
}

export interface DossierMasterplanBlock {
  name: string;
  floors?: string;
  page: number;
  sourceName: string;
}

export interface DossierMasterplanAccess {
  label: string;
  kind: "pedestres" | "veiculos" | "portaria" | "misto";
  page: number;
  sourceName: string;
}

export interface DossierMasterplanZone {
  label: string;
  category: "piscina" | "quadra" | "playground" | "churrasqueira" | "verde" | "convivencia" | "pet" | "lazer";
  page: number;
  sourceName: string;
}

export type DossierExtractionMethod = "pdf_text" | "ocr_tesseract" | "visual_segmentation" | "manual";

export type DossierReviewState = "automatico" | "hipotese" | "revisado" | "confirmado" | "rejeitado";

export type DossierSpatialCategory =
  | "torre"
  | "lazer"
  | "verde"
  | "piscina"
  | "acesso"
  | "estacionamento"
  | "comercio"
  | "nao_identificado";

export interface NormalizedBBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DossierSpatialElement {
  id: string;
  category: DossierSpatialCategory;
  label: string;
  bbox?: NormalizedBBox;
  page: number;
  sourceName: string;
  docType: DossierDocumentType;
  extractionMethod: DossierExtractionMethod;
  confidence: "alta" | "media" | "baixa";
  reviewState: DossierReviewState;
  linkedText?: string;
  note?: string;
}

export interface DossierFloorPlanRoom {
  name: string;
  kind: "quarto" | "suite" | "banheiro" | "varanda" | "cozinha" | "servico" | "sala" | "vaga" | "outro";
  dimensionsText?: string;
  certainty: "documental" | "automatico" | "provavel";
}

export interface DossierFloorPlanAnalysis {
  id: string;
  sourceName: string;
  sourceDate?: string;
  docType: "planta_unidade" | "planta_area_comum";
  page: number;
  ocrUsed: boolean;
  typologyLabel?: string;
  statedAreaM2?: number;
  bedrooms?: number;
  suites?: number;
  bathrooms?: number;
  hasBalcony?: boolean;
  hasKitchenOrService?: boolean;
  parkingSpots?: number;
  dimensionsFound: string[];
  rooms: DossierFloorPlanRoom[];
  reviewState: DossierReviewState;
  extractionMethod: DossierExtractionMethod;
  note?: string;
}

export interface DossierMasterplanAnalysis {
  sourceName: string;
  sourceDate?: string;
  isConceptual?: boolean;
  previewStorageKey?: string;
  pageCount: number;
  ocrUsed: boolean;
  blocks: DossierMasterplanBlock[];
  accessPoints: DossierMasterplanAccess[];
  leisureZones: DossierMasterplanZone[];
  parkingAndMobility: Array<{ label: string; page: number; sourceName: string }>;
  commercialAreas: Array<{ label: string; page: number; sourceName: string }>;
  sectorsOrPhases: Array<{ label: string; page: number; sourceName: string }>;
  unidentifiedNotes: string[];
  spatialElements?: DossierSpatialElement[];
}

export interface ProjectDossier {
  projectKey: string;
  projectName: string;
  updatedAt: string;
  processedMaterialIds: string[];
  processedDocumentIds: string[];
  processedDocsMeta?: DossierProcessedDocMeta[];
  masterplan?: DossierMasterplanAnalysis;
  floorPlans?: DossierFloorPlanAnalysis[];
  address: DossierFieldTrace<string>;
  neighborhood: DossierFieldTrace<string>;
  region: DossierFieldTrace<string>;
  totalUnits: DossierFieldTrace<string>;
  blocksAndFloors: DossierFieldTrace<string>;
  elevators: DossierFieldTrace<string>;
  commercialStores: DossierFieldTrace<string>;
  landArea: DossierFieldTrace<string>;
  deliveryForecast: DossierFieldTrace<string>;
  typologies: DossierTypologyItem[];
  amenities: DossierFeatureItem[];
  differentials: DossierFeatureItem[];
  pointsOfInterest: DossierPoiItem[];
  accessRoutes: DossierPoiItem[];
  externalReferences: DossierExternalRef[];
  notes: string;
}

export interface WorkspaceData {
  clients: ClientProfile[];
  portfolio: PortfolioUnit[];
  simulations: SimulationRecord[];
  documents: ImportedDocument[];
  brokerProfile?: BrokerProfile;
  materials?: PrivateMaterialItem[];
  driveLinks?: PrivateDriveLinks;
  stands?: BrokerStandItem[];
  faq?: BrokerFaqItem[];
  dossiers?: Record<string, ProjectDossier>;
}
