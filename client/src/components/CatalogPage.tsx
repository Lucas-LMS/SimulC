import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Building2,
  CalendarDays,
  Check,
  Compass,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Film,
  FolderOpen,
  Home as HomeIcon,
  Layers,
  LayoutGrid,
  List,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  TrendingUp,
  X,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { PrivateMaterialItem, WorkspaceData } from "../lib/models";
import type { DeliveryConfirmationStatus, PortfolioUnit, UnitAppraisalCents } from "../data/portfolio";
import type { AppToast, PageKey } from "../pages/Home";
import { formatBRL, formatNumber } from "../lib/money";
import { minimumActForPrice } from "../lib/calculator";
import { compareTableDates } from "../lib/catalogVersion";
import {
  evaluateUnitGovernance,
  formatAppraisalSummary,
  formatShortIsoDate,
  summarizeCatalogGovernance,
} from "../lib/catalogGovernance";
import {
  cleanNeighborhood,
  formatUnitCompactSubtitle,
  groupCatalogByProject,
  isUnitPromotional,
  parsePromoPreviousPriceCents,
  unitPricePerM2Cents,
  type ProjectShowcaseGroup,
} from "../lib/catalogGroups";
import { materialsForProject, MATERIAL_CATEGORY_META, normalizeCatalogKey } from "../lib/materials";
import { createId } from "../lib/storage";
import {
  CATALOG_REGIONS,
  NO_DELIVERY_YEAR,
  classifyRegion,
  filterCatalog,
  presentDeliveryYears,
  presentTypologyClasses,
  type CatalogRegion,
  type TypologyClass,
} from "../lib/catalogFilters";
import CurrencyInput from "./CurrencyInput";
import ProjectVisualBanner from "./ProjectVisualBanner";
import CatalogMapView from "./CatalogMapView";
import "../styles/catalog.css";

const LEGACY_REGIONS: PortfolioUnit["region"][] = ["Zona Norte", "Niterói", "Porto/Centro", "Sudoeste/Oeste"];
const MONTH_NAMES = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat("pt-BR", { month: "long" }).format(new Date(2026, i, 1)),
);

const newUnit = (preset?: Partial<PortfolioUnit>): PortfolioUnit => ({
  id: createId("unit"),
  project: "",
  neighborhood: "",
  region: "Zona Norte",
  typology: "",
  parking: "unknown",
  deliveryText: "Entrega a confirmar",
  source: "Cadastro manual",
  sourceDate: new Date().toISOString().slice(0, 10),
  active: true,
  internalNote: "Cadastro manual — confirme no espelho vigente.",
  ...preset,
});

const unitPrice = (unit: PortfolioUnit) => unit.priceCents ?? unit.priceLowCents ?? null;
const priceLabel = (unit: PortfolioUnit) =>
  unit.priceCents !== undefined
    ? formatBRL(unit.priceCents)
    : unit.priceLowCents !== undefined && unit.priceHighCents !== undefined
      ? `${formatBRL(unit.priceLowCents)} – ${formatBRL(unit.priceHighCents)}`
      : "Preço a informar";

const deliveryLabel = (unit: PortfolioUnit) => {
  if (!unit.deliveryMonth || !unit.deliveryYear) return unit.deliveryText;
  const date = `${String(unit.deliveryMonth).padStart(2, "0")}/${unit.deliveryYear}`;
  const origin =
    unit.deliveryDateSource === "simulation"
      ? " · premissa"
      : unit.deliveryDateSource === "manual"
        ? " · manual"
        : "";
  return `${date}${origin}`;
};

const regionToneClass = (region: CatalogRegion): string => {
  if (region === "Porto Maravilha/Centro") return "region-porto";
  if (region === "Niterói") return "region-niteroi";
  if (region === "Zona Sudoeste" || region === "Zona Oeste") return "region-oeste";
  return "region-norte";
};

type SortKey = "project" | "price-asc" | "price-desc" | "price-m2-asc" | "delivery";
type ValidityFilter = "all" | "valid" | "attention" | "expired" | "unverified";
type PriceBand = "all" | "up-to-280" | "280-420" | "above-420";
type CatalogViewMode = "projects" | "cards" | "list" | "map";

const matchesPriceBand = (priceCents: number | null, band: PriceBand): boolean => {
  if (band === "all") return true;
  if (priceCents === null) return false;
  if (band === "up-to-280") return priceCents <= 28000000;
  if (band === "280-420") return priceCents > 28000000 && priceCents <= 42000000;
  return priceCents > 42000000;
};

const unitMatchesDrawerTab = (unit: PortfolioUnit, tab: string): boolean => {
  if (tab === "Todas") return true;
  const t = unit.typology.toLocaleLowerCase("pt-BR");
  if (tab === "Studio") return /\bstudio\b|\bloft\b/.test(t);
  if (tab === "1Q") return unit.bedrooms === 1 || /\b1\s*q/.test(t);
  if (tab === "2Q") return unit.bedrooms === 2 || /\b2\s*q/.test(t);
  if (tab === "3Q") return unit.bedrooms === 3 || /\b3\s*q/.test(t);
  if (tab === "Garden") return /\bgarden\b/.test(t);
  if (tab === "Cobertura") return /\bcobertura\b/.test(t);
  return true;
};

const buildProfileReading = (group: ProjectShowcaseGroup): { live: string; invest: string } => {
  const hasCompact = group.typologyChips.some((c) => c === "Studio" || c === "1Q");
  const hasFamily = group.typologyChips.some((c) => c === "2Q" || c === "3Q" || c === "Garden");
  const hasParking = group.typologyChips.includes("Com vaga");
  const timing = group.isDelivered
    ? "imóvel pronto para mudança rápida ou entrega imediata"
    : group.monthsUntilDelivery !== null && group.monthsUntilDelivery >= 24
      ? `obra em ~${group.monthsUntilDelivery} meses, permitindo parcelar a entrada com fôlego`
      : "prazo intermediário até as chaves";

  const live = hasFamily
    ? `Plantas de ${group.typologyChips.filter((c) => c !== "Com vaga").join(", ")}${hasParking ? " com opção de vaga" : ""} em ${group.neighborhood || group.region}; ${timing}.`
    : `Compacto urbano (${group.typologyChips.join(", ") || "tipologias variadas"}) em ${group.neighborhood || group.region}; ${timing}.`;

  const invest = hasCompact
    ? `Forte apelo em plantas compactas (${group.typologyChips.filter((c) => c === "Studio" || c === "1Q").join(" / ")}) e tíquete de entrada a partir de ${group.minPriceCents ? formatBRL(group.minPriceCents) : "consulta"}; valide liquidez e aluguel da micro-região.`
    : `Entrada referencial a partir de ${group.minPriceCents ? formatBRL(group.minPriceCents) : "consulta"}${group.minPricePerM2Cents ? ` (${formatBRL(group.minPricePerM2Cents)}/m²)` : ""}; compare fluxo de obra × pós-chaves antes de posicionar.`;

  return { live, invest };
};

interface Props {
  workspace: WorkspaceData;
  setWorkspace: Dispatch<SetStateAction<WorkspaceData>>;
  projectCovers?: Record<string, string>;
  onSimulate: (propertyId: string) => void;
  onOpenMaterial?: (item: PrivateMaterialItem) => void;
  onOpenDossier?: (projectName: string) => void;
  onNavigate?: (page: PageKey) => void;
  onNotify?: (toast: AppToast) => void;
}

