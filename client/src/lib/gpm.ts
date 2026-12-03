import { parseMoneyInput } from "./money";

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

const normalizeWithOffsets = (value: string) => {
  let normalized = "";
  const sourceOffsets: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const normalizedCharacter = value[index].normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
    normalized += normalizedCharacter;
    for (let offset = 0; offset < normalizedCharacter.length; offset += 1) sourceOffsets.push(index);
  }
  return { normalized, sourceOffsets };
};

const LABELS = /\b(?:valor\s+(?:(?:do|de|da)\s+)?(?:imovel|financiamento|financiado|credito|unidade|contrato|prestacao|parcela)|preco\s+(?:(?:do|de|da)\s+)?(?:imovel|unidade)|valor\s+de\s+venda|preco\s+de\s+venda|renda\s+(?:bruta\s+)?familiar|renda\s+comprovada|renda\s+bruta|montante\s+(?:financiado|do\s+credito)|financiamento(?:\s+(?:caixa|estimado|habitacional|bancario|bruto)){0,2}|1\s*(?:a|ª|º|o)?\s*(?:parcela|prestacao|encargo)(?:\s+(?:price|caixa|inicial|mensal|estimada))?|primeir[oa]\s+(?:parcela|prestacao|encargo)(?:\s+(?:price|caixa|inicial|estimada|do\s+financiamento))?|prestacao\s+(?:inicial|price|mensal\s+inicial)(?:\s+(?:price|estimada))?|parcela\s+(?:inicial|price)|prazo(?:\s*\/?\s*(?:em\s*)?(?:mes(?:es)?|anos?)|\s+(?:(?:do|da|de)\s+)?(?:financiamento|amortizacao|simulacao|contrato|total))?|quantidade\s+de\s+(?:parcelas|prestacoes)|numero\s+de\s+(?:parcelas|prestacoes)|periodo\s+de\s+financiamento|linha\s+de\s+credito|programa\s+habitacional|linha|sistema\s+de\s+amortizacao|sistema|taxa(?:\s+de\s+juros)?|juros\s+nominais|(?:valor\s+do\s+)?subsidio|taxas\s+e\s+encargos|encargos\s+totais|tarifas\s+e\s+encargos|tarifas|cota\s+(?:de\s+)?financiamento|percentual\s+financiado|cota|comprometimento\s+(?:de\s+renda)?|renda\s+comprometida)\b/i;

const PII_STOP = /(?:\b(?:cpf|cnpj|data\s+de\s+nascimento|nascimento|telefone|celular|whatsapp|e-?mail|observaco(?:es)?|observacao|notas?\s*:|obs\.?\s*:|assinatura|proponente|comprador(?:es)?|nome\s+(?:do\s+)?cliente)\b|\b\d{3}\.?\d{3}\.?\d{3}-\d{2}\b)/i;

const MAX_VALUE_CAPTURE_CHARS = 160;

const valueFor = (
  text: string,
  pattern: RegExp,
  options?: { requireDigits?: boolean; preferDigits?: boolean },
): string => {
  const { normalized, sourceOffsets } = normalizeWithOffsets(text);
  const matches = [...normalized.matchAll(pattern)];
  let firstNonEmpty = "";
  for (const match of matches) {
    const normalizedStart = (match.index ?? 0) + match[0].length;
    const afterNormalized = normalized.slice(normalizedStart);
    const nextLabelIdx = afterNormalized.search(LABELS);
    const piiIdx = afterNormalized.search(PII_STOP);
    let stopRel = afterNormalized.length;
    if (nextLabelIdx >= 0) stopRel = Math.min(stopRel, nextLabelIdx);
    if (piiIdx >= 0) stopRel = Math.min(stopRel, piiIdx);
    const normalizedEnd = normalizedStart + stopRel;

    const start = sourceOffsets[normalizedStart] ?? text.length;
    const end = sourceOffsets[normalizedEnd] ?? text.length;
    let slice = text.slice(start, end);
    const blankIdx = slice.search(/\r?\n\s*\r?\n/);
    if (blankIdx >= 0) slice = slice.slice(0, blankIdx);

    const lines = slice.split(/\r?\n/);
    const firstLine = lines[0].replace(/^\s*[:?\-–—=|•·,]*\s*/, "").trim();
    const candidate = firstLine || (lines[1] ? lines[1].replace(/^\s*[:?\-–—=|•·,]*\s*/, "").trim() : "");
    const value = candidate.slice(0, MAX_VALUE_CAPTURE_CHARS).trim();
    if (!value) continue;

    if (!firstNonEmpty) firstNonEmpty = value;
    if (options?.requireDigits || options?.preferDigits) {
      if (/\d/.test(value)) return value;
      continue;
    }
    return value;
  }
  return options?.preferDigits ? firstNonEmpty : "";
};

