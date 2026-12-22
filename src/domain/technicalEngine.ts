/**
 * Motor puro de indicadores técnicos, estructura de mercado y patrones (Fase 3: Motor).
 * Implementación determinista sin dependencias de Node.js, React o red.
 * Ninguna decisión se toma con un único indicador.
 */

import {
  type Candle,
  type IndicatorSnapshot,
  type StructureBias,
  type TechnicalAgentOutput,
  type TimeframeSeries,
} from './contracts';

function lastOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  const v = values[values.length - 1];
  return Number.isFinite(v) ? v : null;
}

export function calcSMA(values: number[], period: number): number | null {
  if (period <= 0 || values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i += 1) {
    sum += values[i];
  }
  return sum / period;
}

export function calcEMASeries(values: number[], period: number): number[] {
  if (period <= 0 || values.length < period) return [];
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i += 1) {
    seed += values[i];
  }
  let ema = seed / period;
  const out: number[] = new Array(period - 1).fill(Number.NaN);
  out.push(ema);

  for (let i = period; i < values.length; i += 1) {
    ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

export function calcEMA(values: number[], period: number): number | null {
  const series = calcEMASeries(values, period);
  return lastOrNull(series);
}

/**
 * RSI con suavizado de Wilder (estándar institucional).
 */
export function calcRSISeries(closes: number[], period = 14): number[] {
  if (closes.length <= period) return [];
  const out: number[] = new Array(period).fill(Number.NaN);

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  const firstRsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  out.push(firstRsi);

  for (let i = period + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss));
  }

  return out;
}

export function calcRSI(closes: number[], period = 14): number | null {
  return lastOrNull(calcRSISeries(closes, period));
}

export function calcMACD(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): { line: number; signal: number; histogram: number } | null {
  if (closes.length < slowPeriod + signalPeriod) return null;
  const fast = calcEMASeries(closes, fastPeriod);
  const slow = calcEMASeries(closes, slowPeriod);

  const macdLine: number[] = [];
  for (let i = slowPeriod - 1; i < closes.length; i += 1) {
    const f = fast[i];
    const s = slow[i];
    if (Number.isFinite(f) && Number.isFinite(s)) {
      macdLine.push(f - s);
    }
  }
  if (macdLine.length < signalPeriod) return null;

  const signalSeries = calcEMASeries(macdLine, signalPeriod);
  const line = lastOrNull(macdLine);
  const signal = lastOrNull(signalSeries);
  if (line === null || signal === null) return null;
  return { line, signal, histogram: line - signal };
}

export function calcATR(candles: Candle[], period = 14): number | null {
  if (candles.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const curr = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prevClose),
      Math.abs(curr.low - prevClose)
    );
    trs.push(tr);
  }
  if (trs.length < period) return null;

  let atr = 0;
  for (let i = 0; i < period; i += 1) atr += trs[i];
  atr /= period;

  for (let i = period; i < trs.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

export function calcADX(candles: Candle[], period = 14): number | null {
  if (candles.length < period * 2 + 1) return null;

  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < candles.length; i += 1) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;

    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );

    trList.push(tr);
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  let trSmooth = trList.slice(0, period).reduce((a, b) => a + b, 0);
  let plusSmooth = plusDmList.slice(0, period).reduce((a, b) => a + b, 0);
  let minusSmooth = minusDmList.slice(0, period).reduce((a, b) => a + b, 0);

  const dxList: number[] = [];

  const pushDx = () => {
    if (trSmooth === 0) {
      dxList.push(0);
      return;
    }
    const plusDi = (100 * plusSmooth) / trSmooth;
    const minusDi = (100 * minusSmooth) / trSmooth;
    const denom = plusDi + minusDi;
    dxList.push(denom === 0 ? 0 : (100 * Math.abs(plusDi - minusDi)) / denom);
  };

  pushDx();
  for (let i = period; i < trList.length; i += 1) {
    trSmooth = trSmooth - trSmooth / period + trList[i];
    plusSmooth = plusSmooth - plusSmooth / period + plusDmList[i];
    minusSmooth = minusSmooth - minusSmooth / period + minusDmList[i];
    pushDx();
  }

  if (dxList.length < period) return null;
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i += 1) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }
  return Math.max(0, Math.min(100, adx));
}

