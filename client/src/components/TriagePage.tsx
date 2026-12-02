import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Landmark,
  MapPin,
  Sparkles,
  UserPlus,
  Wallet,
} from "lucide-react";
import type { ClientProfile, SimulationRecord, WorkspaceData } from "../lib/models";
import type { PortfolioUnit } from "../data/portfolio";
import type { AppToast, PageKey } from "../pages/Home";
import { CATALOG_REGIONS, classifyRegion, type CatalogRegion } from "../lib/catalogFilters";
import { minimumActForPrice } from "../lib/calculator";
import { classifyIncomeBracket, MCMV_SBPE_BRACKETS } from "../lib/insights";
import { recommendUnitsForLead } from "../lib/leads";
import { makeNewSimulation } from "../lib/simulations";
import { createId } from "../lib/storage";
import { formatBRL, formatNumber } from "../lib/money";
import CurrencyInput from "./CurrencyInput";

interface Props {
  workspace: WorkspaceData;
  onCreateClient: (client: ClientProfile) => void;
  onSaveSimulationAndOpen: (simulation: SimulationRecord, client?: ClientProfile) => void;
  onNavigate?: (page: PageKey) => void;
  onNotify?: (toast: AppToast) => void;
}

export default function TriagePage({
  workspace,
  onCreateClient,
  onSaveSimulationAndOpen,
  onNavigate,
  onNotify,
}: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [incomeFamilyCents, setIncomeFamilyCents] = useState<number | null>(null);
  const [oldestBuyerAge, setOldestBuyerAge] = useState<number | null>(null);
  const [availableActCents, setAvailableActCents] = useState<number | null>(null);
  const [fgtsBalanceCents, setFgtsBalanceCents] = useState<number | null>(null);
  const [employmentRegime, setEmploymentRegime] = useState("CLT");
  const [threeYearsFgts, setThreeYearsFgts] = useState<boolean | null>(null);

  const [selectedRegions, setSelectedRegions] = useState<CatalogRegion[]>([]);
  const [bedrooms, setBedrooms] = useState<number | null>(null);
  const [parking, setParking] = useState<boolean | null>(null);
  const [deliveryYear, setDeliveryYear] = useState<number | null>(null);

  const toggleRegion = (reg: CatalogRegion) => {
    setSelectedRegions((cur) => (cur.includes(reg) ? cur.filter((r) => r !== reg) : [...cur, reg]));
  };

  const comfort30Cents = incomeFamilyCents && incomeFamilyCents > 0 ? Math.round(incomeFamilyCents * 0.3) : null;
  const ageTermRefMonths =
    oldestBuyerAge && oldestBuyerAge >= 18
      ? Math.min(420, Math.max(0, Math.floor((80.5 - oldestBuyerAge) * 12)))
      : null;
  const bracket = useMemo(() => classifyIncomeBracket(incomeFamilyCents), [incomeFamilyCents]);

  const draftProfile: ClientProfile = useMemo(
    () => ({
      id: createId("client"),
      name: name.trim() || "Cliente em triagem",
      phone: phone.trim(),
      incomeIndividualCents: null,
      incomeFamilyCents,
      incomeComposition: "",
      oldestBuyerAge,
      availableActCents,
      monthlyCapacityCents: comfort30Cents,
      annualCapacityCents: null,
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
      notes: "Criado via Triagem Guiada.",
      updatedAt: new Date().toISOString(),
    }),
    [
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

  const matchedUnits = useMemo(() => {
    const residential = workspace.portfolio.filter((u) => u.active !== false && !/\bvaga\s+avulsa\b/i.test(u.typology));
    const ranked = recommendUnitsForLead(draftProfile, residential);
    return ranked
      .filter((item) => {
        if (!selectedRegions.length) return true;
        return selectedRegions.includes(classifyRegion(item.unit));
      })
      .slice(0, 6);
  }, [workspace.portfolio, draftProfile, selectedRegions]);

  const saveClientOnly = () => {
    if (!name.trim()) {
      onNotify?.({ kind: "error", text: "Informe o nome do cliente para salvar o perfil." });
      return;
    }
    const clientToSave = { ...draftProfile, id: createId("client"), name: name.trim(), updatedAt: new Date().toISOString() };
    onCreateClient(clientToSave);
    onNotify?.({ kind: "success", text: `Perfil de ${clientToSave.name} salvo na carteira!` });
    onNavigate?.("clientes");
  };

  const saveAndSimulateUnit = (unit: PortfolioUnit) => {
    const clientToSave = name.trim()
      ? { ...draftProfile, id: createId("client"), name: name.trim(), updatedAt: new Date().toISOString() }
      : undefined;
    const sim = makeNewSimulation(clientToSave?.id ?? "", unit.id);
    onSaveSimulationAndOpen(sim, clientToSave);
  };

  const copySummaryText = async () => {
    const lines = [
      `Triagem · ${name.trim() || "Cliente"}`,
      incomeFamilyCents ? `• Renda familiar: ${formatBRL(incomeFamilyCents)}/mês (conforto ref. 30%: ${formatBRL(comfort30Cents)})` : "• Renda: não informada",
      bracket ? `• Enquadramento indicativo: ${bracket.label}` : "",
      oldestBuyerAge ? `• Idade ref.: ${oldestBuyerAge} anos (prazo etário ref. ~${ageTermRefMonths}m)` : "",
      availableActCents ? `• Ato disponível: ${formatBRL(availableActCents)}` : "",
      fgtsBalanceCents ? `• Saldo FGTS informado: ${formatBRL(fgtsBalanceCents)}` : "",
      selectedRegions.length ? `• Regiões: ${selectedRegions.join(", ")}` : "",
      bedrooms ? `• Quartos: ${bedrooms}` : "",
      "",
      ...(matchedUnits.length
        ? [
            "Opções sugeridas para avaliação:",
            ...matchedUnits.slice(0, 3).map((m, i) => {
              const p = m.unit.priceCents ?? m.unit.priceLowCents ?? null;
              return `${i + 1}. ${m.unit.project} (${m.unit.typology}) — Ref.: ${formatBRL(p)}`;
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

  return (
    <div className="page-stack triage-page">
      <div className="page-heading page-heading-row">
        <div>
          <div className="eyebrow">ATENDIMENTO AO VIVO · FLUXO EM 3 ETAPAS</div>
          <h1>
            Triagem <em>guiada</em>
          </h1>
          <p>
            Qualifique o perfil do cliente na mesa ou no WhatsApp em 45 segundos, estime a faixa indicativa e abra a
            simulação na hora.
          </p>
        </div>
        <div className="form-actions">
          <button type="button" className="button button-quiet button-small" onClick={() => void copySummaryText()}>
            <Copy size={14} /> Copiar resumo
          </button>
          <button type="button" className="button button-primary button-small" disabled={!name.trim()} onClick={saveClientOnly}>
            <UserPlus size={14} /> Salvar só o perfil
          </button>
        </div>
      </div>

      <div className="triage-stepper" role="tablist" aria-label="Etapas da triagem">
        {[
          { num: 1 as const, label: "1. Perfil & Bolso", icon: Wallet },
          { num: 2 as const, label: "2. Preferências & Faixa", icon: Landmark },
          { num: 3 as const, label: `3. Match imediato (${matchedUnits.length})`, icon: Sparkles },
        ].map((item) => {
          const Icon = item.icon;
          const active = step === item.num;
          const done = step > item.num;
          return (
            <button
              key={item.num}
              type="button"
              role="tab"
              aria-selected={active}
              className={`triage-step-btn ${active ? "active" : ""} ${done ? "done" : ""}`}
              onClick={() => setStep(item.num)}
            >
              {done ? <Check size={15} /> : <Icon size={15} />}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="triage-layout">
        <section className="panel triage-main-panel">
          {step === 1 && (
            <div className="triage-step-body">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ETAPA 01</span>
                  <h2>Quem está comprando e qual a capacidade?</h2>
                </div>
              </div>
              <div className="form-grid">
                <label className="form-field span-2">
                  <span>Nome do cliente *</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Ana Paula e Marcos" />
                </label>
                <label className="form-field">
                  <span>WhatsApp / telefone</span>
                  <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(21) 99999-0000" />
                </label>
                <label className="form-field">
                  <span>Idade do comprador mais velho</span>
                  <div className="unit-control">
                    <input
                      type="number"
                      min="18"
                      max="100"
                      value={oldestBuyerAge ?? ""}
                      onChange={(e) => setOldestBuyerAge(e.target.value ? Number(e.target.value) : null)}
                      placeholder="Ex.: 34"
                    />
                    <span>anos</span>
                  </div>
                </label>
                <label className="form-field">
                  <span>Renda familiar bruta mensal</span>
                  <div className="money-control">
                    <span>R$</span>
                    <CurrencyInput value={incomeFamilyCents} onChange={setIncomeFamilyCents} min="0" placeholder="0,00" />
                  </div>
                </label>
                <label className="form-field">
                  <span>Ato disponível hoje</span>
                  <div className="money-control">
                    <span>R$</span>
                    <CurrencyInput value={availableActCents} onChange={setAvailableActCents} min="0" placeholder="0,00" />
                  </div>
                </label>
                <label className="form-field">
                  <span>Saldo FGTS aproximado</span>
                  <div className="money-control">
                    <span>R$</span>
                    <CurrencyInput value={fgtsBalanceCents} onChange={setFgtsBalanceCents} min="0" placeholder="0,00" />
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
                  <div className="preset-chips">
                    {[
                      { val: true, label: "Sim (ref. taxa cotista)" },
                      { val: false, label: "Não" },
                      { val: null, label: "A confirmar" },
                    ].map((opt) => (
                      <button
                        key={String(opt.val)}
                        type="button"
                        className={`preset-chip ${threeYearsFgts === opt.val ? "accent" : ""}`}
                        onClick={() => setThreeYearsFgts(opt.val)}
                      >
                        {opt.label}
                      </button>
                    ))}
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
            <div className="triage-step-body">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ETAPA 02</span>
                  <h2>O que o cliente procura + enquadramento de renda</h2>
                </div>
              </div>
              <div className="form-grid">
                <div className="form-field span-2">
                  <span>Regiões de interesse (selecione uma ou mais)</span>
                  <div className="preset-chips">
                    {CATALOG_REGIONS.map((reg) => (
                      <button
                        key={reg}
                        type="button"
                        className={`preset-chip ${selectedRegions.includes(reg) ? "accent" : ""}`}
                        onClick={() => toggleRegion(reg)}
                      >
                        {reg}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="form-field">
                  <span>Tipologia / quartos</span>
                  <div className="preset-chips">
                    {[
                      { val: null, label: "Indiferente" },
                      { val: 1, label: "Studio / 1Q" },
                      { val: 2, label: "2 Quartos" },
                      { val: 3, label: "3 Quartos" },
                    ].map((opt) => (
                      <button
                        key={String(opt.val)}
                        type="button"
                        className={`preset-chip ${bedrooms === opt.val ? "accent" : ""}`}
                        onClick={() => setBedrooms(opt.val)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="form-field">
                  <span>Vaga de garagem</span>
                  <div className="preset-chips">
                    {[
                      { val: null, label: "Indiferente" },
                      { val: true, label: "Com vaga" },
                      { val: false, label: "Sem vaga" },
                    ].map((opt) => (
                      <button
                        key={String(opt.val)}
                        type="button"
                        className={`preset-chip ${parking === opt.val ? "accent" : ""}`}
                        onClick={() => setParking(opt.val)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="form-field span-2">
                  <span>Previsão de entrega desejada</span>
                  <div className="preset-chips">
                    {[
                      { val: null, label: "Qualquer prazo" },
                      { val: 2027, label: "Até 2027 (curto)" },
                      { val: 2028, label: "2028" },
                      { val: 2029, label: "2029+" },
                    ].map((opt) => (
                      <button
                        key={String(opt.val)}
                        type="button"
                        className={`preset-chip ${deliveryYear === opt.val ? "accent" : ""}`}
                        onClick={() => setDeliveryYear(opt.val)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="triage-brackets-box">
                <span className="eyebrow">REFERÊNCIA INDICATIVA DE ENQUADRAMENTO (MCMV / SBPE)</span>
                <div className="triage-brackets-list">
                  {MCMV_SBPE_BRACKETS.map((b) => {
                    const isActive = bracket?.id === b.id;
                    return (
                      <div key={b.id} className={`triage-bracket-row ${isActive ? "active" : ""}`}>
                        <div>
                          <strong>
                            {b.label} {isActive && <span className="governance-pill tone-ok">Faixa do perfil</span>}
                          </strong>
                          <small>{b.note}</small>
                        </div>
                        <div className="triage-bracket-right">
                          <span>{b.incomeRangeLabel}</span>
                          <small>
                            {b.propertyCeilingCents ? `Teto ref. ${formatBRL(b.propertyCeilingCents)}` : "Sem teto MCMV"}
                          </small>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="form-footer">
                <button type="button" className="button button-quiet" onClick={() => setStep(1)}>
                  <ArrowLeft size={15} /> Voltar
                </button>
                <button type="button" className="button button-primary" onClick={() => setStep(3)}>
                  Ver unidades compatíveis ({matchedUnits.length}) <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="triage-step-body">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">ETAPA 03 · MATCH NO CATÁLOGO</span>
                  <h2>Opções recomendadas para abrir simulação</h2>
                </div>
              </div>
              {matchedUnits.length ? (
                <div className="triage-matches-grid">
                  {matchedUnits.map((item, idx) => {
                    const p = item.unit.priceCents ?? item.unit.priceLowCents ?? null;
                    return (
                      <article key={item.unit.id} className="triage-match-card">
                        <div className="triage-match-top">
                          <span className="recommendation-rank">{String(idx + 1).padStart(2, "0")}</span>
                          <span className="governance-pill tone-neutral">{classifyRegion(item.unit)}</span>
                          <span className="recommendation-score">{formatNumber(item.score, 0)}% match</span>
                        </div>
                        <h3>{item.unit.project}</h3>
                        <p>
                          <strong>{item.unit.typology}</strong> · {item.unit.deliveryText}
                        </p>
                        <div className="triage-match-price">
                          <div>
                            <small>REFERÊNCIA</small>
                            <strong>{formatBRL(p)}</strong>
                          </div>
                          {p !== null && (
                            <span>Ato mín. 2,5%: {formatBRL(minimumActForPrice(p))}</span>
                          )}
                        </div>
                        {item.reasons.length > 0 && (
                          <small className="triage-match-reasons">{item.reasons.slice(0, 2).join(" · ")}</small>
                        )}
                        <button
                          type="button"
                          className="button button-primary button-small"
                          onClick={() => saveAndSimulateUnit(item.unit)}
                        >
                          <Calculator size={14} /> {name.trim() ? "Salvar cliente e simular" : "Simular unidade"}
                        </button>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="client-empty">
                  <Building2 size={22} />
                  <p>Nenhuma unidade encontrada com essas regiões/filtros. Ajuste na etapa anterior.</p>
                </div>
              )}
              <div className="form-footer">
                <button type="button" className="button button-quiet" onClick={() => setStep(2)}>
                  <ArrowLeft size={15} /> Ajustar preferências
                </button>
                <button type="button" className="button button-quiet" onClick={() => void copySummaryText()}>
                  <Copy size={14} /> Copiar resumo da triagem
                </button>
              </div>
            </div>
          )}
        </section>

        <aside className="panel triage-side-summary" aria-label="Resumo ao vivo da triagem">
          <div className="triage-side-head">
            <span className="eyebrow">TERMÔMETRO DE TRIAGEM</span>
            <h3>{name.trim() || "Novo cliente"}</h3>
            <p>{phone.trim() || "WhatsApp não informado"}</p>
          </div>
          <div className="triage-kpi-list">
            <div className="diagnostic-pill">
              <small>CONFORTO 30% DA RENDA</small>
              <strong>{comfort30Cents ? `${formatBRL(comfort30Cents)}/mês` : "Informar renda"}</strong>
              <span>{bracket ? bracket.label : "Faixa pendente"}</span>
            </div>
            <div className="diagnostic-pill">
              <small>PRAZO ETÁRIO REF. (80A6M)</small>
              <strong>{ageTermRefMonths !== null ? `Até ${ageTermRefMonths} meses` : "Informar idade"}</strong>
              <span>Confirmar prazo efetivo no GPM</span>
            </div>
            <div className="diagnostic-pill accent">
              <small>ATO + FGTS INFORMADOS</small>
              <strong>{availableActCents ? formatBRL(availableActCents) : "Ato a informar"}</strong>
              <span>{fgtsBalanceCents ? `FGTS ref.: ${formatBRL(fgtsBalanceCents)}` : "FGTS não informado"}</span>
            </div>
          </div>
          <div className="triage-side-prefs">
            <span>
              <MapPin size={13} /> {selectedRegions.length ? selectedRegions.join(", ") : "Todas as regiões"}
            </span>
            <span>
              <ClipboardCheck size={13} />{" "}
              {bedrooms ? `${bedrooms} quarto(s)` : "Quartos livres"} ·{" "}
              {parking === true ? "Com vaga" : parking === false ? "Sem vaga" : "Vaga livre"}
            </span>
            <span>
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
