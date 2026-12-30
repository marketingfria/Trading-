/**
 * Motor puro de evaluación histórica, fuera de muestra y protección Holdout — Fase 5.
 * Cero dependencias de Node.js, React, Express o red (100% portable Kotlin/Python).
 */

import {
  type Candle,
  type EvaluationSplit,
  type StrategyDefinition,
} from './contracts';
import { calcEMASeries, calcRSISeries } from './technicalEngine';

export interface SplitBacktestMetrics {
  split: EvaluationSplit;
  barsCount: number;
  tradesCount: number;
  winRatePct: number;
  grossReturnPct: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  totalCostPct: number;
  feeTrapTrades: number;
  flippedByFees: boolean;
  passed: boolean;
  note: string;
}

export interface StrategyBacktestReport {
  strategyId: string;
  strategyVersion: string;
  pair: Candle['pair'];
  timeframe: Candle['timeframe'];
  evaluatedAt: string;
  splits: SplitBacktestMetrics[];
  eligibleForApproval: boolean;
  verdictReason: string;
}

/**
 * Divide cronológicamente sin mezclar futuro con pasado:
 * - in_sample: primer 55%
 * - out_of_sample: siguiente 25%
 * - holdout: último 20% (reservado, nunca usado para ajustar parámetros)
 */
export function partitionCandlesStrictly(candles: Candle[]): Record<EvaluationSplit, Candle[]> {
  const n = candles.length;
  const isEnd = Math.floor(n * 0.55);
  const oosEnd = Math.floor(n * 0.8);
  return {
    in_sample: candles.slice(0, isEnd),
    out_of_sample: candles.slice(isEnd, oosEnd),
    holdout: candles.slice(oosEnd),
  };
}

function runSplitSimulation(
  strategy: StrategyDefinition,
  split: EvaluationSplit,
  bars: Candle[],
  commissionPctPerSide = 0.00075,
  slippagePctPerSide = 0.0005
): SplitBacktestMetrics {
  if (bars.length < 25) {
    return {
      split,
      barsCount: bars.length,
      tradesCount: 0,
      winRatePct: 0,
      grossReturnPct: 0,
      netReturnPct: 0,
      maxDrawdownPct: 0,
      totalCostPct: 0,
      feeTrapTrades: 0,
      flippedByFees: false,
      passed: false,
      note: `Velas insuficientes (${bars.length} < 25) para evaluar ${split}.`,
    };
  }

  const closes = bars.map((c) => c.close);
  const emaFast = calcEMASeries(closes, 12);
  const emaSlow = calcEMASeries(closes, 26);
  const rsi = calcRSISeries(closes, 14);
  const sideCostPct = commissionPctPerSide + slippagePctPerSide;

  let equity = 1;
  let grossEquity = 1;
  let peakEquity = 1;
  let maxDrawdown = 0;
  let inPos = false;
  let entryPrice = 0;
  let rawEntryPrice = 0;
  let trades = 0;
  let wins = 0;
  let feeTrapTrades = 0;
  let totalCostPct = 0;

  for (let i = 26; i < bars.length; i += 1) {
    const close = closes[i];
    const f = emaFast[i];
    const s = emaSlow[i];
    const r = rsi[i];
    if (!Number.isFinite(f) || !Number.isFinite(s) || !Number.isFinite(r)) continue;

    let buySignal = false;
    let sellSignal = false;

    if (strategy.id === 'range-mean-reversion') {
      buySignal = r <= 38;
      sellSignal = r >= 58 || close > f;
    } else {
      // mtf-trend-pullback (or default trend rule)
      buySignal = f > s && r >= 48 && r <= 72;
      sellSignal = f < s || r >= 78;
    }

    if (!inPos && buySignal) {
      inPos = true;
      rawEntryPrice = close;
      entryPrice = close * (1 + sideCostPct);
      totalCostPct += sideCostPct * 100;
    } else if (inPos && sellSignal) {
      const exitPrice = close * (1 - sideCostPct);
      totalCostPct += sideCostPct * 100;
      const grossRet = (close - rawEntryPrice) / rawEntryPrice;
      const tradeRet = (exitPrice - entryPrice) / entryPrice;
      grossEquity *= 1 + grossRet;
      equity *= 1 + tradeRet;
      trades += 1;
      if (tradeRet > 0) wins += 1;
      if (grossRet > 1e-9 && tradeRet <= 0) feeTrapTrades += 1;
      inPos = false;
    }

    const markEquity = inPos
      ? equity * ((close * (1 - sideCostPct)) / entryPrice)
      : equity;
    if (markEquity > peakEquity) peakEquity = markEquity;
    const dd = peakEquity > 0 ? (peakEquity - markEquity) / peakEquity : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
  }

  // Close open simulated position cleanly at end of split to avoid hidden PnL
  if (inPos && entryPrice > 0) {
    const lastClose = closes[closes.length - 1];
    const exitPrice = lastClose * (1 - sideCostPct);
    totalCostPct += sideCostPct * 100;
    const grossRet = (lastClose - rawEntryPrice) / rawEntryPrice;
    const tradeRet = (exitPrice - entryPrice) / entryPrice;
    grossEquity *= 1 + grossRet;
    equity *= 1 + tradeRet;
    trades += 1;
    if (tradeRet > 0) wins += 1;
    if (grossRet > 1e-9 && tradeRet <= 0) feeTrapTrades += 1;
  }

  const grossReturnPct = (grossEquity - 1) * 100;
  const netReturnPct = (equity - 1) * 100;
  const maxDrawdownPct = maxDrawdown * 100;
  const winRatePct = trades > 0 ? (wins / trades) * 100 : 0;
  const flippedByFees = grossReturnPct > 1e-9 && netReturnPct <= 0;
  const passed = trades >= 1 && netReturnPct > 0 && maxDrawdownPct <= 15;

  const note =
    trades === 0
      ? 'Sin operaciones que cumplieran la regla en esta partición.'
      : passed
        ? 'Partición superada con retorno neto positivo y caída acotada.'
        : flippedByFees
          ? 'Ganancia bruta anulada por comisiones y deslizamiento.'
          : netReturnPct <= 0
            ? 'Retorno neto no positivo tras descontar comisiones y deslizamiento.'
            : 'Caída máxima (drawdown) superior al límite del 15%.';

  return {
    split,
    barsCount: bars.length,
    tradesCount: trades,
    winRatePct,
    grossReturnPct,
    netReturnPct,
    maxDrawdownPct,
    totalCostPct,
    feeTrapTrades,
    flippedByFees,
    passed,
    note,
  };
}

