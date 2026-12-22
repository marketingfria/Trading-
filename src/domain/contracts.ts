/**
 * Contratos de dominio puros de Trading Inteligente (v1.0.0 — Fase 2: Organización).
 *
 * Principios de diseño:
 * - Cero dependencias de Node.js, React o servidores remotos (100% portable).
 * - Compatible 1:1 con Kotlin data classes / Python dataclasses + SQLite.
 * - Modo PAPER exclusivamente: ningún contrato autoriza dinero real ni claves privadas.
 */

export const CONTRACT_VERSION = '1.0.0' as const;

export type TradingPair = 'BTC/USDT' | 'ETH/USDT' | 'SOL/USDT';

export type Timeframe = '4h' | '1h' | '15m' | '5m' | '1m';

export type StructureBias = 'BULLISH' | 'BEARISH' | 'RANGING' | 'UNKNOWN';

export type ConfirmationState = 'CONFIRMED' | 'NOT_CONFIRMED' | 'CONTRADICTORY' | 'INSUFFICIENT_DATA';

export type AgentId =
  | 'mercado'
  | 'tecnico'
  | 'multitemporal'
  | 'oportunidades'
  | 'riesgo'
  | 'supervisor';

export type CoordinatorDecision = 'WAIT' | 'APPROVED' | 'REJECTED';

export type ExecutionAuthorization = 'NOT_AUTHORIZED' | 'PAPER_ALLOWED';

export type StrategyStatus = 'draft' | 'testing' | 'approved' | 'disabled' | 'rejected';

export type EvaluationSplit = 'in_sample' | 'out_of_sample' | 'holdout';

export type PaperLifecycleStage = 'intent' | 'pending_order' | 'fill' | 'position' | 'closed';

export interface Candle {
  pair: TradingPair;
  timeframe: Timeframe;
  openTimeMs: number;
  closeTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closed: boolean;
}

export interface DataQualityReport {
  pair: TradingPair;
  timeframe: Timeframe;
  totalBars: number;
  closedBars: number;
  integrityOk: boolean;
  continuityOk: boolean;
  freshnessOk: boolean;
  gapsCount: number;
  anomalies: string[];
  latestCloseTimeMs: number | null;
  ageMs: number | null;
}

export interface TimeframeSeries {
  pair: TradingPair;
  timeframe: Timeframe;
  candles: Candle[];
  quality: DataQualityReport;
  source: 'public_feed' | 'local_cache' | 'none';
}

export interface AgentEnvelope<TData> {
  agentId: AgentId;
  contractVersion: typeof CONTRACT_VERSION;
  executedAt: string;
  ok: boolean;
  blockingIssues: string[];
  warnings: string[];
  data: TData | null;
  error: string | null;
}

// ---- Agente 1: Mercado ----
export interface MarketAgentOutput {
  pair: TradingPair;
  reliableForAnalysis: boolean;
  qualityByTimeframe: Record<Timeframe, DataQualityReport>;
  staleTimeframes: Timeframe[];
  incompleteTimeframes: Timeframe[];
}

// ---- Agente 2: Análisis técnico ----
export interface IndicatorSnapshot {
  rsi14: number | null;
  ema20: number | null;
  ema50: number | null;
  sma20: number | null;
  sma200: number | null;
  macd: { line: number; signal: number; histogram: number } | null;
  adx14: number | null;
  atr14: number | null;
  bollinger: { upper: number; middle: number; lower: number } | null;
  vwap: number | null;
  volumeRatio: number | null;
}

export interface TechnicalAgentOutput {
  pair: TradingPair;
  timeframe: Timeframe;
  indicators: IndicatorSnapshot;
  bias: StructureBias;
  supports: number[];
  resistances: number[];
  volatilityPct: number | null;
  patterns: string[];
  divergences: string[];
  summary: string;
}

// ---- Agente 3: Multitemporal ----
export interface TimeframeSummaryItem {
  timeframe: Timeframe;
  bias: StructureBias;
  confirmation: ConfirmationState;
  structureChangeDetected: boolean;
}

export interface MultiTimeframeAgentOutput {
  pair: TradingPair;
  dominantContext: StructureBias;
  alignment: ConfirmationState;
  byTimeframe: Record<Timeframe, TimeframeSummaryItem>;
  contradictions: string[];
}

// ---- Agente 4: Oportunidades y estrategias ----
export interface OpportunityCandidate {
  strategyId: string;
  strategyVersion: string;
  side: 'buy' | 'sell';
  score: number; // 0..100
  accepted: boolean;
  reason: string;
}

