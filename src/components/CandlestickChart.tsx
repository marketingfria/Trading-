import { useMemo, useState } from 'react';
import { calcEMASeries, type Candle, type TradingPair } from '../domain';
import { formatPrice, formatShortTime, formatVolume } from '../lib/marketClient';

interface CandlestickChartProps {
  candles: Candle[];
  pair: TradingPair;
  supports: number[];
  resistances: number[];
  showEmas: boolean;
}

const VIEW_W = 880;
const VIEW_H = 300;
const PAD = { top: 18, right: 74, bottom: 28, left: 10 };

export function CandlestickChart({
  candles,
  pair,
  supports,
  resistances,
  showEmas,
}: CandlestickChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visible = useMemo(() => candles.slice(-72), [candles]);

  const ema20Full = useMemo(() => calcEMASeries(candles.map((c) => c.close), 20), [candles]);
  const ema50Full = useMemo(() => calcEMASeries(candles.map((c) => c.close), 50), [candles]);
  const offset = candles.length - visible.length;

  const ema20 = useMemo(() => ema20Full.slice(offset), [ema20Full, offset]);
  const ema50 = useMemo(() => ema50Full.slice(offset), [ema50Full, offset]);

  const chartBounds = useMemo(() => {
    if (visible.length === 0) return { min: 0, max: 1 };
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const c of visible) {
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
    }
    if (showEmas) {
      for (const v of [...ema20, ...ema50]) {
        if (Number.isFinite(v)) {
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
    const pad = (max - min) * 0.08 || max * 0.01 || 1;
    return { min: min - pad, max: max + pad };
  }, [visible, showEmas, ema20, ema50]);

  if (visible.length === 0) {
    return (
      <div className="h-[260px] flex items-center justify-center text-xs text-slate-400">
        Sin velas cerradas disponibles para graficar.
      </div>
    );
  }

  const plotW = VIEW_W - PAD.left - PAD.right;
  const plotH = VIEW_H - PAD.top - PAD.bottom;
  const step = plotW / visible.length;
  const bodyW = Math.max(2, Math.min(9, step * 0.62));
  const yOf = (price: number) =>
    PAD.top + ((chartBounds.max - price) / (chartBounds.max - chartBounds.min)) * plotH;
  const xOf = (idx: number) => PAD.left + idx * step + step / 2;

  const buildLinePath = (series: number[]) => {
    let d = '';
    let penDown = false;
    for (let i = 0; i < series.length; i += 1) {
      const v = series[i];
      if (!Number.isFinite(v)) {
        penDown = false;
        continue;
      }
      const x = xOf(i);
      const y = yOf(v);
      d += `${penDown ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `;
      penDown = true;
    }
    return d.trim();
  };

  const gridLevels = 4;
  const yTicks = Array.from({ length: gridLevels + 1 }, (_, i) => {
    const ratio = i / gridLevels;
    return chartBounds.max - ratio * (chartBounds.max - chartBounds.min);
  });

  const activeCandle = hoverIdx !== null && visible[hoverIdx] ? visible[hoverIdx] : visible[visible.length - 1];
  const xLabels = [0, Math.floor(visible.length / 2), visible.length - 1];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono text-slate-500 tabular-nums px-1">
        <span>
          {formatShortTime(activeCandle.closeTimeMs)}{' '}
          <span className="text-slate-400">· vela cerrada</span>
        </span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span>
            A <span className="text-[#0F172A]">{formatPrice(activeCandle.open, pair)}</span>
          </span>
          <span>
            Máx <span className="text-[#0F172A]">{formatPrice(activeCandle.high, pair)}</span>
          </span>
          <span>
            Mín <span className="text-[#0F172A]">{formatPrice(activeCandle.low, pair)}</span>
          </span>
          <span>
            C{' '}
            <span
              className={
                activeCandle.close >= activeCandle.open ? 'text-[#059669] font-semibold' : 'text-[#DC2626] font-semibold'
              }
            >
              {formatPrice(activeCandle.close, pair)}
            </span>
          </span>
          <span>
            Vol <span className="text-[#0F172A]">{formatVolume(activeCandle.volume)}</span>
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={`Gráfico de velas cerradas de ${pair}`}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Horizontal grid lines */}
        {yTicks.map((val) => {
          const y = yOf(val);
          return (
            <g key={val}>
              <line
                x1={PAD.left}
                x2={VIEW_W - PAD.right}
                y1={y}
                y2={y}
                stroke="#E2E8F0"
                strokeWidth="1"
              />
              <text
                x={VIEW_W - PAD.right + 6}
                y={y + 4}
                fontSize="11"
                fill="#64748B"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatPrice(val, pair)}
              </text>
            </g>
          );
        })}

        {/* Support & Resistance dashed levels */}
        {supports.map((s) =>
          s >= chartBounds.min && s <= chartBounds.max ? (
            <line
              key={`sup-${s}`}
              x1={PAD.left}
              x2={VIEW_W - PAD.right}
              y1={yOf(s)}
              y2={yOf(s)}
              stroke="#059669"
              strokeWidth="1"
              strokeDasharray="4 4"
              opacity="0.55"
            />
          ) : null
        )}
        {resistances.map((r) =>
          r >= chartBounds.min && r <= chartBounds.max ? (
            <line
              key={`res-${r}`}
              x1={PAD.left}
              x2={VIEW_W - PAD.right}
              y1={yOf(r)}
              y2={yOf(r)}
              stroke="#DC2626"
              strokeWidth="1"
              strokeDasharray="4 4"
              opacity="0.55"
            />
          ) : null
        )}

        {/* Candles */}
        {visible.map((c, idx) => {
          const x = xOf(idx);
          const up = c.close >= c.open;
          const color = up ? '#059669' : '#DC2626';
          const bodyTop = yOf(Math.max(c.open, c.close));
          const bodyBottom = yOf(Math.min(c.open, c.close));
          const h = Math.max(1.2, bodyBottom - bodyTop);
          const isHovered = hoverIdx === idx;
          return (
            <g
              key={c.openTimeMs}
              onMouseEnter={() => setHoverIdx(idx)}
              style={{ cursor: 'crosshair' }}
            >
              {isHovered && (
                <line
                  x1={x}
                  x2={x}
                  y1={PAD.top}
                  y2={VIEW_H - PAD.bottom}
                  stroke="#94A3B8"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
              )}
              <rect
                x={x - step / 2}
                y={PAD.top}
                width={step}
                height={plotH}
                fill="transparent"
              />
              <line
                x1={x}
                x2={x}
                y1={yOf(c.high)}
                y2={yOf(c.low)}
                stroke={color}
                strokeWidth="1.2"
              />
              <rect
                x={x - bodyW / 2}
                y={bodyTop}
                width={bodyW}
                height={h}
                fill={color}
                rx="0.5"
              />
            </g>
          );
        })}

        {/* EMA overlays */}
        {showEmas && (
          <>
            <path
              d={buildLinePath(ema20)}
              fill="none"
              stroke="#1D4ED8"
              strokeWidth="1.4"
              opacity="0.9"
            />
            <path
              d={buildLinePath(ema50)}
              fill="none"
              stroke="#D97706"
              strokeWidth="1.4"
              opacity="0.85"
            />
          </>
        )}

        {/* X axis labels */}
        {xLabels.map((idx) => {
          const c = visible[idx];
          if (!c) return null;
          return (
            <text
              key={`xl-${idx}`}
              x={xOf(idx)}
              y={VIEW_H - 6}
              textAnchor={idx === 0 ? 'start' : idx === visible.length - 1 ? 'end' : 'middle'}
              fontSize="11"
              fill="#64748B"
              fontFamily="JetBrains Mono, monospace"
            >
              {new Date(c.closeTimeMs).toLocaleString('es-ES', {
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
