import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TIMEFRAME_ORDER,
  TIMEFRAME_SPECS,
  analyzeMultiTimeframe,
  analyzeTimeframeTechnicals,
  assessCandleSeriesQuality,
  calcADX,
  calcATR,
  calcBollinger,
  calcEMA,
  calcMACD,
  calcRSI,
  calcSMA,
  calcVWAP,
  computeEngineSnapshot,
  detectPatternsAndDivergences,
  detectSupportResistance,
  calcRSISeries,
  type Candle,
  type Timeframe,
  type TimeframeSeries,
} from './index';

function makeSeries(
  count: number,
  timeframe: Timeframe,
  endCloseMs: number,
  priceFn: (i: number) => number,
  gapAtIndex?: number
): Candle[] {
  const dur = TIMEFRAME_SPECS[timeframe].durationMs;
  const out: Candle[] = [];
  for (let i = 0; i < count; i += 1) {
    const gapOffset = gapAtIndex !== undefined && i >= gapAtIndex ? dur * 2 : 0;
    const openTimeMs = endCloseMs - (count - i) * dur + (gapAtIndex !== undefined ? gapOffset - dur * 2 : 0);
    const closeTimeMs = openTimeMs + dur - 1;
    const base = priceFn(i);
    const open = base * 0.999;
    const close = base;
    const high = Math.max(open, close) * 1.003;
    const low = Math.min(open, close) * 0.997;
    out.push({
      pair: 'BTC/USDT',
      timeframe,
      openTimeMs,
      closeTimeMs,
      open,
      high,
      low,
      close,
      volume: 100 + i * 2,
      closed: true,
    });
  }
  return out;
}

test('F3.1 Calidad de velas: descarta velas abiertas, inválidas y detecta huecos y antigüedad', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const raw = makeSeries(30, '15m', now - 60_000, (i) => 90000 + i * 10, 15);
  // Add an unclosed forming candle (future close)
  raw.push({
    ...raw[raw.length - 1],
    openTimeMs: now - 10_000,
    closeTimeMs: now + 60_000,
    closed: false,
  });
  // Add a malformed candle (high < low)
  raw.push({
    ...raw[0],
    openTimeMs: raw[0].openTimeMs - TIMEFRAME_SPECS['15m'].durationMs,
    closeTimeMs: raw[0].openTimeMs - 1,
    high: 10,
    low: 500,
  });

  const series = assessCandleSeriesQuality('BTC/USDT', '15m', raw, now, 'public_feed');
  assert.equal(series.quality.closedBars, 30);
  assert.equal(series.quality.continuityOk, false);
  assert.ok(series.quality.gapsCount >= 1);
  assert.equal(series.quality.freshnessOk, true);
  assert.equal(series.quality.integrityOk, false); // malformed candle recorded

  // Stale check (> maxStaleMs)
  const stale = assessCandleSeriesQuality(
    'BTC/USDT',
    '15m',
    makeSeries(25, '15m', now - TIMEFRAME_SPECS['15m'].maxStaleMs - 60_000, (i) => 90000 + i * 5),
    now
  );
  assert.equal(stale.quality.freshnessOk, false);
  assert.equal(stale.quality.integrityOk, true);
});

test('F3.2 Indicadores técnicos: precisión matemática y límites de SMA, EMA, RSI, MACD, ATR, ADX, Bollinger y VWAP', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const upCandles = makeSeries(80, '1h', now - 10_000, (i) => 50000 + i * 80);
  const closes = upCandles.map((c) => c.close);

  const sma20 = calcSMA(closes, 20);
  assert.ok(sma20 !== null);
  const expectedSma = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  assert.ok(Math.abs(sma20 - expectedSma) < 1e-6);

  const ema20 = calcEMA(closes, 20);
  const ema50 = calcEMA(closes, 50);
  assert.ok(ema20 !== null && ema50 !== null && ema20 > ema50);

  const rsi = calcRSI(closes, 14);
  assert.ok(rsi !== null && rsi > 70 && rsi <= 100);

  const macd = calcMACD(closes);
  assert.ok(macd !== null && macd.line > 0);

  const atr = calcATR(upCandles, 14);
  assert.ok(atr !== null && atr > 0);

  const adx = calcADX(upCandles, 14);
  assert.ok(adx !== null && adx >= 0 && adx <= 100);

  const bb = calcBollinger(closes, 20, 2);
  assert.ok(bb !== null && bb.upper > bb.middle && bb.middle > bb.lower);

  const vwap = calcVWAP(upCandles, 48);
  assert.ok(vwap !== null && vwap > closes[0] && vwap < closes[closes.length - 1]);
});