export function evaluateStrategyWithHoldout(
  strategy: StrategyDefinition,
  candles: Candle[],
  executedAt = new Date().toISOString()
): StrategyBacktestReport {
  const closedSorted = [...candles].filter((c) => c.closed).sort((a, b) => a.openTimeMs - b.openTimeMs);
  const partitions = partitionCandlesStrictly(closedSorted);

  const inSample = runSplitSimulation(strategy, 'in_sample', partitions.in_sample);
  const outOfSample = runSplitSimulation(strategy, 'out_of_sample', partitions.out_of_sample);
  const holdout = runSplitSimulation(strategy, 'holdout', partitions.holdout);

  const eligibleForApproval = inSample.passed && outOfSample.passed && holdout.passed;
  const verdictReason = eligibleForApproval
    ? 'Apta para aprobación PAPER: superó in_sample, out_of_sample y holdout con costes incluidos.'
    : 'No aprobada aún: se exige superar simultáneamente las 3 particiones (in_sample, out_of_sample y holdout).';

  return {
    strategyId: strategy.id,
    strategyVersion: strategy.version,
    pair: closedSorted[0]?.pair ?? strategy.pairs[0] ?? 'BTC/USDT',
    timeframe: closedSorted[0]?.timeframe ?? '1h',
    evaluatedAt: executedAt,
    splits: [inSample, outOfSample, holdout],
    eligibleForApproval,
    verdictReason,
  };
}

export function canApproveStrategyFromEvidence(
  evidences: { split: EvaluationSplit; netReturnPct: number; maxDrawdownPct: number; tradesCount: number }[]
): { allowed: boolean; reason: string } {
  const required: EvaluationSplit[] = ['in_sample', 'out_of_sample', 'holdout'];
  for (const split of required) {
    const latest = evidences.find((e) => e.split === split);
    if (!latest) {
      return {
        allowed: false,
        reason: `Falta evidencia registrada para la partición "${split}".`,
      };
    }
    if (latest.tradesCount < 1 || latest.netReturnPct <= 0 || latest.maxDrawdownPct > 15) {
      return {
        allowed: false,
        reason: `La partición "${split}" no supera los criterios (retorno neto > 0%, drawdown <= 15%, >= 1 operación).`,
      };
    }
  }
  return {
    allowed: true,
    reason: 'Evidencias completas y positivas en in_sample, out_of_sample y holdout.',
  };
}
