/**
 * Motor puro de los seis agentes locales independientes — Fase 4: Seis agentes.
 *
 * Principios:
 * - Cero dependencias de Node.js, React, Express o red (100% portable a Kotlin/Python).
 * - Ningún agente puede ejecutar órdenes reales ni saltarse controles de datos o riesgo.
 * - La decisión por defecto es WAIT / NOT_AUTHORIZED ante evidencia insuficiente o contradicción.
 */

import {
  CONTRACT_VERSION,
  type AgentEnvelope,
  type AgentId,
  type ConfirmationState,
  type CoordinatorDecision,
  type ExecutionAuthorization,
  type MarketAgentOutput,
  type MultiTimeframeAgentOutput,
  type OpportunityAgentOutput,
  type OpportunityCandidate,
  type RiskCostAgentOutput,
  type StrategyDefinition,
  type SupervisorDecisionOutput,
  type TechnicalAgentOutput,
} from './contracts';
import { summarizeSeriesReadiness } from './marketQuality';
import { type EngineMarketSnapshot } from './multiTimeframe';
import { TIMEFRAME_ORDER } from './registry';
import { validateSupervisorDecision, verifyAgentContractEnvelope } from './validators';

export interface RiskParameters {
  commissionPctPerSide: number;
  baseSlippagePct: number;
  maxExposurePct: number;
  proposedExposurePct: number;
  minExpectedGrossEdgePct: number;
  minNetReturnPct: number;
  maxTotalCostPct: number;
  currentOpenExposurePct: number;
}

export const DEFAULT_RISK_PARAMETERS: RiskParameters = {
  commissionPctPerSide: 0.075, // 0.075% entrada + 0.075% salida = 0.15% (Binance Spot BNB -25%)
  baseSlippagePct: 0.05, // 0.05% base, ajustado por volatilidad ATR
  maxExposurePct: 20, // máx. 20% del capital virtual en una operación/exposición
  proposedExposurePct: 10,
  minExpectedGrossEdgePct: 0.9,
  minNetReturnPct: 0.25,
  maxTotalCostPct: 0.65,
  currentOpenExposurePct: 0,
};

/**
 * Estrategias registradas de referencia.
 * Permanece DESHABILITADA (status: 'disabled') hasta superar validación histórica,
 * fuera de muestra y protección Holdout en la Fase 5.
 */
export const DEFAULT_STRATEGIES: StrategyDefinition[] = [
  {
    id: 'mtf-trend-pullback',
    version: '1.0.0',
    name: 'Tendencia multitemporal con confirmación',
    pairs: ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'],
    timeframes: ['4h', '1h', '15m', '5m', '1m'],
    indicators: ['EMA20', 'EMA50', 'RSI14', 'MACD', 'ADX14', 'VWAP'],
    entryRules: 'Alineación 4h/1h/15m y confirmación 5m o 1m con ADX >= 20 y volumen >= 0.8x.',
    exitRules: 'Objetivo por estructura/ATR y parada técnica según volatilidad.',
    estimatedCostPct: 0.3,
    status: 'disabled',
    holdoutLocked: true,
  },
  {
    id: 'range-mean-reversion',
    version: '1.0.0',
    name: 'Reversión a la media en rango',
    pairs: ['BTC/USDT', 'ETH/USDT'],
    timeframes: ['4h', '1h', '15m'],
    indicators: ['Bollinger', 'RSI14', 'ADX14', 'VWAP'],
    entryRules: 'Contexto 4h en rango con ADX < 18 y rebote confirmado en soporte/resistencia.',
    exitRules: 'Salida escalonada hacia VWAP o banda media de Bollinger.',
    estimatedCostPct: 0.3,
    status: 'draft',
    holdoutLocked: true,
  },
];

