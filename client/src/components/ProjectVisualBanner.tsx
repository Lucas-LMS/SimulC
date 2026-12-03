import { useId } from "react";
import type { CatalogRegion } from "../lib/catalogFilters";

interface Props {
  region: CatalogRegion;
  coverUrl?: string;
  projectName: string;
  compact?: boolean;
}

/**
 * Arte arquitetônica editorial por macrorregião quando não há capa local do Book extraída.
 * Quando o corretor vincula seus Books locais na Biblioteca, exibe a capa real em cache local.
 */
export default function ProjectVisualBanner({ region, coverUrl, projectName, compact }: Props) {
  const gradId = useId().replace(/:/g, "");

  if (coverUrl) {
    return (
      <div className={`project-art-layer has-photo ${compact ? "compact" : ""}`}>
        <img src={coverUrl} alt={`Capa de referência de ${projectName}`} loading="lazy" decoding="async" />
        <div className="project-art-scrim" aria-hidden="true" />
        {!compact && <div className="project-art-frame" aria-hidden="true" />}
      </div>
    );
  }

  const isPorto = region === "Porto Maravilha/Centro";
  const isNiteroi = region === "Niterói";
  const isOeste = region === "Zona Sudoeste" || region === "Zona Oeste";

  return (
    <div className={`project-art-layer ${compact ? "compact" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 420 190" preserveAspectRatio="xMidYMid slice" className="project-art-svg">
        <defs>
          <linearGradient id={`sky-${gradId}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={isPorto ? "#0f282f" : isNiteroi ? "#10303f" : isOeste ? "#18332c" : "#15302e"} />
            <stop offset="55%" stopColor={isPorto ? "#18414a" : isNiteroi ? "#1c485a" : isOeste ? "#244c40" : "#214641"} />
            <stop offset="100%" stopColor={isPorto ? "#235861" : isNiteroi ? "#265e70" : isOeste ? "#2f5f4f" : "#2b5650"} />
          </linearGradient>
        </defs>
        <rect width="420" height="190" fill={`url(#sky-${gradId})`} />
        {/* Grade arquitetônica hairline */}
        <g stroke="rgba(255,255,255,0.065)" strokeWidth="1">
          <line x1="0" y1="48" x2="420" y2="48" />
          <line x1="0" y1="96" x2="420" y2="96" />
          <line x1="0" y1="144" x2="420" y2="144" />
          <line x1="84" y1="0" x2="84" y2="190" />
          <line x1="168" y1="0" x2="168" y2="190" />
          <line x1="252" y1="0" x2="252" y2="190" />
          <line x1="336" y1="0" x2="336" y2="190" />
        </g>
        {/* Anéis concêntricos arquitetônicos + sol areia */}
        <circle cx="352" cy="52" r="56" fill="none" stroke="rgba(226,184,132,0.12)" strokeWidth="1" />
        <circle cx="352" cy="52" r="36" fill="rgba(216,169,115,0.14)" stroke="rgba(226,184,132,0.18)" strokeWidth="1" />
        <circle cx="352" cy="52" r="17" fill="rgba(229,187,138,0.22)" />
        {/* Silhuetas arquitetônicas temáticas */}
        {isPorto ? (
          <g>
            <path d="M0 154 Q110 132 230 148 T420 140 L420 190 L0 190 Z" fill="rgba(8,22,26,0.44)" />
            <rect x="44" y="72" width="38" height="88" rx="2" fill="rgba(255,255,255,0.10)" />
            <rect x="92" y="52" width="46" height="108" rx="2" fill="rgba(255,255,255,0.14)" />
            <rect x="148" y="84" width="32" height="76" rx="2" fill="rgba(255,255,255,0.09)" />
            <path d="M206 146 L268 116 L354 126 L382 146 Z" fill="rgba(226,184,132,0.20)" />
            <path d="M0 166 Q105 156 210 166 T420 164" fill="none" stroke="rgba(226,184,132,0.46)" strokeWidth="1.4" />
          </g>
        ) : isNiteroi ? (
          <g>
            <path d="M0 144 Q140 116 260 144 T420 136 L420 190 L0 190 Z" fill="rgba(8,25,33,0.46)" />
            <path d="M238 116 L316 116 L297 137 L256 137 Z" fill="rgba(226,184,132,0.24)" />
            <rect x="272" y="137" width="8" height="23" fill="rgba(255,255,255,0.16)" />
            <rect x="52" y="64" width="40" height="92" rx="2" fill="rgba(255,255,255,0.12)" />
            <rect x="102" y="80" width="34" height="76" rx="2" fill="rgba(255,255,255,0.09)" />
            <path d="M0 164 Q105 154 210 164 T420 162" fill="none" stroke="rgba(138,219,194,0.46)" strokeWidth="1.4" />
          </g>
        ) : isOeste ? (
          <g>
            <path d="M0 146 Q95 102 195 138 Q295 110 420 142 L420 190 L0 190 Z" fill="rgba(10,27,22,0.46)" />
            <rect x="64" y="68" width="44" height="90" rx="2" fill="rgba(255,255,255,0.12)" />
            <rect x="118" y="56" width="48" height="102" rx="2" fill="rgba(255,255,255,0.15)" />
            <rect x="176" y="82" width="36" height="76" rx="2" fill="rgba(255,255,255,0.09)" />
            <path d="M0 168 Q120 158 240 166 T420 162" fill="none" stroke="rgba(226,184,132,0.46)" strokeWidth="1.4" />
          </g>
        ) : (
          <g>
            <path d="M0 152 L420 138 L420 190 L0 190 Z" fill="rgba(9,24,22,0.44)" />
            <rect x="40" y="76" width="36" height="84" rx="2" fill="rgba(255,255,255,0.11)" />
            <rect x="86" y="52" width="46" height="108" rx="2" fill="rgba(255,255,255,0.15)" />
            <rect x="142" y="70" width="38" height="90" rx="2" fill="rgba(255,255,255,0.10)" />
            <rect x="190" y="92" width="44" height="68" rx="2" fill="rgba(226,184,132,0.18)" />
            <line x1="20" y1="164" x2="400" y2="164" stroke="rgba(226,184,132,0.44)" strokeWidth="1.4" />
          </g>
        )}
      </svg>
      <div className="project-art-scrim" aria-hidden="true" />
      {!compact && <div className="project-art-frame" aria-hidden="true" />}
    </div>
  );
}
