import { useMemo, useState } from "react";
import { ArrowRight, CalendarDays, Compass, ExternalLink, MapPin, Sparkles, Store } from "lucide-react";
import type { ProjectShowcaseGroup } from "../lib/catalogGroups";
import type { BrokerStandItem } from "../lib/models";
import { formatBRL } from "../lib/money";
import { minimumActForPrice } from "../lib/calculator";
import { normalizeCatalogKey } from "../lib/materials";
import ProjectVisualBanner from "./ProjectVisualBanner";

interface MapPoint {
  x: number;
  y: number;
  zoneLabel: string;
}

const NEIGHBORHOOD_COORDS: Array<{ match: RegExp; x: number; y: number; zoneLabel: string }> = [
  { match: /recreio|pontal|prainha/i, x: 122, y: 374, zoneLabel: "Recreio" },
  { match: /barra\s*ol[ií]mpica|metropolitan/i, x: 248, y: 332, zoneLabel: "Barra Olímpica" },
  { match: /jacarepagu[aá]|taquara|freguesia|curicica/i, x: 286, y: 274, zoneLabel: "Jacarepaguá" },
  { match: /rocha\s*miranda/i, x: 356, y: 176, zoneLabel: "Rocha Miranda" },
  { match: /iraj[aá]|ra[ií]zes|ginga|samba/i, x: 404, y: 152, zoneLabel: "Irajá" },
  { match: /piedade/i, x: 416, y: 214, zoneLabel: "Piedade" },
  { match: /cachambi/i, x: 458, y: 222, zoneLabel: "Cachambi" },
  { match: /olaria/i, x: 484, y: 174, zoneLabel: "Olaria" },
  { match: /ramos|leopoldina/i, x: 496, y: 196, zoneLabel: "Ramos" },
  { match: /bonsucesso/i, x: 510, y: 218, zoneLabel: "Bonsucesso" },
  { match: /s[aã]o\s*crist[oó]v[aã]o|cartola|luzes|candeeiro|lamparina/i, x: 534, y: 266, zoneLabel: "São Cristóvão" },
  { match: /santo\s*cristo|porto|centro|ciata|arcos|ivone|heitor|pixinguinha|farol|er[eê]/i, x: 568, y: 286, zoneLabel: "Porto Maravilha" },
  { match: /niter[oó]i|pier|guanabara|orla\s*central/i, x: 678, y: 282, zoneLabel: "Niterói" },
];

const resolveProjectCoord = (group: ProjectShowcaseGroup): MapPoint => {
  const haystack = `${group.neighborhood ?? ""} ${group.project} ${group.region}`;
  for (const entry of NEIGHBORHOOD_COORDS) {
    if (entry.match.test(haystack)) {
      return { x: entry.x, y: entry.y, zoneLabel: entry.zoneLabel };
    }
  }
  if (group.region === "Niterói") return { x: 680, y: 286, zoneLabel: "Niterói" };
  if (group.region === "Porto Maravilha/Centro") return { x: 568, y: 286, zoneLabel: "Porto Maravilha" };
  if (group.region === "Zona Sudoeste") return { x: 248, y: 332, zoneLabel: "Zona Sudoeste" };
  if (group.region === "Zona Oeste") return { x: 184, y: 356, zoneLabel: "Zona Oeste" };
  return { x: 444, y: 204, zoneLabel: "Zona Norte" };
};

const resolveStandCoord = (stand: BrokerStandItem, index: number): MapPoint => {
  const haystack = `${stand.name} ${stand.region} ${stand.address}`;
  for (const entry of NEIGHBORHOOD_COORDS) {
    if (entry.match.test(haystack)) {
      return { x: entry.x + ((index % 3) - 1) * 14, y: entry.y - 16, zoneLabel: entry.zoneLabel };
    }
  }
  return { x: 560 + index * 18, y: 262, zoneLabel: stand.region || "RJ" };
};

