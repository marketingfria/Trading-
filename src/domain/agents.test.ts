import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_RISK_PARAMETERS,
  DEFAULT_STRATEGIES,
  TIMEFRAME_ORDER,
  TIMEFRAME_SPECS,
  assessCandleSeriesQuality,
  computeEngineSnapshot,
  runSixAgentPipeline,
  type Candle,
  type StrategyDefinition,
  type Timeframe,
  type TimeframeSeries,
} from './index';

function buildCandles(
  count: number,
  tf: Timeframe,
  endCloseMs: number,
  priceFn: (i: number) => number,
  swingPct = 0.004
): Candle[] {
  const dur = TIMEFRAME_SPECS[tf].durationMs;
  const out: Candle[] = [];
  for (let i = 0; i < count; i += 1) {
    const openTimeMs = endCloseMs - (count - i) * dur;
    const closeTimeMs = openTimeMs + dur - 1;
    const close = priceFn(i);
    const open = i === 0 ? close * 0.999 : priceFn(i - 1);
    const high = Math.max(open, close) * (1 + swingPct);
    const low = Math.min(open, close) * (1 - swingPct);
    out.push({
      pair: 'BTC/USDT',
      timeframe: tf,
      openTimeMs,
      closeTimeMs,
      open,
      high,
      low,
      close,
      volume: 150 + i * 3,
      closed: true,
    });
  }
  return out;
}

function makeBullishSnapshot(now: number, swingPct = 0.004) {
  const seriesByTf = {} as Record<Timeframe, TimeframeSeries>;
  for (const tf of TIMEFRAME_ORDER) {
    seriesByTf[tf] = assessCandleSeriesQuality(
      'BTC/USDT',
      tf,
      buildCandles(90, tf, now - 10_000, (i) => 60000 + i * 160, swingPct),
      now,
      'public_feed'
    );
  }
  return computeEngineSnapshot('BTC/USDT', seriesByTf, now, 'public_feed');
}

function makeUnavailableSnapshot(now: number) {
  const seriesByTf = {} as Record<Timeframe, TimeframeSeries>;
  for (const tf of TIMEFRAME_ORDER) {
    seriesByTf[tf] = assessCandleSeriesQuality('BTC/USDT', tf, [], now, 'none');
  }
  return computeEngineSnapshot('BTC/USDT', seriesByTf, now, 'none', 'Sin conexión a datos públicos.');
}

const APPROVED_STRATEGIES: StrategyDefinition[] = DEFAULT_STRATEGIES.map((s) =>
  s.id === 'mtf-trend-pullback' ? { ...s, status: 'approved' } : s
);

test('F4.1 Datos no disponibles bloquean agentes y el Supervisor emite BLOCKED / WAIT / NOT_AUTHORIZED', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const run = runSixAgentPipeline(makeUnavailableSnapshot(now), {
    executedAt: new Date(now).toISOString(),
  });

  assert.equal(run.contractsValid, true);
  assert.equal(run.canExecuteRealOrders, false);
  assert.equal(run.requiresRemoteServer, false);
  assert.equal(run.envelopes.mercado.ok, false);
  assert.equal(run.envelopes.supervisor.data?.state, 'BLOCKED');
  assert.equal(run.envelopes.supervisor.data?.decision, 'WAIT');
  assert.equal(run.envelopes.supervisor.data?.execution, 'NOT_AUTHORIZED');
});

test('F4.2 Con estrategia deshabilitada por defecto el Supervisor emite ANALYZED / WAIT / NOT_AUTHORIZED', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const run = runSixAgentPipeline(makeBullishSnapshot(now, 0.002), {
    executedAt: new Date(now).toISOString(),
  });

  assert.equal(run.contractsValid, true);
  assert.equal(run.envelopes.mercado.ok, true);
  assert.equal(run.envelopes.tecnico.ok, true);
  assert.equal(run.envelopes.multitemporal.ok, true);
  assert.equal(run.envelopes.oportunidades.ok, true);
  assert.equal(run.envelopes.riesgo.ok, true);

  const sup = run.envelopes.supervisor.data!;
  assert.equal(sup.state, 'ANALYZED');
  assert.equal(sup.strategyStatus, 'DISABLED');
  assert.equal(sup.decision, 'WAIT');
  assert.equal(sup.execution, 'NOT_AUTHORIZED');
});

