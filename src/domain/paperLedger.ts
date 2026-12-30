/**
 * Motor puro de contabilidad PAPER y ciclo de vida de órdenes — Fase 5.
 * Cero dependencias de Node.js, React, Express o red (100% portable Kotlin/Python).
 *
 * Ecuación obligatoria (Sección 2.4):
 * Saldo inicial + depósitos virtuales - compras + ventas - costes = efectivo disponible
 */

import {
  type PaperAccount,
  type PaperTotals,
  type TradingPair,
} from './contracts';
import { validatePaperAccountingInvariant } from './validators';

export const PAPER_DEFAULT_COMMISSION_PCT = 0.00075; // 0.075% (Binance Spot con BNB -25%)
export const PAPER_STANDARD_COMMISSION_PCT = 0.001; // 0.10% (Binance Spot estándar)
export const PAPER_DEFAULT_SLIPPAGE_PCT = 0.0005; // 0.05%

export interface FillCalculation {
  side: 'buy' | 'sell';
  quantity: number;
  refPrice: number;
  fillPrice: number;
  grossNotional: number;
  fee: number;
  slippageCost: number;
  totalCost: number;
  cashDelta: number;
}

export function computeExpectedPaperCash(account: Pick<PaperAccount, 'initialBalance' | 'virtualDeposits'>, totals: PaperTotals): number {
  return (
    account.initialBalance +
    account.virtualDeposits -
    totals.totalBuys +
    totals.totalSells -
    totals.totalCosts
  );
}

/**
 * Calcula precio efectivo de fill, comisión y deslizamiento explícito.
 * - Compra: paga precio ligeramente mayor por deslizamiento + comisión.
 * - Venta: recibe precio ligeramente menor por deslizamiento - comisión.
 */
export function calculateSimulatedFill(
  side: 'buy' | 'sell',
  quantity: number,
  refPrice: number,
  commissionPct = PAPER_DEFAULT_COMMISSION_PCT,
  slippagePct = PAPER_DEFAULT_SLIPPAGE_PCT
): FillCalculation {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('La cantidad simulada debe ser mayor que cero.');
  }
  if (!Number.isFinite(refPrice) || refPrice <= 0) {
    throw new Error('El precio de referencia debe ser mayor que cero.');
  }
  if (!Number.isFinite(commissionPct) || commissionPct < 0 || !Number.isFinite(slippagePct) || slippagePct < 0) {
    throw new Error('Las tasas de comisión y deslizamiento no pueden ser negativas.');
  }

  const grossNotional = quantity * refPrice;
  const slippagePerUnit = refPrice * slippagePct;
  const fillPrice = side === 'buy' ? refPrice + slippagePerUnit : refPrice - slippagePerUnit;
  const slippageCost = grossNotional * slippagePct;
  const fee = grossNotional * commissionPct;
  const totalCost = fee + slippageCost;

  // Cash delta uses grossNotional (recorded as buy/sell) minus explicit totalCost (fee + slippage)
  const cashDelta = side === 'buy' ? -(grossNotional + totalCost) : grossNotional - totalCost;

  return {
    side,
    quantity,
    refPrice,
    fillPrice,
    grossNotional,
    fee,
    slippageCost,
    totalCost,
    cashDelta,
  };
}

export interface PositionUpdateResult {
  newQuantity: number;
  newAvgEntryPrice: number;
  realizedPnLDelta: number;
  closed: boolean;
}

export function applyFillToPosition(
  currentQty: number,
  currentAvgEntry: number,
  side: 'buy' | 'sell',
  fillQty: number,
  refPrice: number
): PositionUpdateResult {
  if (side === 'buy') {
    const newQty = currentQty + fillQty;
    const totalBasis = currentQty * currentAvgEntry + fillQty * refPrice;
    const newAvg = newQty > 0 ? totalBasis / newQty : 0;
    return {
      newQuantity: newQty,
      newAvgEntryPrice: newAvg,
      realizedPnLDelta: 0,
      closed: false,
    };
  }

  if (fillQty > currentQty + 1e-8) {
    throw new Error('Inventario insuficiente para simular esta venta en cartera PAPER.');
  }

  const clampedQty = Math.min(currentQty, fillQty);
  const realizedPnLDelta = (refPrice - currentAvgEntry) * clampedQty;
  const remaining = Math.max(0, currentQty - clampedQty);
  const isClosed = remaining <= 1e-8;

  return {
    newQuantity: isClosed ? 0 : remaining,
    newAvgEntryPrice: isClosed ? 0 : currentAvgEntry,
    realizedPnLDelta,
    closed: isClosed,
  };
}

export function verifyPaperSnapshot(account: PaperAccount, totals: PaperTotals) {
  const check = validatePaperAccountingInvariant(account, totals, 1e-4);
  return {
    balanced: check.valid,
    expectedCash: computeExpectedPaperCash(account, totals),
    actualCash: account.availableCash,
    discrepancy: Math.abs(computeExpectedPaperCash(account, totals) - account.availableCash),
    errors: check.errors,
  };
}

export function calculatePortfolioValuation(
  availableCash: number,
  openPositions: { pair: TradingPair; quantity: number; avgEntryPrice: number }[],
  markPrices: Partial<Record<TradingPair, number>>
): {
  assetsValue: number;
  unrealizedPnL: number;
  totalEquity: number;
  missingPrices: TradingPair[];
} {
  let assetsValue = 0;
  let unrealizedPnL = 0;
  const missingPrices: TradingPair[] = [];

  for (const pos of openPositions) {
    if (pos.quantity <= 0) continue;
    const mark = markPrices[pos.pair];
    if (typeof mark === 'number' && Number.isFinite(mark) && mark > 0) {
      assetsValue += pos.quantity * mark;
      unrealizedPnL += (mark - pos.avgEntryPrice) * pos.quantity;
    } else {
      // Honest fallback: value at cost basis and flag missing current mark price
      assetsValue += pos.quantity * pos.avgEntryPrice;
      missingPrices.push(pos.pair);
    }
  }

  return {
    assetsValue,
    unrealizedPnL,
    totalEquity: availableCash + assetsValue,
    missingPrices,
  };
}
