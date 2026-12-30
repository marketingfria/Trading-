import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DbManager } from '../protection/dbManager';
import { PaperService } from './paperService';
import { EvidenceService } from '../evidence/evidenceService';
import {
  DEFAULT_RISK_PARAMETERS,
  DEFAULT_STRATEGIES,
  PAPER_DEFAULT_COMMISSION_PCT,
  PAPER_DEFAULT_SLIPPAGE_PCT,
  PAPER_STANDARD_COMMISSION_PCT,
  auditOpenPositionFees,
  calculatePortfolioValuation,
  calculateSimulatedFill,
  evaluateFixedCostBreakeven,
  evaluateStrategyWithHoldout,
  type Candle,
} from '../../src/domain';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ti-f5-test-'));
}

function makeCandles(count: number, priceFn: (i: number) => number): Candle[] {
  const dur = 60 * 60 * 1000;
  const start = Date.UTC(2026, 10, 1, 0, 0, 0);
  const out: Candle[] = [];
  for (let i = 0; i < count; i += 1) {
    const openTimeMs = start + i * dur;
    const close = priceFn(i);
    const open = i === 0 ? close * 0.998 : priceFn(i - 1);
    out.push({
      pair: 'BTC/USDT',
      timeframe: '1h',
      openTimeMs,
      closeTimeMs: openTimeMs + dur - 1,
      open,
      high: Math.max(open, close) * 1.003,
      low: Math.min(open, close) * 0.997,
      close,
      volume: 100 + i,
      closed: true,
    });
  }
  return out;
}