test('F4.3 Estrategia aprobada, alineación completa y riesgo en límite permiten únicamente PAPER_ALLOWED', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const run = runSixAgentPipeline(makeBullishSnapshot(now, 0.002), {
    strategies: APPROVED_STRATEGIES,
    riskParameters: { ...DEFAULT_RISK_PARAMETERS, proposedExposurePct: 10 },
    executedAt: new Date(now).toISOString(),
  });

  assert.equal(run.contractsValid, true);
  assert.equal(run.canExecuteRealOrders, false);
  const sup = run.envelopes.supervisor.data!;
  assert.equal(sup.decision, 'APPROVED');
  assert.equal(sup.execution, 'PAPER_ALLOWED');
  assert.equal(sup.strategyStatus, 'ENABLED');
  assert.ok(run.envelopes.riesgo.data?.withinLimits);
});

test('F4.4 Exceso de exposición bloquea operación en Agente 5 y Supervisor emite REJECTED', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const run = runSixAgentPipeline(makeBullishSnapshot(now, 0.002), {
    strategies: APPROVED_STRATEGIES,
    riskParameters: {
      ...DEFAULT_RISK_PARAMETERS,
      currentOpenExposurePct: 15,
      proposedExposurePct: 10, // 25% > 20%
    },
    executedAt: new Date(now).toISOString(),
  });

  assert.equal(run.contractsValid, true);
  assert.equal(run.envelopes.riesgo.data?.withinLimits, false);
  assert.equal(run.envelopes.supervisor.data?.decision, 'REJECTED');
  assert.equal(run.envelopes.supervisor.data?.execution, 'NOT_AUTHORIZED');
});

test('F4.5 Contradicción multitemporal obliga WAIT incluso con estrategia aprobada', () => {
  const now = Date.UTC(2026, 11, 21, 18, 0, 0);
  const seriesByTf = {} as Record<Timeframe, TimeframeSeries>;
  for (const tf of TIMEFRAME_ORDER) {
    const bearish = tf === '1h' || tf === '15m';
    seriesByTf[tf] = assessCandleSeriesQuality(
      'BTC/USDT',
      tf,
      buildCandles(90, tf, now - 10_000, (i) => (bearish ? 80000 - i * 160 : 60000 + i * 160), 0.002),
      now,
      'public_feed'
    );
  }
  const snap = computeEngineSnapshot('BTC/USDT', seriesByTf, now, 'public_feed');
  const run = runSixAgentPipeline(snap, {
    strategies: APPROVED_STRATEGIES,
    executedAt: new Date(now).toISOString(),
  });

  assert.equal(run.contractsValid, true);
  assert.equal(run.envelopes.multitemporal.data?.alignment, 'CONTRADICTORY');
  assert.equal(run.envelopes.supervisor.data?.decision, 'WAIT');
  assert.equal(run.envelopes.supervisor.data?.execution, 'NOT_AUTHORIZED');
});

test('F4.6 Pureza sin servidor: agentsEngine.ts no importa node:, express, react ni fetch(', () => {
  const content = fs.readFileSync(path.resolve(process.cwd(), 'src/domain/agentsEngine.ts'), 'utf8');
  const forbidden = [/from\s+['"]node:/, /from\s+['"]express['"]/, /from\s+['"]react['"]/, /\bfetch\s*\(/];
  for (const re of forbidden) {
    assert.equal(re.test(content), false, `Dependencia prohibida en agentsEngine.ts: ${re}`);
  }
});