export interface SixAgentRunResult {
  pair: EngineMarketSnapshot['pair'];
  executedAt: string;
  contractVersion: typeof CONTRACT_VERSION;
  envelopes: {
    mercado: AgentEnvelope<MarketAgentOutput>;
    tecnico: AgentEnvelope<TechnicalAgentOutput>;
    multitemporal: AgentEnvelope<MultiTimeframeAgentOutput>;
    oportunidades: AgentEnvelope<OpportunityAgentOutput>;
    riesgo: AgentEnvelope<RiskCostAgentOutput>;
    supervisor: AgentEnvelope<SupervisorDecisionOutput>;
  };
  contractsValid: boolean;
  contractErrors: string[];
  canExecuteRealOrders: false;
  requiresRemoteServer: false;
}

function makeEnvelope<T>(
  agentId: AgentId,
  executedAt: string,
  ok: boolean,
  data: T | null,
  blockingIssues: string[],
  warnings: string[],
  error: string | null = null
): AgentEnvelope<T> {
  return {
    agentId,
    contractVersion: CONTRACT_VERSION,
    executedAt,
    ok,
    blockingIssues,
    warnings,
    data,
    error,
  };
}

// ---- Agente 1 — Mercado ----
export function runAgentMercado(
  snapshot: EngineMarketSnapshot,
  executedAt: string
): AgentEnvelope<MarketAgentOutput> {
  const blocking: string[] = [];
  const warnings: string[] = [];

  if (!snapshot.available) {
    blocking.push(snapshot.error || 'No hay datos públicos disponibles para analizar.');
  }

  const readiness = summarizeSeriesReadiness(snapshot.seriesByTimeframe);
  const qualityByTimeframe = {} as MarketAgentOutput['qualityByTimeframe'];

  for (const tf of TIMEFRAME_ORDER) {
    const q = snapshot.seriesByTimeframe[tf].quality;
    qualityByTimeframe[tf] = q;
    if (!q.integrityOk) {
      blocking.push(`Integridad comprometida en ${tf} (${q.closedBars} velas válidas).`);
    }
    if (!q.freshnessOk) {
      blocking.push(`Datos antiguos o ausentes en ${tf}.`);
    }
    if (!q.continuityOk && q.closedBars >= 2) {
      warnings.push(`Continuidad con ${q.gapsCount} hueco(s) en ${tf}.`);
    }
  }

  const output: MarketAgentOutput = {
    pair: snapshot.pair,
    reliableForAnalysis: snapshot.available && readiness.reliableForAnalysis && blocking.length === 0,
    qualityByTimeframe,
    staleTimeframes: readiness.staleTimeframes,
    incompleteTimeframes: readiness.incompleteTimeframes,
  };

  if (!snapshot.available) {
    return makeEnvelope(
      'mercado',
      executedAt,
      false,
      output,
      blocking,
      warnings,
      snapshot.error || 'Fuente pública de mercado no disponible.'
    );
  }

  return makeEnvelope(
    'mercado',
    executedAt,
    output.reliableForAnalysis,
    output,
    blocking,
    warnings,
    output.reliableForAnalysis ? null : 'Condiciones de datos no confiables para análisis completo.'
  );
}

// ---- Agente 2 — Análisis técnico ----
export function runAgentTecnico(
  snapshot: EngineMarketSnapshot,
  mercadoEnv: AgentEnvelope<MarketAgentOutput>,
  executedAt: string
): AgentEnvelope<TechnicalAgentOutput> {
  const tech15m = snapshot.technicalsByTimeframe['15m'];
  const blocking: string[] = [];
  const warnings: string[] = [];

  if (!mercadoEnv.ok || !mercadoEnv.data?.reliableForAnalysis) {
    blocking.push('El Agente 1 (Mercado) no certificó datos confiables.');
  }

  const ind = tech15m.indicators;
  const availableCount = [
    ind.rsi14,
    ind.ema20,
    ind.ema50,
    ind.macd,
    ind.adx14,
    ind.atr14,
    ind.bollinger,
    ind.vwap,
  ].filter((v) => v !== null).length;

  if (availableCount < 5) {
    blocking.push(`Solo ${availableCount}/8 indicadores técnicos disponibles en 15m.`);
  }
  if (ind.adx14 !== null && ind.adx14 < 18) {
    warnings.push(`Fuerza de tendencia baja en 15m (ADX ${ind.adx14.toFixed(1)} < 18).`);
  }
  if (ind.volumeRatio !== null && ind.volumeRatio < 0.7) {
    warnings.push(`Volumen relativo débil en 15m (${ind.volumeRatio.toFixed(2)}×).`);
  }
  if (tech15m.divergences.length > 0) {
    warnings.push(`Divergencias detectadas en 15m: ${tech15m.divergences.join(' · ')}`);
  }

  const ok = blocking.length === 0 && availableCount >= 5;
  return makeEnvelope(
    'tecnico',
    executedAt,
    ok,
    tech15m,
    blocking,
    warnings,
    ok ? null : blocking[0] || 'Análisis técnico incompleto.'
  );
}

