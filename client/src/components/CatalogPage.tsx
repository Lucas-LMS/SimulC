import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Building2,
  CalendarDays,
  Check,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  LayoutGrid,
  List,
  MapPin,
  Plus,
  RotateCcw,
  Search,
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
  type ProjectShowcaseGroup,
} from "../lib/catalogGroups";
import { materialsForProject, MATERIAL_CATEGORY_META } from "../lib/materials";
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

type SortKey = "project" | "price-asc" | "price-desc" | "delivery";
type ValidityFilter = "all" | "valid" | "attention" | "expired" | "unverified";
type CatalogViewMode = "projects" | "cards" | "list";

interface Props {
  workspace: WorkspaceData;
  setWorkspace: Dispatch<SetStateAction<WorkspaceData>>;
  onSimulate: (propertyId: string) => void;
  onOpenMaterial?: (item: PrivateMaterialItem) => void;
  onNavigate?: (page: PageKey) => void;
  onNotify?: (toast: AppToast) => void;
}

export default function CatalogPage({
  workspace,
  setWorkspace,
  onSimulate,
  onOpenMaterial,
  onNavigate,
  onNotify,
}: Props) {
  const [search, setSearch] = useState("");
  const [region, setRegion] = useState<CatalogRegion | "">("");
  const [projectFilter, setProjectFilter] = useState("");
  const [yearFilter, setYearFilter] = useState<number | typeof NO_DELIVERY_YEAR | "">("");
  const [typologyFilter, setTypologyFilter] = useState<TypologyClass | "">("");
  const [validityFilter, setValidityFilter] = useState<ValidityFilter>("all");
  const [viewMode, setViewMode] = useState<CatalogViewMode>("projects");
  const [sortBy, setSortBy] = useState<SortKey>("project");
  const [editing, setEditing] = useState<PortfolioUnit | null>(null);
  const [selectedProjectName, setSelectedProjectName] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editing && window.innerWidth <= 920) {
      editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [editing]);

  useEffect(() => {
    if (!selectedProjectName) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedProjectName(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectedProjectName]);

  const hasActiveFilters = Boolean(
    search || region || projectFilter || yearFilter || typologyFilter || validityFilter !== "all" || showInactive,
  );
  const clearFilters = () => {
    setSearch("");
    setRegion("");
    setProjectFilter("");
    setYearFilter("");
    setTypologyFilter("");
    setValidityFilter("all");
    setShowInactive(false);
  };

  const governanceById = useMemo(
    () => new Map(workspace.portfolio.map((unit) => [unit.id, evaluateUnitGovernance(unit)])),
    [workspace.portfolio],
  );
  const governanceSummary = useMemo(() => summarizeCatalogGovernance(workspace.portfolio), [workspace.portfolio]);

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
    showInactive,
    sortBy,
    governanceById,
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
  const compared = compareIds
    .map((id) => workspace.portfolio.find((unit) => unit.id === id))
    .filter((unit): unit is PortfolioUnit => Boolean(unit));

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
      const nextVersion = { ...unit, id: newVersionId, active: true, versionGroupId };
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
        if (item.id === unit.id) return { ...item, active: activating };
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
          <div className="eyebrow">PORTFÓLIO E MATERIAIS DE APOIO</div>
          <h1>Empreendimentos</h1>
          <p>
            Explore por empreendimento, consulte tipologias e abra suas Tabelas, Masterplans e Books privados direto na
            ficha.
          </p>
        </div>
        <div className="catalog-heading-actions">
          {onNavigate && (
            <button type="button" className="button button-quiet" onClick={() => onNavigate("biblioteca")}>
              <FolderOpen size={15} /> Biblioteca ({workspace.materials?.length ?? 0})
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
          <strong>Base referencial (nov/2026) — confirme no espelho oficial antes de apresentar.</strong>
          <div className="catalog-health-pills">
            <span className="governance-pill tone-neutral">{projectGroups.length} empreendimentos</span>
            <span className="governance-pill tone-neutral">{governanceSummary.activeCount} unidades ativas</span>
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
              <option value="">Entrega: todos os anos</option>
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
            {CATALOG_REGIONS.map((value) => (
              <button
                key={value}
                type="button"
                className={`catalog-filter-chip ${region === value ? "active" : ""}`}
                onClick={() => setRegion(region === value ? "" : value)}
              >
                {value}
              </button>
            ))}
          </div>

          <div className="catalog-chip-row" role="group" aria-label="Filtrar por tipologia">
            <button
              type="button"
              className={`catalog-filter-chip subtle ${typologyFilter === "" ? "active" : ""}`}
              onClick={() => setTypologyFilter("")}
            >
              Todas as plantas
            </button>
            {typologyOptions.map((value) => (
              <button
                key={value}
                type="button"
                className={`catalog-filter-chip subtle ${typologyFilter === value ? "active" : ""}`}
                onClick={() => setTypologyFilter(typologyFilter === value ? "" : value)}
              >
                {value}
              </button>
            ))}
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
            viewMode === "projects" ? (
              <div className="project-showcase-grid">
                {projectGroups.map((group) => {
                  const projectMaterials = onOpenMaterial ? materialsForProject(workspace.materials, group.project) : [];
                  const tabelaMat = projectMaterials.find((m) => m.category === "tabelas");
                  const masterplanMat = projectMaterials.find((m) => m.category === "masterplans");
                  const bookMat = projectMaterials.find((m) => m.category === "books");
                  const leadUnit = group.units.find((u) => u.active !== false) ?? group.units[0];

                  return (
                    <article
                      key={group.project}
                      className={`project-showcase-card panel ${group.hasInactiveOnly ? "inactive" : ""}`}
                    >
                      <div className={`project-card-banner ${regionToneClass(group.region)}`}>
                        <div className="project-banner-top">
                          <span className="project-region-pill">{group.region}</span>
                          <span className={`project-delivery-pill ${group.isDelivered ? "delivered" : ""}`}>
                            <CalendarDays size={11} />
                            {group.deliveryShort}
                            {group.monthsUntilDelivery !== null && !group.isDelivered
                              ? ` · ~${group.monthsUntilDelivery}m`
                              : ""}
                          </span>
                        </div>
                        <div className="project-banner-title">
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
                          </div>
                          <div className="project-price-right">
                            {group.minPriceCents !== null && (
                              <span>Ato mín. {formatBRL(minimumActForPrice(group.minPriceCents))}</span>
                            )}
                            <small>
                              {group.units.length} {group.units.length === 1 ? "opção" : "opções"}
                            </small>
                          </div>
                        </div>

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
                          {group.units.slice(0, 3).map((u) => {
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
                              onClick={() => setSelectedProjectName(group.project)}
                            >
                              + {group.units.length - 3} outra(s) opção(ões) neste empreendimento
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
            ) : viewMode === "list" ? (
              <div className="panel catalog-table-panel">
                <div className="compare-table-wrap">
                  <table className="compare-table catalog-list-table">
                    <thead>
                      <tr>
                        <th>Empreendimento / tipologia</th>
                        <th>Região · bairro</th>
                        <th>Entrega</th>
                        <th>Preço de referência</th>
                        <th>Status</th>
                        <th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catalog.map((unit) => {
                        const gov = governanceById.get(unit.id) ?? evaluateUnitGovernance(unit);
                        const neighborhood = cleanNeighborhood(unit.neighborhood);
                        const sub = formatUnitCompactSubtitle(unit);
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
                              {gov.appraisalEntries.length > 0 && <small>{formatAppraisalSummary(gov)}</small>}
                            </td>
                            <td>
                              <div className="catalog-table-badges">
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
                const unitMaterials = onOpenMaterial ? materialsForProject(workspace.materials, unit.project) : [];
                const neighborhood = cleanNeighborhood(unit.neighborhood);
                const sub = formatUnitCompactSubtitle(unit);
                return (
                  <article className={`catalog-card panel ${unit.active === false ? "inactive" : ""}`} key={unit.id}>
                    <div className="catalog-card-main">
                      <div className="catalog-project-line">
                        <span className="catalog-region-dot" />
                        <span>{classifyRegion(unit)}</span>
                        {neighborhood && <span>· {neighborhood}</span>}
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

      {selectedProjectGroup && (
        <div
          className="project-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="project-drawer-title"
          onClick={() => setSelectedProjectName(null)}
        >
          <div className="project-drawer-sheet" onClick={(event) => event.stopPropagation()}>
            <header className="project-drawer-head">
              <div>
                <span className="eyebrow">
                  {selectedProjectGroup.region}
                  {selectedProjectGroup.neighborhood ? ` · ${selectedProjectGroup.neighborhood}` : ""}
                </span>
                <h2 id="project-drawer-title">{selectedProjectGroup.project}</h2>
                <p>
                  {selectedProjectGroup.units.length} variante(s) no catálogo
                  {selectedProjectGroup.areaSummary ? ` · ${selectedProjectGroup.areaSummary}` : ""}
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Fechar ficha do empreendimento"
                onClick={() => setSelectedProjectName(null)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="project-drawer-highlight">
              <div>
                <small>A PARTIR DE</small>
                <strong>
                  {selectedProjectGroup.minPriceCents !== null ? formatBRL(selectedProjectGroup.minPriceCents) : "A informar"}
                </strong>
                <span>
                  {selectedProjectGroup.minPriceCents !== null
                    ? `Ato mín. 2,5%: ${formatBRL(minimumActForPrice(selectedProjectGroup.minPriceCents))}`
                    : "Confirmar tabela"}
                </span>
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

            {(() => {
              const mats = materialsForProject(workspace.materials, selectedProjectGroup.project);
              return (
                <section className="project-drawer-section">
                  <div className="project-drawer-section-head">
                    <h3>Materiais privados (Tabela · Masterplan · Book)</h3>
                    {onNavigate && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          setSelectedProjectName(null);
                          onNavigate("biblioteca");
                        }}
                      >
                        Gerenciar na Biblioteca <ArrowRight size={13} />
                      </button>
                    )}
                  </div>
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
                </section>
              );
            })()}

            <section className="project-drawer-section">
              <div className="project-drawer-section-head">
                <h3>Tipologias e unidades ({selectedProjectGroup.units.length})</h3>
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
              <div className="project-drawer-units">
                {selectedProjectGroup.units.map((u) => {
                  const sub = formatUnitCompactSubtitle(u);
                  const gov = governanceById.get(u.id) ?? evaluateUnitGovernance(u);
                  return (
                    <div key={u.id} className="project-drawer-unit-row">
                      <div className="project-drawer-unit-info">
                        <strong>{u.typology}</strong>
                        <span>
                          {sub || "Detalhes no cadastro"} · {deliveryLabel(u)}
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
          </div>
        </div>
      )}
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