export interface OpportunityAgentOutput {
  pair: TradingPair;
  status: ConfirmationState;
  candidates: OpportunityCandidate[];
  selectedCandidate: OpportunityCandidate | null;
  weakSignalsDetected: string[];
}

// ---- Agente 5: Riesgo y costes ----
export interface RiskCostAgentOutput {
  pair: TradingPair;
  costsKnown: boolean;
  estimatedCommissionPct: number | null;
  estimatedSlippagePct: number | null;
  estimatedTotalCostPct: number | null;
  exposurePctAfterTrade: number | null;
  estimatedNetReturnPct: number | null;
  withinLimits: boolean;
  blockedReasons: string[];
}

// ---- Agente 6: Supervisor y coordinador ----
export interface SupervisorDecisionOutput {
  state: 'ANALYZED' | 'BLOCKED';
  pair: TradingPair;
  context: StructureBias;
  opportunity: ConfirmationState;
  confirmation: ConfirmationState;
  decision: CoordinatorDecision;
  strategyStatus: 'ENABLED' | 'DISABLED';
  execution: ExecutionAuthorization;
  explanation: string[];
  blockingIssues: string[];
  upstreamAgentOk: Record<Exclude<AgentId, 'supervisor'>, boolean>;
}

// ---- Estrategias y Holdout ----
export interface StrategyDefinition {
  id: string;
  version: string;
  name: string;
  pairs: TradingPair[];
  timeframes: Timeframe[];
  indicators: string[];
  entryRules: string;
  exitRules: string;
  estimatedCostPct: number;
  status: StrategyStatus;
  holdoutLocked: boolean;
}

export interface StrategyEvaluationEvidence {
  id: string;
  strategyId: string;
  strategyVersion: string;
  split: EvaluationSplit;
  netReturnPct: number;
  maxDrawdownPct: number;
  tradesCount: number;
  recordedAt: string;
}

// ---- Cartera PAPER (ciclo completo separado) ----
export interface PaperAccount {
  id: string;
  name: string;
  baseCurrency: 'USDT';
  initialBalance: number;
  virtualDeposits: number;
  availableCash: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaperTotals {
  totalBuys: number;
  totalSells: number;
  totalCosts: number;
}

export interface PaperIntent {
  id: string;
  accountId: string;
  pair: TradingPair;
  side: 'buy' | 'sell';
  requestedNotional: number;
  stage: 'intent';
  createdAt: string;
  reason: string;
}

export interface PaperOrder {
  id: string;
  intentId: string;
  accountId: string;
  pair: TradingPair;
  side: 'buy' | 'sell';
  quantity: number;
  limitOrRefPrice: number;
  status: 'pending' | 'filled' | 'cancelled' | 'rejected';
  stage: 'pending_order';
  createdAt: string;
}

export interface PaperFill {
  id: string;
  orderId: string;
  pair: TradingPair;
  side: 'buy' | 'sell';
  quantity: number;
  fillPrice: number;
  fee: number;
  slippageCost: number;
  stage: 'fill';
  executedAt: string;
}

export interface PaperPosition {
  id: string;
  accountId: string;
  pair: TradingPair;
  quantity: number;
  avgEntryPrice: number;
  realizedPnL: number;
  stage: 'position' | 'closed';
  openedAt: string;
  closedAt: string | null;
}

/**
 * Puerto de almacenamiento local (patrón hexagonal).
 * Permite ejecutar la misma lógica sin servidor remoto en Android (SQLite),
 * navegador (IndexedDB) o pruebas locales (memoria).
 */
export interface LocalPersistencePort {
  readonly mode: 'local_sqlite' | 'browser_indexeddb' | 'in_memory';
  readonly requiresRemoteServer: false;
  isHealthy(): Promise<boolean>;
  read<T>(namespace: string, key: string): Promise<T | null>;
  write<T>(namespace: string, key: string, value: T): Promise<void>;
}

/**
 * Identificador descriptivo de un agente para registro, interfaz y auditoría.
 */
export interface AgentDescriptor {
  id: AgentId;
  order: number;
  name: string;
  domain: string;
  responsibility: string;
  dependsOn: AgentId[];
  contractVersion: typeof CONTRACT_VERSION;
  canExecuteRealOrders: false;
  requiresRemoteServer: false;
}

export interface TimeframeSpec {
  id: Timeframe;
  durationMs: number;
  maxStaleMs: number;
  role: string;
}