// ---- Agente 3 — Multitemporal ----
export function runAgentMultitemporal(
  snapshot: EngineMarketSnapshot,
  mercadoEnv: AgentEnvelope<MarketAgentOutput>,
  tecnicoEnv: AgentEnvelope<TechnicalAgentOutput>,
  executedAt: string
): AgentEnvelope<MultiTimeframeAgentOutput> {
  const mtf = snapshot.multitimeframe;
  const blocking: string[] = [];
  const warnings: string[] = [];

  if (!mercadoEnv.ok) {
    blocking.push('Datos de mercado no aptos para comparación multitemporal.');
  }
  if (!tecnicoEnv.ok) {
    blocking.push('Análisis técnico base incompleto.');
  }
  if (mtf.alignment === 'INSUFFICIENT_DATA') {
    blocking.push('Evidencia multitemporal insuficiente entre las 5 temporalidades.');
  }
  if (mtf.contradictions.length > 0) {
    warnings.push(...mtf.contradictions);
  }
  if (mtf.alignment === 'CONTRADICTORY') {
    warnings.push('Tendencias contradictorias entre temporalidades mayores y menores.');
  }

  const ok = blocking.length === 0;
  return makeEnvelope(
    'multitemporal',
    executedAt,
    ok,
    mtf,
    blocking,
    warnings,
    ok ? null : blocking[0] || 'No fue posible confirmar el contexto multitemporal.'
  );
}