test('F5.1 Migraciones v2 en paper.db y evidence.db y ciclo PAPER completo con ecuación cuadrada', () => {
  const dir = makeTempDir();
  const mgr = new DbManager(dir);
  try {
    const status = mgr.init();
    assert.equal(status.state, 'READY');
    assert.equal(status.databases.find((d) => d.name === 'paper')?.schemaVersion, 2);
    assert.equal(status.databases.find((d) => d.name === 'evidence')?.schemaVersion, 2);

    const paper = new PaperService(mgr);
    paper.createAccount('Test PAPER', 10000);
    paper.addVirtualDeposit(2000);

    // Intención -> orden pendiente -> cancelación (no afecta efectivo)
    const { intentId: intCancel } = paper.createIntent('ETH/USDT', 'buy', 500, 'Prueba cancelación');
    const { orderId: ordCancel } = paper.promoteIntentToOrder(intCancel, 2000);
    const afterCancel = paper.cancelPendingOrder(ordCancel);
    assert.equal(afterCancel.account!.availableCash, 12000);
    assert.equal(afterCancel.fills.length, 0);

    // Intención compra -> orden -> fill -> posición abierta
    const { intentId: intBuy } = paper.createIntent('BTC/USDT', 'buy', 2000, 'Compra simulada');
    const { orderId: ordBuy } = paper.promoteIntentToOrder(intBuy, 50000);
    const afterBuy = paper.fillPendingOrder(ordBuy, 50000);
    assert.equal(afterBuy.fills.length, 1);
    assert.equal(afterBuy.positions.length, 1);
    assert.equal(afterBuy.positions[0].status, 'open');
    assert.equal(afterBuy.invariant?.balanced, true);
    assert.ok(afterBuy.totals.totalCosts > 0);

    // Venta total -> cierre de posición con PnL positivo realizado
    const { intentId: intSell } = paper.createIntent('BTC/USDT', 'sell', 2200, 'Cierre con ganancia');
    const { orderId: ordSell } = paper.promoteIntentToOrder(intSell, 55000);
    const afterSell = paper.fillPendingOrder(ordSell, 55000);
    assert.equal(afterSell.positions[0].status, 'closed');
    assert.ok(afterSell.positions[0].realizedPnL > 0);
    assert.equal(afterSell.invariant?.balanced, true);

    // Bloquear venta sin inventario
    const { intentId: badSell } = paper.createIntent('SOL/USDT', 'sell', 300, 'Sin inventario');
    const { orderId: badOrd } = paper.promoteIntentToOrder(badSell, 150);
    assert.throws(() => paper.fillPendingOrder(badOrd, 150), /Inventario insuficiente/);
  } finally {
    mgr.closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F5.2 Estrategias: evaluación IS/OOS/Holdout, bloqueo Holdout y puerta de aprobación', () => {
  const dir = makeTempDir();
  const mgr = new DbManager(dir);
  try {
    mgr.init();
    const ev = new EvidenceService(mgr);
    const initial = ev.listStrategies();
    assert.ok(initial.items.length >= 2);

    // Prohibido aprobar sin evidencias
    assert.throws(() => ev.updateStrategyStatus('mtf-trend-pullback', 'approved'), /Aprobación bloqueada/);

    // Bloqueo Holdout activo
    const blocked = ev.attemptParameterMutation('mtf-trend-pullback', 'holdout', 'Intento inválido');
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.errors.length >= 1);
    assert.equal(blocked.state.holdoutAudit[0].blocked, true);

    // Ajuste permitido sobre in_sample
    const okInSample = ev.attemptParameterMutation('mtf-trend-pullback', 'in_sample', 'Ajuste permitido');
    assert.equal(okInSample.allowed, true);

    // Ejecutar evaluación walk-forward real sobre 240 velas alcistas
    const bull = makeCandles(240, (i) => 50000 + i * 120);
    const { report, state } = ev.recordBacktestEvaluation('mtf-trend-pullback', bull);
    assert.equal(report.splits.length, 3);
    const strat = state.items.find((i) => i.strategy.id === 'mtf-trend-pullback')!;
    assert.equal(strat.evidences.length, 3);
    assert.equal(strat.strategy.status, 'testing');
  } finally {
    mgr.closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F5.3 Paridad de comisiones Binance Spot BNB (-25%) entre Web/TS y Android/Python', () => {
  assert.equal(PAPER_DEFAULT_COMMISSION_PCT, 0.00075);
  assert.equal(PAPER_STANDARD_COMMISSION_PCT, 0.001);
  assert.equal(PAPER_DEFAULT_SLIPPAGE_PCT, 0.0005);
  assert.equal(DEFAULT_RISK_PARAMETERS.commissionPctPerSide, 0.075);
  assert.equal(DEFAULT_RISK_PARAMETERS.baseSlippagePct, 0.05);

  const qty = 1000 / 50000;
  const buy = calculateSimulatedFill('buy', qty, 50000);
  const sell = calculateSimulatedFill('sell', qty, 50000);
  assert.ok(Math.abs(buy.fee - 0.75) < 1e-9);
  assert.ok(Math.abs(buy.slippageCost - 0.5) < 1e-9);
  assert.ok(Math.abs(buy.totalCost + sell.totalCost - 2.5) < 1e-9);
});

test('F5.4 evaluateFixedCostBreakeven coincide con el cálculo de equilibrio de Android/Python', () => {
  const bnb = evaluateFixedCostBreakeven(50000, 1000);
  assert.ok(Math.abs(bnb.roundTripCostPct - 0.25) < 1e-9);
  assert.ok(Math.abs(bnb.entryFeeUsdt - 0.75) < 1e-9);
  assert.ok(Math.abs(bnb.entrySlippageUsdt - 0.5) < 1e-9);
  assert.ok(Math.abs(bnb.roundTripCostUsdt - 2.5) < 1e-9);
  assert.ok(bnb.breakevenPrice !== null && bnb.breakevenPrice > 50125);
  assert.ok(Math.abs(bnb.minMovePct - 0.25031289) < 1e-5);

  const std = evaluateFixedCostBreakeven(50000, 1000, PAPER_STANDARD_COMMISSION_PCT);
  assert.ok(Math.abs(std.roundTripCostPct - 0.3) < 1e-9);
  assert.ok(Math.abs(std.roundTripCostUsdt - 3.0) < 1e-9);
  assert.ok(std.breakevenPrice !== null && bnb.breakevenPrice !== null && std.breakevenPrice > bnb.breakevenPrice);
});

test('F5.5 Detección de trampa de comisión en posiciones abiertas (paridad con Android/Python)', () => {
  const entry = 50000;
  const qty = 1000 / entry;

  // +0.15%: ganancia bruta positiva, pero menor al coste ida/vuelta BNB (~0.25%) -> TRAMPA
  const trapped = auditOpenPositionFees(qty, entry, entry * 1.0015);
  assert.ok(trapped.grossUnrealizedPnl !== null && trapped.grossUnrealizedPnl > 0);
  assert.ok(trapped.netUnrealizedPnl !== null && trapped.netUnrealizedPnl <= 0);
  assert.equal(trapped.inFeeTrap, true);
  assert.ok(trapped.breakevenPrice !== null && trapped.breakevenPrice > entry * 1.0025);

  const valTrapped = calculatePortfolioValuation(
    9000,
    [{ pair: 'BTC/USDT', quantity: qty, avgEntryPrice: entry }],
    { 'BTC/USDT': entry * 1.0015 }
  );
  assert.equal(valTrapped.feeTrapCount, 1);
  assert.ok(valTrapped.unrealizedPnL > 0);
  assert.ok(valTrapped.netUnrealizedPnL <= 0);
  assert.ok(valTrapped.estimatedRoundTripCosts > 2.5);

  // +1.0%: cubre costes fijos -> fuera de trampa
  const clear = auditOpenPositionFees(qty, entry, entry * 1.01);
  assert.ok(clear.netUnrealizedPnl !== null && clear.netUnrealizedPnl > 0);
  assert.equal(clear.inFeeTrap, false);

  const valClear = calculatePortfolioValuation(
    9000,
    [{ pair: 'BTC/USDT', quantity: qty, avgEntryPrice: entry }],
    { 'BTC/USDT': entry * 1.01 }
  );
  assert.equal(valClear.feeTrapCount, 0);
  assert.ok(valClear.netUnrealizedPnL > 0);

  // Sin precio de mercado -> honest fallback, inFeeTrap false
  const valMissing = calculatePortfolioValuation(
    9000,
    [{ pair: 'ETH/USDT', quantity: 0.5, avgEntryPrice: 2000 }],
    {}
  );
  assert.deepEqual(valMissing.missingPrices, ['ETH/USDT']);
  assert.equal(valMissing.feeTrapCount, 0);
});

test('F5.6 Backtest IS/OOS/Holdout detecta feeTrapTrades y flippedByFees (paridad con ti_evaluation.py)', () => {
  const trendStrategy = DEFAULT_STRATEGIES.find((s) => s.id === 'mtf-trend-pullback')!;

  // Tendencia muy suave con ruido leve: mantiene EMA12>EMA26 y RSI en [48..72],
  // dejando ganancia bruta positiva (< 0.25% ida/vuelta BNB) -> flippedByFees y feeTrapTrades detectados.
  const microUp = makeCandles(240, (i) => {
    const base = 50000;
    const wave = (i % 3 === 0 ? -10 : 5);
    return base + i * 0.4 + wave;
  });

  const microReport = evaluateStrategyWithHoldout(trendStrategy, microUp);
  const microIs = microReport.splits.find((s) => s.split === 'in_sample')!;
  assert.ok(microIs.tradesCount >= 1);
  assert.ok(microIs.grossReturnPct > 0);
  assert.ok(microIs.netReturnPct <= 0);
  assert.equal(microIs.flippedByFees, true);
  assert.ok(microIs.feeTrapTrades >= 1);
  assert.match(microIs.note, /anulada por comisiones/);

  // Tendencia fuerte alcista con oscilación ±400 (+980/-620 -> RSI ~61, dentro de [48..72]): bruto y neto positivos
  const bull = makeCandles(240, (i) => 50000 + i * 180 + (i % 2 === 0 ? -400 : 400));
  const bullReport = evaluateStrategyWithHoldout(trendStrategy, bull);
  const bullIs = bullReport.splits.find((s) => s.split === 'in_sample')!;
  assert.ok(bullIs.tradesCount >= 1);
  assert.ok(bullIs.grossReturnPct > bullIs.netReturnPct);
  assert.ok(bullIs.netReturnPct > 0);
  assert.equal(bullIs.flippedByFees, false);
  assert.equal(bullIs.feeTrapTrades, 0);
});
