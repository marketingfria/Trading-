/**
 * Coordinador puro multitemporal (4h, 1h, 15m, 5m, 1m) — Fase 3: Motor.
 * Sin dependencias de red, Node.js o React.
 */

import {
  type ConfirmationState,
  type MultiTimeframeAgentOutput,
  type StructureBias,
  type TechnicalAgentOutput,
  type Timeframe,
  type TimeframeSeries,
  type TimeframeSummaryItem,
  type TradingPair,
} from './contracts';
import { summarizeSeriesReadiness } from './marketQuality';
import { TIMEFRAME_ORDER } from './registry';
import { analyzeTimeframeTechnicals } from './technicalEngine';

export interface EngineMarketSnapshot {
  pair: TradingPair;
  evaluatedAt: string;
  available: boolean;
  source: 'public_feed' | 'none';
  error: string | null;
  reliableForAnalysis: boolean;
  staleTimeframes: Timeframe[];
  incompleteTimeframes: Timeframe[];
  seriesByTimeframe: Record<Timeframe, TimeframeSeries>;
  technicalsByTimeframe: Record<Timeframe, TechnicalAgentOutput>;
  multitimeframe: MultiTimeframeAgentOutput;
}

export function analyzeMultiTimeframe(
  pair: TradingPair,
  technicalsByTf: Record<Timeframe, TechnicalAgentOutput>,
  seriesByTf?: Record<Timeframe, TimeframeSeries>
): MultiTimeframeAgentOutput {
  const contradictions: string[] = [];
  const byTimeframe = {} as Record<Timeframe, TimeframeSummaryItem>;

  const ctx4h: StructureBias = technicalsByTf['4h'].bias;
  const ctx1h: StructureBias = technicalsByTf['1h'].bias;
  const dominantContext: StructureBias =
    ctx4h !== 'UNKNOWN' ? ctx4h : ctx1h !== 'UNKNOWN' ? ctx1h : 'UNKNOWN';

  let usableCount = 0;

  for (const tf of TIMEFRAME_ORDER) {
    const t = technicalsByTf[tf];
    const hasFreshData = seriesByTf ? seriesByTf[tf].quality.freshnessOk && seriesByTf[tf].quality.integrityOk : true;
    const bias = t.bias;

    let confirmation: ConfirmationState = 'NOT_CONFIRMED';
    let structureChangeDetected = false;

    if (!hasFreshData || bias === 'UNKNOWN') {
      confirmation = 'INSUFFICIENT_DATA';
    } else {
      usableCount += 1;
      if (dominantContext === 'UNKNOWN' || dominantContext === 'RANGING') {
        confirmation = bias === 'RANGING' ? 'NOT_CONFIRMED' : 'NOT_CONFIRMED';
      } else if (bias === dominantContext) {
        confirmation = 'CONFIRMED';
      } else if (bias === 'RANGING') {
        confirmation = 'NOT_CONFIRMED';
      } else {
        confirmation = 'CONTRADICTORY';
        const biasLabel =
          bias === 'BULLISH' ? 'alcista' : bias === 'BEARISH' ? 'bajista' : 'en rango';
        const ctxLabel =
          dominantContext === 'BULLISH'
            ? 'alcista'
            : dominantContext === 'BEARISH'
              ? 'bajista'
              : 'en rango';
        contradictions.push(
          `${tf} muestra sesgo ${biasLabel} frente al contexto dominante ${ctxLabel}.`
        );
        if (tf === '15m' || tf === '5m' || tf === '1h') {
          structureChangeDetected = true;
        }
      }
    }

    byTimeframe[tf] = {
      timeframe: tf,
      bias,
      confirmation,
      structureChangeDetected,
    };
  }

  let alignment: ConfirmationState;
  if (usableCount < 3 || dominantContext === 'UNKNOWN') {
    alignment = 'INSUFFICIENT_DATA';
  } else if (contradictions.length > 0 && byTimeframe['1h'].confirmation === 'CONTRADICTORY') {
    alignment = 'CONTRADICTORY';
  } else if (
    dominantContext !== 'RANGING' &&
    byTimeframe['4h'].confirmation === 'CONFIRMED' &&
    byTimeframe['1h'].confirmation === 'CONFIRMED' &&
    byTimeframe['15m'].confirmation === 'CONFIRMED' &&
    (byTimeframe['5m'].confirmation === 'CONFIRMED' || byTimeframe['1m'].confirmation === 'CONFIRMED')
  ) {
    alignment = 'CONFIRMED';
  } else if (contradictions.length >= 2) {
    alignment = 'CONTRADICTORY';
  } else {
    alignment = 'NOT_CONFIRMED';
  }

  return {
    pair,
    dominantContext,
    alignment,
    byTimeframe,
    contradictions,
  };
}

export function computeEngineSnapshot(
  pair: TradingPair,
  seriesByTimeframe: Record<Timeframe, TimeframeSeries>,
  nowMs: number,
  source: 'public_feed' | 'none',
  error: string | null = null
): EngineMarketSnapshot {
  const readiness = summarizeSeriesReadiness(seriesByTimeframe);
  const technicalsByTimeframe = {} as Record<Timeframe, TechnicalAgentOutput>;

  for (const tf of TIMEFRAME_ORDER) {
    technicalsByTimeframe[tf] = analyzeTimeframeTechnicals(seriesByTimeframe[tf]);
  }

  const multitimeframe = analyzeMultiTimeframe(pair, technicalsByTimeframe, seriesByTimeframe);
  const anyBars = TIMEFRAME_ORDER.some((tf) => seriesByTimeframe[tf].quality.closedBars > 0);

  return {
    pair,
    evaluatedAt: new Date(nowMs).toISOString(),
    available: anyBars && error === null,
    source: anyBars ? source : 'none',
    error,
    reliableForAnalysis: readiness.reliableForAnalysis && error === null,
    staleTimeframes: readiness.staleTimeframes,
    incompleteTimeframes: readiness.incompleteTimeframes,
    seriesByTimeframe,
    technicalsByTimeframe,
    multitimeframe,
  };
}