export function calcBollinger(
  closes: number[],
  period = 20,
  stdMult = 2
): { upper: number; middle: number; lower: number } | null {
  if (closes.length < period) return null;
  const slice = closes.slice(closes.length - period);
  const middle = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((acc, v) => acc + (v - middle) ** 2, 0) / period;
  const stdDev = Math.sqrt(variance);
  return {
    upper: middle + stdMult * stdDev,
    middle,
    lower: middle - stdMult * stdDev,
  };
}

export function calcVWAP(candles: Candle[], lookback = 48): number | null {
  if (candles.length === 0) return null;
  const slice = candles.slice(Math.max(0, candles.length - lookback));
  let pv = 0;
  let vol = 0;
  for (const c of slice) {
    const typical = (c.high + c.low + c.close) / 3;
    pv += typical * c.volume;
    vol += c.volume;
  }
  return vol > 0 ? pv / vol : null;
}

export function calcVolumeRatio(candles: Candle[], period = 20): number | null {
  if (candles.length < period + 1) return null;
  const latestVol = candles[candles.length - 1].volume;
  const prior = candles.slice(candles.length - 1 - period, candles.length - 1);
  const avgVol = prior.reduce((acc, c) => acc + c.volume, 0) / period;
  return avgVol > 0 ? latestVol / avgVol : null;
}

function clusterLevels(levels: number[], currentPrice: number, tolerancePct = 0.004): number[] {
  if (levels.length === 0 || currentPrice <= 0) return [];
  const sorted = [...levels].sort((a, b) => a - b);
  const clusters: { sum: number; count: number }[] = [];

  for (const level of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(level - last.sum / last.count) / currentPrice <= tolerancePct) {
      last.sum += level;
      last.count += 1;
    } else {
      clusters.push({ sum: level, count: 1 });
    }
  }

  return clusters
    .map((c) => ({ price: c.sum / c.count, strength: c.count }))
    .sort((a, b) => b.strength - a.strength || Math.abs(a.price - currentPrice) - Math.abs(b.price - currentPrice))
    .slice(0, 3)
    .map((c) => c.price);
}

export function detectSupportResistance(
  candles: Candle[],
  lookback = 80
): { supports: number[]; resistances: number[] } {
  if (candles.length < 7) return { supports: [], resistances: [] };
  const slice = candles.slice(Math.max(0, candles.length - lookback));
  const lastClose = slice[slice.length - 1].close;

  const pivotHighs: number[] = [];
  const pivotLows: number[] = [];
  for (let i = 2; i < slice.length - 2; i += 1) {
    const c = slice[i];
    if (
      c.high >= slice[i - 1].high &&
      c.high >= slice[i - 2].high &&
      c.high >= slice[i + 1].high &&
      c.high >= slice[i + 2].high
    ) {
      pivotHighs.push(c.high);
    }
    if (
      c.low <= slice[i - 1].low &&
      c.low <= slice[i - 2].low &&
      c.low <= slice[i + 1].low &&
      c.low <= slice[i + 2].low
    ) {
      pivotLows.push(c.low);
    }
  }

  const supports = clusterLevels(
    pivotLows.filter((p) => p <= lastClose * 1.002),
    lastClose
  ).sort((a, b) => b - a);
  const resistances = clusterLevels(
    pivotHighs.filter((p) => p >= lastClose * 0.998),
    lastClose
  ).sort((a, b) => a - b);

  return { supports, resistances };
}