export default function CatalogPage({
  workspace,
  setWorkspace,
  projectCovers,
  onSimulate,
  onOpenMaterial,
  onOpenDossier,
  onNavigate,
  onNotify,
}: Props) {
  const [search, setSearch] = useState("");
  const [region, setRegion] = useState<CatalogRegion | "">("");
  const [projectFilter, setProjectFilter] = useState("");
  const [yearFilter, setYearFilter] = useState<number | typeof NO_DELIVERY_YEAR | "">("");
  const [typologyFilter, setTypologyFilter] = useState<TypologyClass | "">("");
  const [validityFilter, setValidityFilter] = useState<ValidityFilter>("all");
  const [priceBand, setPriceBand] = useState<PriceBand>("all");
  const [onlyWithMaterials, setOnlyWithMaterials] = useState(false);
  const [onlyPromo, setOnlyPromo] = useState(false);
  const [colorByRegion, setColorByRegion] = useState(true);
  const [expandedCardProjects, setExpandedCardProjects] = useState<Record<string, boolean>>({});
  const [visibleProjectsLimit, setVisibleProjectsLimit] = useState(12);
  const [showPromoModal, setShowPromoModal] = useState(false);
  const [viewMode, setViewMode] = useState<CatalogViewMode>("projects");
  const [sortBy, setSortBy] = useState<SortKey>("project");
  const [editing, setEditing] = useState<PortfolioUnit | null>(null);
  const [selectedProjectName, setSelectedProjectName] = useState<string | null>(null);
  const [drawerTypologyTab, setDrawerTypologyTab] = useState<string>("Todas");
  const [showInactive, setShowInactive] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDrawerTypologyTab("Todas");
  }, [selectedProjectName]);

  useEffect(() => {
    if (editing && window.innerWidth <= 920) {
      editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [editing]);

  useEffect(() => {
    if (!selectedProjectName && !showPromoModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedProjectName(null);
        setShowPromoModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectedProjectName, showPromoModal]);

  const hasActiveFilters = Boolean(
    search ||
      region ||
      projectFilter ||
      yearFilter ||
      typologyFilter ||
      validityFilter !== "all" ||
      priceBand !== "all" ||
      onlyWithMaterials ||
      onlyPromo ||
      showInactive,
  );
  const clearFilters = () => {
    setSearch("");
    setRegion("");
    setProjectFilter("");
    setYearFilter("");
    setTypologyFilter("");
    setValidityFilter("all");
    setPriceBand("all");
    setOnlyWithMaterials(false);
    setOnlyPromo(false);
    setShowInactive(false);
  };

  const governanceById = useMemo(
    () => new Map(workspace.portfolio.map((unit) => [unit.id, evaluateUnitGovernance(unit)])),
    [workspace.portfolio],
  );
  const governanceSummary = useMemo(() => summarizeCatalogGovernance(workspace.portfolio), [workspace.portfolio]);

  const promoUnits = useMemo(
    () =>
      workspace.portfolio
        .filter((unit) => unit.active !== false && isUnitPromotional(unit))
        .sort((a, b) => (unitPrice(a) ?? Infinity) - (unitPrice(b) ?? Infinity)),
    [workspace.portfolio],
  );

  const materialsByProjectKey = useMemo(() => {
    const map = new Map<string, PrivateMaterialItem[]>();
    for (const unit of workspace.portfolio) {
      const key = unit.project.trim();
      if (!map.has(key)) {
        map.set(key, materialsForProject(workspace.materials, key));
      }
    }
    return map;
  }, [workspace.portfolio, workspace.materials]);

  const catalog = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    return filterCatalog(workspace.portfolio, {
      project: projectFilter,
      year: yearFilter || undefined,
      typology: typologyFilter || undefined,
      region: region || undefined,
    })
      .filter((unit) => {
        const matchesQuery =
          !query ||
          `${unit.project} ${unit.neighborhood} ${unit.typology} ${unit.deliveryText} ${unit.tableType ?? ""} ${unit.source}`
            .toLocaleLowerCase("pt-BR")
            .includes(query);
        if (!matchesQuery || (!showInactive && unit.active === false)) return false;
        if (!matchesPriceBand(unitPrice(unit), priceBand)) return false;
        if (onlyPromo && !isUnitPromotional(unit)) return false;
        if (onlyWithMaterials && !(materialsByProjectKey.get(unit.project.trim())?.length ?? 0)) return false;
        if (validityFilter === "all") return true;
        const gov = governanceById.get(unit.id);
        if (!gov) return true;
        if (validityFilter === "valid") return gov.validity === "valid";
        if (validityFilter === "expired") return gov.validity === "expired";
        if (validityFilter === "unverified") return gov.validity === "unverified";
        return gov.needsAttention;
      })
      .sort((a, b) => {
        if (sortBy === "price-asc") {
          return (unitPrice(a) ?? Infinity) - (unitPrice(b) ?? Infinity) || a.project.localeCompare(b.project, "pt-BR");
        }
        if (sortBy === "price-desc") {
          return (unitPrice(b) ?? -1) - (unitPrice(a) ?? -1) || a.project.localeCompare(b.project, "pt-BR");
        }
        if (sortBy === "price-m2-asc") {
          return (
            (unitPricePerM2Cents(a) ?? Infinity) - (unitPricePerM2Cents(b) ?? Infinity) ||
            a.project.localeCompare(b.project, "pt-BR")
          );
        }
        if (sortBy === "delivery") {
          const da = (a.deliveryYear ?? 9999) * 12 + (a.deliveryMonth ?? 12);
          const db = (b.deliveryYear ?? 9999) * 12 + (b.deliveryMonth ?? 12);
          return da - db || a.project.localeCompare(b.project, "pt-BR");
        }
        return a.project.localeCompare(b.project, "pt-BR") || (unitPrice(a) ?? Infinity) - (unitPrice(b) ?? Infinity);
      });
  }, [
    workspace.portfolio,
    search,
    projectFilter,
    yearFilter,
    typologyFilter,
    region,
    validityFilter,
    priceBand,
    onlyPromo,
    onlyWithMaterials,
    showInactive,
    sortBy,
    governanceById,
    materialsByProjectKey,
  ]);

  const projectGroups = useMemo(() => {
    const groups = groupCatalogByProject(catalog, governanceById);
    return groups.sort((a, b) => {
      if (sortBy === "price-asc") {
        return (a.minPriceCents ?? Infinity) - (b.minPriceCents ?? Infinity) || a.project.localeCompare(b.project, "pt-BR");
      }
      if (sortBy === "price-desc") {
        return (b.minPriceCents ?? -1) - (a.minPriceCents ?? -1) || a.project.localeCompare(b.project, "pt-BR");
      }
      if (sortBy === "price-m2-asc") {
        return (
          (a.minPricePerM2Cents ?? Infinity) - (b.minPricePerM2Cents ?? Infinity) ||
          a.project.localeCompare(b.project, "pt-BR")
        );
      }
      if (sortBy === "delivery") {
        const ma = a.isDelivered ? -1 : a.monthsUntilDelivery ?? 9999;
        const mb = b.isDelivered ? -1 : b.monthsUntilDelivery ?? 9999;
        return ma - mb || a.project.localeCompare(b.project, "pt-BR");
      }
      return a.project.localeCompare(b.project, "pt-BR");
    });
  }, [catalog, governanceById, sortBy]);

  const selectedProjectGroup = useMemo<ProjectShowcaseGroup | null>(() => {
    if (!selectedProjectName) return null;
    const allUnitsForProject = workspace.portfolio.filter(
      (unit) => unit.project.trim() === selectedProjectName && (showInactive || unit.active !== false),
    );
    if (!allUnitsForProject.length) return null;
    return groupCatalogByProject(allUnitsForProject, governanceById)[0] ?? null;
  }, [selectedProjectName, workspace.portfolio, showInactive, governanceById]);

  const deliveryYearOptions = useMemo(() => presentDeliveryYears(workspace.portfolio), [workspace.portfolio]);
  const typologyOptions = useMemo(() => presentTypologyClasses(workspace.portfolio), [workspace.portfolio]);

  // Contagem cruzada dinâmica nos pills de Região e Planta (padrão Cury Vendas Rio)
  const regionProjectCounts = useMemo(() => {
    const counts = new Map<CatalogRegion, Set<string>>();
    for (const r of CATALOG_REGIONS) counts.set(r, new Set());
    const query = search.trim().toLocaleLowerCase("pt-BR");
    const base = filterCatalog(workspace.portfolio, {
      project: projectFilter,
      year: yearFilter || undefined,
      typology: typologyFilter || undefined,
    });
    for (const unit of base) {
      if (!showInactive && unit.active === false) continue;
      if (query && !`${unit.project} ${unit.neighborhood} ${unit.typology} ${unit.deliveryText}`.toLocaleLowerCase("pt-BR").includes(query)) continue;
      if (!matchesPriceBand(unitPrice(unit), priceBand)) continue;
      if (onlyPromo && !isUnitPromotional(unit)) continue;
      if (onlyWithMaterials && !(materialsByProjectKey.get(unit.project.trim())?.length ?? 0)) continue;
      counts.get(classifyRegion(unit))?.add(unit.project.trim());
    }
    return counts;
  }, [workspace.portfolio, search, projectFilter, yearFilter, typologyFilter, showInactive, priceBand, onlyPromo, onlyWithMaterials, materialsByProjectKey]);

  const typologyProjectCounts = useMemo(() => {
    const counts = new Map<TypologyClass, Set<string>>();
    for (const t of typologyOptions) counts.set(t, new Set());
    const query = search.trim().toLocaleLowerCase("pt-BR");
    const base = filterCatalog(workspace.portfolio, {
      project: projectFilter,
      year: yearFilter || undefined,
      region: region || undefined,
    });
    for (const unit of base) {
      if (!showInactive && unit.active === false) continue;
      if (query && !`${unit.project} ${unit.neighborhood} ${unit.typology} ${unit.deliveryText}`.toLocaleLowerCase("pt-BR").includes(query)) continue;
      if (!matchesPriceBand(unitPrice(unit), priceBand)) continue;
      if (onlyPromo && !isUnitPromotional(unit)) continue;
      if (onlyWithMaterials && !(materialsByProjectKey.get(unit.project.trim())?.length ?? 0)) continue;
      for (const t of typologyOptions) {
        if (filterCatalog([unit], { typology: t }).length > 0) {
          counts.get(t)?.add(unit.project.trim());
        }
      }
    }
    return counts;
  }, [workspace.portfolio, typologyOptions, search, projectFilter, yearFilter, region, showInactive, priceBand, onlyPromo, onlyWithMaterials, materialsByProjectKey]);

  const visibleProjectGroups = useMemo(() => {
    if (hasActiveFilters) return projectGroups;
    return projectGroups.slice(0, visibleProjectsLimit);
  }, [projectGroups, hasActiveFilters, visibleProjectsLimit]);

  const compared = compareIds
    .map((id) => workspace.portfolio.find((unit) => unit.id === id))
    .filter((unit): unit is PortfolioUnit => Boolean(unit));
  const coversCount = Object.keys(projectCovers ?? {}).length;

  const save = (unit: PortfolioUnit) => {
    if (!unit.project.trim() || !unit.typology.trim()) return;
    const previous = workspace.portfolio.find((item) => item.id === unit.id);
    const previousHasPrice = previous?.priceCents !== undefined || previous?.priceLowCents !== undefined;
    const priceChanged =
      previous &&
      (previous.priceCents !== unit.priceCents ||
        previous.priceLowCents !== unit.priceLowCents ||
        previous.priceHighCents !== unit.priceHighCents);
    const tableChanged = previous && (previous.sourceDate !== unit.sourceDate || previous.source !== unit.source);
    if (previous && previousHasPrice && (priceChanged || tableChanged)) {
      if (compareTableDates(previous.sourceDate, unit.sourceDate) !== "newer") {
        onNotify?.({
          kind: "error",
          text: "Preço e origem atuais preservados: informe uma data de tabela posterior para criar nova versão.",
        });
        return;
      }
      const newVersionId = createId("unit");
      const versionGroupId = previous.versionGroupId ?? createId("catalog-version");
      if (
        !window.confirm(
          `Nova versão manual de ${unit.project} — ${unit.typology}?\n\nAnterior: ${previous.sourceDate} · ${previous.source} · ${priceLabel(previous)}\nNova: ${unit.sourceDate} · ${unit.source} · ${priceLabel(unit)}\n\nA anterior será inativada e preservada no histórico.`,
        )
      ) {
        return;
      }
      const nextVersion = { ...unit, id: newVersionId, active: true, versionGroupId, replacedById: undefined };
      setWorkspace((current) => ({
        ...current,
        portfolio: [
          nextVersion,
          ...current.portfolio.map((item) =>
            item.id === previous.id ? { ...item, active: false, versionGroupId, replacedById: nextVersion.id } : item,
          ),
        ],
      }));
      onNotify?.({ kind: "success", text: `Nova versão ativada; ${previous.sourceDate} preservada como inativa.` });
      setEditing(null);
      return;
    }
    setWorkspace((current) => ({
      ...current,
      portfolio: current.portfolio.some((item) => item.id === unit.id)
        ? current.portfolio.map((item) => (item.id === unit.id ? unit : item))
        : [unit, ...current.portfolio],
    }));
    onNotify?.({ kind: "success", text: "Unidade atualizada no catálogo local." });
    setEditing(null);
  };

  const remove = (unit: PortfolioUnit) => {
    if (!window.confirm(`Remover ${unit.project} — ${unit.typology} do catálogo? Simulações já salvas não serão apagadas.`)) {
      return;
    }
    setWorkspace((current) => ({ ...current, portfolio: current.portfolio.filter((item) => item.id !== unit.id) }));
    setCompareIds((current) => current.filter((id) => id !== unit.id));
    onNotify?.({ kind: "info", text: "Unidade removida do catálogo local." });
    setEditing(null);
  };

  const toggleActive = (unit: PortfolioUnit) => {
    const activating = unit.active === false;
    const activeSiblings =
      activating && unit.versionGroupId
        ? workspace.portfolio.filter(
            (item) => item.versionGroupId === unit.versionGroupId && item.id !== unit.id && item.active !== false,
          )
        : [];
    if (
      activeSiblings.length &&
      !window.confirm(
        `Já existe uma versão ativa (${activeSiblings.map((item) => `${item.sourceDate} · ${item.source}`).join(", ")}). Reativar esta versão e inativar a(s) ativa(s) do mesmo histórico?`,
      )
    ) {
      return;
    }
    setWorkspace((current) => ({
      ...current,
      portfolio: current.portfolio.map((item) => {
        if (item.id === unit.id) return { ...item, active: activating, ...(activating ? { replacedById: undefined } : {}) };
        if (
          activating &&
          unit.versionGroupId &&
          item.versionGroupId === unit.versionGroupId &&
          activeSiblings.some((sibling) => sibling.id === item.id)
        ) {
          return { ...item, active: false, replacedById: unit.id };
        }
        return item;
      }),
    }));
    onNotify?.({
      kind: "success",
      text: activating ? "Versão histórica reativada." : "Unidade inativada manualmente.",
    });
  };

  const toggleCompare = (unit: PortfolioUnit) =>
    setCompareIds((current) =>
      current.includes(unit.id) ? current.filter((id) => id !== unit.id) : current.length >= 5 ? current : [...current, unit.id],
    );

  return (
    <div className="page-stack catalog-page">
      <div className="page-heading page-heading-row">
        <div>
          <div className="eyebrow">PORTFÓLIO EDITORIAL & MATERIAIS DE APOIO</div>
          <h1>
            Empreendimentos <em>em vitrine</em>
          </h1>
          <p>
            Explore por empreendimento, compare R$/m² e prazos no mapa e abra Books, Masterplans e Tabelas locais direto
            na ficha.
          </p>
        </div>
        <div className="catalog-heading-actions">
          {promoUnits.length > 0 && (
            <button type="button" className="button button-promo" onClick={() => setShowPromoModal(true)}>
              <Sparkles size={15} /> Promoções ({promoUnits.length})
            </button>
          )}
          {onNavigate && (
            <button type="button" className="button button-quiet" onClick={() => onNavigate("biblioteca")}>
              <FolderOpen size={15} /> Biblioteca ({workspace.materials?.length ?? 0}
              {coversCount > 0 ? ` · ${coversCount} capas` : ""})
            </button>
          )}
          <button type="button" className="button button-primary" onClick={() => setEditing(newUnit())}>
            <Plus size={16} /> Nova unidade
          </button>
        </div>
      </div>

      <div className="catalog-caveat">
        <span className="caveat-stamp">NOV/26</span>
        <div className="catalog-caveat-copy">
          <strong>Base referencial (nov/2026) — confirme preço, avaliação e disponibilidade no espelho oficial.</strong>
          <div className="catalog-health-pills">
            <span className="governance-pill tone-neutral">{projectGroups.length} empreendimentos</span>
            <span className="governance-pill tone-neutral">{governanceSummary.activeCount} unidades ativas</span>
            {promoUnits.length > 0 && (
              <span className="governance-pill tone-promo">{promoUnits.length} oferta(s) promocional(is)</span>
            )}
            {governanceSummary.validCount > 0 && (
              <span className="governance-pill tone-ok">{governanceSummary.validCount} vigente(s)</span>
            )}
            {governanceSummary.expiringCount > 0 && (
              <span className="governance-pill tone-warning">{governanceSummary.expiringCount} vencendo</span>
            )}
            {governanceSummary.expiredCount > 0 && (
              <span className="governance-pill tone-danger">{governanceSummary.expiredCount} vencida(s)</span>
            )}
            {governanceSummary.deliveryPendingCount > 0 && (
              <span className="governance-pill tone-warning">
                {governanceSummary.deliveryPendingCount} entrega(s) a confirmar
              </span>
            )}
          </div>
        </div>
      </div>

      <section className="panel catalog-filter-hub" aria-label="Filtros do catálogo">
        <div className="catalog-filter-top">
          <div className="search-field catalog-search">
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar empreendimento, bairro ou tipologia…"
              aria-label="Buscar no catálogo"
            />
          </div>
          <div className="catalog-selects-row">
            <select
              className="catalog-select-box"
              aria-label="Filtrar por ano de entrega"
              value={yearFilter}
              onChange={(event) =>
                setYearFilter(
                  event.target.value === NO_DELIVERY_YEAR
                    ? NO_DELIVERY_YEAR
                    : event.target.value
                      ? Number(event.target.value)
                      : "",
                )
              }
            >
              <option value="">Entrega: todos</option>
              {deliveryYearOptions.map((value) => (
                <option key={value} value={value}>
                  {value === NO_DELIVERY_YEAR ? "Sem ano fechado" : value}
                </option>
              ))}
            </select>
            <select
              className="catalog-select-box"
              aria-label="Filtrar por validade e conferência"
              value={validityFilter}
              onChange={(event) => setValidityFilter(event.target.value as ValidityFilter)}
            >
              <option value="all">Validade: todas</option>
              <option value="attention">Atenção / a confirmar</option>
              <option value="valid">Vigentes</option>
              <option value="expired">Vencidas</option>
              <option value="unverified">Sem validade</option>
            </select>
            <select
              className="catalog-select-box"
              aria-label="Ordenar unidades"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as SortKey)}
            >
              <option value="project">Ordenar: A–Z</option>
              <option value="price-asc">Menor preço</option>
              <option value="price-desc">Maior preço</option>
              <option value="price-m2-asc">Menor R$/m²</option>
              <option value="delivery">Entrega mais próxima</option>
            </select>
          </div>
        </div>

        <div className="catalog-chips-stack">
          <div className="catalog-chip-row" role="group" aria-label="Filtrar por região">
            <button
              type="button"
              className={`catalog-filter-chip ${region === "" ? "active" : ""}`}
              onClick={() => setRegion("")}
            >
              Todas as regiões
            </button>
            {CATALOG_REGIONS.map((value) => {
              const qty = regionProjectCounts.get(value)?.size ?? 0;
              return (
                <button
                  key={value}
                  type="button"
                  className={`catalog-filter-chip ${region === value ? "active" : ""}`}
                  onClick={() => setRegion(region === value ? "" : value)}
                >
                  {value} <span className="chip-count">{qty}</span>
                </button>
              );
            })}
          </div>

          <div className="catalog-chip-row" role="group" aria-label="Filtrar por tipologia e faixa de preço">
            <button
              type="button"
              className={`catalog-filter-chip subtle ${typologyFilter === "" ? "active" : ""}`}
              onClick={() => setTypologyFilter("")}
            >
              Todas as plantas
            </button>
            {typologyOptions.map((value) => {
              const qty = typologyProjectCounts.get(value)?.size ?? 0;
              return (
                <button
                  key={value}
                  type="button"
                  className={`catalog-filter-chip subtle ${typologyFilter === value ? "active" : ""}`}
                  onClick={() => setTypologyFilter(typologyFilter === value ? "" : value)}
                >
                  {value} <span className="chip-count">{qty}</span>
                </button>
              );
            })}
            <span className="chip-divider" aria-hidden="true" />
            {(
              [
                ["all", "Qualquer valor"],
                ["up-to-280", "Até R$ 280k"],
                ["280-420", "R$ 280k–420k"],
                ["above-420", "Acima de R$ 420k"],
              ] as const
            ).map(([bandKey, label]) => (
              <button
                key={bandKey}
                type="button"
                className={`catalog-filter-chip subtle ${priceBand === bandKey ? "active" : ""}`}
                onClick={() => setPriceBand(priceBand === bandKey ? "all" : bandKey)}
              >
                {label}
              </button>
            ))}
            {promoUnits.length > 0 && (
              <button
                type="button"
                className={`catalog-filter-chip accent ${onlyPromo ? "active" : ""}`}
                onClick={() => setOnlyPromo((cur) => !cur)}
              >
                <Tag size={12} /> Promoções
              </button>
            )}
            {(workspace.materials?.length ?? 0) > 0 && (
              <button
                type="button"
                className={`catalog-filter-chip accent ${onlyWithMaterials ? "active" : ""}`}
                onClick={() => setOnlyWithMaterials((cur) => !cur)}
              >
                <BookOpen size={12} /> Com materiais
              </button>
            )}
          </div>
        </div>

        <div className="catalog-filter-footer">
          <div className="catalog-filter-footer-left">
            <span className="result-count">
              <strong>{projectGroups.length}</strong> empreendimento(s) · <strong>{catalog.length}</strong> unidade(s)
            </span>
            <span className="compare-count">{compared.length}/5 comparar</span>
            <label className="check-field compact-check">
              <input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
              <span>Mostrar inativas</span>
            </label>
            <label className="check-field compact-check">
              <input type="checkbox" checked={colorByRegion} onChange={(event) => setColorByRegion(event.target.checked)} />
              <span>Cores por região</span>
            </label>
            {hasActiveFilters && (
              <button type="button" className="text-button" onClick={clearFilters}>
                <RotateCcw size={13} /> Limpar filtros
              </button>
            )}
          </div>
          <div className="catalog-view-toggle" role="group" aria-label="Modo de visualização do catálogo">
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === "projects" ? "active" : ""}`}
              aria-pressed={viewMode === "projects"}
              onClick={() => setViewMode("projects")}
            >
              <Building2 size={14} /> Empreendimentos
            </button>
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === "cards" ? "active" : ""}`}
              aria-pressed={viewMode === "cards"}
              onClick={() => setViewMode("cards")}
            >
              <LayoutGrid size={14} /> Unidades
            </button>
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === "list" ? "active" : ""}`}
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
            >
              <List size={14} /> Lista
            </button>
            <button
              type="button"
              className={`view-toggle-btn ${viewMode === "map" ? "active" : ""}`}
              aria-pressed={viewMode === "map"}
              onClick={() => setViewMode("map")}
            >
              <Compass size={14} /> Mapa
            </button>
          </div>
        </div>
      </section>

      {compared.length > 0 && (
        <section className="panel compare-panel">
          <div className="section-heading">
            <div>
              <span className="eyebrow">COMPARAÇÃO RÁPIDA</span>
              <h2>
                {compared.length} {compared.length === 1 ? "unidade selecionada" : "unidades selecionadas"}
              </h2>
            </div>
            <button className="text-button" onClick={() => setCompareIds([])}>
              Limpar
            </button>
          </div>
          <div className="compare-table-wrap">
            <table className="compare-table">
              <thead>
                <tr>
                  <th>Empreendimento / variante</th>
                  <th>Região · bairro</th>
                  <th>Vaga · área</th>
                  <th>Preço de referência</th>
                  <th>Ato mínimo · 2,5%</th>
                  <th>Entrega</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {compared.map((unit) => (
                  <tr key={unit.id}>
                    <td>
                      <strong>{unit.project}</strong>
                      <small>{unit.typology}</small>
                    </td>
                    <td>
                      {classifyRegion(unit)}
                      {cleanNeighborhood(unit.neighborhood) && <small>{cleanNeighborhood(unit.neighborhood)}</small>}
                    </td>
                    <td>
                      {unit.parking === true ? "Com vaga" : unit.parking === false ? "Sem vaga" : "A confirmar"}
                      <small>{unit.areaText || (unit.areaM2 ? `${formatNumber(unit.areaM2, 0)} m²` : "—")}</small>
                    </td>
                    <td>
                      {priceLabel(unit)}
                      <small>{formatShortIsoDate(unit.sourceDate)}</small>
                    </td>
                    <td>{unitPrice(unit) !== null ? formatBRL(minimumActForPrice(unitPrice(unit)!)) : "A informar"}</td>
                    <td>{deliveryLabel(unit)}</td>
                    <td>
                      <button className="button button-quiet button-small" onClick={() => onSimulate(unit.id)}>
                        Simular
                      </button>
                      <button
                        className="icon-button"
                        title="Remover da comparação"
                        aria-label={`Remover ${unit.project} da comparação`}
                        onClick={() => toggleCompare(unit)}
                      >
                        <X size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className={`catalog-layout ${editing ? "has-editor" : ""}`}>
        <section className="catalog-list" aria-label="Empreendimentos e unidades">
          {catalog.length ? (
            viewMode === "map" ? (
              <CatalogMapView
                groups={projectGroups}
                stands={workspace.stands}
                projectCovers={projectCovers}
                onOpenProject={(name) => setSelectedProjectName(name)}
                onSimulate={onSimulate}
              />
            ) : viewMode === "projects" ? (
              <>
              <div className="project-showcase-grid">
                {visibleProjectGroups.map((group) => {
                  const projectMaterials = onOpenMaterial ? materialsByProjectKey.get(group.project) ?? [] : [];
                  const tabelaMat = projectMaterials.find((m) => m.category === "tabelas");
                  const masterplanMat = projectMaterials.find((m) => m.category === "masterplans");
                  const bookMat = projectMaterials.find((m) => m.category === "books");
                  const videoMat = projectMaterials.find((m) => m.category === "videos");
                  const leadUnit = group.units.find((u) => u.active !== false) ?? group.units[0];
                  const coverUrl = projectCovers?.[normalizeCatalogKey(group.project)];
                  const isCardExpanded = Boolean(expandedCardProjects[group.project]);
                  const visibleCardUnits = isCardExpanded ? group.units : group.units.slice(0, 3);

                  return (
                    <article
                      key={group.project}
                      className={`project-showcase-card panel ${colorByRegion ? `accent-${regionToneClass(group.region)}` : ""} ${group.hasInactiveOnly ? "inactive" : ""}`}
                    >
                      <div
                        className={`project-card-banner ${regionToneClass(group.region)} ${coverUrl ? "with-cover" : ""}`}
                        onClick={() => setSelectedProjectName(group.project)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedProjectName(group.project);
                          }
                        }}
                      >
                        <ProjectVisualBanner
                          region={group.region}
                          coverUrl={coverUrl}
                          projectName={group.project}
                        />
                        <div className="project-banner-top">
                          <span className="project-region-pill">{group.region}</span>
                          <div className="project-banner-top-right">
                            {group.isPromotional && (
                              <span className="project-promo-pill">
                                <Sparkles size={11} /> Promo
                              </span>
                            )}
                            <span className={`project-delivery-pill ${group.isDelivered ? "delivered" : ""}`}>
                              <CalendarDays size={11} />
                              {group.deliveryShort}
                              {group.monthsUntilDelivery !== null && !group.isDelivered
                                ? ` · ~${group.monthsUntilDelivery}m`
                                : ""}
                            </span>
                          </div>
                        </div>
                        <div className="project-banner-title">
                          <span className={`project-stage-tag stage-${group.stage}`}>{group.stageLabel}</span>
                          <h3>{group.project}</h3>
                          <p>
                            {group.neighborhood ? (
                              <>
                                <MapPin size={12} /> {group.neighborhood}
                                {group.areaSummary ? ` · ${group.areaSummary}` : ""}
                              </>
                            ) : (
                              group.areaSummary || `${group.units.length} opção(ões)`
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="project-card-body">
                        <div className="project-price-strip">
                          <div>
                            <small>A PARTIR DE</small>
                            <strong>
                              {group.minPriceCents !== null ? formatBRL(group.minPriceCents) : "A informar"}
                            </strong>
                            {group.promoPreviousPriceCents &&
                              group.minPriceCents &&
                              group.promoPreviousPriceCents > group.minPriceCents && (
                                <span className="project-promo-strike">
                                  Ant.: {formatBRL(group.promoPreviousPriceCents)}
                                </span>
                              )}
                          </div>
                          <div className="project-price-right">
                            {group.minPricePerM2Cents !== null && (
                              <span className="project-m2-pill">{formatBRL(group.minPricePerM2Cents)}/m²</span>
                            )}
                            {group.minPriceCents !== null && (
                              <span>Ato mín. {formatBRL(minimumActForPrice(group.minPriceCents))}</span>
                            )}
                          </div>
                        </div>

                        {(() => {
                          const savedDossier = workspace.dossiers?.[normalizeCatalogKey(group.project)];
                          if (!savedDossier) return null;
                          const amenCount = savedDossier.amenities.length;
                          const blockCount = savedDossier.masterplan?.blocks.length ?? 0;
                          if (!amenCount && !blockCount) return null;
                          return (
                            <div className="project-typology-chips" style={{ marginTop: 4 }}>
                              {blockCount > 0 && (
                                <span className="governance-pill tone-ok">{blockCount} bloco(s) · Masterplan</span>
                              )}
                              {amenCount > 0 && (
                                <span className="governance-pill tone-neutral">{amenCount} itens lazer (Dossiê)</span>
                              )}
                            </div>
                          );
                        })()}

                        {group.typologyChips.length > 0 && (
                          <div className="project-typology-chips">
                            {group.typologyChips.map((chip) => (
                              <span key={chip} className="typology-chip">
                                {chip}
                              </span>
                            ))}
                          </div>
                        )}

                        {(group.validityBadge || group.deliveryNeedsConfirmation) && (
                          <div className="project-attention-row">
                            {group.validityBadge && (
                              <span className={`governance-pill tone-${group.validityTone}`}>{group.validityBadge}</span>
                            )}
                            {group.deliveryNeedsConfirmation && (
                              <span className="governance-pill tone-warning">Entrega a confirmar</span>
                            )}
                          </div>
                        )}

                        <div className="project-mini-table" aria-label={`Tipologias de ${group.project}`}>
                          {visibleCardUnits.map((u) => {
                            const sub = formatUnitCompactSubtitle(u);
                            return (
                              <button
                                key={u.id}
                                type="button"
                                className="project-mini-row"
                                title="Clique para simular esta tipologia"
                                onClick={() => onSimulate(u.id)}
                              >
                                <span className="project-mini-label">
                                  <strong>{u.typology}</strong>
                                  {sub && <small>{sub}</small>}
                                </span>
                                <span className="project-mini-price">{priceLabel(u)}</span>
                              </button>
                            );
                          })}
                          {group.units.length > 3 && (
                            <button
                              type="button"
                              className="project-mini-more"
                              onClick={() =>
                                setExpandedCardProjects((cur) => ({
                                  ...cur,
                                  [group.project]: !cur[group.project],
                                }))
                              }
                            >
                              {isCardExpanded
                                ? "Recolher opções"
                                : `+ Ver todas as ${group.units.length} opções neste card`}
                            </button>
                          )}
                        </div>

                        {projectMaterials.length > 0 && onOpenMaterial && (
                          <div className="project-materials-strip">
                            {tabelaMat && (
                              <button
                                type="button"
                                className="material-chip-btn"
                                title={`Abrir tabela: ${tabelaMat.name}`}
                                onClick={() => onOpenMaterial(tabelaMat)}
                              >
                                <FileSpreadsheet size={12} /> Tabela
                              </button>
                            )}
                            {masterplanMat && (
                              <button
                                type="button"
                                className="material-chip-btn"
                                title={`Abrir masterplan: ${masterplanMat.name}`}
                                onClick={() => onOpenMaterial(masterplanMat)}
                              >
                                <Layers size={12} /> Masterplan
                              </button>
                            )}
                            {bookMat && (
                              <button
                                type="button"
                                className="material-chip-btn"
                                title={`Abrir book: ${bookMat.name}`}
                                onClick={() => onOpenMaterial(bookMat)}
                              >
                                <BookOpen size={12} /> Book
                              </button>
                            )}
                            {videoMat && (
                              <button
                                type="button"
                                className="material-chip-btn material-chip-video"
                                title={`Assistir vídeo: ${videoMat.name}`}
                                onClick={() => onOpenMaterial(videoMat)}
                              >
                                <Film size={12} /> Vídeo
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="project-card-footer">
                        <button
                          type="button"
                          className="button button-quiet button-small"
                          onClick={() => setSelectedProjectName(group.project)}
                        >
                          Ver ficha ({group.units.length})
                        </button>
                        {onOpenDossier && (
                          <button
                            type="button"
                            className="button button-quiet button-small"
                            onClick={() => onOpenDossier(group.project)}
                          >
                            Dossiê
                          </button>
                        )}
                        <button
                          type="button"
                          className="button button-primary button-small"
                          disabled={leadUnit.active === false}
                          onClick={() => onSimulate(leadUnit.id)}
                        >
                          Simular <ArrowRight size={13} />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              {!hasActiveFilters && projectGroups.length > visibleProjectsLimit && (
                <div className="catalog-load-more">
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => setVisibleProjectsLimit((cur) => cur + 12)}
                  >
                    Ver mais empreendimentos ({projectGroups.length - visibleProjectsLimit} restantes)
                  </button>
                </div>
              )}
              </>
            ) : viewMode === "list" ? (
              <div className="panel catalog-table-panel">
                <div className="compare-table-wrap">
                  <table className="compare-table catalog-list-table">
                    <thead>
                      <tr>
                        <th>Empreendimento / tipologia</th>
                        <th>Região · bairro</th>
                        <th>Entrega</th>
                        <th>Preço · R$/m²</th>
                        <th>Status</th>
                        <th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalog.map((unit) => {
                        const gov = governanceById.get(unit.id) ?? evaluateUnitGovernance(unit);
                        const neighborhood = cleanNeighborhood(unit.neighborhood);
                        const sub = formatUnitCompactSubtitle(unit);
                        const priceM2 = unitPricePerM2Cents(unit);
                        return (
                          <tr key={unit.id} className={unit.active === false ? "inactive-row" : ""}>
                            <td>
                              <strong>{unit.project}</strong>
                              <small>
                                {unit.typology}
                                {sub ? ` · ${sub}` : ""}
                              </small>
                            </td>
                            <td>
                              {classifyRegion(unit)}
                              {neighborhood && <small>{neighborhood}</small>}
                            </td>
                            <td>
                              {deliveryLabel(unit)}
                              {gov.monthsUntilDelivery !== null && !gov.isDelivered && (
                                <small>~{gov.monthsUntilDelivery} {gov.monthsUntilDelivery === 1 ? "mês" : "meses"}</small>
                              )}
                            </td>
                            <td>
                              <strong>{priceLabel(unit)}</strong>
                              {priceM2 !== null && <small>{formatBRL(priceM2)}/m²</small>}
                              {gov.appraisalEntries.length > 0 && <small>{formatAppraisalSummary(gov)}</small>}
                            </td>
                            <td>
                              <div className="catalog-table-badges">
                                {isUnitPromotional(unit) && (
                                  <span className="governance-pill tone-promo">Promo</span>
                                )}
                                {gov.validity !== "unverified" && (
                                  <span className={`governance-pill tone-${gov.validityTone}`}>{gov.validityLabel}</span>
                                )}
                                {gov.deliveryNeedsConfirmation && (
                                  <span className="governance-pill tone-warning">Confirmar entrega</span>
                                )}
                                {unit.active === false && <span className="source-pill inactive-pill">INATIVA</span>}
                                {gov.validity === "unverified" && !gov.deliveryNeedsConfirmation && unit.active !== false && (
                                  <small>{formatShortIsoDate(unit.sourceDate)}</small>
                                )}
                              </div>
                            </td>
                            <td>
                              <div className="catalog-table-actions">
                                <label className="compare-check" title="Comparar unidade">
                                  <input
                                    type="checkbox"
                                    checked={compareIds.includes(unit.id)}
                                    disabled={!compareIds.includes(unit.id) && compareIds.length >= 5}
                                    onChange={() => toggleCompare(unit)}
                                  />
                                  <span>Comparar</span>
                                </label>
                                <button className="icon-button" aria-label={`Editar ${unit.project}`} onClick={() => setEditing(unit)}>
                                  <Edit3 size={14} />
                                </button>
                                <button
                                  className="button button-quiet button-small"
                                  disabled={unit.active === false}
                                  onClick={() => onSimulate(unit.id)}
                                >
                                  Simular
                                </button>
                                <button
                                  className="icon-button"
                                  title={unit.active === false ? "Reativar unidade" : "Desativar unidade"}
                                  aria-label={unit.active === false ? "Reativar unidade" : "Desativar unidade"}
                                  onClick={() => toggleActive(unit)}
                                >
                                  {unit.active === false ? <Eye size={14} /> : <EyeOff size={14} />}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              catalog.map((unit) => {
                const gov = governanceById.get(unit.id) ?? evaluateUnitGovernance(unit);
                const unitMaterials = onOpenMaterial ? materialsByProjectKey.get(unit.project.trim()) ?? [] : [];
                const neighborhood = cleanNeighborhood(unit.neighborhood);
                const sub = formatUnitCompactSubtitle(unit);
                const priceM2 = unitPricePerM2Cents(unit);
                return (
                  <article className={`catalog-card panel ${unit.active === false ? "inactive" : ""}`} key={unit.id}>
                    <div className="catalog-card-main">
                      <div className="catalog-project-line">
                        <span className="catalog-region-dot" />
                        <span>{classifyRegion(unit)}</span>
                        {neighborhood && <span>· {neighborhood}</span>}
                        {isUnitPromotional(unit) && <span className="governance-pill tone-promo">PROMOCIONAL</span>}
                        {gov.validity !== "unverified" && (
                          <span className={`governance-pill tone-${gov.validityTone}`}>{gov.validityLabel}</span>
                        )}
                        {gov.deliveryNeedsConfirmation && (
                          <span className="governance-pill tone-warning">ENTREGA A CONFIRMAR</span>
                        )}
                        {unit.active === false && <span className="source-pill inactive-pill">INATIVA</span>}
                      </div>
                      <h3>{unit.project}</h3>
                      <div className="catalog-unit-line catalog-unit-highlight">
                        <strong>{unit.typology}</strong>
                        {sub ? ` · ${sub}` : ""}
                      </div>
                      <div className="catalog-meta">
                        <span>
                          <CalendarDays size={13} />
                          {deliveryLabel(unit)}
                          {gov.monthsUntilDelivery !== null && !gov.isDelivered
                            ? ` (~${gov.monthsUntilDelivery} ${gov.monthsUntilDelivery === 1 ? "mês" : "meses"})`
                            : ""}
                        </span>
                        <span className="catalog-meta-muted">
                          {unit.tableType || unit.source} · {formatShortIsoDate(unit.sourceDate)}
                        </span>
                      </div>
                      {gov.appraisalEntries.length > 0 && (
                        <p className="catalog-note">Avaliação ref.: {formatAppraisalSummary(gov)}</p>
                      )}
                      {unitMaterials.length > 0 && onOpenMaterial && (
                        <div className="material-shortcut-row">
                          {unitMaterials.slice(0, 4).map((mat) => (
                            <button
                              key={mat.id}
                              type="button"
                              className="material-chip-btn"
                              title={`Abrir material privado: ${mat.name}`}
                              onClick={() => onOpenMaterial(mat)}
                            >
                              <FileText size={11} /> {MATERIAL_CATEGORY_META[mat.category].shortLabel}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="catalog-price-block">
                      <strong>{priceLabel(unit)}</strong>
                      <span>
                        {priceM2 !== null ? `${formatBRL(priceM2)}/m² · ` : ""}
                        {unitPrice(unit) !== null
                          ? `Ato mín. 2,5%: ${formatBRL(minimumActForPrice(unitPrice(unit)!))}`
                          : "Confirmar valor vigente"}
                      </span>
                      <div className="catalog-actions">
                        <label className="compare-check">
                          <input
                            type="checkbox"
                            checked={compareIds.includes(unit.id)}
                            disabled={!compareIds.includes(unit.id) && compareIds.length >= 5}
                            onChange={() => toggleCompare(unit)}
                          />
                          <span>Comparar</span>
                        </label>
                        <button className="icon-button" aria-label={`Editar ${unit.project}`} onClick={() => setEditing(unit)}>
                          <Edit3 size={15} />
                        </button>
                        <button
                          className="button button-primary button-small"
                          disabled={unit.active === false}
                          onClick={() => onSimulate(unit.id)}
                        >
                          Simular <ArrowRight size={13} />
                        </button>
                        <button
                          className="icon-button"
                          title={unit.active === false ? "Reativar unidade" : "Desativar unidade"}
                          aria-label={unit.active === false ? "Reativar unidade" : "Desativar unidade"}
                          onClick={() => toggleActive(unit)}
                        >
                          {unit.active === false ? <Eye size={15} /> : <EyeOff size={15} />}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })
            )
          ) : (
            <div className="panel catalog-empty">
              <Search size={20} />
              <p>Nenhum empreendimento ou unidade encontrado com esses filtros.</p>
              {hasActiveFilters && (
                <button type="button" className="button button-quiet button-small" onClick={clearFilters}>
                  Limpar filtros
                </button>
              )}
            </div>
          )}
        </section>
        {editing && (
          <div ref={editorRef}>
            <UnitEditor
              key={editing.id}
              unit={editing}
              onCancel={() => setEditing(null)}
              onSave={save}
              onDelete={workspace.portfolio.some((unit) => unit.id === editing.id) ? remove : undefined}
            />
          </div>
        )}
      </div>

      {showPromoModal && (
        <div
          className="project-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="promo-modal-title"
          onClick={() => setShowPromoModal(false)}
        >
          <div className="project-drawer-sheet promo-modal-sheet" onClick={(event) => event.stopPropagation()}>
            <header className="project-drawer-head">
              <div>
                <span className="eyebrow">DESTAQUES COMERCIAIS DA BASE</span>
                <h2 id="promo-modal-title">Ofertas promocionais em destaque</h2>
                <p>
                  {promoUnits.length} unidade(s) sinalizada(s) como promocional na base local — confirme vigência e
                  disponibilidade no espelho oficial.
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Fechar promoções"
                onClick={() => setShowPromoModal(false)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="promo-modal-list">
              {promoUnits.map((unit) => {
                const currentPrice = unitPrice(unit);
                const prevPrice = parsePromoPreviousPriceCents(unit);
                const savings = prevPrice && currentPrice && prevPrice > currentPrice ? prevPrice - currentPrice : null;
                const priceM2 = unitPricePerM2Cents(unit);
                return (
                  <div key={unit.id} className="promo-modal-card">
                    <div className="promo-modal-info">
                      <div className="promo-modal-tags">
                        <span className="governance-pill tone-promo">Promocional</span>
                        <span className="governance-pill tone-neutral">{classifyRegion(unit)}</span>
                        {cleanNeighborhood(unit.neighborhood) && (
                          <span className="governance-pill tone-neutral">{cleanNeighborhood(unit.neighborhood)}</span>
                        )}
                      </div>
                      <h3>{unit.project}</h3>
                      <p>
                        <strong>{unit.typology}</strong>
                        {formatUnitCompactSubtitle(unit) ? ` · ${formatUnitCompactSubtitle(unit)}` : ""} ·{" "}
                        {deliveryLabel(unit)}
                      </p>
                      {unit.internalNote && <small>{unit.internalNote}</small>}
                    </div>
                    <div className="promo-modal-price">
                      {prevPrice && <span className="project-promo-strike">Ant.: {formatBRL(prevPrice)}</span>}
                      <strong>{priceLabel(unit)}</strong>
                      {savings && <span className="promo-savings-tag">Diferença ref.: {formatBRL(savings)}</span>}
                      {priceM2 !== null && <small>{formatBRL(priceM2)}/m²</small>}
                      <button
                        type="button"
                        className="button button-primary button-small"
                        onClick={() => {
                          setShowPromoModal(false);
                          onSimulate(unit.id);
                        }}
                      >
                        Simular <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {selectedProjectGroup &&
        (() => {
          const drawerCover = projectCovers?.[normalizeCatalogKey(selectedProjectGroup.project)];
          const drawerTabs = ["Todas", ...selectedProjectGroup.typologyChips.filter((c) => c !== "Com vaga")];
          const drawerUnits = selectedProjectGroup.units.filter((u) => unitMatchesDrawerTab(u, drawerTypologyTab));
          const profileReading = buildProfileReading(selectedProjectGroup);
          const mats = materialsByProjectKey.get(selectedProjectGroup.project) ?? [];

          return (
            <div
              className="project-drawer-backdrop"
              role="dialog"
              aria-modal="true"
              aria-labelledby="project-drawer-title"
              onClick={() => setSelectedProjectName(null)}
            >
              <div className="project-drawer-sheet" onClick={(event) => event.stopPropagation()}>
                <header className="project-drawer-hero">
                  <ProjectVisualBanner
                    region={selectedProjectGroup.region}
                    coverUrl={drawerCover}
                    projectName={selectedProjectGroup.project}
                  />
                  <div className="project-drawer-hero-top">
                    <div className="project-drawer-hero-pills">
                      <span className="project-region-pill">{selectedProjectGroup.region}</span>
                      <span className={`project-stage-tag stage-${selectedProjectGroup.stage}`}>
                        {selectedProjectGroup.stageLabel}
                      </span>
                      {selectedProjectGroup.isPromotional && (
                        <span className="project-promo-pill">
                          <Sparkles size={11} /> Promo
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="drawer-close-pill"
                      aria-label="Fechar ficha do empreendimento"
                      onClick={() => setSelectedProjectName(null)}
                    >
                      <X size={17} />
                    </button>
                  </div>
                  <div className="project-drawer-hero-copy">
                    <h2 id="project-drawer-title">{selectedProjectGroup.project}</h2>
                    <p>
                      {selectedProjectGroup.neighborhood ? `${selectedProjectGroup.neighborhood} · ` : ""}
                      {selectedProjectGroup.units.length} variante(s) no catálogo
                      {selectedProjectGroup.areaSummary ? ` · ${selectedProjectGroup.areaSummary}` : ""}
                    </p>
                  </div>
                </header>

                <div className="project-drawer-highlight four-cols">
                  <div>
                    <small>A PARTIR DE</small>
                    <strong>
                      {selectedProjectGroup.minPriceCents !== null
                        ? formatBRL(selectedProjectGroup.minPriceCents)
                        : "A informar"}
                    </strong>
                    <span>
                      {selectedProjectGroup.minPriceCents !== null
                        ? `Ato mín. 2,5%: ${formatBRL(minimumActForPrice(selectedProjectGroup.minPriceCents))}`
                        : "Confirmar tabela"}
                    </span>
                  </div>
                  <div>
                    <small>VALOR REFERENCIAL / M²</small>
                    <strong>
                      {selectedProjectGroup.minPricePerM2Cents !== null
                        ? `${formatBRL(selectedProjectGroup.minPricePerM2Cents)}/m²`
                        : "—"}
                    </strong>
                    <span>Menor m² residencial do projeto</span>
                  </div>
                  <div>
                    <small>PREVISÃO DE ENTREGA</small>
                    <strong>{selectedProjectGroup.deliveryShort}</strong>
                    <span>
                      {selectedProjectGroup.monthsUntilDelivery !== null && !selectedProjectGroup.isDelivered
                        ? `~${selectedProjectGroup.monthsUntilDelivery} meses até as chaves`
                        : selectedProjectGroup.isDelivered
                          ? "Fluxo curto / pronto"
                          : "Confirmar cronograma oficial"}
                    </span>
                  </div>
                  <div>
                    <small>MENSALIDADES PRÉ-CHAVES</small>
                    <strong>
                      {selectedProjectGroup.monthsUntilDelivery !== null &&
                      selectedProjectGroup.monthsUntilDelivery > 3 &&
                      !selectedProjectGroup.isDelivered
                        ? `Até ${Math.max(1, selectedProjectGroup.monthsUntilDelivery - 1)}x`
                        : "Sob consulta"}
                    </strong>
                    <span>Estimativa até o mês anterior às chaves</span>
                  </div>
                </div>

                <section className="project-drawer-section">
                  <div className="decision-duo-grid">
                    <div className="decision-duo-card tone-live">
                      <span className="decision-duo-label">
                        <HomeIcon size={13} /> Leitura para Morar
                      </span>
                      <p>{profileReading.live}</p>
                    </div>
                    <div className="decision-duo-card tone-invest">
                      <span className="decision-duo-label">
                        <TrendingUp size={13} /> Leitura para Investir
                      </span>
                      <p>{profileReading.invest}</p>
                    </div>
                  </div>
                </section>

                <section className="project-drawer-section">
                  <div className="project-drawer-section-head">
                    <h3>Tipologias e unidades ({drawerUnits.length})</h3>
                    <button
                      type="button"
                      className="button button-quiet button-small"
                      onClick={() => {
                        const base = selectedProjectGroup.units[0];
                        setSelectedProjectName(null);
                        setEditing(
                          newUnit({
                            project: selectedProjectGroup.project,
                            neighborhood: base?.neighborhood ?? "",
                            region: base?.region ?? "Zona Norte",
                            deliveryMonth: base?.deliveryMonth,
                            deliveryYear: base?.deliveryYear,
                            deliveryText: base?.deliveryText ?? "Entrega a confirmar",
                          }),
                        );
                      }}
                    >
                      <Plus size={13} /> Adicionar variante
                    </button>
                  </div>

                  {drawerTabs.length > 2 && (
                    <div className="drawer-typology-tabs" role="tablist" aria-label="Filtrar tipologias do empreendimento">
                      {drawerTabs.map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          role="tab"
                          aria-selected={drawerTypologyTab === tab}
                          className={`catalog-filter-chip subtle ${drawerTypologyTab === tab ? "active" : ""}`}
                          onClick={() => setDrawerTypologyTab(tab)}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="project-drawer-units">
                    {drawerUnits.map((u) => {
                      const sub = formatUnitCompactSubtitle(u);
                      const gov = governanceById.get(u.id) ?? evaluateUnitGovernance(u);
                      const priceM2 = unitPricePerM2Cents(u);
                      return (
                        <div key={u.id} className="project-drawer-unit-row">
                          <div className="project-drawer-unit-info">
                            <strong>
                              {u.typology}
                              {isUnitPromotional(u) && <span className="governance-pill tone-promo">Promo</span>}
                            </strong>
                            <span>
                              {sub || "Detalhes no cadastro"} · {deliveryLabel(u)}
                              {priceM2 !== null ? ` · ${formatBRL(priceM2)}/m²` : ""}
                            </span>
                            {gov.appraisalEntries.length > 0 && <small>{formatAppraisalSummary(gov)}</small>}
                          </div>
                          <div className="project-drawer-unit-right">
                            <strong>{priceLabel(u)}</strong>
                            <div className="catalog-table-actions">
                              <label className="compare-check" title="Comparar">
                                <input
                                  type="checkbox"
                                  checked={compareIds.includes(u.id)}
                                  disabled={!compareIds.includes(u.id) && compareIds.length >= 5}
                                  onChange={() => toggleCompare(u)}
                                />
                                <span>Comparar</span>
                              </label>
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={`Editar ${u.typology}`}
                                onClick={() => {
                                  setSelectedProjectName(null);
                                  setEditing(u);
                                }}
                              >
                                <Edit3 size={14} />
                              </button>
                              <button
                                type="button"
                                className="button button-primary button-small"
                                disabled={u.active === false}
                                onClick={() => {
                                  setSelectedProjectName(null);
                                  onSimulate(u.id);
                                }}
                              >
                                Simular <ArrowRight size={13} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="project-drawer-section">
                  <details className="drawer-materials-details" open={mats.length > 0}>
                    <summary>
                      <span>Materiais privados deste empreendimento ({mats.length})</span>
                      {onNavigate && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={(event) => {
                            event.preventDefault();
                            setSelectedProjectName(null);
                            onNavigate("biblioteca");
                          }}
                        >
                          Biblioteca <ArrowRight size={13} />
                        </button>
                      )}
                    </summary>
                    {mats.length > 0 && onOpenMaterial ? (
                      <div className="project-drawer-materials">
                        {mats.map((mat) => (
                          <button
                            key={mat.id}
                            type="button"
                            className={`project-material-tile cat-${mat.category}`}
                            onClick={() => onOpenMaterial(mat)}
                          >
                            <span className="project-material-icon">
                              {mat.category === "tabelas" ? (
                                <FileSpreadsheet size={16} />
                              ) : mat.category === "masterplans" ? (
                                <Layers size={16} />
                              ) : mat.category === "videos" ? (
                                <Film size={16} />
                              ) : (
                                <BookOpen size={16} />
                              )}
                            </span>
                            <span>
                              <strong>{MATERIAL_CATEGORY_META[mat.category].shortLabel}</strong>
                              <small>{mat.name}</small>
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="project-drawer-empty-materials">
                        <span>Nenhum Book, Masterplan ou Tabela vinculado a este empreendimento ainda.</span>
                        {onNavigate && (
                          <button
                            type="button"
                            className="button button-quiet button-small"
                            onClick={() => {
                              setSelectedProjectName(null);
                              onNavigate("biblioteca");
                            }}
                          >
                            <FolderOpen size={13} /> Vincular pasta local
                          </button>
                        )}
                      </div>
                    )}
                  </details>
                </section>
              </div>
            </div>
          );
        })()}
    </div>
  );
}

function UnitEditor({
  unit,
  onCancel,
  onSave,
  onDelete,
}: {
  unit: PortfolioUnit;
  onCancel: () => void;
  onSave: (unit: PortfolioUnit) => void;
  onDelete?: (unit: PortfolioUnit) => void;
}) {
  const [form, setForm] = useState<PortfolioUnit>(unit);
  const update = (patch: Partial<PortfolioUnit>) => setForm((current) => ({ ...current, ...patch }));
  const updateAppraisal = (key: keyof UnitAppraisalCents, value: number | null) => {
    setForm((current) => {
      const next: UnitAppraisalCents = { ...(current.appraisalCents ?? {}) };
      if (value && value > 0) next[key] = value;
      else delete next[key];
      return { ...current, appraisalCents: Object.keys(next).length ? next : undefined };
    });
  };
  return (
    <aside className="panel unit-editor">
      <div className="section-heading">
        <div>
          <span className="eyebrow">{onDelete ? "EDITAR CATÁLOGO" : "NOVA UNIDADE"}</span>
          <h2>Dados da unidade</h2>
        </div>
        <button className="icon-button" aria-label="Fechar" onClick={onCancel}>
          <X size={17} />
        </button>
      </div>
      <div className="form-grid">
        <label className="form-field span-2">
          <span>Empreendimento *</span>
          <input value={form.project} onChange={(e) => update({ project: e.target.value })} placeholder="Nome do empreendimento" />
        </label>
        <label className="form-field">
          <span>Bairro</span>
          <input value={form.neighborhood} onChange={(e) => update({ neighborhood: e.target.value })} placeholder="Bairro" />
        </label>
        <label className="form-field">
          <span>Região</span>
          <select value={form.region} onChange={(e) => update({ region: e.target.value as PortfolioUnit["region"] })}>
            {[...CATALOG_REGIONS, ...(LEGACY_REGIONS.includes(form.region) ? [form.region] : [])].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="form-field span-2">
          <span>Tipologia / variante *</span>
          <input value={form.typology} onChange={(e) => update({ typology: e.target.value })} placeholder="Ex.: 2Q com vaga" />
        </label>
        <label className="form-field">
          <span>Quartos (se conhecido)</span>
          <input
            type="number"
            min="0"
            max="10"
            value={form.bedrooms ?? ""}
            onChange={(e) => update({ bedrooms: e.target.value ? Number(e.target.value) : undefined })}
            placeholder="—"
          />
        </label>
        <label className="form-field">
          <span>Vaga</span>
          <select
            value={form.parking === "unknown" ? "unknown" : form.parking ? "yes" : "no"}
            onChange={(e) => update({ parking: e.target.value === "unknown" ? "unknown" : e.target.value === "yes" })}
          >
            <option value="unknown">A confirmar</option>
            <option value="yes">Com vaga</option>
            <option value="no">Sem vaga</option>
          </select>
        </label>
        <label className="form-field">
          <span>Área (m²)</span>
          <div className="unit-control">
            <input
              type="number"
              min="0"
              step="0.1"
              value={form.areaM2 ?? ""}
              onChange={(e) => update({ areaM2: e.target.value ? Number(e.target.value) : undefined })}
              placeholder="—"
            />
            <span>m²</span>
          </div>
        </label>
        <label className="form-field">
          <span>Preço único</span>
          <div className="money-control">
            <span>R$</span>
            <CurrencyInput
              value={form.priceCents ?? null}
              onChange={(value) => update({ priceCents: value ?? undefined, priceLowCents: undefined, priceHighCents: undefined })}
              min="0"
              placeholder="0,00"
            />
          </div>
        </label>
        <label className="form-field">
          <span>Ou preço mínimo da faixa</span>
          <div className="money-control">
            <span>R$</span>
            <CurrencyInput
              value={form.priceLowCents ?? null}
              onChange={(value) => update({ priceLowCents: value ?? undefined, priceCents: undefined })}
              min="0"
              placeholder="0,00"
            />
          </div>
        </label>
        <label className="form-field">
          <span>Preço máximo da faixa</span>
          <div className="money-control">
            <span>R$</span>
            <CurrencyInput
              value={form.priceHighCents ?? null}
              onChange={(value) => update({ priceHighCents: value ?? undefined })}
              min="0"
              placeholder="0,00"
            />
          </div>
        </label>
        <label className="form-field">
          <span>Mês de entrega</span>
          <select
            value={form.deliveryMonth ?? ""}
            onChange={(e) =>
              update({
                deliveryMonth: e.target.value ? Number(e.target.value) : undefined,
                deliveryDateSource: e.target.value ? "manual" : undefined,
              })
            }
          >
            <option value="">Não informado</option>
            {MONTH_NAMES.map((name, i) => (
              <option key={i + 1} value={i + 1}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          <span>Ano de entrega</span>
          <input
            type="number"
            min="2026"
            max="2040"
            value={form.deliveryYear ?? ""}
            onChange={(e) =>
              update({
                deliveryYear: e.target.value ? Number(e.target.value) : undefined,
                deliveryDateSource: e.target.value ? "manual" : undefined,
              })
            }
            placeholder="—"
          />
        </label>
        <label className="form-field span-2">
          <span>Texto de entrega / condições</span>
          <input
            value={form.deliveryText}
            onChange={(e) => update({ deliveryText: e.target.value })}
            placeholder="Entrega 2028; pronto para morar; confirmar mês..."
          />
        </label>
        <label className="form-field">
          <span>Fonte / campanha</span>
          <input value={form.source} onChange={(e) => update({ source: e.target.value })} />
        </label>
        <label className="form-field">
          <span>Data da tabela</span>
          <input type="date" value={form.sourceDate} onChange={(e) => update({ sourceDate: e.target.value })} />
        </label>
        <label className="form-field span-2">
          <span>Tipo / modalidade da tabela (opcional)</span>
          <input
            value={form.tableType ?? ""}
            onChange={(e) => update({ tableType: e.target.value || undefined })}
            placeholder="Ex.: Tabela Financiada Repasse Imediato, Campanha Virada"
          />
        </label>
        <label className="form-field">
          <span>Validade da tabela</span>
          <input
            type="date"
            value={form.validUntil ?? ""}
            onChange={(e) => update({ validUntil: e.target.value || undefined })}
          />
        </label>
        <label className="form-field">
          <span>Última conferência oficial</span>
          <input
            type="date"
            value={form.lastVerifiedAt ?? ""}
            onChange={(e) => update({ lastVerifiedAt: e.target.value || undefined })}
          />
        </label>
        <label className="form-field span-2">
          <span>Situação da entrega</span>
          <select
            value={form.deliveryStatus ?? ""}
            onChange={(e) =>
              update({ deliveryStatus: (e.target.value || undefined) as DeliveryConfirmationStatus | undefined })
            }
          >
            <option value="">Automático (conforme mês/texto)</option>
            <option value="confirmed">Confirmada no espelho</option>
            <option value="preliminary">Premissa preliminar / a confirmar</option>
            <option value="delivered">Entregue / pronto para morar</option>
          </select>
        </label>
        <details className="form-field span-2 editor-appraisal-details">
          <summary>Avaliação bancária de referência (opcional · MCMV / SBPE)</summary>
          <div className="form-grid editor-appraisal-grid">
            <label className="form-field">
              <span>Avaliação MCMV</span>
              <div className="money-control">
                <span>R$</span>
                <CurrencyInput
                  value={form.appraisalCents?.mcmv ?? null}
                  onChange={(value) => updateAppraisal("mcmv", value)}
                  min="0"
                  placeholder="0,00"
                />
              </div>
            </label>
            <label className="form-field">
              <span>Avaliação MCMV 3</span>
              <div className="money-control">
                <span>R$</span>
                <CurrencyInput
                  value={form.appraisalCents?.mcmv3 ?? null}
                  onChange={(value) => updateAppraisal("mcmv3", value)}
                  min="0"
                  placeholder="0,00"
                />
              </div>
            </label>
            <label className="form-field">
              <span>Avaliação MCMV 4</span>
              <div className="money-control">
                <span>R$</span>
                <CurrencyInput
                  value={form.appraisalCents?.mcmv4 ?? null}
                  onChange={(value) => updateAppraisal("mcmv4", value)}
                  min="0"
                  placeholder="0,00"
                />
              </div>
            </label>
            <label className="form-field">
              <span>Avaliação SBPE</span>
              <div className="money-control">
                <span>R$</span>
                <CurrencyInput
                  value={form.appraisalCents?.sbpe ?? null}
                  onChange={(value) => updateAppraisal("sbpe", value)}
                  min="0"
                  placeholder="0,00"
                />
              </div>
            </label>
          </div>
        </details>
        <label className="form-field span-2">
          <span>Notas internas / pendências</span>
          <textarea rows={3} value={form.internalNote ?? ""} onChange={(e) => update({ internalNote: e.target.value })} />
        </label>
      </div>
      <div className="form-footer">
        <button className="button button-quiet" onClick={onCancel}>
          Cancelar
        </button>
        <div className="form-actions">
          {onDelete && (
            <button className="text-button danger-text" onClick={() => onDelete(unit)}>
              Excluir unidade
            </button>
          )}
          <button
            className="button button-primary"
            disabled={!form.project.trim() || !form.typology.trim()}
            onClick={() => onSave(form)}
          >
            <Check size={15} /> Salvar unidade
          </button>
        </div>
      </div>
    </aside>
  );
}