// ---- Agente 4 — Oportunidades y estrategias ----
export function runAgentOportunidades(
  snapshot: EngineMarketSnapshot,
  tecnicoEnv: AgentEnvelope<TechnicalAgentOutput>,
  multiEnv: AgentEnvelope<MultiTimeframeAgentOutput>,
  strategies: StrategyDefinition[],
  executedAt: string
): AgentEnvelope<OpportunityAgentOutput> {
  const blocking: string[] = [];
  const warnings: string[] = [];
  const weakSignalsDetected: string[] = [];
  const candidates: OpportunityCandidate[] = [];

  if (!tecnicoEnv.ok || !multiEnv.ok || !tecnicoEnv.data || !multiEnv.data) {
    const out: OpportunityAgentOutput = {
      pair: snapshot.pair,
      status: 'INSUFFICIENT_DATA',
      candidates: [],
      selectedCandidate: null,
      weakSignalsDetected: ['Insumos técnicos o multitemporales incompletos.'],
    };
    return makeEnvelope(
      'oportunidades',
      executedAt,
      false,
      out,
      ['No se pueden evaluar oportunidades sin reportes técnicos y multitemporales válidos.'],
      warnings,
      'Insumos incompletos para evaluación de estrategias.'
    );
  }

  const tech15 = tecnicoEnv.data;
  const mtf = multiEnv.data;

  if (tech15.indicators.adx14 !== null && tech15.indicators.adx14 < 20) {
    weakSignalsDetected.push(`ADX bajo en 15m (${tech15.indicators.adx14.toFixed(1)} < 20).`);
  }
  if (tech15.indicators.volumeRatio !== null && tech15.indicators.volumeRatio < 0.8) {
    weakSignalsDetected.push(
      `Volumen por debajo del umbral (${tech15.indicators.volumeRatio.toFixed(2)}× < 0.80×).`
    );
  }
  if (mtf.contradictions.length > 0) {
    weakSignalsDetected.push(`${mtf.contradictions.length} contradicción(es) entre temporalidades.`);
  }

  for (const strat of strategies) {
    if (!strat.pairs.includes(snapshot.pair)) continue;

    let score = 0;
    const reasons: string[] = [];
    const side: 'buy' | 'sell' = mtf.dominantContext === 'BEARISH' ? 'sell' : 'buy';

    if (strat.id === 'mtf-trend-pullback') {
      if (mtf.alignment === 'CONFIRMED') {
        score += 45;
        reasons.push('Alineación multitemporal confirmada');
      } else {
        const alignEs =
          mtf.alignment === 'CONTRADICTORY'
            ? 'contradictoria'
            : mtf.alignment === 'NOT_CONFIRMED'
              ? 'no confirmada'
              : 'insuficiente';
        reasons.push(`Alineación ${alignEs}`);
      }
      if (tech15.indicators.adx14 !== null && tech15.indicators.adx14 >= 20) {
        score += 20;
        reasons.push(`ADX ${tech15.indicators.adx14.toFixed(1)} >= 20`);
      } else {
        reasons.push('ADX insuficiente (< 20)');
      }
      if (tech15.indicators.volumeRatio !== null && tech15.indicators.volumeRatio >= 0.8) {
        score += 15;
        reasons.push('Volumen respalda movimiento');
      } else {
        reasons.push('Volumen débil (< 0.80×)');
      }
      if (
        (side === 'buy' && tech15.indicators.macd && tech15.indicators.macd.histogram > 0) ||
        (side === 'sell' && tech15.indicators.macd && tech15.indicators.macd.histogram < 0)
      ) {
        score += 20;
        reasons.push('MACD acompaña dirección');
      } else {
        reasons.push('MACD no confirma impulso');
      }
    } else if (strat.id === 'range-mean-reversion') {
      if (mtf.dominantContext === 'RANGING') {
        score += 40;
        reasons.push('Contexto 4h en rango');
      } else {
        reasons.push('Contexto 4h no está en rango');
      }
      if (tech15.indicators.adx14 !== null && tech15.indicators.adx14 < 18) {
        score += 30;
        reasons.push('ADX bajo apto para rango');
      }
      if (
        tech15.indicators.rsi14 !== null &&
        (tech15.indicators.rsi14 <= 35 || tech15.indicators.rsi14 >= 65)
      ) {
        score += 30;
        reasons.push(`RSI extremo (${tech15.indicators.rsi14.toFixed(1)})`);
      } else {
        reasons.push('RSI en zona neutra');
      }
    } else {
      reasons.push('Reglas genéricas no evaluadas');
    }

    const isApprovedStrategy = strat.status === 'approved';
    const meetsScore = score >= 75;
    const accepted = isApprovedStrategy && meetsScore && mtf.alignment === 'CONFIRMED';

    const rejectionSuffix = !isApprovedStrategy
      ? ` · Estrategia ${strat.status === 'disabled' ? 'deshabilitada' : strat.status} (pendiente de Holdout F5).`
      : !meetsScore
        ? ` · Puntuación insuficiente (${score}/75).`
        : mtf.alignment !== 'CONFIRMED'
          ? ' · Falta confirmación multitemporal.'
          : '';

    candidates.push({
      strategyId: strat.id,
      strategyVersion: strat.version,
      side,
      score,
      accepted,
      reason: `${reasons.join(', ')}${rejectionSuffix}`,
    });
  }

  const selected = candidates.find((c) => c.accepted) ?? null;
  let status: ConfirmationState = 'NOT_CONFIRMED';
  if (selected) {
    status = 'CONFIRMED';
  } else if (mtf.alignment === 'CONTRADICTORY') {
    status = 'CONTRADICTORY';
  }

  if (!selected) {
    warnings.push('Ninguna estrategia cumplió simultáneamente aprobación Holdout y señal confirmada.');
  }

  const out: OpportunityAgentOutput = {
    pair: snapshot.pair,
    status,
    candidates,
    selectedCandidate: selected,
    weakSignalsDetected,
  };

  return makeEnvelope('oportunidades', executedAt, true, out, blocking, warnings, null);
}

