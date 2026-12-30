import type { EvaluationSplit, StrategyDefinition, StrategyStatus, TradingPair } from '../domain';

export interface PaperStateDto {
  account: {
    id: string;
    name: string;
    baseCurrency: 'USDT';
    initialBalance: number;
    virtualDeposits: number;
    availableCash: number;
    createdAt: string;
    updatedAt: string;
  } | null;
  totals: { totalBuys: number; totalSells: number; totalCosts: number };
  invariant: {
    balanced: boolean;
    expectedCash: number;
    actualCash: number;
    discrepancy: number;
    errors: string[];
  } | null;
  intents: {
    id: string;
    pair: TradingPair;
    side: 'buy' | 'sell';
    requestedNotional: number;
    reason: string;
    status: 'open' | 'promoted' | 'cancelled';
    createdAt: string;
  }[];
  orders: {
    id: string;
    intentId: string;
    pair: TradingPair;
    side: 'buy' | 'sell';
    quantity: number;
    refPrice: number;
    status: 'pending' | 'filled' | 'cancelled' | 'rejected';
    createdAt: string;
    updatedAt: string;
  }[];
  fills: {
    id: string;
    orderId: string;
    pair: TradingPair;
    side: 'buy' | 'sell';
    quantity: number;
    refPrice: number;
    fillPrice: number;
    grossNotional: number;
    fee: number;
    slippageCost: number;
    executedAt: string;
  }[];
  positions: {
    id: string;
    pair: TradingPair;
    quantity: number;
    avgEntryPrice: number;
    realizedPnL: number;
    status: 'open' | 'closed';
    openedAt: string;
    closedAt: string | null;
  }[];
  ledger: {
    id: string;
    entryType: 'deposit' | 'buy' | 'sell' | 'fee' | 'adjustment';
    symbol: string | null;
    amount: number;
    referenceId: string | null;
    createdAt: string;
  }[];
}

export interface StrategyEvidenceDto {
  id: string;
  strategyId: string;
  strategyVersion: string;
  split: EvaluationSplit;
  metrics: {
    barsCount: number;
    tradesCount: number;
    winRatePct: number;
    grossReturnPct?: number;
    netReturnPct: number;
    maxDrawdownPct: number;
    totalCostPct: number;
    feeTrapTrades?: number;
    flippedByFees?: boolean;
    passed: boolean;
    note: string;
    pair: TradingPair;
    timeframe: string;
  };
  recordedAt: string;
}

export interface StrategiesStateDto {
  items: {
    strategy: StrategyDefinition;
    evidences: StrategyEvidenceDto[];
    approvalGate: { allowed: boolean; reason: string };
  }[];
  holdoutAudit: {
    id: string;
    strategyId: string;
    strategyVersion: string;
    split: EvaluationSplit;
    action: string;
    blocked: boolean;
    detail: string;
    createdAt: string;
  }[];
}

async function jsonReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(body?.error || `Error HTTP ${res.status}`);
  }
  return body;
}

export const paperClient = {
  getState: () => jsonReq<PaperStateDto>('/api/paper/state'),
  createAccount: (name: string, initialBalance: number) =>
    jsonReq<PaperStateDto>('/api/paper/accounts', {
      method: 'POST',
      body: JSON.stringify({ name, initialBalance }),
    }),
  deposit: (amount: number) =>
    jsonReq<PaperStateDto>('/api/paper/deposit', {
      method: 'POST',
      body: JSON.stringify({ amount }),
    }),
  createIntent: (pair: TradingPair, side: 'buy' | 'sell', requestedNotional: number, reason: string) =>
    jsonReq<{ state: PaperStateDto; intentId: string }>('/api/paper/intents', {
      method: 'POST',
      body: JSON.stringify({ pair, side, requestedNotional, reason }),
    }),
  promoteToOrder: (intentId: string, pair: TradingPair, refPrice?: number) =>
    jsonReq<{ state: PaperStateDto; orderId: string }>(`/api/paper/intents/${encodeURIComponent(intentId)}/order`, {
      method: 'POST',
      body: JSON.stringify({ pair, refPrice }),
    }),
  cancelOrder: (orderId: string) =>
    jsonReq<PaperStateDto>(`/api/paper/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
    }),
  fillOrder: (orderId: string, pair: TradingPair, refPrice?: number) =>
    jsonReq<PaperStateDto>(`/api/paper/orders/${encodeURIComponent(orderId)}/fill`, {
      method: 'POST',
      body: JSON.stringify({ pair, refPrice }),
    }),
};

export const strategiesClient = {
  list: () => jsonReq<StrategiesStateDto>('/api/strategies'),
  evaluate: (strategyId: string, pair: TradingPair, timeframe: string) =>
    jsonReq<{ report: { verdictReason: string; eligibleForApproval: boolean }; state: StrategiesStateDto }>(
      `/api/strategies/${encodeURIComponent(strategyId)}/evaluate`,
      {
        method: 'POST',
        body: JSON.stringify({ pair, timeframe }),
      }
    ),
  attemptHoldoutMutation: async (strategyId: string, readingSplit: EvaluationSplit) => {
    const res = await fetch(`/api/strategies/${encodeURIComponent(strategyId)}/mutate-params`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ readingSplit, note: 'Prueba de bloqueo Holdout desde interfaz.' }),
    });
    const body = (await res.json()) as {
      allowed: boolean;
      errors: string[];
      state: StrategiesStateDto;
    };
    return body;
  },
  updateStatus: (strategyId: string, status: StrategyStatus) =>
    jsonReq<StrategiesStateDto>(`/api/strategies/${encodeURIComponent(strategyId)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
};

export function formatUSDT(value: number): string {
  return `${new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)} USDT`;
}
