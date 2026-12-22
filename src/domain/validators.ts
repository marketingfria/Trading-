import {
  CONTRACT_VERSION,
  type AgentEnvelope,
  type AgentId,
  type Candle,
  type PaperAccount,
  type PaperTotals,
  type RiskCostAgentOutput,
  type StrategyDefinition,
  type SupervisorDecisionOutput,
  type Timeframe,
} from './contracts';
import { TIMEFRAME_SPECS } from './registry';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateCandle(candle: Candle, expectedTimeframe?: Timeframe): ValidationResult {
  const errors: string[] = [];

  if (!candle.closed) {
    errors.push('Solo se permiten velas cerradas para análisis y decisiones.');
  }
  if (expectedTimeframe && candle.timeframe !== expectedTimeframe) {
    errors.push(`Temporalidad inesperada: se esperaba ${expectedTimeframe}, se recibió ${candle.timeframe}.`);
  }
  if (
    !Number.isFinite(candle.openTimeMs) ||
    !Number.isFinite(candle.closeTimeMs) ||
    candle.closeTimeMs <= candle.openTimeMs
  ) {
    errors.push('Marcas de tiempo inválidas o desordenadas en la vela.');
  } else {
    const expectedMs = TIMEFRAME_SPECS[candle.timeframe].durationMs;
    if (candle.closeTimeMs - candle.openTimeMs > expectedMs * 1.05) {
      errors.push(`Duración de vela excede el rango esperado para ${candle.timeframe}.`);
    }
  }

  const prices = [candle.open, candle.high, candle.low, candle.close];
  if (prices.some((p) => !Number.isFinite(p) || p <= 0)) {
    errors.push('Los precios OHLC deben ser números finitos mayores a cero.');
  } else {
    const maxBody = Math.max(candle.open, candle.close);
    const minBody = Math.min(candle.open, candle.close);
    if (candle.high < maxBody || candle.low > minBody || candle.high < candle.low) {
      errors.push('Rango OHLC inconsistente (high/low fuera de límites).');
    }
  }

  if (!Number.isFinite(candle.volume) || candle.volume < 0) {
    errors.push('El volumen de la vela no puede ser negativo.');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Ecuación contable obligatoria (Sección 2.4):
 * Saldo inicial + depósitos virtuales - compras + ventas - costes = efectivo disponible
 */
export function validatePaperAccountingInvariant(
  account: PaperAccount,
  totals: PaperTotals,
  tolerance = 1e-6
): ValidationResult {
  const errors: string[] = [];
  const fields = [
    account.initialBalance,
    account.virtualDeposits,
    account.availableCash,
    totals.totalBuys,
    totals.totalSells,
    totals.totalCosts,
  ];
  if (fields.some((n) => !Number.isFinite(n) || n < 0)) {
    return {
      valid: false,
      errors: ['Los importes contables deben ser números finitos no negativos.'],
    };
  }

  const expectedCash =
    account.initialBalance +
    account.virtualDeposits -
    totals.totalBuys +
    totals.totalSells -
    totals.totalCosts;

  const diff = Math.abs(expectedCash - account.availableCash);
  if (diff > tolerance) {
    errors.push(
      `Descuadre contable detectado: efectivo esperado ${expectedCash.toFixed(6)}, disponible ${account.availableCash.toFixed(6)}.`
    );
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Protección Holdout (Sección 2.5):
 * Impide modificar parámetros usando los datos reservados de evaluación final.
 */
export function validateHoldoutMutation(
  strategy: StrategyDefinition,
  mutatingParameters: boolean,
  readingSplit: 'in_sample' | 'out_of_sample' | 'holdout'
): ValidationResult {
  if (strategy.holdoutLocked && mutatingParameters && readingSplit === 'holdout') {
    return {
      valid: false,
      errors: [
        `Bloqueo Holdout activo en ${strategy.id}@${strategy.version}: no se permite ajustar parámetros con datos reservados.`,
      ],
    };
  }
  return { valid: true, errors: [] };
}

export function verifyAgentContractEnvelope<T>(
  envelope: AgentEnvelope<T>,
  expectedAgent: AgentId
): ValidationResult {
  const errors: string[] = [];
  if (envelope.agentId !== expectedAgent) {
    errors.push(`Contrato inválido: se esperaba agente "${expectedAgent}", se recibió "${envelope.agentId}".`);
  }
  if (envelope.contractVersion !== CONTRACT_VERSION) {
    errors.push(
      `Versión de contrato incompatible: ${envelope.contractVersion} (requerida ${CONTRACT_VERSION}).`
    );
  }
  if (!envelope.executedAt || Number.isNaN(Date.parse(envelope.executedAt))) {
    errors.push('Falta marca de tiempo ISO válida en el sobre del agente.');
  }
  if (envelope.ok && envelope.data === null) {
    errors.push('Un agente marcado como OK debe entregar datos estructurados no nulos.');
  }
  if (!envelope.ok && !envelope.error) {
    errors.push('Un agente con fallo debe reportar un mensaje de error explícito.');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Invariantes de seguridad del Agente 6 (Supervisor).
 * Principio fundamental: ninguna señal tiene prioridad sobre integridad de datos o reglas de riesgo.
 */
export function validateSupervisorDecision(
  decision: SupervisorDecisionOutput,
  riskOutput: RiskCostAgentOutput | null
): ValidationResult {
  const errors: string[] = [];
  const allUpstreamOk = Object.values(decision.upstreamAgentOk).every(Boolean);

  if (decision.decision === 'APPROVED' || decision.execution === 'PAPER_ALLOWED') {
    if (!allUpstreamOk) {
      errors.push('Prohibido aprobar si algún agente previo falló o está incompleto.');
    }
    if (decision.blockingIssues.length > 0) {
      errors.push('Prohibido aprobar mientras existan incidencias bloqueantes.');
    }
    if (!riskOutput || !riskOutput.costsKnown) {
      errors.push('Prohibido autorizar operación PAPER con costes desconocidos.');
    }
    if (!riskOutput || !riskOutput.withinLimits) {
      errors.push('Prohibido autorizar operación PAPER fuera de límites de riesgo.');
    }
    if (decision.opportunity !== 'CONFIRMED' || decision.confirmation !== 'CONFIRMED') {
      errors.push('Prohibido aprobar sin oportunidad y confirmación multitemporal completas.');
    }
    if (decision.strategyStatus !== 'ENABLED') {
      errors.push('Prohibido autorizar ejecución si la estrategia está deshabilitada.');
    }
  }

  if (decision.decision === 'WAIT' && decision.execution === 'PAPER_ALLOWED') {
    errors.push('Una decisión WAIT nunca puede autorizar ejecución PAPER.');
  }

  return { valid: errors.length === 0, errors };
}