export function detectPatternsAndDivergences(
  candles: Candle[],
  rsiSeries: number[]
): { patterns: string[]; divergences: string[] } {
  const patterns: string[] = [];
  const divergences: string[] = [];

  if (candles.length >= 2) {
    const prev = candles[candles.length - 2];
    const curr = candles[candles.length - 1];
    const prevBody = Math.abs(prev.close - prev.open);
    const currBody = Math.abs(curr.close - curr.open);
    const currRange = curr.high - curr.low;

    if (
      prev.close < prev.open &&
      curr.close > curr.open &&
      curr.close >= prev.open &&
      curr.open <= prev.close &&
      currBody > prevBody
    ) {
      patterns.push('Envolvente alcista');
    } else if (
      prev.close > prev.open &&
      curr.close < curr.open &&
      curr.close <= prev.open &&
      curr.open >= prev.close &&
      currBody > prevBody
    ) {
      patterns.push('Envolvente bajista');
    }

    if (currRange > 0) {
      const upperWick = curr.high - Math.max(curr.open, curr.close);
      const lowerWick = Math.min(curr.open, curr.close) - curr.low;
      if (lowerWick >= currBody * 2 && upperWick <= currRange * 0.25) {
        patterns.push('Martillo / rechazo inferior');
      } else if (upperWick >= currBody * 2 && lowerWick <= currRange * 0.25) {
        patterns.push('Estrella fugaz / rechazo superior');
      } else if (currBody / currRange <= 0.1) {
        patterns.push('Doji (indecisión)');
      }
    }
  }

  // Simple RSI swing divergence check over the last 30 closed bars
  if (candles.length >= 30 && rsiSeries.length === candles.length) {
    const start = candles.length - 30;
    const mid = candles.length - 15;

    let minLow1 = Number.POSITIVE_INFINITY;
    let rsiLow1 = Number.NaN;
    let minLow2 = Number.POSITIVE_INFINITY;
    let rsiLow2 = Number.NaN;

    let maxHigh1 = Number.NEGATIVE_INFINITY;
    let rsiHigh1 = Number.NaN;
    let maxHigh2 = Number.NEGATIVE_INFINITY;
    let rsiHigh2 = Number.NaN;

    for (let i = start; i < mid; i += 1) {
      const r = rsiSeries[i];
      if (!Number.isFinite(r)) continue;
      if (candles[i].low < minLow1) {
        minLow1 = candles[i].low;
        rsiLow1 = r;
      }
      if (candles[i].high > maxHigh1) {
        maxHigh1 = candles[i].high;
        rsiHigh1 = r;
      }
    }

    for (let i = mid; i < candles.length; i += 1) {
      const r = rsiSeries[i];
      if (!Number.isFinite(r)) continue;
      if (candles[i].low < minLow2) {
        minLow2 = candles[i].low;
        rsiLow2 = r;
      }
      if (candles[i].high > maxHigh2) {
        maxHigh2 = candles[i].high;
        rsiHigh2 = r;
      }
    }

    if (
      Number.isFinite(rsiLow1) &&
      Number.isFinite(rsiLow2) &&
      minLow2 < minLow1 * 0.999 &&
      rsiLow2 > rsiLow1 + 2.5
    ) {
      divergences.push('Divergencia alcista RSI (mínimo menor con RSI mayor)');
    }
    if (
      Number.isFinite(rsiHigh1) &&
      Number.isFinite(rsiHigh2) &&
      maxHigh2 > maxHigh1 * 1.001 &&
      rsiHigh2 < rsiHigh1 - 2.5
    ) {
      divergences.push('Divergencia bajista RSI (máximo mayor con RSI menor)');
    }
  }

  return { patterns, divergences };
}

/**
 * Determina el sesgo estructural combinando múltiples indicadores (nunca uno solo).
 */
