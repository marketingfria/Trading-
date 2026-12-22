import {
  CONTRACT_VERSION,
  type AgentDescriptor,
  type Timeframe,
  type TimeframeSpec,
} from './contracts';

export const SUPPORTED_PAIRS = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'] as const;

export const TIMEFRAME_ORDER: Timeframe[] = ['4h', '1h', '15m', '5m', '1m'];

export const TIMEFRAME_SPECS: Record<Timeframe, TimeframeSpec> = {
  '4h': {
    id: '4h',
    durationMs: 4 * 60 * 60 * 1000,
    maxStaleMs: 8 * 60 * 60 * 1000,
    role: 'Contexto y tendencia dominante',
  },
  '1h': {
    id: '1h',
    durationMs: 60 * 60 * 1000,
    maxStaleMs: 2 * 60 * 60 * 1000,
    role: 'Estructura de mercado y confirmación',
  },
  '15m': {
    id: '15m',
    durationMs: 15 * 60 * 1000,
    maxStaleMs: 30 * 60 * 1000,
    role: 'Identificación de oportunidades',
  },
  '5m': {
    id: '5m',
    durationMs: 5 * 60 * 1000,
    maxStaleMs: 12 * 60 * 1000,
    role: 'Confirmación de entrada',
  },
  '1m': {
    id: '1m',
    durationMs: 60 * 1000,
    maxStaleMs: 3 * 60 * 1000,
    role: 'Ajuste fino del momento de entrada',
  },
};

export const AGENT_REGISTRY: AgentDescriptor[] = [
  {
    id: 'mercado',
    order: 1,
    name: 'Agente 1 — Mercado',
    domain: 'domain/market',
    responsibility: 'Recibe datos públicos, verifica integridad, detecta huecos/anomalías y valida frescura.',
    dependsOn: [],
    contractVersion: CONTRACT_VERSION,
    canExecuteRealOrders: false,
    requiresRemoteServer: false,
  },
  {
    id: 'tecnico',
    order: 2,
    name: 'Agente 2 — Análisis técnico',
    domain: 'domain/technical',
    responsibility: 'RSI, EMA/SMA, MACD, ADX, ATR, Bollinger, VWAP, volumen, soportes, resistencias y divergencias.',
    dependsOn: ['mercado'],
    contractVersion: CONTRACT_VERSION,
    canExecuteRealOrders: false,
    requiresRemoteServer: false,
  },
  {
    id: 'multitemporal',
    order: 3,
    name: 'Agente 3 — Multitemporal',
    domain: 'domain/multitimeframe',
    responsibility: 'Compara las 5 temporalidades (4h, 1h, 15m, 5m, 1m), alineación y cambios de estructura.',
    dependsOn: ['mercado', 'tecnico'],
    contractVersion: CONTRACT_VERSION,
    canExecuteRealOrders: false,
    requiresRemoteServer: false,
  },
  {
    id: 'oportunidades',
    order: 4,
    name: 'Agente 4 — Oportunidades y estrategias',
    domain: 'domain/opportunities',
    responsibility: 'Evalúa condiciones de entrada, compara estrategias registradas y registra señales débiles.',
    dependsOn: ['tecnico', 'multitemporal'],
    contractVersion: CONTRACT_VERSION,
    canExecuteRealOrders: false,
    requiresRemoteServer: false,
  },
  {
    id: 'riesgo',
    order: 5,
    name: 'Agente 5 — Riesgo y costes',
    domain: 'domain/risk',
    responsibility: 'Calcula comisiones, deslizamiento, exposición, límites y bloquea reglas incumplidas.',
    dependsOn: ['mercado', 'oportunidades'],
    contractVersion: CONTRACT_VERSION,
    canExecuteRealOrders: false,
    requiresRemoteServer: false,
  },
  {
    id: 'supervisor',
    order: 6,
    name: 'Agente 6 — Supervisor y coordinador',
    domain: 'domain/supervisor',
    responsibility: 'Recibe los 5 reportes, detecta contradicciones y emite WAIT, APPROVED o REJECTED explicado.',
    dependsOn: ['mercado', 'tecnico', 'multitemporal', 'oportunidades', 'riesgo'],
    contractVersion: CONTRACT_VERSION,
    canExecuteRealOrders: false,
    requiresRemoteServer: false,
  },
];

export const DOMAIN_MODULES = [
  { name: 'protection', layer: 'infraestructura', target: 'SQLite ×3, migraciones, integridad, cifrado y restauración', status: 'activa' as const },
  { name: 'contracts', layer: 'dominio puro', target: 'Esquemas v1.0.0 portables Kotlin/Python/TS', status: 'activa' as const },
  { name: 'market', layer: 'dominio puro', target: 'Ingesta pública, frescura y velas cerradas', status: 'activa' as const },
  { name: 'technical', layer: 'dominio puro', target: 'Indicadores y estructura de mercado', status: 'activa' as const },
  { name: 'agents', layer: 'dominio puro', target: '6 agentes independientes y supervisor', status: 'activa' as const },
  { name: 'paper', layer: 'dominio puro', target: 'Intención → Orden → Fill → Posición → Cierre', status: 'activa' as const },
  { name: 'evidence', layer: 'dominio puro', target: 'Backtesting, out-of-sample y bloqueo Holdout', status: 'activa' as const },
  { name: 'automation', layer: 'plataforma', target: 'WorkManager Android / caché offline PWA', status: 'activa' as const },
] as const;
