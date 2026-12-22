import type { EngineMarketSnapshot, TradingPair } from '../domain';

export async function fetchMarketSnapshot(pair: TradingPair): Promise<{
  snapshot: EngineMarketSnapshot | null;
  error: string | null;
}> {
  const res = await fetch(`/api/market/snapshot?pair=${encodeURIComponent(pair)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  const payload = (await res.json().catch(() => null)) as
    | (EngineMarketSnapshot & { error?: string | null })
    | { error?: string }
    | null;

  if (!payload) {
    return {
      snapshot: null,
      error: 'Respuesta vacía del motor de mercado.',
    };
  }

  // Even on 503 the server may return a full honest EngineMarketSnapshot with available=false
  if ('seriesByTimeframe' in payload) {
    return {
      snapshot: payload,
      error: payload.available ? null : payload.error || 'Fuente pública no disponible.',
    };
  }

  return {
    snapshot: null,
    error: payload.error || `Error HTTP ${res.status} consultando mercado público.`,
  };
}

export function formatPrice(value: number | null, pair: TradingPair): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const decimals = pair === 'SOL/USDT' ? 2 : value >= 1000 ? 2 : 2;
  return new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatVolume(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const fmt = (n: number) =>
    new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  if (value >= 1_000_000) return `${fmt(value / 1_000_000)}M`;
  if (value >= 1_000) return `${fmt(value / 1_000)}K`;
  return fmt(value);
}

export function formatAge(ageMs: number | null): string {
  if (ageMs === null || !Number.isFinite(ageMs)) return 'Sin dato';
  const sec = Math.floor(ageMs / 1000);
  if (sec < 60) return `${sec} s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr} h ${remMin} m`;
}

export function formatShortTime(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