// Accepts Portuguese and dot-decimal monetary forms, prioritizing explicit R$ amounts over leading years/codes.
const CURRENCY_TOKEN = /R\$\s*-?\s*(?:\d{1,3}(?:[., ]\d{3})+|\d+(?:\.\d{3})*)(?:[,.]\d{1,2}(?!\d))?/i;
const PLAIN_NUMBER_TOKEN = /-?\s*(?:\d{1,3}(?:[., ]\d{3})+|\d+(?:\.\d{3})*)(?:[,.]\d{1,2}(?!\d))?/i;

const numberFrom = (value: string): number | null => {
  const currencyMatch = value.match(CURRENCY_TOKEN);
  if (currencyMatch) return parseMoneyInput(currencyMatch[0]);
  const match = value.match(PLAIN_NUMBER_TOKEN);
  return match ? parseMoneyInput(match[0]) : null;
};

const parseTermMonths = (termText: string): number | null => {
  const normalized = normalize(termText);
  const explicit = normalized.match(/(\d{1,4})\s*(mes(?:es)?|anos?)\b/);
  if (explicit) {
    const qty = Number(explicit[1]);
    if (!Number.isFinite(qty) || qty <= 0) return null;
    return explicit[2].startsWith("ano") ? qty * 12 : qty;
  }
  const fallback = normalized.match(/\d{1,4}/);
  if (!fallback) return null;
  const qty = Number(fallback[0]);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  return /\bano?s?\b/.test(normalized) && qty <= 50 ? qty * 12 : qty;
};