// ---- Agente 5 — Riesgo y costes ----
export function runAgentRiesgo(
  snapshot: EngineMarketSnapshot,
  mercadoEnv: AgentEnvelope<MarketAgentOutput>,
  oppEnv: AgentEnvelope<OpportunityAgentOutput>,
  params: RiskParameters = DEFAULT_RISK_PARAMETERS,
  executedAt: string
): AgentEnvelope<RiskCostAgentOutput> {
  const blocking: string[] = [];
  const warnings: string[] = [];
  const blockedReasons: string[] = [];

  const tech15 = snapshot.technicalsByTimeframe['15m'];
  const volatilityPct = tech15.volatilityPct;

  if (!mercadoEnv.ok || volatilityPct === null || !Number.isFinite(volatilityPct)) {
    const out: RiskCostAgentOutput = {
      pair: snapshot.pair,
      costsKnown: false,
      estimatedCommissionPct: null,
      estimatedSlippagePct: null,
      estimatedTotalCostPct: null,
      exposurePctAfterTrade: null,
      estimatedNetReturnPct: null,
      withinLimits: false,
      blockedReasons: ['Costes desconocidos: falta volatilidad/ATR confiable de 15m.'],
    };
    return makeEnvelope(
      'riesgo',
      executedAt,
      false,
      out,
      out.blockedReasons,
      warnings,
      'Imposible estimar deslizamiento y costes sin datos fiables.'
    );
  }

  // Ida y vuelta (entrada + salida)
  const estimatedCommissionPct = params.commissionPctPerSide * 2;
  const volSlippageComponent = Math.min(0.35, volatilityPct * 0.25);
  const estimatedSlippagePct = (params.baseSlippagePct + volSlippageComponent) * 2;
  const estimatedTotalCostPct = estimatedCommissionPct + estimatedSlippagePct;

  const exposurePctAfterTrade = params.currentOpenExposurePct + params.proposedExposurePct;

  // Estimación prudente de retorno bruto basada en la volatilidad ATR (2× ATR como objetivo teórico)
  const expectedGrossPct = oppEnv.data?.selectedCandidate
    ? Math.max(params.minExpectedGrossEdgePct, volatilityPct * 2)
    : volatilityPct * 1.5;
  const estimatedNetReturnPct = expectedGrossPct - estimatedTotalCostPct;

  if (exposurePctAfterTrade > params.maxExposurePct) {
    blockedReasons.push(
      `Exposición proyectada (${exposurePctAfterTrade.toFixed(1)}%) supera el límite (${params.maxExposurePct.toFixed(1)}%).`
    );
  }
  if (estimatedTotalCostPct > params.maxTotalCostPct) {
    blockedReasons.push(
      `Coste total estimado (${estimatedTotalCostPct.toFixed(2)}%) supera el máximo (${params.maxTotalCostPct.toFixed(2)}%).`
    );
  }
  if (estimatedNetReturnPct < params.minNetReturnPct) {
    blockedReasons.push(
      `Rentabilidad neta estimada (${estimatedNetReturnPct.toFixed(2)}%) inferior al mínimo (${params.minNetReturnPct.toFixed(2)}%).`
    );
  }

  const withinLimits = blockedReasons.length === 0;
  if (!withinLimits) {
    warnings.push(...blockedReasons);
  }

  const out: RiskCostAgentOutput = {
    pair: snapshot.pair,
    costsKnown: true,
    estimatedCommissionPct,
    estimatedSlippagePct,
    estimatedTotalCostPct,
    exposurePctAfterTrade,
    estimatedNetReturnPct,
    withinLimits,
    blockedReasons,
  };

  return makeEnvelope('riesgo', executedAt, true, out, blocking, warnings, null);
}