export function inferStructureBias(
  closes: number[],
  indicators: IndicatorSnapshot
): StructureBias {
  if (closes.length < 20 || indicators.ema20 === null) return 'UNKNOWN';
  const lastClose = closes[closes.length - 1];

  let score = 0;
  let signals = 0;

  // Tendencia por medias
  if (indicators.ema50 !== null) {
    signals += 1;
    if (lastClose > indicators.ema20 && indicators.ema20 > indicators.ema50) score += 2;
    else if (lastClose < indicators.ema20 && indicators.ema20 < indicators.ema50) score -= 2;
  } else {
    signals += 1;
    score += lastClose > indicators.ema20 ? 1 : -1;
  }

  // Momentum MACD
  if (indicators.macd !== null) {
    signals += 1;
    if (indicators.macd.histogram > 0 && indicators.macd.line > indicators.macd.signal) score += 1;
    else if (indicators.macd.histogram < 0 && indicators.macd.line < indicators.macd.signal) score -= 1;
  }

  // Posición relativa a VWAP
  if (indicators.vwap !== null) {
    signals += 1;
    if (lastClose > indicators.vwap * 1.001) score += 1;
    else if (lastClose < indicators.vwap * 0.999) score -= 1;
  }

  // RSI como filtro de contexto (no decisor único)
  if (indicators.rsi14 !== null) {
    signals += 1;
    if (indicators.rsi14 >= 55) score += 1;
    else if (indicators.rsi14 <= 45) score -= 1;
  }

  if (signals < 2) return 'UNKNOWN';

  // Fuerza de tendencia débil (ADX < 18) tiende a rango
  if (indicators.adx14 !== null && indicators.adx14 < 18 && Math.abs(score) <= 2) {
    return 'RANGING';
  }

  if (score >= 2) return 'BULLISH';
  if (score <= -2) return 'BEARISH';
  return 'RANGING';
}

export function analyzeTimeframeTechnicals(series: TimeframeSeries): TechnicalAgentOutput {
  const { candles, pair, timeframe } = series;
  const closes = candles.map((c) => c.close);
  const rsiSeries = calcRSISeries(closes, 14);

  const indicators: IndicatorSnapshot = {
    rsi14: lastOrNull(rsiSeries),
    ema20: calcEMA(closes, 20),
    ema50: calcEMA(closes, 50),
    sma20: calcSMA(closes, 20),
    sma200: calcSMA(closes, 200),
    macd: calcMACD(closes, 12, 26, 9),
    adx14: calcADX(candles, 14),
    atr14: calcATR(candles, 14),
    bollinger: calcBollinger(closes, 20, 2),
    vwap: calcVWAP(candles, 48),
    volumeRatio: calcVolumeRatio(candles, 20),
  };

  const bias = inferStructureBias(closes, indicators);
  const { supports, resistances } = detectSupportResistance(candles);
  const { patterns, divergences } = detectPatternsAndDivergences(candles, rsiSeries);
  const lastClose = closes.length > 0 ? closes[closes.length - 1] : null;
  const volatilityPct =
    indicators.atr14 !== null && lastClose && lastClose > 0
      ? (indicators.atr14 / lastClose) * 100
      : null;

  const biasEs =
    bias === 'BULLISH'
      ? 'alcista'
      : bias === 'BEARISH'
        ? 'bajista'
        : bias === 'RANGING'
          ? 'en rango'
          : 'sin definir';

  const summary =
    candles.length < 20
      ? `Datos insuficientes en ${timeframe} (${candles.length} velas cerradas).`
      : `Sesgo ${biasEs} en ${timeframe} basado en ${candles.length} velas cerradas · RSI ${
          indicators.rsi14 !== null ? indicators.rsi14.toFixed(1) : '—'
        } · ADX ${indicators.adx14 !== null ? indicators.adx14.toFixed(1) : '—'}.`;

  return {
    pair,
    timeframe,
    indicators,
    bias,
    supports,
    resistances,
    volatilityPct,
    patterns,
    divergences,
    summary,
  };
}
