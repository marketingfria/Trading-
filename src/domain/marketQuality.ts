/**
 * Motor puro de calidad e integridad de datos de mercado (Fase 3: Motor).
 * Cero dependencias de red, Node.js o React — 100% portable a Kotlin/Python.
 */

import {
  type Candle,
  type DataQualityReport,
  type Timeframe,
  type TimeframeSeries,
  type TradingPair,
} from './contracts';
import { TIMEFRAME_ORDER, TIMEFRAME_SPECS } from './registry';
import { validateCandle } from './validators';

const MAX_INTRA_BAR_SWING_RATIO = 0.45; // >45% intra-bar range flags likely feed glitch

export function assessCandleSeriesQuality(
  pair: TradingPair,
  timeframe: Timeframe,
  rawCandles: Candle[],
  nowMs: number,
  source: TimeframeSeries['source'] = 'public_feed'
): TimeframeSeries {
  const spec = TIMEFRAME_SPECS[timeframe];
  const anomalies: string[] = [];
  const validClosed: Candle[] = [];
  let unclosedDropped = 0;

  for (const c of rawCandles) {
    if (c.pair !== pair) {
      anomalies.push(`Par inesperado en serie: ${c.pair} (esperado ${pair}).`);
      continue;
    }
    const effectivelyClosed = c.closed && c.closeTimeMs <= nowMs;
    if (!effectivelyClosed) {
      unclosedDropped += 1;
      continue;
    }

    const check = validateCandle({ ...c, closed: true }, timeframe);
    if (!check.valid) {
      anomalies.push(`Vela descartada (${new Date(c.openTimeMs).toISOString()}): ${check.errors[0]}`);
      continue;
    }

    const swingRatio = (c.high - c.low) / c.low;
    if (Number.isFinite(swingRatio) && swingRatio > MAX_INTRA_BAR_SWING_RATIO) {
      anomalies.push(
        `Anomalía de volatilidad intra-vela (${(swingRatio * 100).toFixed(1)}%) en ${new Date(c.openTimeMs).toISOString()}.`
      );
    }

    validClosed.push(c);
  }

  // Sort chronologically and deduplicate identical openTimeMs
  validClosed.sort((a, b) => a.openTimeMs - b.openTimeMs);
  const deduped: Candle[] = [];
  let duplicateCount = 0;
  for (const candle of validClosed) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.openTimeMs === candle.openTimeMs) {
      duplicateCount += 1;
      deduped[deduped.length - 1] = candle;
    } else {
      deduped.push(candle);
    }
  }
  if (duplicateCount > 0) {
    anomalies.push(`${duplicateCount} vela(s) duplicada(s) consolidada(s).`);
  }

  // Continuity gap check
  let gapsCount = 0;
  for (let i = 1; i < deduped.length; i += 1) {
    const delta = deduped[i].openTimeMs - deduped[i - 1].openTimeMs;
    if (delta > spec.durationMs * 1.1) {
      const missingBars = Math.max(1, Math.round(delta / spec.durationMs) - 1);
      gapsCount += missingBars;
    }
  }
  if (gapsCount > 0) {
    anomalies.push(`Continuidad interrumpida: ${gapsCount} hueco(s) detectado(s) en ${timeframe}.`);
  }

  if (unclosedDropped > 0) {
    // Expected when an exchange returns the currently forming candle; recorded as non-fatal note only
  }

  const latest = deduped.length > 0 ? deduped[deduped.length - 1] : null;
  const latestCloseTimeMs = latest ? latest.closeTimeMs : null;
  const ageMs = latestCloseTimeMs !== null ? Math.max(0, nowMs - latestCloseTimeMs) : null;
  const freshnessOk = ageMs !== null && ageMs <= spec.maxStaleMs;
  const continuityOk = deduped.length >= 2 && gapsCount === 0;

  const hasHardIntegrityFailure = anomalies.some(
    (a) => a.startsWith('Par inesperado') || a.startsWith('Vela descartada')
  );
  const integrityOk = deduped.length > 0 && !hasHardIntegrityFailure;

  const quality: DataQualityReport = {
    pair,
    timeframe,
    totalBars: rawCandles.length,
    closedBars: deduped.length,
    integrityOk,
    continuityOk,
    freshnessOk,
    gapsCount,
    anomalies,
    latestCloseTimeMs,
    ageMs,
  };

  return {
    pair,
    timeframe,
    candles: deduped,
    quality,
    source: deduped.length > 0 ? source : 'none',
  };
}

export function isTimeframeFresh(report: DataQualityReport): boolean {
  return report.closedBars > 0 && report.integrityOk && report.freshnessOk;
}

export function summarizeSeriesReadiness(
  seriesByTf: Record<Timeframe, TimeframeSeries>
): {
  reliableForAnalysis: boolean;
  staleTimeframes: Timeframe[];
  incompleteTimeframes: Timeframe[];
  gapsTimeframes: Timeframe[];
} {
  const staleTimeframes: Timeframe[] = [];
  const incompleteTimeframes: Timeframe[] = [];
  const gapsTimeframes: Timeframe[] = [];

  for (const tf of TIMEFRAME_ORDER) {
    const q = seriesByTf[tf].quality;
    if (q.closedBars < 20 || !q.integrityOk) {
      incompleteTimeframes.push(tf);
    }
    if (!q.freshnessOk) {
      staleTimeframes.push(tf);
    }
    if (!q.continuityOk) {
      gapsTimeframes.push(tf);
    }
  }

  return {
    reliableForAnalysis: staleTimeframes.length === 0 && incompleteTimeframes.length === 0,
    staleTimeframes,
    incompleteTimeframes,
    gapsTimeframes,
  };
}