// ---- Agente 6 — Supervisor y coordinador ----
export function runAgentSupervisor(
  pair: EngineMarketSnapshot['pair'],
  envelopes: {
    mercado: AgentEnvelope<MarketAgentOutput>;
    tecnico: AgentEnvelope<TechnicalAgentOutput>;
    multitemporal: AgentEnvelope<MultiTimeframeAgentOutput>;
    oportunidades: AgentEnvelope<OpportunityAgentOutput>;
    riesgo: AgentEnvelope<RiskCostAgentOutput>;
  },
  strategies: StrategyDefinition[],
  executedAt: string
): AgentEnvelope<SupervisorDecisionOutput> {
  const upstreamAgentOk: SupervisorDecisionOutput['upstreamAgentOk'] = {
    mercado: envelopes.mercado.ok,
    tecnico: envelopes.tecnico.ok,
    multitemporal: envelopes.multitemporal.ok,
    oportunidades: envelopes.oportunidades.ok,
    riesgo: envelopes.riesgo.ok,
  };

  const blockingIssues = [
    ...envelopes.mercado.blockingIssues,
    ...envelopes.tecnico.blockingIssues,
    ...envelopes.multitemporal.blockingIssues,
    ...envelopes.oportunidades.blockingIssues,
    ...envelopes.riesgo.blockingIssues,
  ];

  // Contract verification for each upstream envelope
  const upstreamIds: Exclude<AgentId, 'supervisor'>[] = [
    'mercado',
    'tecnico',
    'multitemporal',
    'oportunidades',
    'riesgo',
  ];
  for (const id of upstreamIds) {
    const check = verifyAgentContractEnvelope(envelopes[id] as AgentEnvelope<unknown>, id);
    if (!check.valid) {
      upstreamAgentOk[id] = false;
      blockingIssues.push(...check.errors);
    }
  }

  const anyUpstreamFailed = !Object.values(upstreamAgentOk).every(Boolean);
  const context = envelopes.multitemporal.data?.dominantContext ?? 'UNKNOWN';
  const opportunity = envelopes.oportunidades.data?.status ?? 'INSUFFICIENT_DATA';
  const confirmation = envelopes.multitemporal.data?.alignment ?? 'INSUFFICIENT_DATA';
  const risk = envelopes.riesgo.data;
  const hasEnabledApprovedStrategy = strategies.some(
    (s) => s.status === 'approved' && s.pairs.includes(pair)
  );
  const strategyStatus: SupervisorDecisionOutput['strategyStatus'] = hasEnabledApprovedStrategy
    ? 'ENABLED'
    : 'DISABLED';

  const explanation: string[] = [];
  let decision: CoordinatorDecision = 'WAIT';
  let execution: ExecutionAuthorization = 'NOT_AUTHORIZED';
  let state: SupervisorDecisionOutput['state'] = 'ANALYZED';

  if (anyUpstreamFailed || blockingIssues.length > 0) {
    state = 'BLOCKED';
    decision = 'WAIT';
    execution = 'NOT_AUTHORIZED';
    explanation.push('Faltan evidencias completas o existen incidencias bloqueantes en agentes previos.');
  } else if (!risk || !risk.costsKnown || !risk.withinLimits) {
    decision = 'REJECTED';
    execution = 'NOT_AUTHORIZED';
    explanation.push('El Agente 5 (Riesgo y costes) bloqueó la simulación por límites o costes.');
    if (risk?.blockedReasons.length) {
      explanation.push(...risk.blockedReasons);
    }
  } else if (confirmation === 'CONTRADICTORY') {
    decision = 'WAIT';
    execution = 'NOT_AUTHORIZED';
    explanation.push('Existen contradicciones entre temporalidades; se espera alineación.');
  } else if (
    opportunity === 'CONFIRMED' &&
    confirmation === 'CONFIRMED' &&
    strategyStatus === 'ENABLED'
  ) {
    decision = 'APPROVED';
    execution = 'PAPER_ALLOWED';
    explanation.push(
      'Los 5 agentes entregaron evidencia íntegra, estrategia aprobada, confirmación multitemporal y riesgo dentro de límites.'
    );
    explanation.push('Solo se autoriza simulación PAPER (nunca ejecución real).');
  } else {
    decision = 'WAIT';
    execution = 'NOT_AUTHORIZED';
    if (strategyStatus === 'DISABLED') {
      explanation.push(
        'Ninguna estrategia está aprobada/habilitada para este par (validación Holdout pendiente en Fase 5).'
      );
    }
    if (opportunity !== 'CONFIRMED') {
      explanation.push('La oportunidad no está confirmada con puntuación y respaldo suficientes.');
    }
    if (confirmation !== 'CONFIRMED') {
      explanation.push('Las 5 temporalidades aún no presentan confirmación completa.');
    }
  }

  const out: SupervisorDecisionOutput = {
    state,
    pair,
    context,
    opportunity,
    confirmation,
    decision,
    strategyStatus,
    execution,
    explanation,
    blockingIssues,
    upstreamAgentOk,
  };

  // Fail-closed self-audit using Fase 2 invariant validator
  const invariantCheck = validateSupervisorDecision(out, risk);
  if (!invariantCheck.valid) {
    out.state = 'BLOCKED';
    out.decision = 'WAIT';
    out.execution = 'NOT_AUTHORIZED';
    out.blockingIssues.push(...invariantCheck.errors);
    out.explanation.push('Autoauditoría de invariantes revirtió la decisión a WAIT / NOT_AUTHORIZED.');
  }

  return makeEnvelope('supervisor', executedAt, true, out, out.blockingIssues, [], null);
}

