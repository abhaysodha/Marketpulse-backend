import axios from 'axios';

const sources = [
  { url: 'https://public.fyers.in/sym_details/NSE_CM.csv', exchange: 'NSE', segment: 'CM' },
  { url: 'https://public.fyers.in/sym_details/BSE_CM.csv', exchange: 'BSE', segment: 'CM' },
  { url: 'https://public.fyers.in/sym_details/NSE_FO.csv', exchange: 'NSE', segment: 'FO' }
];

let cache = { loadedAt: 0, symbols: [] };
const cacheMs = 24 * 60 * 60 * 1000;

function parseLine(line, source) {
  const parts = line.split(',');
  const symbol = parts[9]?.trim();
  if (!symbol) return null;

  return {
    fyToken: parts[0]?.trim(),
    name: parts[1]?.trim(),
    symbol,
    exchange: source.exchange,
    segment: source.segment,
    shortName: parts[13]?.trim() || symbol.split(':')[1],
    strike: Number(parts[15]),
    optionType: parts[16]?.trim(),
    label: `${parts[13]?.trim() || symbol} - ${parts[1]?.trim()}`
  };
}

async function loadSymbolMaster() {
  if (Date.now() - cache.loadedAt < cacheMs && cache.symbols.length) {
    return cache.symbols;
  }

  const responses = await Promise.allSettled(
    sources.map((source) =>
      axios.get(source.url, { timeout: 15000 }).then((response) => ({
        source,
        text: response.data
      }))
    )
  );

  const symbols = responses
    .filter((result) => result.status === 'fulfilled')
    .flatMap((result) =>
      String(result.value.text)
        .split(/\r?\n/)
        .map((line) => parseLine(line, result.value.source))
        .filter(Boolean)
    );

  if (symbols.length) {
    cache = { loadedAt: Date.now(), symbols };
  }
  return cache.symbols;
}

export async function warmSymbolCache() {
  await loadSymbolMaster();
  return cache.symbols.length;
}

function scoreSymbol(item, query) {
  const q = query.toLowerCase();
  const shortName = item.shortName.toLowerCase();
  const symbol = item.symbol.toLowerCase();
  const name = item.name.toLowerCase();

  let score = 0;
  if (shortName === q || symbol === q) score = 100;
  else if (shortName.startsWith(q)) score = 80;
  else if (symbol.includes(`:${q}`)) score = 70;
  else if (name.startsWith(q)) score = 60;
  else if (shortName.includes(q)) score = 45;
  else if (name.includes(q)) score = 30;
  if (!score) return 0;
  if (item.symbol.startsWith('NSE:')) score += 8;
  if (item.symbol.endsWith('-EQ')) score += 6;
  if (item.segment === 'CM') score += 4;
  return score;
}

export async function searchSymbols(query, limit = 8) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];

  const symbols = await loadSymbolMaster();
  return symbols
    .map((item) => ({ item, score: scoreSymbol(item, q) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.item.symbol.localeCompare(b.item.symbol))
    .slice(0, limit)
    .map((entry) => entry.item);
}

export async function findSymbol(symbol) {
  const target = String(symbol || '').toUpperCase().trim();
  if (!target) return null;
  const symbols = await loadSymbolMaster();
  return symbols.find((item) => item.symbol === target) || null;
}
