import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AGENT_REGISTRY,
  CONTRACT_VERSION,
  TIMEFRAME_ORDER,
  validateCandle,
  validateHoldoutMutation,
  validatePaperAccountingInvariant,
  validateSupervisorDecision,
  verifyAgentContractEnvelope,
  type Candle,
  type RiskCostAgentOutput,
  type StrategyDefinition,
  type SupervisorDecisionOutput,
} from './index';

test('Registry defines all 6 agents with zero real-order permission and zero remote server dependency', () => {
  assert.equal(AGENT_REGISTRY.length, 6);
  assert.deepEqual(TIMEFRAME_ORDER, ['4h', '1h', '15m', '5m', '1m']);
  for (const agent of AGENT_REGISTRY) {
    assert.equal(agent.canExecuteRealOrders, false);
    assert.equal(agent.requiresRemoteServer, false);
    assert.equal(agent.contractVersion, CONTRACT_VERSION);
  }
  const supervisor = AGENT_REGISTRY.find((a) => a.id === 'supervisor')!;
  assert.deepEqual(supervisor.dependsOn, [
    'mercado',
    'tecnico',
    'multitemporal',
    'oportunidades',
    'riesgo',
  ]);
});

test('validateCandle accepts valid closed candle and rejects unclosed or invalid OHLC bars', () => {
  const base: Candle = {
    pair: 'BTC/USDT',
    timeframe: '15m',
    openTimeMs: Date.UTC(2026, 11, 21, 12, 0),
    closeTimeMs: Date.UTC(2026, 11, 21, 12, 15),
    open: 90000,
    high: 90400,
    low: 89800,
    close: 90250,
    volume: 125.4,
    closed: true,
  };
  assert.equal(validateCandle(base, '15m').valid, true);

  assert.equal(validateCandle({ ...base, closed: false }).valid, false);
  assert.equal(validateCandle({ ...base, high: 89900 }).valid, false);
  assert.equal(validateCandle({ ...base, volume: -1 }).valid, false);
  assert.equal(validateCandle(base, '1h').valid, false);
});

test('validatePaperAccountingInvariant enforces the exact Section 2.4 equation', () => {
  const account = {
    id: 'acc-1',
    name: 'PAPER',
    baseCurrency: 'USDT' as const,
    initialBalance: 10000,
    virtualDeposits: 2000,
    availableCash: 9485,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // 10000 + 2000 - 5000 + 2500 - 15 = 9485
  assert.equal(
    validatePaperAccountingInvariant(account, {
      totalBuys: 5000,
      totalSells: 2500,
      totalCosts: 15,
    }).valid,
    true
  );

  // Off by 1 dollar must fail
  assert.equal(
    validatePaperAccountingInvariant(account, {
      totalBuys: 5000,
      totalSells: 2500,
      totalCosts: 16,
    }).valid,
    false
  );
});

test('validateHoldoutMutation blocks tuning parameters on locked Holdout data', () => {
  const strat: StrategyDefinition = {
    id: 'ema-cross',
    version: '1.0.0',
    name: 'Cruce EMA',
    pairs: ['BTC/USDT'],
    timeframes: ['4h', '1h', '15m'],
    indicators: ['EMA20', 'EMA50', 'RSI14'],
    entryRules: 'Confirmación multitemporal',
    exitRules: 'SL/TP dinámicos ATR',
    estimatedCostPct: 0.16,
    status: 'testing',
    holdoutLocked: true,
  };

  assert.equal(validateHoldoutMutation(strat, true, 'holdout').valid, false);
  assert.equal(validateHoldoutMutation(strat, true, 'in_sample').valid, true);
  assert.equal(validateHoldoutMutation(strat, false, 'holdout').valid, true);
});

test('verifyAgentContractEnvelope checks metadata, version, and explicit errors', () => {
  const good = verifyAgentContractEnvelope(
    {
      agentId: 'mercado',
      contractVersion: CONTRACT_VERSION,
      executedAt: '2026-12-21T17:00:00.000Z',
      ok: true,
      blockingIssues: [],
      warnings: [],
      data: { pair: 'BTC/USDT' },
      error: null,
    },
    'mercado'
  );
  assert.equal(good.valid, true);

  const badNoError = verifyAgentContractEnvelope(
    {
      agentId: 'mercado',
      contractVersion: CONTRACT_VERSION,
      executedAt: '2026-12-21T17:00:00.000Z',
      ok: false,
      blockingIssues: [],
      warnings: [],
      data: null,
      error: null,
    },
    'mercado'
  );
  assert.equal(badNoError.valid, false);
});

test('validateSupervisorDecision enforces fail-closed WAIT and blocks unsafe approvals', () => {
  const section5Wait: SupervisorDecisionOutput = {
    state: 'ANALYZED',
    pair: 'BTC/USDT',
    context: 'BEARISH',
    opportunity: 'NOT_CONFIRMED',
    confirmation: 'NOT_CONFIRMED',
    decision: 'WAIT',
    strategyStatus: 'DISABLED',
    execution: 'NOT_AUTHORIZED',
    explanation: ['Tendencia bajista en 4h/1h sin confirmación en 15m/5m/1m.'],
    blockingIssues: [],
    upstreamAgentOk: {
      mercado: true,
      tecnico: true,
      multitemporal: true,
      oportunidades: true,
      riesgo: true,
    },
  };
  assert.equal(validateSupervisorDecision(section5Wait, null).valid, true);

  const unknownCostRisk: RiskCostAgentOutput = {
    pair: 'BTC/USDT',
    costsKnown: false,
    estimatedCommissionPct: null,
    estimatedSlippagePct: null,
    estimatedTotalCostPct: null,
    exposurePctAfterTrade: null,
    estimatedNetReturnPct: null,
    withinLimits: true,
    blockedReasons: [],
  };
  const unsafeApprove: SupervisorDecisionOutput = {
    ...section5Wait,
    opportunity: 'CONFIRMED',
    confirmation: 'CONFIRMED',
    decision: 'APPROVED',
    strategyStatus: 'ENABLED',
    execution: 'PAPER_ALLOWED',
  };
  assert.equal(validateSupervisorDecision(unsafeApprove, unknownCostRisk).valid, false);

  // Valid approval when everything passes and costs are known
  const knownGoodRisk: RiskCostAgentOutput = {
    ...unknownCostRisk,
    costsKnown: true,
    estimatedCommissionPct: 0.1,
    estimatedSlippagePct: 0.05,
    estimatedTotalCostPct: 0.15,
    exposurePctAfterTrade: 12,
    estimatedNetReturnPct: 1.8,
  };
  assert.equal(validateSupervisorDecision(unsafeApprove, knownGoodRisk).valid, true);
});
