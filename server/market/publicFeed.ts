/**
 * Adaptador de lectura de datos públicos de mercado (sin claves privadas ni ejecución real).
 * - Solo consulta endpoints HTTPS públicos en lista blanca fija.
 * - Valida estrictamente par y temporalidad contra el registro del dominio.
 * - Nunca devuelve datos inventados ni presenta cotizaciones antiguas como actuales.
 */

import {
  SUPPORTED_PAIRS,
  TIMEFRAME_ORDER,
  assessCandleSeriesQuality,
  computeEngineSnapshot,
  type Candle,
  type EngineMarketSnapshot,
  type Timeframe,
  type TimeframeSeries,
  type TradingPair,
} from '../../src/domain';

const PAIR_TO_BINANCE_SYMBOL: Record<TradingPair, string> = {
  'BTC/USDT': 'BTCUSDT',
  'ETH/USDT': 'ETHUSDT',
  'SOL/USDT': 'SOLUSDT',
};

const PUBLIC_KLINES_ENDPOINTS = [
  'https://data-api.binance.vision/api/v3/klines',
  'https://api.binance.com/api/v3/klines',
] as const;

const REQUEST_TIMEOUT_MS = 7000;
const DEFAULT_LIMIT = 120;

export function parseTradingPair(raw: unknown): TradingPair | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim().toUpperCase();
  return (SUPPORTED_PAIRS as readonly string[]).includes(candidate)
    ? (candidate as TradingPair)
    : null;
}

export function parseTimeframe(raw: unknown): Timeframe | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim().toLowerCase();
  return TIMEFRAME_ORDER.includes(candidate as Timeframe) ? (candidate as Timeframe) : null;
}

function parseBinanceKlineRows(
  rows: unknown,
  pair: TradingPair,
  timeframe: Timeframe,
  nowMs: number
): Candle[] {
  if (!Array.isArray(rows)) {
    throw new Error('Formato inesperado recibido desde la fuente pública.');
  }

  const out: Candle[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const openTimeMs = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    const closeTimeMs = Number(row[6]);

    if (
      !Number.isFinite(openTimeMs) ||
      !Number.isFinite(closeTimeMs) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(volume)
    ) {
      continue;
    }

    out.push({
      pair,
      timeframe,
      openTimeMs,
      closeTimeMs,
      open,
      high,
      low,
      close,
      volume,
      closed: closeTimeMs <= nowMs,
    });
  }

  return out;
}

function buildEmptySeries(pair: TradingPair, timeframe: Timeframe, nowMs: number, reason: string): TimeframeSeries {
  const empty = assessCandleSeriesQuality(pair, timeframe, [], nowMs, 'none');
  empty.quality.anomalies = [reason];
  return empty;
}

export async function fetchPublicTimeframeSeries(
  pair: TradingPair,
  timeframe: Timeframe,
  limit = DEFAULT_LIMIT
): Promise<{ series: TimeframeSeries; error: string | null }> {
  const symbol = PAIR_TO_BINANCE_SYMBOL[pair];
  const boundedLimit = Math.max(30, Math.min(250, Math.floor(limit)));
  const nowMs = Date.now();
  let lastError = 'Fuente pública no disponible.';

  for (const baseUrl of PUBLIC_KLINES_ENDPOINTS) {
    const url = new URL(baseUrl);
    url.searchParams.set('symbol', symbol);
    url.searchParams.set('interval', timeframe);
    url.searchParams.set('limit', String(boundedLimit));

    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        lastError = `Respuesta HTTP ${response.status} desde la fuente pública.`;
        continue;
      }

      const payload: unknown = await response.json();
      const rawCandles = parseBinanceKlineRows(payload, pair, timeframe, Date.now());
      const series = assessCandleSeriesQuality(pair, timeframe, rawCandles, Date.now(), 'public_feed');
      return { series, error: null };
    } catch (err) {
      lastError =
        err instanceof Error
          ? err.name === 'TimeoutError'
            ? 'Tiempo de espera agotado consultando datos públicos.'
            : `No se pudo conectar con datos públicos (${err.message}).`
          : 'Error de red consultando datos públicos.';
    }
  }

  return {
    series: buildEmptySeries(pair, timeframe, nowMs, lastError),
    error: lastError,
  };
}

export async function fetchPublicMarketSnapshot(pair: TradingPair): Promise<EngineMarketSnapshot> {
  const nowMs = Date.now();
  const entries = await Promise.all(
    TIMEFRAME_ORDER.map(async (tf) => {
      const res = await fetchPublicTimeframeSeries(pair, tf, tf === '4h' ? 220 : 120);
      return [tf, res] as const;
    })
  );

  const seriesByTimeframe = {} as Record<Timeframe, TimeframeSeries>;
  const errors: string[] = [];
  for (const [tf, res] of entries) {
    seriesByTimeframe[tf] = res.series;
    if (res.error) errors.push(`${tf}: ${res.error}`);
  }

  const allFailed = errors.length === TIMEFRAME_ORDER.length;
  const errorMsg = allFailed
    ? 'No se pudieron obtener datos públicos en ninguna temporalidad. Verifica tu conexión.'
    : errors.length > 0
      ? `Temporalidades sin datos: ${errors.join(' · ')}`
      : null;

  return computeEngineSnapshot(
    pair,
    seriesByTimeframe,
    Date.now(),
    allFailed ? 'none' : 'public_feed',
    errorMsg
  );
}
