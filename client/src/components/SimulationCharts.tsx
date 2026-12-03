import { useMemo, useState } from "react";
import type { PaymentDate } from "../lib/models";
import type { FlowScenario } from "../lib/calculator";
import { formatBRL, formatNumber } from "../lib/money";
import { listMonthlyDates, monthLabel, monthLabelCapitalized } from "../lib/schedule";
import "../styles/simulator.css";

export interface PriceCompositionProps {
  priceCents: number;
  actCents: number;
  monthlyTotalCents: number;
  annualTotalCents: number;
  postOrFinancingCents: number;
  postLabel: string;
}

export function PriceCompositionBar({
  priceCents,
  actCents,
  monthlyTotalCents,
  annualTotalCents,
  postOrFinancingCents,
  postLabel,
}: PriceCompositionProps) {
  const [hovered, setHovered] = useState<string | null>(null);
  if (priceCents <= 0) return null;

  const segments = [
    { id: "act", label: "Ato", cents: Math.max(0, actCents), color: "var(--chart-act)" },
    { id: "monthly", label: "Mensais", cents: Math.max(0, monthlyTotalCents), color: "var(--chart-monthly)" },
    { id: "annual", label: "Anuais", cents: Math.max(0, annualTotalCents), color: "var(--chart-annual)" },
    { id: "post", label: postLabel, cents: Math.max(0, postOrFinancingCents), color: "var(--chart-post)" },
  ].filter((s) => s.cents > 0);

  const sum = segments.reduce((acc, s) => acc + s.cents, 0) || priceCents;

  return (
    <div className="chart-card composition-card">
      <div className="chart-head">
        <div>
          <span className="eyebrow">COMPOSIÇÃO DO PREÇO</span>
          <h4>Como o valor total se divide</h4>
        </div>
        <strong className="chart-total-tag">{formatBRL(priceCents)}</strong>
      </div>

      <div className="composition-track" role="img" aria-label="Barra proporcional de composição do preço">
        {segments.map((seg) => {
          const pct = (seg.cents / sum) * 100;
          const dimmed = hovered !== null && hovered !== seg.id;
          return (
            <div
              key={seg.id}
              className={`composition-segment ${dimmed ? "dimmed" : ""}`}
              style={{ width: `${Math.max(1.5, pct)}%`, background: seg.color }}
              onMouseEnter={() => setHovered(seg.id)}
              onMouseLeave={() => setHovered(null)}
              title={`${seg.label}: ${formatBRL(seg.cents)} (${formatNumber((seg.cents / priceCents) * 100, 1)}%)`}
            />
          );
        })}
      </div>

      <div className="composition-legend">
        {segments.map((seg) => {
          const pct = (seg.cents / priceCents) * 100;
          const active = hovered === seg.id;
          return (
            <div
              key={seg.id}
              className={`composition-legend-item ${active ? "active" : ""}`}
              onMouseEnter={() => setHovered(seg.id)}
              onMouseLeave={() => setHovered(null)}
            >
              <span className="legend-swatch" style={{ background: seg.color }} />
              <div>
                <small>{seg.label}</small>
                <strong>{formatBRL(seg.cents)}</strong>
              </div>
              <span className="legend-pct">{formatNumber(pct, 1)}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface IncomeGaugeProps {
  percent: number | null;
  monthlyCents: number | null;
  incomeCents: number | null;
  priceInstallmentPercent?: number | null;
}

const polarToCartesian = (cx: number, cy: number, r: number, angleDeg: number) => {
  const rad = ((angleDeg - 180) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};

const describeArc = (cx: number, cy: number, r: number, startAngle: number, endAngle: number) => {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
};

export function IncomeCommitmentGauge({
  percent,
  monthlyCents,
  incomeCents,
  priceInstallmentPercent,
}: IncomeGaugeProps) {
  const hasIncome = incomeCents !== null && incomeCents > 0;
  const noMonthlyInstallments = monthlyCents === null && hasIncome;
  const effectivePercent = percent !== null ? percent : noMonthlyInstallments ? 0 : null;
  const maxScale = 70;
  const clamped = effectivePercent === null ? 0 : Math.max(0, Math.min(effectivePercent, maxScale));
  const angle = (clamped / maxScale) * 180;
  const pointer = polarToCartesian(110, 102, 78, angle);

  const zone =
    noMonthlyInstallments
      ? { label: "Sem mensais", tone: "ok" }
      : percent === null
        ? { label: "Informe a renda familiar", tone: "neutral" }
        : percent <= 30
          ? { label: "Faixa confortável (≤ 30%)", tone: "ok" }
          : percent <= 50
            ? { label: "Faixa de atenção (30%–50%)", tone: "attention" }
            : { label: "Acima do limite (> 50%)", tone: "over" };

  return (
    <div className="chart-card gauge-card">
      <div className="chart-head">
        <div>
          <span className="eyebrow">COMPROMETIMENTO DE RENDA</span>
          <h4>Peso da mensal na obra</h4>
        </div>
      </div>

      <div className="gauge-svg-wrap">
        <svg
          viewBox="0 0 220 120"
          className="gauge-svg"
          role="img"
          aria-label={`Comprometimento de renda: ${effectivePercent !== null ? `${formatNumber(effectivePercent, noMonthlyInstallments ? 0 : 1)}%` : "não informado"}`}
        >
          {/* 0% - 30% */}
          <path d={describeArc(110, 102, 78, 0, (30 / maxScale) * 180)} fill="none" stroke="var(--chart-zone-ok)" strokeWidth="13" strokeLinecap="round" />
          {/* 30% - 50% */}
          <path d={describeArc(110, 102, 78, (30 / maxScale) * 180 + 3, (50 / maxScale) * 180)} fill="none" stroke="var(--chart-zone-warn)" strokeWidth="13" strokeLinecap="round" />
          {/* 50% - 70% */}
          <path d={describeArc(110, 102, 78, (50 / maxScale) * 180 + 3, 180)} fill="none" stroke="var(--chart-zone-over)" strokeWidth="13" strokeLinecap="round" />

          {effectivePercent !== null && (
            <>
              <circle cx={pointer.x} cy={pointer.y} r="9" fill="var(--sc-surface, #fff)" stroke="var(--sc-text, #0f2e2c)" strokeWidth="3.5" />
            </>
          )}

          <text x="110" y="84" textAnchor="middle" className="gauge-value-text">
            {noMonthlyInstallments ? "0%" : percent !== null ? `${formatNumber(percent, 1)}%` : "—%"}
          </text>
          <text x="110" y="102" textAnchor="middle" className="gauge-sub-text">
            {noMonthlyInstallments
              ? "0% da renda"
              : monthlyCents !== null && hasIncome
                ? `${formatBRL(monthlyCents)} / ${formatBRL(incomeCents)}`
                : "sem renda informada"}
          </text>
        </svg>
      </div>

      <div className="gauge-footer">
        <span className={`gauge-pill gauge-${zone.tone}`}>{zone.label}</span>
        {priceInstallmentPercent !== null && priceInstallmentPercent !== undefined && (
          <small className="gauge-price-note">
            1ª PRICE pós-chaves: <strong>{formatNumber(priceInstallmentPercent, 1)}%</strong> da renda
          </small>
        )}
      </div>
    </div>
  );
}

export interface CashflowTimelineProps {
  actDate: PaymentDate;
  scenario: FlowScenario | null;
}

export function CashflowTimelineChart({ actDate, scenario }: CashflowTimelineProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);
  const [includeAct, setIncludeAct] = useState(false);

  const actOnlyScenario = Boolean(
    scenario &&
      scenario.canCalculate &&
      scenario.monthlyCount === 0 &&
      scenario.annualPayments.length === 0 &&
      scenario.actCents > 0,
  );
  const showActBar = includeAct || actOnlyScenario;

  const bars = useMemo(() => {
    if (!scenario || !scenario.canCalculate || scenario.monthlyCount === null || scenario.monthlyCount < 0) {
      return [];
    }
    if (scenario.monthlyCount > 0 && scenario.regularMonthlyCents === null) {
      return [];
    }
    if (scenario.monthlyCount === 0 && scenario.annualPayments.length === 0 && scenario.actCents <= 0) {
      return [];
    }

    const dates = scenario.monthlyCount > 0 ? listMonthlyDates(actDate, scenario.monthlyCount) : [];
    const byMonthMap = new Map<
      string,
      { year: number; month: number; monthlyCents: number; annualCents: number }
    >();

    dates.forEach((d, idx) => {
      const mCents =
        idx === dates.length - 1 && scenario.finalMonthlyCents !== null
          ? scenario.finalMonthlyCents
          : scenario.regularMonthlyCents!;
      const key = `${d.year}-${d.month}`;
      byMonthMap.set(key, {
        year: d.year,
        month: d.month,
        monthlyCents: mCents,
        annualCents: 0,
      });
    });

    scenario.annualPayments.forEach((p) => {
      const key = `${p.year}-${p.month}`;
      const existing = byMonthMap.get(key);
      const amount = p.amountCents ?? 0;
      if (existing) {
        existing.annualCents += amount;
      } else {
        byMonthMap.set(key, {
          year: p.year,
          month: p.month,
          monthlyCents: 0,
          annualCents: amount,
        });
      }
    });

    const items: Array<{
      key: string;
      label: string;
      shortLabel: string;
      actCents: number;
      monthlyCents: number;
      annualCents: number;
      totalCents: number;
    }> = [];

    if (showActBar && scenario.actCents > 0) {
      items.push({
        key: "act",
        label: `Ato · ${monthLabelCapitalized(actDate)}`,
        shortLabel: "Ato",
        actCents: scenario.actCents,
        monthlyCents: 0,
        annualCents: 0,
        totalCents: scenario.actCents,
      });
    }

    const sortedMonths = Array.from(byMonthMap.values()).sort(
      (a, b) => a.year * 12 + a.month - (b.year * 12 + b.month),
    );
    sortedMonths.forEach((entry, idx) => {
      const d = { year: entry.year, month: entry.month };
      items.push({
        key: `${entry.year}-${entry.month}-${idx}`,
        label: monthLabelCapitalized(d),
        shortLabel: monthLabel(d, true),
        actCents: 0,
        monthlyCents: entry.monthlyCents,
        annualCents: entry.annualCents,
        totalCents: entry.monthlyCents + entry.annualCents,
      });
    });

    return items;
  }, [actDate, scenario, showActBar]);

  if (!bars.length || !scenario) return null;

  const nonActBars = bars.filter((b) => b.actCents === 0);
  const rawMaxTotal = Math.max(...bars.map((b) => b.totalCents), 1);
  const nonActMax = nonActBars.length
    ? Math.max(...nonActBars.map((b) => b.totalCents), 1)
    : rawMaxTotal;
  // Evita que um Ato muito alto achate todas as barras mensais/anuais quando incluído
  const maxTotal =
    showActBar && nonActBars.length > 0 && rawMaxTotal > nonActMax * 2.4
      ? Math.round(nonActMax * 2.4)
      : rawMaxTotal;
  const chartW = 540;
  const chartH = 152;
  const padL = 48;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const step = plotW / bars.length;
  const barW = Math.max(3, Math.min(18, step * 0.72));

  const regularY =
    scenario.monthlyCount && scenario.monthlyCount > 0 && scenario.regularMonthlyCents !== null
      ? padT + plotH - Math.min(1, scenario.regularMonthlyCents / maxTotal) * plotH
      : null;

  const inspectIdx = hoveredIdx ?? pinnedIdx;
  const activeBar = inspectIdx !== null ? bars[inspectIdx] : null;
  const labelInterval = Math.max(1, Math.ceil(bars.length / 5));

  const formatAxisK = (cents: number) => {
    const reais = cents / 100;
    if (reais >= 1000) return `${(reais / 1000).toFixed(reais >= 10_000 ? 0 : 1).replace(".", ",")}k`;
    return `${Math.round(reais)}`;
  };

  const headline = activeBar
    ? `${activeBar.label} · Total ${formatBRL(activeBar.totalCents)}`
    : scenario.monthlyCount && scenario.monthlyCount > 0
      ? `${scenario.monthlyCount} ${scenario.monthlyCount === 1 ? "mensal" : "mensais"}${scenario.annualPayments.length ? ` + ${scenario.annualPayments.length} ${scenario.annualPayments.length === 1 ? "anual" : "anuais"}` : ""}`
      : scenario.annualPayments.length
        ? `Sem mensais · ${scenario.annualPayments.length} ${scenario.annualPayments.length === 1 ? "anual" : "anuais"}`
        : "Apenas Ato (sem mensais até as chaves)";

  return (
    <div className="chart-card timeline-card">
      <div className="chart-head">
        <div>
          <span className="eyebrow">DESEMBOLSO MÊS A MÊS ATÉ AS CHAVES</span>
          <h4>{headline}</h4>
        </div>
        {!actOnlyScenario && scenario.actCents > 0 && (
          <button
            type="button"
            className="text-button chart-scale-toggle no-print"
            onClick={() => setIncludeAct((current) => !current)}
          >
            {includeAct ? "Ocultar Ato" : "Incluir Ato"}
          </button>
        )}
      </div>

      {activeBar && (
        <div className="timeline-inspect-bar">
          {activeBar.actCents > 0 && <span>Ato: <strong>{formatBRL(activeBar.actCents)}</strong></span>}
          {activeBar.monthlyCents > 0 && <span>Mensal: <strong>{formatBRL(activeBar.monthlyCents)}</strong></span>}
          {activeBar.annualCents > 0 && <span>Anual: <strong>{formatBRL(activeBar.annualCents)}</strong></span>}
        </div>
      )}

      <svg viewBox={`0 0 ${chartW} ${chartH}`} className="timeline-svg" role="img" aria-label="Gráfico de fluxo de desembolso mês a mês até as chaves">
        {/* Linhas de grade horizontais */}
        {[0, 0.5, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={chartW - padR} y2={y} className="timeline-grid-line" />
              <text x={padL - 6} y={y + 3.5} textAnchor="end" className="timeline-axis-label">
                {formatAxisK(maxTotal * frac)}
              </text>
            </g>
          );
        })}

        {/* Linha de referência da mensal regular */}
        {regularY !== null && (
          <line
            x1={padL}
            y1={regularY}
            x2={chartW - padR}
            y2={regularY}
            className="timeline-ref-line"
          />
        )}

        {/* Barras */}
        {bars.map((bar, idx) => {
          const cx = padL + idx * step + step / 2;
          const x = cx - barW / 2;
          const isHovered = inspectIdx === idx;
          const actCapped = bar.actCents > maxTotal;
          const actH = (Math.min(bar.actCents, maxTotal) / maxTotal) * plotH;
          const monthlyH = (Math.min(bar.monthlyCents, maxTotal) / maxTotal) * plotH;
          const annualH = (Math.min(bar.annualCents, Math.max(0, maxTotal - bar.monthlyCents)) / maxTotal) * plotH;

          const baseBottom = padT + plotH;
          const actY = baseBottom - actH;
          const monthlyY = baseBottom - monthlyH;
          const annualY = monthlyY - annualH;

          const showXLabel = idx === 0 || idx === bars.length - 1 || idx % labelInterval === 0;

          return (
            <g
              key={bar.key}
              className={`timeline-bar-group ${isHovered ? "hovered" : ""}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => setPinnedIdx((current) => (current === idx ? null : idx))}
            >
              {bar.actCents > 0 && (
                <>
                  <rect x={x} y={actY} width={barW} height={Math.max(1, actH)} rx="2.5" fill="var(--chart-act)" />
                  {actCapped && (
                    <line x1={x - 1} y1={actY + 5} x2={x + barW + 1} y2={actY + 2} stroke="var(--sc-surface, #fff)" strokeWidth="2" />
                  )}
                </>
              )}
              {bar.monthlyCents > 0 && (
                <rect x={x} y={monthlyY} width={barW} height={Math.max(1, monthlyH)} rx="2" fill="var(--chart-monthly)" />
              )}
              {bar.annualCents > 0 && (
                <rect x={x} y={annualY} width={barW} height={Math.max(2, annualH)} rx="2" fill="var(--chart-annual)" />
              )}
              {/* Hit area invisível */}
              <rect x={padL + idx * step} y={padT} width={step} height={plotH} fill="transparent" />
              {showXLabel && (
                <text x={cx} y={chartH - 7} textAnchor="middle" className="timeline-axis-label">
                  {bar.shortLabel}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div className="timeline-legend">
        {(scenario.monthlyCount ?? 0) > 0 && (
          <span><i style={{ background: "var(--chart-monthly)" }} /> Mensal</span>
        )}
        {((scenario.monthlyCount ?? 0) > 0 || scenario.annualPayments.length > 0) && (
          <span><i style={{ background: "var(--chart-annual)" }} /> Pico anual</span>
        )}
        {showActBar && <span><i style={{ background: "var(--chart-act)" }} /> Ato</span>}
      </div>
    </div>
  );
}

export interface ComparisonChartItem {
  id: string;
  label: string;
  sublabel: string;
  priceCents: number;
  actCents: number;
  monthlyCents: number;
  monthlyTotalCents: number;
  annualTotalCents: number;
  financingCents: number;
  firstPriceCents: number;
}

export function ComparisonVisualChart({ items }: { items: ComparisonChartItem[] }) {
  const [chartView, setChartView] = useState<"monthly" | "composition">("monthly");
  if (items.length < 2) return null;

  const maxMonthly = Math.max(
    1,
    ...items.map((item) => Math.max(item.monthlyCents, item.firstPriceCents)),
  );
  const maxPrice = Math.max(1, ...items.map((item) => item.priceCents));

  return (
    <section className="chart-card comparison-visual-card" aria-label="Gráfico comparativo dos cenários selecionados">
      <div className="chart-head">
        <div>
          <span className="eyebrow">VISUALIZAÇÃO COMPARATIVA</span>
          <h4>
            {chartView === "monthly"
              ? "Desembolso mensal: Obra × 1ª PRICE"
              : "Composição do preço: Ato · Mensais · Anuais · Financiamento"}
          </h4>
        </div>
        <div className="whatsapp-mode-pills no-print" role="group" aria-label="Modo do gráfico comparativo">
          <button
            type="button"
            className={`mode-pill ${chartView === "monthly" ? "active" : ""}`}
            onClick={() => setChartView("monthly")}
          >
            Mensal Obra × PRICE
          </button>
          <button
            type="button"
            className={`mode-pill ${chartView === "composition" ? "active" : ""}`}
            onClick={() => setChartView("composition")}
          >
            Composição do Preço
          </button>
        </div>
      </div>

      {chartView === "monthly" ? (
        <div className="comp-chart-rows">
          {items.map((item, idx) => {
            const obraPct = (item.monthlyCents / maxMonthly) * 100;
            const pricePct = (item.firstPriceCents / maxMonthly) * 100;
            return (
              <div className="comp-chart-row" key={item.id}>
                <div className="comp-chart-label">
                  <span className="comp-chart-idx">{String(idx + 1).padStart(2, "0")}</span>
                  <div>
                    <strong>{item.label}</strong>
                    <small>{item.sublabel}</small>
                  </div>
                </div>
                <div className="comp-chart-bars">
                  <div className="comp-bar-line">
                    <span className="comp-bar-tag">Obra</span>
                    <div className="comp-bar-track">
                      <span
                        className="comp-bar-fill fill-monthly"
                        style={{ width: `${item.monthlyCents > 0 ? Math.max(4, obraPct) : 0}%` }}
                      />
                    </div>
                    <strong>{item.monthlyCents > 0 ? formatBRL(item.monthlyCents) : "—"}</strong>
                  </div>
                  <div className="comp-bar-line">
                    <span className="comp-bar-tag">PRICE</span>
                    <div className="comp-bar-track">
                      <span
                        className="comp-bar-fill fill-price"
                        style={{ width: `${item.firstPriceCents > 0 ? Math.max(4, pricePct) : 0}%` }}
                      />
                    </div>
                    <strong>{item.firstPriceCents > 0 ? formatBRL(item.firstPriceCents) : "—"}</strong>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="comp-chart-rows">
          {items.map((item, idx) => {
            const scale = item.priceCents / maxPrice;
            const total = item.actCents + item.monthlyTotalCents + item.annualTotalCents + item.financingCents;
            const denom = Math.max(1, item.priceCents, total);
            const wAct = (item.actCents / denom) * 100 * scale;
            const wMonthly = (item.monthlyTotalCents / denom) * 100 * scale;
            const wAnnual = (item.annualTotalCents / denom) * 100 * scale;
            const wFin = (item.financingCents / denom) * 100 * scale;
            return (
              <div className="comp-chart-row" key={item.id}>
                <div className="comp-chart-label">
                  <span className="comp-chart-idx">{String(idx + 1).padStart(2, "0")}</span>
                  <div>
                    <strong>{item.label}</strong>
                    <small>{item.sublabel}</small>
                  </div>
                </div>
                <div className="comp-chart-bars">
                  <div className="comp-stacked-line">
                    <div className="comp-stacked-track">
                      {wAct > 0 && <span style={{ width: `${Math.max(2, wAct)}%`, background: "var(--chart-act)" }} title={`Ato: ${formatBRL(item.actCents)}`} />}
                      {wMonthly > 0 && <span style={{ width: `${Math.max(2, wMonthly)}%`, background: "var(--chart-monthly)" }} title={`Mensais: ${formatBRL(item.monthlyTotalCents)}`} />}
                      {wAnnual > 0 && <span style={{ width: `${Math.max(2, wAnnual)}%`, background: "var(--chart-annual)" }} title={`Anuais: ${formatBRL(item.annualTotalCents)}`} />}
                      {wFin > 0 && <span style={{ width: `${Math.max(2, wFin)}%`, background: "var(--chart-post)" }} title={`Financiamento: ${formatBRL(item.financingCents)}`} />}
                    </div>
                    <strong>{formatBRL(item.priceCents)}</strong>
                  </div>
                </div>
              </div>
            );
          })}
          <div className="timeline-legend">
            <span><i style={{ background: "var(--chart-act)" }} /> Ato</span>
            <span><i style={{ background: "var(--chart-monthly)" }} /> Mensais</span>
            <span><i style={{ background: "var(--chart-annual)" }} /> Anuais</span>
            <span><i style={{ background: "var(--chart-post)" }} /> Financiamento</span>
          </div>
        </div>
      )}
    </section>
  );
}
