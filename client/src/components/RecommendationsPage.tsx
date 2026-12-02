import { useMemo, useState } from "react";
import { ArrowRight, Building2, CalendarDays, ChevronDown, MapPin, Search, Sparkles, WalletCards } from "lucide-react";
import type { SimulationRecord, WorkspaceData } from "../lib/models";
import type { PageKey } from "../pages/Home";
import { formatBRL, formatNumber } from "../lib/money";
import { recommendUnitsForLead } from "../lib/leads";
import { clientPriceProfileToSimulation, projectClientPriceProfile } from "../lib/clientPriceProfile";
import { evaluateUnitGovernance } from "../lib/catalogGovernance";
import { makeNewSimulation } from "../lib/simulations";

interface Props {
  workspace: WorkspaceData;
  onLoadSimulation: (simulation: SimulationRecord) => void;
  onNavigate?: (page: PageKey) => void;
}
const unitPrice = (unit: WorkspaceData["portfolio"][number]) => unit.priceCents ?? unit.priceLowCents ?? null;

export default function RecommendationsPage({ workspace, onLoadSimulation, onNavigate }: Props) {
  const [expandedClients, setExpandedClients] = useState<Record<string, boolean>>({});
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");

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
          client.priceProfile &&
            (client.priceProfile.priceReferenceCents ||
              client.priceProfile.financingAmountCents ||
              client.priceProfile.gpmReportedFinancingAmountCents ||
              client.priceProfile.firstPriceInstallmentCents),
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
              financeLabel = `Financiamento estimado ${formatBRL(projection.financingAmountCents)} · ${estimatedAct !== null ? `saldo inicial ${formatBRL(estimatedAct)}` : "ato não estimado"}`;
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
            return { unit, price, score, preferenceScore, financeScore, financeLabel, preference, projection, estimatedAct, governance };
          })
          .sort((a, b) => b.score - a.score || b.financeScore - a.financeScore || (a.price ?? Infinity) - (b.price ?? Infinity));
        return { client, options, hasPreferences, hasFinance };
      })
      .filter((group): group is NonNullable<typeof group> => group !== null && group.options.length > 0);
  }, [workspace.clients, workspace.portfolio]);

  const filteredGroups = useMemo(() => {
    const term = query.trim().toLocaleLowerCase("pt-BR");
    if (!term) return groups;
    return groups
      .map((group) => {
        if (group.client.name.toLocaleLowerCase("pt-BR").includes(term)) return group;
        const matchingOptions = group.options.filter((item) =>
          `${item.unit.project} ${item.unit.neighborhood} ${item.unit.region} ${item.unit.typology}`
            .toLocaleLowerCase("pt-BR")
            .includes(term),
        );
        return matchingOptions.length ? { ...group, options: matchingOptions } : null;
      })
      .filter((group): group is NonNullable<typeof group> => group !== null);
  }, [groups, query]);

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

  return (
    <div className="page-stack recommendations-page">
      <section className="recommendations-hero">
        <div className="recommendations-hero-copy">
          <span className="eyebrow">
            <Sparkles size={13} /> SUGESTÕES A PARTIR DO PERFIL
          </span>
          <h1>Opções para retomar a conversa.</h1>
          <p>
            Catálogo ordenado pela combinação entre preferências e PRICE/GPM informado. Valores projetados são
            estimativas proporcionais, não aprovação bancária.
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
        <div className="panel recommendations-toolbar">
          <div className="search-field">
            <Search size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filtrar por cliente, empreendimento, bairro ou tipologia…"
              aria-label="Filtrar recomendações"
            />
          </div>
        </div>
      )}

      {!filteredGroups.length ? (
        <section className="panel recommendations-empty">
          <span className="recommendation-empty-icon">
            <Sparkles size={20} />
          </span>
          <strong>
            {groups.length ? "Nenhuma opção corresponde ao filtro." : "Cadastre preferências ou dados financeiros no perfil."}
          </strong>
          <p>
            {groups.length
              ? "Tente limpar a busca ou usar outro termo."
              : "As opções do catálogo serão ordenadas assim que houver informações para comparar."}
          </p>
          {groups.length ? (
            <button type="button" className="button button-quiet button-small" onClick={() => setQuery("")}>
              Limpar busca
            </button>
          ) : (
            onNavigate && (
              <button type="button" className="button button-primary button-small" onClick={() => onNavigate("clientes")}>
                Ir para Clientes <ArrowRight size={14} />
              </button>
            )
          )}
        </section>
      ) : (
        <div className="recommendation-groups">
          {filteredGroups.map(({ client, options, hasPreferences, hasFinance }) => {
            const isCollapsed = Boolean(collapsedClients[client.id]);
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
                </header>
                {!isCollapsed && (
                  <>
                    <div className="recommendation-options">
                      {(expandedClients[client.id] ? options : options.slice(0, 12)).map((item, index) => {
                        const { unit, price, score, preferenceScore, financeScore, preference, projection, financeLabel, governance } = item;
                        const delivery =
                          unit.deliveryMonth && unit.deliveryYear
                            ? `${String(unit.deliveryMonth).padStart(2, "0")}/${unit.deliveryYear}`
                            : unit.deliveryYear
                              ? `${unit.deliveryYear} · mês a confirmar`
                              : "A confirmar";
                        return (
                          <article className="recommendation-option" key={unit.id}>
                            <div className="recommendation-option-top">
                              <span className="recommendation-rank">{String(index + 1).padStart(2, "0")}</span>
                              <span className="recommendation-score">Índice geral {formatNumber(score, 0)}%</span>
                              <span
                                className={`recommendation-fit ${financeScore >= 70 ? "good" : financeScore < 40 ? "review" : "neutral"}`}
                              >
                                {financeScore >= 70
                                  ? "Estimativa compatível"
                                  : financeScore < 40
                                    ? "Revisar capacidade"
                                    : "Estimativa a confirmar"}
                              </span>
                            </div>
                            <div className="recommendation-subscores">
                              <div className="recommendation-subscore">
                                <div className="recommendation-subscore-head">
                                  <span>Aderência de preferências</span>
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
                                <span className="eyebrow">OPÇÃO NO CATÁLOGO</span>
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
                                {unit.neighborhood || unit.region || "Região a confirmar"}
                              </span>
                              <span>
                                <CalendarDays size={14} />
                                Entrega {delivery}
                              </span>
                              {governance.needsAttention && (
                                <span className={`governance-pill tone-${governance.validity === "expired" ? "danger" : "warning"}`}>
                                  {governance.validity === "expired" || governance.validity === "expiring"
                                    ? governance.validityLabel
                                    : "Entrega a confirmar"}
                                </span>
                              )}
                            </div>
                            <div className="recommendation-price">
                              <div>
                                <small>PREÇO REFERENCIAL</small>
                                <strong>{formatBRL(price)}</strong>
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
                              {preference?.reasons.length ? (
                                <ul className="recommendation-criteria-list positive">
                                  {preference.reasons.map((reason, rIdx) => (
                                    <li key={rIdx}>+ {reason}</li>
                                  ))}
                                </ul>
                              ) : (
                                <p>
                                  {hasPreferences
                                    ? "Correspondência parcial; confira região, tipologia e entrega."
                                    : "Ordenada pela estimativa financeira a partir dos dados do perfil."}
                                </p>
                              )}
                              {preference?.mismatches.length ? (
                                <ul className="recommendation-criteria-list negative">
                                  {preference.mismatches.map((mismatch, mIdx) => (
                                    <li key={mIdx}>− {mismatch}</li>
                                  ))}
                                </ul>
                              ) : null}
                            </div>
                            <div className="recommendation-option-footer">
                              <small>
                                {hasFinance
                                  ? "PRICE/GPM aplicado ao preço referencial"
                                  : "Cadastre PRICE/GPM para melhorar a classificação"}
                              </small>
                              <button className="button button-primary" onClick={() => openOption(client, item)}>
                                Abrir simulação <ArrowRight size={15} />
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
          A classificação cruza preferências com PRICE/GPM e capacidade registrados. Projeção de PRICE/financiamento é
          proporcional ao preço-base quando disponível; limite de renda de 30% é apenas referência quando não há
          capacidade mensal declarada. Não é análise bancária, confirmação de disponibilidade nem aprovação.
        </span>
      </div>
    </div>
  );
}