export function runSixAgentPipeline(
  snapshot: EngineMarketSnapshot,
  options?: {
    strategies?: StrategyDefinition[];
    riskParameters?: RiskParameters;
    executedAt?: string;
  }
): SixAgentRunResult {
  const executedAt = options?.executedAt ?? new Date().toISOString();
  const strategies = options?.strategies ?? DEFAULT_STRATEGIES;
  const riskParams = options?.riskParameters ?? DEFAULT_RISK_PARAMETERS;

  const mercado = runAgentMercado(snapshot, executedAt);
  const tecnico = runAgentTecnico(snapshot, mercado, executedAt);
  const multitemporal = runAgentMultitemporal(snapshot, mercado, tecnico, executedAt);
  const oportunidades = runAgentOportunidades(snapshot, tecnico, multitemporal, strategies, executedAt);
  const riesgo = runAgentRiesgo(snapshot, mercado, oportunidades, riskParams, executedAt);
  const supervisor = runAgentSupervisor(
    snapshot.pair,
    { mercado, tecnico, multitemporal, oportunidades, riesgo },
    strategies,
    executedAt
  );

  const envelopes = { mercado, tecnico, multitemporal, oportunidades, riesgo, supervisor };
  const contractErrors: string[] = [];
  (Object.keys(envelopes) as AgentId[]).forEach((id) => {
    const res = verifyAgentContractEnvelope(envelopes[id] as AgentEnvelope<unknown>, id);
    if (!res.valid) contractErrors.push(...res.errors);
  });

  const supInvariant = validateSupervisorDecision(supervisor.data!, riesgo.data);
  if (!supInvariant.valid) {
    contractErrors.push(...supInvariant.errors);
  }

  return {
    pair: snapshot.pair,
    executedAt,
    contractVersion: CONTRACT_VERSION,
    envelopes,
    contractsValid: contractErrors.length === 0,
    contractErrors,
    canExecuteRealOrders: false,
    requiresRemoteServer: false,
  };
}
