import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarDays,
  ChevronDown,
  Copy,
  MapPin,
  RotateCcw,
  Ruler,
  Search,
  Sparkles,
  Star,
  Tag,
  WalletCards,
} from "lucide-react";
import type { SimulationRecord, WorkspaceData } from "../lib/models";
import type { PageKey } from "../pages/Home";
import { formatBRL, formatNumber } from "../lib/money";
import { minimumActForPrice } from "../lib/calculator";
import { recommendUnitsForLead } from "../lib/leads";
import { clientPriceProfileToSimulation, projectClientPriceProfile } from "../lib/clientPriceProfile";
import { evaluateUnitGovernance } from "../lib/catalogGovernance";
import { CATALOG_REGIONS, classifyRegion, type CatalogRegion } from "../lib/catalogFilters";
import { unitPricePerM2Cents } from "../lib/catalogGroups";
import { makeNewSimulation } from "../lib/simulations";
import "../styles/modules.css";

interface Props {
  workspace: WorkspaceData;
  activeClientId?: string;
  onLoadSimulation: (simulation: SimulationRecord) => void;
  onNavigate?: (page: PageKey) => void;
}

type PriceBand = "all" | "up-to-280" | "280-420" | "above-420";
const FAVORITES_KEY = "cury-fluxo-favorites-v1";

const loadFavorites = (): Record<string, string[]> => {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
};

const unitPrice = (unit: WorkspaceData["portfolio"][number]) => unit.priceCents ?? unit.priceLowCents ?? null;

const matchesPriceBand = (priceCents: number | null, band: PriceBand): boolean => {
  if (band === "all") return true;
  if (priceCents === null) return false;
  if (band === "up-to-280") return priceCents <= 28000000;
  if (band === "280-420") return priceCents > 28000000 && priceCents <= 42000000;
  return priceCents > 42000000;
};

interface GroupAngleWinners {
  bestMatchId: string | null;
  lowestPriceId: string | null;
  lowestActId: string | null;
  earliestDeliveryId: string | null;
  bestPricePerM2Id: string | null;
}

interface RecommendationAngleTag {
  key: string;
  label: string;
  toneClass: string;
  tooltip: string;
  caption: string;
  Icon: typeof Sparkles;
}