const mapsSearchUrl = (group: ProjectShowcaseGroup): string => {
  const city = group.region === "Niterói" ? "Niterói RJ" : "Rio de Janeiro RJ";
  const query = [group.project, group.neighborhood ?? "", city].filter(Boolean).join(" ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
};

interface Props {
  groups: ProjectShowcaseGroup[];
  stands?: BrokerStandItem[];
  projectCovers?: Record<string, string>;
  onOpenProject: (projectName: string) => void;
  onSimulate: (unitId: string) => void;
}

export default function CatalogMapView({ groups, stands = [], projectCovers, onOpenProject, onSimulate }: Props) {
  const [selectedName, setSelectedName] = useState<string | null>(groups[0]?.project ?? null);
  const [showStands, setShowStands] = useState(stands.length > 0);

  const pins = useMemo(() => {
    const countsByAnchor = new Map<string, number>();
    return groups.map((group) => {
      const base = resolveProjectCoord(group);
      const anchorKey = `${base.x}:${base.y}`;
      const idx = countsByAnchor.get(anchorKey) ?? 0;
      countsByAnchor.set(anchorKey, idx + 1);
      // Espalha suavemente em espiral quando há vários empreendimentos no mesmo bairro
      const angle = idx * 2.1;
      const radius = idx === 0 ? 0 : 14 + Math.min(idx, 6) * 5;
      const x = Math.max(46, Math.min(754, Math.round(base.x + Math.cos(angle) * radius)));
      const y = Math.max(46, Math.min(410, Math.round(base.y + Math.sin(angle) * radius)));
      return { group, x, y, zoneLabel: base.zoneLabel };
    });
  }, [groups]);

  const activePin = useMemo(() => {
    if (!pins.length) return null;
    return pins.find((p) => p.group.project === selectedName) ?? pins[0];
  }, [pins, selectedName]);

  const activeLeadUnit = activePin
    ? activePin.group.units.find((u) => u.active !== false) ?? activePin.group.units[0]
    : null;

  const activeCover = activePin ? projectCovers?.[normalizeCatalogKey(activePin.group.project)] : undefined;

  return (
    <div className="catalog-map-layout">
      <div className="panel catalog-map-stage">
        <div className="catalog-map-toolbar">
          <div className="catalog-map-legend">
            <span className="map-legend-item">
              <i className="map-dot stage-launch" /> Lançamento
            </span>
            <span className="map-legend-item">
              <i className="map-dot stage-construction" /> Em obras
            </span>
            <span className="map-legend-item">
              <i className="map-dot stage-ready" /> Pronto
            </span>
            {stands.length > 0 && (
              <label className="map-stand-toggle">
                <input type="checkbox" checked={showStands} onChange={(e) => setShowStands(e.target.checked)} />
                <Store size={13} /> Stands ({stands.length})
              </label>
            )}
          </div>
          <span className="map-count-pill">
            <Compass size={13} /> {pins.length} {pins.length === 1 ? "empreendimento" : "empreendimentos"} no mapa
          </span>
        </div>

        <div className="catalog-map-canvas-wrap">
          <svg
            viewBox="0 0 800 450"
            className="catalog-map-svg"
            role="img"
            aria-label="Mapa esquemático editorial dos empreendimentos no Rio de Janeiro e Niterói"
          >
            <defs>
              <pattern id="simulc-map-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(23, 56, 55, 0.055)" strokeWidth="1" />
              </pattern>
              <linearGradient id="simulc-water" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#d7e7e6" />
                <stop offset="100%" stopColor="#c4dad9" />
              </linearGradient>
            </defs>

            {/* Oceano / Baía de Guanabara */}
            <rect width="800" height="450" fill="url(#simulc-water)" />
            <rect width="800" height="450" fill="url(#simulc-map-grid)" />

            {/* Massa continental Rio de Janeiro (Oeste, Norte, Centro, Sul) */}
            <path
              d="M 18 82 L 538 72 L 552 140 L 538 192 L 568 238 L 598 286 L 592 332 L 538 352 L 456 368 L 368 386 L 266 394 L 166 404 L 54 404 L 18 356 Z"
              fill="#f4efe6"
              stroke="#b7c8c5"
              strokeWidth="1.5"
            />

            {/* Niterói / Leste da Baía */}
            <path
              d="M 642 118 L 786 118 L 786 382 L 664 366 L 638 318 L 650 264 L 626 210 Z"
              fill="#f4efe6"
              stroke="#b7c8c5"
              strokeWidth="1.5"
            />

            {/* Lagoa de Jacarepaguá e Marapendi */}
            <ellipse cx="222" cy="366" rx="54" ry="12" fill="#cce0df" opacity="0.85" />
            <ellipse cx="326" cy="364" rx="28" ry="9" fill="#cce0df" opacity="0.8" />

            {/* Ponte Rio–Niterói */}
            <path
              d="M 558 264 Q 612 246 654 266"
              fill="none"
              stroke="#c08a58"
              strokeWidth="2.2"
              strokeDasharray="5 4"
            />
            <text x="606" y="244" textAnchor="middle" className="map-water-label">
              Ponte Rio–Niterói
            </text>

            {/* Vias estruturais sutis (Av. Brasil / Linha Amarela / Av. das Américas) */}
            <path
              d="M 140 144 Q 320 148 538 256"
              fill="none"
              stroke="rgba(23, 56, 55, 0.14)"
              strokeWidth="2"
            />
            <path
              d="M 76 384 Q 210 358 340 344 Q 422 292 496 206"
              fill="none"
              stroke="rgba(23, 56, 55, 0.14)"
              strokeWidth="1.6"
              strokeDasharray="3 3"
            />

            {/* Rótulos geográficos */}
            <text x="614" y="182" textAnchor="middle" className="map-water-title">
              BAÍA DE GUANABARA
            </text>
            <text x="414" y="424" textAnchor="middle" className="map-water-title">
              OCEANO ATLÂNTICO
            </text>
            <text x="122" y="346" textAnchor="middle" className="map-zone-label">
              RECREIO
            </text>
            <text x="262" y="294" textAnchor="middle" className="map-zone-label">
              BARRA OLÍMPICA
            </text>
            <text x="286" y="236" textAnchor="middle" className="map-zone-label">
              JACAREPAGUÁ
            </text>
            <text x="432" y="108" textAnchor="middle" className="map-zone-label">
              ZONA NORTE
            </text>
            <text x="562" y="328" textAnchor="middle" className="map-zone-label">
              PORTO / CENTRO
            </text>
            <text x="716" y="256" textAnchor="middle" className="map-zone-label">
              NITERÓI
            </text>

            {/* Pins de Stands cadastrados */}
            {showStands &&
              stands.map((stand, index) => {
                const pt = resolveStandCoord(stand, index);
                return (
                  <g key={stand.id} transform={`translate(${pt.x}, ${pt.y})`} className="map-stand-pin">
                    <title>{`Stand: ${stand.name} — ${stand.address || stand.region}`}</title>
                    <polygon points="0,-7 7,0 0,7 -7,0" fill="#173837" stroke="#f6f2eb" strokeWidth="1.5" />
                  </g>
                );
              })}

            {/* Pins de empreendimentos */}
            {pins.map(({ group, x, y }) => {
              const isSelected = activePin?.group.project === group.project;
              const stageClass = `stage-${group.stage}`;
              return (
                <g
                  key={group.project}
                  transform={`translate(${x}, ${y})`}
                  className={`map-project-pin ${stageClass} ${isSelected ? "selected" : ""}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${group.project} — ${group.region}${group.minPriceCents ? ` a partir de ${formatBRL(group.minPriceCents)}` : ""}`}
                  onClick={() => setSelectedName(group.project)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setSelectedName(group.project);
                    }
                  }}
                >
                  <title>
                    {`${group.project} (${group.stageLabel})${group.minPriceCents ? ` · a partir de ${formatBRL(group.minPriceCents)}` : ""}`}
                  </title>
                  {isSelected && <circle r="19" className="map-pin-halo" />}
                  {isSelected && <circle r="13" className="map-pin-ring" />}
                  <circle r={isSelected ? 9.5 : 7} className="map-pin-core" />
                  {group.isPromotional && <circle cx="6" cy="-6" r="3" fill="#d9964e" stroke="#ffffff" strokeWidth="1" />}
                </g>
              );
            })}
          </svg>
        </div>

        <p className="catalog-map-disclaimer">
          Posição aproximada por bairro/macrorregião para leitura rápida em mesa. Use “Rota no Maps” para endereço exato
          do empreendimento ou stand.
        </p>
      </div>

      <aside className="panel catalog-map-inspector" aria-label="Detalhes do empreendimento selecionado no mapa">
        {activePin && activeLeadUnit ? (
          <>
            <div className="map-inspector-banner">
              <ProjectVisualBanner
                region={activePin.group.region}
                coverUrl={activeCover}
                projectName={activePin.group.project}
              />
              <div className="project-banner-top">
                <span className="project-region-pill">{activePin.group.stageLabel}</span>
                {activePin.group.isPromotional && (
                  <span className="project-promo-pill">
                    <Sparkles size={11} /> Promo
                  </span>
                )}
              </div>
              <div className="project-banner-title">
                <h3>{activePin.group.project}</h3>
                <p>
                  <MapPin size={12} /> {activePin.group.neighborhood || activePin.zoneLabel} · {activePin.group.region}
                </p>
              </div>
            </div>

            <div className="map-inspector-body">
              <div className="map-inspector-metrics">
                <div>
                  <small>A PARTIR DE</small>
                  <strong>
                    {activePin.group.minPriceCents !== null ? formatBRL(activePin.group.minPriceCents) : "A informar"}
                  </strong>
                  <span>
                    {activePin.group.minPriceCents !== null
                      ? `Ato mín. ${formatBRL(minimumActForPrice(activePin.group.minPriceCents))}`
                      : "Confirmar tabela"}
                  </span>
                </div>
                <div>
                  <small>PREVISÃO DE ENTREGA</small>
                  <strong>
                    <CalendarDays size={13} /> {activePin.group.deliveryShort}
                  </strong>
                  <span>
                    {activePin.group.monthsUntilDelivery !== null && !activePin.group.isDelivered
                      ? `~${activePin.group.monthsUntilDelivery} meses até as chaves`
                      : activePin.group.areaSummary || "—"}
                  </span>
                </div>
                <div>
                  <small>VALOR REFERENCIAL / M²</small>
                  <strong>
                    {activePin.group.minPricePerM2Cents !== null
                      ? `${formatBRL(activePin.group.minPricePerM2Cents)}/m²`
                      : "Sob consulta"}
                  </strong>
                  <span>{activePin.group.areaSummary || "Metragem a confirmar"}</span>
                </div>
                <div>
                  <small>OPÇÕES NO CATÁLOGO</small>
                  <strong>{activePin.group.units.length} variante(s)</strong>
                  <span>{activePin.group.neighborhood || activePin.zoneLabel}</span>
                </div>
              </div>

              {activePin.group.typologyChips.length > 0 && (
                <div className="project-typology-chips">
                  {activePin.group.typologyChips.map((chip) => (
                    <span key={chip} className="typology-chip">
                      {chip}
                    </span>
                  ))}
                </div>
              )}

              <div className="map-inspector-actions">
                <button
                  type="button"
                  className="button button-primary button-small"
                  disabled={activeLeadUnit.active === false}
                  onClick={() => onSimulate(activeLeadUnit.id)}
                >
                  Simular <ArrowRight size={13} />
                </button>
                <button
                  type="button"
                  className="button button-quiet button-small"
                  onClick={() => onOpenProject(activePin.group.project)}
                >
                  Ver ficha ({activePin.group.units.length})
                </button>
                <a
                  href={mapsSearchUrl(activePin.group)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="button button-quiet button-small"
                >
                  Rota no Maps <ExternalLink size={12} />
                </a>
              </div>

              {pins.length > 1 && (
                <div className="map-inspector-list">
                  <small className="eyebrow">OUTROS NO MAPA ({pins.length - 1})</small>
                  <div className="map-quick-list">
                    {pins
                      .filter(({ group }) => group.project !== activePin.group.project)
                      .map(({ group }) => (
                        <button
                          key={group.project}
                          type="button"
                          className="map-quick-row"
                          onClick={() => setSelectedName(group.project)}
                        >
                          <span>
                            <strong>{group.project}</strong>
                            <small>{group.neighborhood || group.region}</small>
                          </span>
                          <em>{group.minPriceCents !== null ? formatBRL(group.minPriceCents) : "—"}</em>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="catalog-empty">
            <Compass size={20} />
            <p>Nenhum empreendimento disponível no mapa com os filtros atuais.</p>
          </div>
        )}
      </aside>
    </div>
  );
}
