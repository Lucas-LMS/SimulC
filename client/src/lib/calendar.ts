export interface FollowUpIcsParams {
  title: string;
  description?: string;
  dateIso: string;
  uid?: string;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const formatCompactUtcDate = (date: Date): string => {
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
};

const formatUtcDtstamp = (now = new Date()): string =>
  now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

const parseAndAddOneDay = (dateIso: string): { startCompact: string; endCompact: string; normalizedIso: string } => {
  const trimmed = dateIso.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) {
    throw new Error("Data inválida para agenda (.ics): esperado formato YYYY-MM-DD.");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const startUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    startUtc.getUTCFullYear() !== year ||
    startUtc.getUTCMonth() !== month - 1 ||
    startUtc.getUTCDate() !== day
  ) {
    throw new Error("Data inexistente para agenda (.ics).");
  }
  const endUtc = new Date(Date.UTC(year, month - 1, day + 1));
  return {
    startCompact: formatCompactUtcDate(startUtc),
    endCompact: formatCompactUtcDate(endUtc),
    normalizedIso: trimmed,
  };
};

/** Escapa caracteres reservados da propriedade TEXT segundo a RFC 5545 (\, \n, ;, ,). */
const escapeIcsText = (value: string): string =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");

/**
 * Gera o conteúdo de um evento de dia inteiro (`VALUE=DATE`) válido pela RFC 5545
 * para importação em Google Calendar, Apple Calendar ou Outlook.
 */
export const buildFollowUpIcs = ({
  title,
  description = "",
  dateIso,
  uid,
}: FollowUpIcsParams): string => {
  const { startCompact, endCompact } = parseAndAddOneDay(dateIso);
  const safeUid = (
    uid?.trim() ||
    `simulc-${startCompact}-${globalThis.crypto?.randomUUID?.() ?? Date.now()}@simulc`
  ).replace(/[\r\n]+/g, "");
  const safeTitle = escapeIcsText(title.trim() || "Retorno SimulC");
  const safeDescription = description.trim() ? escapeIcsText(description.trim()) : "";

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SimulC//Real Estate Intelligence//PT",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${safeUid}`,
    `DTSTAMP:${formatUtcDtstamp()}`,
    `DTSTART;VALUE=DATE:${startCompact}`,
    `DTEND;VALUE=DATE:${endCompact}`,
    `SUMMARY:${safeTitle}`,
    ...(safeDescription ? [`DESCRIPTION:${safeDescription}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${lines.join("\r\n")}\r\n`;
};

/** Dispara o download de um arquivo `.ics` no navegador e libera o object URL em seguida. */
export const downloadFollowUpIcs = (params: FollowUpIcsParams): void => {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const { normalizedIso } = parseAndAddOneDay(params.dateIso);
  const content = buildFollowUpIcs(params);
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `simulc-followup-${normalizedIso}.ics`;
  try {
    document.body?.appendChild?.(anchor);
    anchor.click();
  } finally {
    anchor.remove?.();
    if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } else {
      URL.revokeObjectURL(url);
    }
  }
};