export default function RecommendationsPage({ workspace, activeClientId, onLoadSimulation, onNavigate }: Props) {
  const [expandedClients, setExpandedClients] = useState<Record<string, boolean>>({});
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [clientFilter, setClientFilter] = useState(activeClientId ?? "");

  useEffect(() => {
    if (activeClientId) {
      setClientFilter(activeClientId);
    }
  }, [activeClientId]);
  const [regionFilter, setRegionFilter] = useState<CatalogRegion | "">("");
  const [priceBand, setPriceBand] = useState<PriceBand>("all");
  const [onlyCompatible, setOnlyCompatible] = useState(false);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [hideExpired, setHideExpired] = useState(false);
  const [favoritesByClient, setFavoritesByClient] = useState<Record<string, string[]>>(loadFavorites);
  const [copyFeedback, setCopyFeedback] = useState<{ text: string; warn?: boolean } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoritesByClient));
    } catch {
      // ignora quota/modo privado
    }
  }, [favoritesByClient]);

  const toggleFavorite = (clientId: string, unitId: string) => {
    setFavoritesByClient((current) => {
      const list = current[clientId] ?? [];
      const next = list.includes(unitId) ? list.filter((id) => id !== unitId) : [...list, unitId];
      return { ...current, [clientId]: next };
    });
  };

  const groups = useMemo(() => {
    const activeResidentialUnits = workspace.portfolio.filter(
      (unit) => unit.active !== false && !/\bvaga\s+avulsa\b/i.test(unit.typology),
    );
    return workspace.clients
      .map((client) => {
        const prefOptions = recommendUnitsForLead(client, activeResidentialUnits);
        const prefById = new Map(prefOptions.map((item) => [item.unit.id, item]));
        const hasPreferences = Boolean(
          client.preferences &&
            (client.preferences.desiredAreas.trim() ||
              client.preferences.bedrooms !== null ||
              client.preferences.parking !== null ||
              client.preferences.deliveryYear !== null),
        );
        const hasFinance = Boolean(
          (client.incomeFamilyCents ?? 0) > 0 ||
            (client.incomeIndividualCents ?? 0) > 0 ||
            (client.availableActCents ?? 0) > 0 ||
            (client.fgtsBalanceCents ?? 0) > 0 ||
            (client.priceProfile &&
              (client.priceProfile.priceReferenceCents ||
                client.priceProfile.financingAmountCents ||
                client.priceProfile.gpmReportedFinancingAmountCents ||
                client.priceProfile.firstPriceInstallmentCents)),
        );
        if (!hasPreferences && !hasFinance) return null;
        const options = activeResidentialUnits
          .map((unit) => {
            const preference = prefById.get(unit.id);
            const price = unitPrice(unit);
            const projection = projectClientPriceProfile(client.priceProfile, price);
            let financeScore = 50;
            let financeLabel = client.priceProfile
              ? "PRICE salva; projeção pendente"
              : "Sem dados PRICE/GPM no perfil";
            const estimatedAct =
              price !== null && projection.financingAmountCents !== null
                ? Math.max(0, price - projection.financingAmountCents)
                : null;
            const monthlyLimit =
              client.monthlyCapacityCents ??
              (client.incomeFamilyCents ? Math.round(client.incomeFamilyCents * 0.3) : null);
            const monthly = projection.firstPriceInstallmentCents;
            if (monthly !== null && monthlyLimit !== null && monthlyLimit > 0) {
              const ratio = monthly / monthlyLimit;
              financeScore = Math.max(0, Math.min(100, Math.round(100 - Math.max(0, ratio - 0.65) * 160)));
              financeLabel =
                ratio <= 1
                  ? `1ª PRICE estimada ${formatBRL(monthly)} · dentro da capacidade informada`
                  : `1ª PRICE estimada ${formatBRL(monthly)} · acima da capacidade informada`;
            } else if (projection.financingAmountCents !== null) {
              financeScore = 65;
              financeLabel = `Financiamento estimado ${formatBRL(projection.financingAmountCents)} · ${estimatedAct !== null ? `saldo inicial est. ${formatBRL(estimatedAct)}` : "ato não estimado"}`;
            } else if (price !== null && client.availableActCents !== null) {
              financeScore =
                price <= client.availableActCents
                  ? 85
                  : Math.max(10, Math.round((85 * client.availableActCents) / price));
              financeLabel = `Preço ${formatBRL(price)} · ato informado ${formatBRL(client.availableActCents)}`;
            }
            const preferenceScore = preference?.score ?? (hasPreferences ? 20 : 50);
            const score = Math.round(hasPreferences ? preferenceScore * 0.58 + financeScore * 0.42 : financeScore);
            const governance = evaluateUnitGovernance(unit);
            const pricePerM2Cents = unitPricePerM2Cents(unit);
            return {
              unit,
              price,
              pricePerM2Cents,
              score,
              preferenceScore,
              financeScore,
              financeLabel,
              preference,
              projection,
              estimatedAct,
              governance,
            };
          })
          .sort((a, b) => b.score - a.score || b.financeScore - a.financeScore || (a.price ?? Infinity) - (b.price ?? Infinity));
        return { client, options, hasPreferences, hasFinance };
      })
      .filter((group): group is NonNullable<typeof group> => group !== null && group.options.length > 0);
  }, [workspace.clients, workspace.portfolio]);

  const expiredUnitsCount = useMemo(() => {
    const expiredIds = new Set<string>();
    for (const group of groups) {
      for (const option of group.options) {
        if (option.governance.validity === "expired") expiredIds.add(option.unit.id);
      }
    }
    return expiredIds.size;
  }, [groups]);

  const hasFilters = Boolean(
    query.trim() ||
      clientFilter ||
      regionFilter ||
      priceBand !== "all" ||
      onlyCompatible ||
      onlyFavorites ||
      hideExpired,
  );
  const clearFilters = () => {
    setQuery("");
    setClientFilter("");
    setRegionFilter("");
    setPriceBand("all");
    setOnlyCompatible(false);
    setOnlyFavorites(false);
    setHideExpired(false);
  };

  const filteredGroups = useMemo(() => {
    const term = query.trim().toLocaleLowerCase("pt-BR");

    const computeGroupWinners = (
      options: (typeof groups)[number]["options"],
    ): GroupAngleWinners => {
      const nonExpired = options.filter((o) => o.governance.validity !== "expired");
      const pool = nonExpired.length > 0 ? nonExpired : options;

      const getDeliveryOrderValue = (option: (typeof options)[number]): number | null => {
        if (option.governance.isDelivered) return 0;
        const { unit } = option;
        if (unit.deliveryYear) return unit.deliveryYear * 12 + (unit.deliveryMonth ?? 12);
        const textYear = unit.deliveryText.match(/\b(20\d{2})\b/)?.[1];
        return textYear ? Number(textYear) * 12 + 12 : null;
      };

      const maxBy = (
        pick: (o: (typeof options)[number]) => number | null | undefined,
        minCount = 1,
      ): string | null => {
        let validCount = 0;
        let bestVal = -Infinity;
        let bestId: string | null = null;
        for (const item of pool) {
          const v = pick(item);
          if (v !== null && v !== undefined && Number.isFinite(v)) {
            validCount += 1;
            if (bestId === null || v > bestVal) {
              bestVal = v;
              bestId = item.unit.id;
            }
          }
        }
        return validCount >= minCount ? bestId : null;
      };

      const minBy = (
        pick: (o: (typeof options)[number]) => number | null | undefined,
        minCount = 2,
      ): string | null => {
        let validCount = 0;
        let bestVal = Infinity;
        let bestId: string | null = null;
        for (const item of pool) {
          const v = pick(item);
          if (v !== null && v !== undefined && Number.isFinite(v)) {
            validCount += 1;
            if (bestId === null || v < bestVal) {
              bestVal = v;
              bestId = item.unit.id;
            }
          }
        }
        return validCount >= minCount ? bestId : null;
      };

      return {
        bestMatchId: maxBy((o) => o.score, 1),
        lowestPriceId: minBy((o) => (o.price !== null && o.price > 0 ? o.price : null), 2),
        lowestActId: minBy((o) => (o.price !== null && o.price > 0 ? minimumActForPrice(o.price) : null), 2),
        earliestDeliveryId: minBy((o) => getDeliveryOrderValue(o), 2),
        bestPricePerM2Id: minBy(
          (o) => (o.pricePerM2Cents !== null && o.pricePerM2Cents > 0 ? o.pricePerM2Cents : null),
          2,
        ),
      };
    };

    return groups
      .filter((group) => !clientFilter || group.client.id === clientFilter)
      .map((group) => {
        const favSet = new Set(favoritesByClient[group.client.id] ?? []);
        const clientMatchesTerm = Boolean(term && group.client.name.toLocaleLowerCase("pt-BR").includes(term));
        const matchingOptions = group.options.filter((item) => {
          if (regionFilter && classifyRegion(item.unit) !== regionFilter) return false;
          if (!matchesPriceBand(item.price, priceBand)) return false;
          if (onlyCompatible && item.financeScore < 70) return false;
          if (onlyFavorites && !favSet.has(item.unit.id)) return false;
          if (hideExpired && item.governance.validity === "expired") return false;
          if (!term || clientMatchesTerm) return true;
          return `${item.unit.project} ${item.unit.neighborhood} ${item.unit.region} ${item.unit.typology}`
            .toLocaleLowerCase("pt-BR")
            .includes(term);
        });
        if (!matchingOptions.length) return null;
        return {
          ...group,
          options: matchingOptions,
          winners: computeGroupWinners(matchingOptions),
        };
      })
      .filter((group): group is NonNullable<typeof group> => group !== null);
  }, [groups, query, clientFilter, regionFilter, priceBand, onlyCompatible, onlyFavorites, hideExpired, favoritesByClient]);

  const count = filteredGroups.reduce((sum, group) => sum + group.options.length, 0);

  const openOption = (
    client: WorkspaceData["clients"][number],
    item: (typeof groups)[number]["options"][number],
  ) => {
    const simulation: SimulationRecord = {
      ...makeNewSimulation(client.id, item.unit.id),
      ...clientPriceProfileToSimulation(client.priceProfile, item.price),
      origin: "lead_recommendation",
      recommendation: {
        score: item.score,
        reasons: item.preference?.reasons ?? [],
        mismatches: item.preference?.mismatches ?? [],
      },
      internalNotes: `Sugestão ordenada por preferências e dados financeiros informados. ${item.projection.message}`,
    };
    onLoadSimulation(simulation);
  };

  const copyShortlistWhatsApp = async (
    client: WorkspaceData["clients"][number],
    items: (typeof groups)[number]["options"],
  ) => {
    const expiredSelected = items.filter((item) => item.governance.validity === "expired").length;
    const greeting = client.name ? `Olá, ${client.name.split(" ")[0]}!` : "Olá!";
    const lines = [
      `${greeting} Separei ${items.length} opção(ões) alinhadas ao que conversamos:`,
      "",
      ...items.map((item, idx) => {
        const delivery =
          item.unit.deliveryMonth && item.unit.deliveryYear
            ? `${String(item.unit.deliveryMonth).padStart(2, "0")}/${item.unit.deliveryYear}`
            : item.unit.deliveryText || "A confirmar";
        return `${idx + 1}. *${item.unit.project}* — ${item.unit.typology} (${item.unit.neighborhood || classifyRegion(item.unit)})\n   • Ref.: ${formatBRL(item.price)}${item.price !== null ? ` · Ato mín. est. 2,5%: ${formatBRL(minimumActForPrice(item.price))}` : ""}\n   • Entrega: ${delivery}`;
      }),
      "",
      "Qual dessas você quer ver o fluxo completo de parcelas?",
      "",
      "_(Referência ilustrativa sujeita à confirmação de disponibilidade, tabela vigente e análise bancária.)_",
    ];
    if (workspace.brokerProfile?.name) {
      lines.push("", workspace.brokerProfile.name);
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      if (expiredSelected > 0) {
        setCopyFeedback({
          text: `Seleção de ${items.length} opção(ões) copiada! Atenção: ${expiredSelected} opção(ões) está(ão) com tabela vencida — confirme o espelho vigente antes de enviar.`,
          warn: true,
        });
        window.setTimeout(() => setCopyFeedback(null), 6000);
      } else {
        setCopyFeedback({
          text: `Seleção de ${items.length} opção(ões) para ${client.name} copiada!`,
        });
        window.setTimeout(() => setCopyFeedback(null), 3500);
      }
    } catch {
      setCopyFeedback({ text: "Não foi possível copiar automaticamente.", warn: true });
    }
  };

  return (
    <div className="page-stack recommendations-page">
      <section className="recommendations-hero">
        <div className="recommendations-hero-copy">
          <span className="eyebrow">
            <Sparkles size={13} /> CURADORIA A PARTIR DO PERFIL
          </span>
          <h1>
            Opções para <em>retomar a conversa.</em>
          </h1>
          <p>
            Catálogo ordenado pela combinação estimada entre preferências e PRICE/GPM informado. Favorite opções para
            montar uma seleção rápida para enviar no WhatsApp.
          </p>
        </div>
        <div className="recommendations-hero-stat">
          <span>
            <WalletCards size={17} /> OPÇÕES AVALIADAS
          </span>
          <strong>{count}</strong>
          <small>{filteredGroups.length} cliente(s) com dados para cruzar</small>
        </div>
      </section>

      {groups.length > 0 && (
        <section className="panel recommendations-toolbar" aria-label="Filtros de recomendações">
          <div className="recommendations-toolbar-top">
            <div className="search-field">
              <Search size={15} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filtrar por cliente, empreendimento, bairro ou tipologia…"
                aria-label="Filtrar recomendações"
              />
            </div>
            <select
              className="catalog-select-box"
              aria-label="Filtrar por cliente"
              value={clientFilter}
              onChange={(event) => setClientFilter(event.target.value)}
            >
              <option value="">Todos os clientes ({groups.length})</option>
              {groups.map((g) => (
                <option key={g.client.id} value={g.client.id}>
                  {g.client.name}
                </option>
              ))}
            </select>
            {hasFilters && (
              <button type="button" className="text-button" onClick={clearFilters}>
                <RotateCcw size={13} /> Limpar
              </button>
            )}
          </div>
          <div className="catalog-chip-row" role="group" aria-label="Filtros rápidos de recomendações">
            <button
              type="button"
              className={`catalog-filter-chip ${regionFilter === "" ? "active" : ""}`}
              onClick={() => setRegionFilter("")}
            >
              Todas as regiões
            </button>
            {CATALOG_REGIONS.map((reg) => (
              <button
                key={reg}
                type="button"
                className={`catalog-filter-chip ${regionFilter === reg ? "active" : ""}`}
                onClick={() => setRegionFilter(regionFilter === reg ? "" : reg)}
              >
                {reg}
              </button>
            ))}
            <span className="chip-divider" aria-hidden="true" />
            {(
              [
                ["all", "Qualquer preço"],
                ["up-to-280", "Até R$ 280k"],
                ["280-420", "R$ 280k–420k"],
                ["above-420", "Acima R$ 420k"],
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
            <button
              type="button"
              className={`catalog-filter-chip accent ${onlyCompatible ? "active" : ""}`}
              onClick={() => setOnlyCompatible((v) => !v)}
            >
              Só compatível (≥70% est.)
            </button>
            <button
              type="button"
              className={`catalog-filter-chip accent ${onlyFavorites ? "active" : ""}`}
              onClick={() => setOnlyFavorites((v) => !v)}
            >
              <Star size={12} /> Só favoritas
            </button>
            <button
              type="button"
              className={`catalog-filter-chip accent ${hideExpired ? "active" : ""}`}
              onClick={() => setHideExpired((v) => !v)}
              title="Ocultar unidades com validade de tabela expirada para evitar envio de preços desatualizados"
            >
              <AlertTriangle size={12} /> Ocultar tabelas vencidas
              {expiredUnitsCount > 0 ? ` (${expiredUnitsCount})` : ""}
            </button>
          </div>
        </section>
      )}

      {copyFeedback && (
        <div className={`import-message ${copyFeedback.warn ? "error" : "success"}`}>
          {copyFeedback.warn ? <AlertTriangle size={14} /> : <Sparkles size={14} />} {copyFeedback.text}
        </div>
      )}

      {!filteredGroups.length ? (
        <section className="panel recommendations-empty">
          <span className="recommendation-empty-icon">
            <Sparkles size={20} />
          </span>
          <strong>
            {groups.length ? "Nenhuma opção corresponde aos filtros." : "Cadastre preferências ou dados financeiros no perfil."}
          </strong>
          <p>
            {groups.length
              ? "Tente limpar os filtros ou ajustar a faixa de preço."
              : "As opções do catálogo serão ordenadas automaticamente assim que houver preferências ou PRICE/GPM cadastrados."}
          </p>
          <div className="empty-state-cta">
            {groups.length ? (
              <button type="button" className="button button-quiet button-small" onClick={clearFilters}>
                <RotateCcw size={14} /> Limpar filtros
              </button>
            ) : (
              onNavigate && (
                <button type="button" className="button button-primary button-small" onClick={() => onNavigate("clientes")}>
                  Ir para Clientes <ArrowRight size={14} />
                </button>
              )
            )}
          </div>
        </section>
      ) : (
        <div className="recommendation-groups">
          {filteredGroups.map(({ client, options, winners, hasPreferences, hasFinance }) => {
            const isCollapsed = Boolean(collapsedClients[client.id]);
            const favIds = favoritesByClient[client.id] ?? [];
            const favItems = options.filter((o) => favIds.includes(o.unit.id));
            const expiredInGroupCount = options.filter((o) => o.governance.validity === "expired").length;
            return (
              <section className="recommendation-group" key={client.id}>
                <header className="recommendation-group-head">
                  <div className="recommendation-client-mark">
                    {client.name.slice(0, 1).toLocaleUpperCase("pt-BR")}
                  </div>
                  <div className="recommendation-client-copy">
                    <span className="eyebrow">CLIENTE</span>
                    <h2>{client.name}</h2>
                    <p>
                      {client.incomeFamilyCents
                        ? `Renda familiar ${formatBRL(client.incomeFamilyCents)}/mês`
                        : "Renda ainda não informada"}
                      {client.oldestBuyerAge ? ` · ${client.oldestBuyerAge} anos` : ""}
                    </p>
                  </div>
                  <div className="recommendation-group-right">
                    {expiredInGroupCount > 0 && (
                      <span
                        className="governance-pill tone-danger"
                        title="Unidades com tabela vencida exigem conferência do espelho vigente antes do envio."
                      >
                        <AlertTriangle size={11} /> {expiredInGroupCount} com tabela vencida
                      </span>
                    )}
                    {favItems.length > 0 && (
                      <button
                        type="button"
                        className="button button-light-green button-small"
                        onClick={() => void copyShortlistWhatsApp(client, favItems)}
                      >
                        <Copy size={13} /> Copiar {favItems.length} favorita(s) p/ WhatsApp
                      </button>
                    )}
                    <button
                      type="button"
                      className="recommendation-group-count recommendation-collapse-btn"
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsedClients((current) => ({ ...current, [client.id]: !current[client.id] }))
                      }
                    >
                      <span>{options.length} opções avaliadas</span>
                      <ChevronDown size={15} className={isCollapsed ? "" : "rotate"} />
                    </button>
                  </div>
                </header>
                {!isCollapsed && (
                  <>
                    <div className="recommendation-options">
                      {(expandedClients[client.id] ? options : options.slice(0, 12)).map((item, index) => {
                        const {
                          unit,
                          price,
                          pricePerM2Cents,
                          score,
                          preferenceScore,
                          financeScore,
                          preference,
                          projection,
                          financeLabel,
                          governance,
                        } = item;
                        const isFav = favIds.includes(unit.id);
                        const isExpired = governance.validity === "expired";
                        const delivery =
                          unit.deliveryMonth && unit.deliveryYear
                            ? `${String(unit.deliveryMonth).padStart(2, "0")}/${unit.deliveryYear}`
                            : unit.deliveryYear
                              ? `${unit.deliveryYear} · mês a confirmar`
                              : governance.isDelivered
                                ? "Pronto para morar"
                                : "A confirmar";

                        const angleTags: RecommendationAngleTag[] = [];
                        if (winners.bestMatchId === unit.id) {
                          angleTags.push({
                            key: "best-match",
                            label: "Melhor correspondência",
                            toneClass: "tone-ok",
                            tooltip:
                              "Maior índice estimado combinado (preferências + capacidade informada). Estimativa indicativa, não garante aprovação.",
                            caption: `Índice ${formatNumber(score, 0)}% est.`,
                            Icon: Sparkles,
                          });
                        }
                        if (winners.lowestPriceId === unit.id && price !== null) {
                          angleTags.push({
                            key: "lowest-price",
                            label: "Menor preço",
                            toneClass: "tone-promo",
                            tooltip:
                              "Menor preço referencial de tabela entre as opções elegíveis deste recorte (estimativa sujeita à disponibilidade).",
                            caption: `Ref. ${formatBRL(price)}`,
                            Icon: Tag,
                          });
                        }
                        if (winners.lowestActId === unit.id && price !== null) {
                          angleTags.push({
                            key: "lowest-act",
                            label: "Menor entrada / ato est.",
                            toneClass: "tone-ok",
                            tooltip:
                              "Menor ato mínimo estimado (2,5% do preço referencial) no recorte. Condição final depende da mesa e aprovação bancária.",
                            caption: `Ato mín. est. ${formatBRL(minimumActForPrice(price))}`,
                            Icon: WalletCards,
                          });
                        }
                        if (winners.earliestDeliveryId === unit.id) {
                          angleTags.push({
                            key: "earliest-delivery",
                            label: "Entrega mais próxima",
                            toneClass: "tone-neutral",
                            tooltip:
                              "Prazo de entrega mais próximo ou unidade pronta entre as opções elegíveis (confirmar cronograma no espelho).",
                            caption: governance.isDelivered ? "Pronto para morar" : `Entrega ${delivery}`,
                            Icon: CalendarDays,
                          });
                        }
                        if (winners.bestPricePerM2Id === unit.id && pricePerM2Cents !== null) {
                          angleTags.push({
                            key: "best-m2",
                            label: "Melhor R$/m² est.",
                            toneClass: "tone-promo",
                            tooltip:
                              "Menor valor referencial estimado por m² entre as unidades com metragem informada neste recorte.",
                            caption: `${formatBRL(pricePerM2Cents)}/m² est.`,
                            Icon: Ruler,
                          });
                        }

                        return (
                          <article
                            className={`recommendation-option ${isFav ? "is-favorite" : ""} ${index < 3 ? "is-top-pick" : ""}`}
                            key={unit.id}
                          >
                            <div className="recommendation-option-top">
                              <span className="recommendation-rank">{String(index + 1).padStart(2, "0")}</span>
                              <span className="recommendation-score">
                                {index === 0 ? "1ª Escolha · " : index === 1 ? "2ª Escolha · " : index === 2 ? "3ª Escolha · " : ""}
                                Índice est. {formatNumber(score, 0)}%
                              </span>
                              <span
                                className={`recommendation-fit ${financeScore >= 70 ? "good" : financeScore < 40 ? "review" : "neutral"}`}
                              >
                                {financeScore >= 70
                                  ? "Estimativa compatível"
                                  : financeScore < 40
                                    ? "Revisar capacidade"
                                    : "A confirmar"}
                              </span>
                              <button
                                type="button"
                                className={`rec-fav-btn ${isFav ? "active" : ""}`}
                                aria-pressed={isFav}
                                aria-label={isFav ? `Remover ${unit.project} das favoritas` : `Favoritar ${unit.project}`}
                                title={isFav ? "Remover da seleção" : "Favoritar para seleção WhatsApp"}
                                onClick={() => toggleFavorite(client.id, unit.id)}
                              >
                                <Star size={14} fill={isFav ? "currentColor" : "none"} />
                              </button>
                            </div>

                            {angleTags.length > 0 && (
                              <div className="recommendation-reasons">
                                <strong>Destaques (estimativa no recorte)</strong>
                                <div className="recommendation-criteria-chips">
                                  {angleTags.map((tag) => {
                                    const TagIcon = tag.Icon;
                                    return (
                                      <span
                                        key={tag.key}
                                        className={`governance-pill ${tag.toneClass}`}
                                        title={tag.tooltip}
                                      >
                                        <TagIcon size={11} /> {tag.label}
                                      </span>
                                    );
                                  })}
                                </div>
                                <small style={{ display: "block", marginTop: 4, color: "var(--sc-text-muted)", fontSize: 11 }}>
                                  {angleTags.map((t) => t.caption).join(" · ")} · Valores e índice estimativos.
                                </small>
                              </div>
                            )}

                            <div className="recommendation-subscores">
                              <div className="recommendation-subscore">
                                <div className="recommendation-subscore-head">
                                  <span>Aderência de preferências (est.)</span>
                                  <strong>{hasPreferences ? `${formatNumber(preferenceScore, 0)}%` : "Sem filtros"}</strong>
                                </div>
                                <div className="recommendation-score-track" aria-label={`Preferências ${preferenceScore}%`}>
                                  <span style={{ width: `${hasPreferences ? preferenceScore : 50}%` }} />
                                </div>
                              </div>
                              <div className="recommendation-subscore">
                                <div className="recommendation-subscore-head">
                                  <span>Estimativa financeira (não é aprovação)</span>
                                  <strong>{formatNumber(financeScore, 0)}%</strong>
                                </div>
                                <div className="recommendation-score-track finance-track" aria-label={`Estimativa financeira ${financeScore}%`}>
                                  <span style={{ width: `${financeScore}%` }} />
                                </div>
                              </div>
                            </div>
                            <div className="recommendation-property-heading">
                              <span className="recommendation-property-icon">
                                <Building2 size={17} />
                              </span>
                              <div>
                                <span className="eyebrow">{classifyRegion(unit)}</span>
                                <h3>{unit.project}</h3>
                              </div>
                            </div>
                            <p className="recommendation-typology">
                              {unit.typology}
                              {unit.bedrooms ? ` · ${unit.bedrooms} quartos` : ""}
                              {unit.parking === true ? " · com vaga" : ""}
                            </p>
                            <div className="recommendation-facts">
                              <span>
                                <MapPin size={14} />
                                {unit.neighborhood && !/^n[aã]o\s+informado$/i.test(unit.neighborhood)
                                  ? unit.neighborhood
                                  : classifyRegion(unit)}
                              </span>
                              <span>
                                <CalendarDays size={14} />
                                {delivery}
                                {governance.monthsUntilDelivery !== null && !governance.isDelivered
                                  ? ` (~${governance.monthsUntilDelivery}m)`
                                  : ""}
                              </span>
                              {governance.needsAttention && (
                                <span className={`governance-pill tone-${isExpired ? "danger" : "warning"}`}>
                                  {isExpired && <AlertTriangle size={11} />}
                                  {isExpired
                                    ? `Tabela vencida · ${governance.validityLabel}`
                                    : governance.validity === "expiring"
                                      ? governance.validityLabel
                                      : "Entrega a confirmar"}
                                </span>
                              )}
                            </div>

                            {isExpired && (
                              <div className="reference-alert reference-alert-danger" role="alert">
                                <AlertTriangle size={15} />
                                <div>
                                  <strong>Tabela vencida — confirmar preço vigente</strong>
                                  <p>
                                    {governance.validityLabel}. Não envie este valor ao cliente antes de validar a tabela
                                    atualizada no espelho oficial.
                                  </p>
                                </div>
                              </div>
                            )}

                            <div className="recommendation-price">
                              <div>
                                <small>PREÇO REFERENCIAL</small>
                                <strong>{formatBRL(price)}</strong>
                                {price !== null && (
                                  <span className="rec-price-sub">
                                    Ato mín. est. {formatBRL(minimumActForPrice(price))}
                                    {pricePerM2Cents !== null ? ` · ${formatBRL(pricePerM2Cents)}/m² est.` : ""}
                                  </span>
                                )}
                              </div>
                              <span>
                                {unit.source ?? "Fonte pendente"}
                                <br />
                                {unit.sourceDate ?? "data não informada"}
                              </span>
                            </div>
                            <div className="recommendation-finance">
                              <strong>{financeLabel}</strong>
                              <small>
                                {projection.canProjectAmounts
                                  ? projection.message
                                  : "Estimativa baseada nos dados informados no perfil — não representa aprovação bancária."}
                              </small>
                            </div>
                            <div className="recommendation-reasons">
                              <strong>Por que está nesta posição</strong>
                              <div className="recommendation-criteria-chips">
                                {preference?.reasons.length ? (
                                  preference.reasons.map((reason, rIdx) => (
                                    <span key={`pos-${rIdx}`} className="criteria-chip positive">
                                      + {reason}
                                    </span>
                                  ))
                                ) : (
                                  <span className="criteria-chip neutral">
                                    {hasPreferences
                                      ? "Correspondência parcial; confira região e planta."
                                      : "Ordenada pela estimativa financeira."}
                                  </span>
                                )}
                                {preference?.mismatches.map((mismatch, mIdx) => (
                                  <span key={`neg-${mIdx}`} className="criteria-chip negative">
                                    − {mismatch}
                                  </span>
                                ))}
                              </div>
                            </div>
                            <div className="recommendation-option-footer">
                              <small>
                                {hasFinance
                                  ? "PRICE/GPM aplicado ao preço referencial (est.)"
                                  : "Cadastre PRICE/GPM para melhorar a classificação"}
                              </small>
                              <button className="button button-primary button-small" onClick={() => openOption(client, item)}>
                                Abrir simulação <ArrowRight size={14} />
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                    {options.length > 12 && (
                      <button
                        className="button button-quiet recommendation-show-more"
                        onClick={() =>
                          setExpandedClients((current) => ({ ...current, [client.id]: !current[client.id] }))
                        }
                      >
                        {expandedClients[client.id]
                          ? "Mostrar as 12 principais"
                          : `Mostrar mais ${options.length - 12} opções`}
                      </button>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
      <div className="recommendation-disclaimer">
        <Sparkles size={15} />
        <span>
          Os destaques, índices de correspondência, valores de ato mínimo, R$/m² e projeções de financiamento/parcela
          são <strong>estimativas indicativas</strong> baseadas nas preferências e dados informados no perfil (limite de
          30% da renda é apenas referência quando não há capacidade declarada). Não constituem análise bancária,
          aprovação de crédito, reserva ou confirmação de disponibilidade/tabela vigente.
        </span>
      </div>
    </div>
  );
}