test('F3.3 Soportes, resistencias y detección de divergencias/patrones', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  // Oscillating price series so clear pivot highs and lows exist
  const osc = makeSeries(90, '15m', now - 5_000, (i) => 100 + Math.sin(i / 2.2) * 8);
  const sr = detectSupportResistance(osc);
  assert.ok(sr.supports.length > 0);
  assert.ok(sr.resistances.length > 0);

  const rsiSeries = calcRSISeries(osc.map((c) => c.close), 14);
  const pd = detectPatternsAndDivergences(osc, rsiSeries);
  assert.ok(Array.isArray(pd.patterns));
  assert.ok(Array.isArray(pd.divergences));
});

test('F3.4 Coordinador multitemporal: detecta alineación CONFIRMED y contradicciones', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const bullishByTf = {} as Record<Timeframe, TimeframeSeries>;
  for (const tf of TIMEFRAME_ORDER) {
    bullishByTf[tf] = assessCandleSeriesQuality(
      'BTC/USDT',
      tf,
      makeSeries(80, tf, now - 5_000, (i) => 60000 + i * 100),
      now
    );
  }
  const bullSnap = computeEngineSnapshot('BTC/USDT', bullishByTf, now, 'public_feed');
  assert.equal(bullSnap.reliableForAnalysis, true);
  assert.equal(bullSnap.multitimeframe.dominantContext, 'BULLISH');
  assert.equal(bullSnap.multitimeframe.alignment, 'CONFIRMED');
  assert.equal(bullSnap.multitimeframe.contradictions.length, 0);

  // Flip 1h and 15m bearish to trigger CONTRADICTORY
  const mixedByTf = { ...bullishByTf };
  mixedByTf['1h'] = assessCandleSeriesQuality(
    'BTC/USDT',
    '1h',
    makeSeries(80, '1h', now - 5_000, (i) => 80000 - i * 120),
    now
  );
  mixedByTf['15m'] = assessCandleSeriesQuality(
    'BTC/USDT',
    '15m',
    makeSeries(80, '15m', now - 5_000, (i) => 70000 - i * 90),
    now
  );
  const mixedTech = {} as Record<Timeframe, ReturnType<typeof analyzeTimeframeTechnicals>>;
  for (const tf of TIMEFRAME_ORDER) {
    mixedTech[tf] = analyzeTimeframeTechnicals(mixedByTf[tf]);
  }
  const mtf = analyzeMultiTimeframe('BTC/USDT', mixedTech, mixedByTf);
  assert.equal(mtf.alignment, 'CONTRADICTORY');
  assert.ok(mtf.contradictions.length >= 2);
});

test('F3.5 Pureza sin servidor: ningún módulo del dominio importa node:, express, react ni fetch(', () => {
  const domainDir = path.resolve(process.cwd(), 'src/domain');
  const files = fs
    .readdirSync(domainDir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  assert.ok(files.length >= 6);

  const forbidden = [/from\s+['"]node:/, /from\s+['"]express['"]/, /from\s+['"]react['"]/, /\bfetch\s*\(/];
  for (const file of files) {
    const content = fs.readFileSync(path.join(domainDir, file), 'utf8');
    for (const pattern of forbidden) {
      assert.equal(
        pattern.test(content),
        false,
        `Dependencia prohibida detectada en src/domain/${file}: ${pattern}`
      );
    }
  }
});