const textOrNull = (value: string) => value.trim() || null;
const percentFrom = (value: string): number | null => {
  const match = value.match(/\d{1,3}(?:[,.]\d{1,2})?/);
  if (!match) return null;
  const parsed = Number(match[0].replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
};

export interface GpmSuggestions {
  propertyPriceCents: number | null; familyIncomeCents: number | null; financingAmountCents: number | null;
  firstInstallmentCents: number | null; termMonths: number | null; financingLine: string | null;
  financingSystem: string | null; rate: string | null; subsidyCents: number | null; fees: string | null;
  quotaPercent: number | null; incomeCommitmentPercent: number | null;
}

/** Only labelled GPM/PRICE fields are retained; raw OCR (including any CPF-like text) is discarded by the caller. */
export const parseGpmText = (text: string): GpmSuggestions => {
  const propertyPrice = valueFor(text, /(?:valor\s+(?:(?:do|de)\s+)?imovel|preco\s+(?:do\s+)?imovel|valor\s+de\s+venda|preco\s+de\s+venda|valor\s+da\s+unidade|valor\s+do\s+contrato)\b/gi, { requireDigits: true });
  const income = valueFor(text, /(?:renda\s+(?:bruta\s+)?familiar|renda\s+comprovada|renda\s+bruta)\b/gi, { requireDigits: true });
  const financing = valueFor(text, /(?:valor\s+(?:(?:do|de)\s+)?financiamento|valor\s+financiado|valor\s+(?:do\s+)?credito|montante\s+(?:financiado|do\s+credito)|financiamento(?:\s+(?:caixa|estimado|habitacional|bancario|bruto)){0,2})\b/gi, { requireDigits: true });
  const firstInstallment = valueFor(text, /(?:1\s*(?:a|ª|º|o)?\s*(?:parcela|prestacao|encargo)(?:\s+(?:price|caixa|inicial|mensal|estimada))?|primeir[oa]\s+(?:parcela|prestacao|encargo)(?:\s+(?:price|caixa|inicial|estimada|do\s+financiamento))?|prestacao\s+(?:inicial|price|mensal\s+inicial)(?:\s+(?:price|estimada))?|(?:valor\s+(?:da\s+)?)?prestacao\s+(?:inicial|price)|parcela\s+(?:inicial|price)|valor\s+(?:da\s+)?parcela\s+price)\b/gi, { requireDigits: true });
  const term = valueFor(text, /(?:prazo(?:\s+(?:(?:do|da|de)\s+)?(?:financiamento|amortizacao|simulacao|contrato|total))?|prazo\s*\/?\s*(?:em\s*)?(?:mes(?:es)?|anos?)|quantidade\s+de\s+(?:parcelas|prestacoes)|numero\s+de\s+(?:parcelas|prestacoes)|periodo\s+de\s+financiamento)\b/gi, { requireDigits: true });
  const line = valueFor(text, /(?:linha\s+de\s+credito|programa\s+habitacional|linha)\b/gi);
  const system = valueFor(text, /(?:sistema\s+de\s+amortizacao|sistema)\b/gi);
  const rate = valueFor(text, /(?:taxa(?:\s+de\s+juros)?|juros\s+nominais)\b/gi, { preferDigits: true });
  const subsidy = valueFor(text, /(?:valor\s+do\s+)?subsidio\b/gi, { requireDigits: true });
  const fees = valueFor(text, /(?:taxas\s+e\s+encargos|encargos\s+totais|tarifas\s+e\s+encargos|tarifas)\b/gi);
  const quota = valueFor(text, /(?:cota\s+(?:de\s+)?financiamento|percentual\s+financiado|cota)\b/gi, { requireDigits: true });
  const commitment = valueFor(text, /(?:comprometimento\s+(?:de\s+renda)?|renda\s+comprometida)\b/gi, { requireDigits: true });
  const termMonths = parseTermMonths(term);
  const rawLineValue = textOrNull(line);
  const normalizedLine = normalize(rawLineValue ?? "");
  const lineValue = normalizedLine.includes("mcmv") ? "Minha Casa, Minha Vida" : normalizedLine.includes("sbpe") ? "SBPE" : rawLineValue;
  const systemValue = textOrNull(system);
  const textAll = normalize(text);
  const hasSacSystemHint =
    /(?:sistema(?:\s+de\s+amortizacao)?|amortizacao(?:\s+constante)?|tabela|modalidade|simulacao)\b[^.\n]{0,30}\bsac\b|\bsac\b[^.\n]{0,30}\b(?:sistema|amortizacao|constante|tabela|tr|ipca)\b/i.test(
      textAll,
    ) && !/\bsac\s*(?:caixa\s*)?(?::\s*)?0800\b/i.test(textAll);
  const fallbackSystem = hasSacSystemHint
    ? "SAC"
    : /\bprice\b/i.test(textAll)
      ? "PRICE"
      : null;
  return {
    propertyPriceCents: numberFrom(propertyPrice), familyIncomeCents: numberFrom(income),
    financingAmountCents: numberFrom(financing), firstInstallmentCents: numberFrom(firstInstallment),
    termMonths,
    financingLine: lineValue ?? (textAll.includes("mcmv") ? "MCMV" : textAll.includes("sbpe") ? "SBPE" : null),
    financingSystem: systemValue ?? fallbackSystem,
    rate: textOrNull(rate), subsidyCents: numberFrom(subsidy), fees: textOrNull(fees),
    quotaPercent: percentFrom(quota), incomeCommitmentPercent: percentFrom(commitment),
  };
};
