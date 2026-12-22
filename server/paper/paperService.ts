import crypto from 'node:crypto';
import {
  applyFillToPosition,
  calculateSimulatedFill,
  verifyPaperSnapshot,
  type PaperAccount,
  type PaperTotals,
  type TradingPair,
} from '../../src/domain';
import { type DbManager } from '../protection/dbManager';

export interface PaperIntentRow {
  id: string;
  accountId: string;
  pair: TradingPair;
  side: 'buy' | 'sell';
  requestedNotional: number;
  reason: string;
  status: 'open' | 'promoted' | 'cancelled';
  createdAt: string;
}

export interface PaperOrderRow {
  id: string;
  intentId: string;
  accountId: string;
  pair: TradingPair;
  side: 'buy' | 'sell';
  quantity: number;
  refPrice: number;
  status: 'pending' | 'filled' | 'cancelled' | 'rejected';
  createdAt: string;
  updatedAt: string;
}

export interface PaperFillRow {
  id: string;
  orderId: string;
  accountId: string;
  pair: TradingPair;
  side: 'buy' | 'sell';
  quantity: number;
  refPrice: number;
  fillPrice: number;
  grossNotional: number;
  fee: number;
  slippageCost: number;
  executedAt: string;
}

export interface PaperPositionRow {
  id: string;
  accountId: string;
  pair: TradingPair;
  quantity: number;
  avgEntryPrice: number;
  realizedPnL: number;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt: string | null;
}

export interface PaperLedgerRow {
  id: string;
  accountId: string;
  entryType: 'deposit' | 'buy' | 'sell' | 'fee' | 'adjustment';
  symbol: string | null;
  amount: number;
  referenceId: string | null;
  createdAt: string;
}

export interface PaperStateSnapshot {
  account: PaperAccount | null;
  totals: PaperTotals;
  invariant: {
    balanced: boolean;
    expectedCash: number;
    actualCash: number;
    discrepancy: number;
    errors: string[];
  } | null;
  intents: PaperIntentRow[];
  orders: PaperOrderRow[];
  fills: PaperFillRow[];
  positions: PaperPositionRow[];
  ledger: PaperLedgerRow[];
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

export class PaperService {
  constructor(private readonly dbManager: DbManager) {}

  private getPrimaryAccount(): PaperAccount | null {
    const db = this.dbManager.getHandle('paper');
    const row = db
      .prepare(
        `SELECT id, name, base_currency as baseCurrency,
                initial_balance as initialBalance,
                virtual_deposits as virtualDeposits,
                available_cash as availableCash,
                created_at as createdAt, updated_at as updatedAt
         FROM paper_accounts
         ORDER BY created_at ASC
         LIMIT 1`
      )
      .get() as PaperAccount | undefined;
    return row ?? null;
  }

  private getTotals(accountId: string): PaperTotals {
    const db = this.dbManager.getHandle('paper');
    const buyRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) as s FROM paper_ledger WHERE account_id = ? AND entry_type = 'buy'")
      .get(accountId) as { s: number };
    const sellRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) as s FROM paper_ledger WHERE account_id = ? AND entry_type = 'sell'")
      .get(accountId) as { s: number };
    const feeRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) as s FROM paper_ledger WHERE account_id = ? AND entry_type = 'fee'")
      .get(accountId) as { s: number };

    return {
      totalBuys: Number(buyRow?.s ?? 0),
      totalSells: Number(sellRow?.s ?? 0),
      totalCosts: Number(feeRow?.s ?? 0),
    };
  }

  public getState(): PaperStateSnapshot {
    const account = this.getPrimaryAccount();
    if (!account) {
      return {
        account: null,
        totals: { totalBuys: 0, totalSells: 0, totalCosts: 0 },
        invariant: null,
        intents: [],
        orders: [],
        fills: [],
        positions: [],
        ledger: [],
      };
    }

    const db = this.dbManager.getHandle('paper');
    const totals = this.getTotals(account.id);
    const invariant = verifyPaperSnapshot(account, totals);

    const intents = db
      .prepare(
        `SELECT id, account_id as accountId, pair, side, requested_notional as requestedNotional,
                reason, status, created_at as createdAt
         FROM paper_intents WHERE account_id = ? ORDER BY created_at DESC LIMIT 40`
      )
      .all(account.id) as unknown as PaperIntentRow[];

    const orders = db
      .prepare(
        `SELECT id, intent_id as intentId, account_id as accountId, pair, side, quantity,
                ref_price as refPrice, status, created_at as createdAt, updated_at as updatedAt
         FROM paper_orders WHERE account_id = ? ORDER BY created_at DESC LIMIT 40`
      )
      .all(account.id) as unknown as PaperOrderRow[];

    const fills = db
      .prepare(
        `SELECT id, order_id as orderId, account_id as accountId, pair, side, quantity,
                ref_price as refPrice, fill_price as fillPrice, gross_notional as grossNotional,
                fee, slippage_cost as slippageCost, executed_at as executedAt
         FROM paper_fills WHERE account_id = ? ORDER BY executed_at DESC LIMIT 40`
      )
      .all(account.id) as unknown as PaperFillRow[];

    const positions = db
      .prepare(
        `SELECT id, account_id as accountId, pair, quantity, avg_entry_price as avgEntryPrice,
                realized_pnl as realizedPnL, status, opened_at as openedAt, closed_at as closedAt
         FROM paper_positions WHERE account_id = ? ORDER BY opened_at DESC LIMIT 40`
      )
      .all(account.id) as unknown as PaperPositionRow[];

    const ledger = db
      .prepare(
        `SELECT id, account_id as accountId, entry_type as entryType, symbol, amount,
                reference_id as referenceId, created_at as createdAt
         FROM paper_ledger WHERE account_id = ? ORDER BY created_at DESC LIMIT 60`
      )
      .all(account.id) as unknown as PaperLedgerRow[];

    return { account, totals, invariant, intents, orders, fills, positions, ledger };
  }

  public createAccount(name: string, initialBalance: number): PaperStateSnapshot {
    this.dbManager.assertWritable();
    const cleanName = name.trim().slice(0, 60) || 'Cartera PAPER Principal';
    if (!Number.isFinite(initialBalance) || initialBalance < 10 || initialBalance > 10_000_000) {
      throw new Error('El saldo inicial virtual debe estar entre 10 y 10.000.000 USDT.');
    }
    if (this.getPrimaryAccount()) {
      throw new Error('Ya existe una cartera PAPER activa. Usa depósitos virtuales para añadir saldo.');
    }

    const db = this.dbManager.getHandle('paper');
    const now = new Date().toISOString();
    const id = makeId('acct');

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO paper_accounts
         (id, name, base_currency, initial_balance, virtual_deposits, available_cash, created_at, updated_at)
         VALUES (?, ?, 'USDT', ?, 0, ?, ?, ?)`
      ).run(id, cleanName, initialBalance, initialBalance, now, now);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    this.dbManager.recordAudit(
      'sistema',
      'info',
      'Cartera virtual PAPER creada',
      `${cleanName} · saldo inicial ${initialBalance.toFixed(2)} USDT (dinero virtual).`
    );
    return this.getState();
  }

  public addVirtualDeposit(amount: number): PaperStateSnapshot {
    this.dbManager.assertWritable();
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
      throw new Error('El depósito virtual debe ser mayor que 0 y hasta 1.000.000 USDT.');
    }
    const account = this.getPrimaryAccount();
    if (!account) {
      throw new Error('Primero crea la cartera inicial PAPER.');
    }

    const db = this.dbManager.getHandle('paper');
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `UPDATE paper_accounts
         SET virtual_deposits = virtual_deposits + ?,
             available_cash = available_cash + ?,
             updated_at = ?
         WHERE id = ?`
      ).run(amount, amount, now, account.id);

      db.prepare(
        `INSERT INTO paper_ledger (id, account_id, entry_type, symbol, amount, reference_id, created_at)
         VALUES (?, ?, 'deposit', 'USDT', ?, ?, ?)`
      ).run(makeId('ldg'), account.id, amount, account.id, now);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    this.dbManager.recordAudit(
      'sistema',
      'info',
      'Depósito virtual registrado',
      `+${amount.toFixed(2)} USDT virtuales.`
    );
    return this.getState();
  }

  public createIntent(
    pair: TradingPair,
    side: 'buy' | 'sell',
    requestedNotional: number,
    reason: string
  ): { state: PaperStateSnapshot; intentId: string } {
    this.dbManager.assertWritable();
    const account = this.getPrimaryAccount();
    if (!account) throw new Error('Primero crea la cartera inicial PAPER.');
    if (!Number.isFinite(requestedNotional) || requestedNotional < 10) {
      throw new Error('El importe solicitado debe ser al menos 10 USDT virtuales.');
    }

    const db = this.dbManager.getHandle('paper');
    const id = makeId('int');
    const now = new Date().toISOString();
    const cleanReason = reason.trim().slice(0, 180) || 'Intención manual de simulación PAPER.';

    db.prepare(
      `INSERT INTO paper_intents (id, account_id, pair, side, requested_notional, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
    ).run(id, account.id, pair, side, requestedNotional, cleanReason, now);

    return { state: this.getState(), intentId: id };
  }

  public promoteIntentToOrder(
    intentId: string,
    refPrice: number
  ): { state: PaperStateSnapshot; orderId: string } {
    this.dbManager.assertWritable();
    if (!Number.isFinite(refPrice) || refPrice <= 0) {
      throw new Error('Se requiere un precio de referencia válido para crear la orden pendiente.');
    }

    const db = this.dbManager.getHandle('paper');
    const intent = db
      .prepare(
        `SELECT id, account_id as accountId, pair, side, requested_notional as requestedNotional, status
         FROM paper_intents WHERE id = ?`
      )
      .get(intentId) as
      | { id: string; accountId: string; pair: TradingPair; side: 'buy' | 'sell'; requestedNotional: number; status: string }
      | undefined;

    if (!intent) throw new Error('Intención no encontrada.');
    if (intent.status !== 'open') {
      throw new Error('Solo se pueden convertir intenciones en estado abierto.');
    }

    const quantity = intent.requestedNotional / refPrice;
    const orderId = makeId('ord');
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare("UPDATE paper_intents SET status = 'promoted' WHERE id = ?").run(intent.id);
      db.prepare(
        `INSERT INTO paper_orders
         (id, intent_id, account_id, pair, side, quantity, ref_price, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      ).run(orderId, intent.id, intent.accountId, intent.pair, intent.side, quantity, refPrice, now, now);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    return { state: this.getState(), orderId };
  }

  public cancelPendingOrder(orderId: string): PaperStateSnapshot {
    this.dbManager.assertWritable();
    const db = this.dbManager.getHandle('paper');
    const row = db
      .prepare('SELECT id, status FROM paper_orders WHERE id = ?')
      .get(orderId) as { id: string; status: string } | undefined;
    if (!row) throw new Error('Orden no encontrada.');
    if (row.status !== 'pending') {
      throw new Error('Solo se pueden cancelar órdenes pendientes (sin fill).');
    }

    db.prepare("UPDATE paper_orders SET status = 'cancelled', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      orderId
    );
    return this.getState();
  }

  public fillPendingOrder(orderId: string, executionRefPrice?: number): PaperStateSnapshot {
    this.dbManager.assertWritable();
    const db = this.dbManager.getHandle('paper');

    const order = db
      .prepare(
        `SELECT id, account_id as accountId, pair, side, quantity, ref_price as refPrice, status
         FROM paper_orders WHERE id = ?`
      )
      .get(orderId) as
      | { id: string; accountId: string; pair: TradingPair; side: 'buy' | 'sell'; quantity: number; refPrice: number; status: string }
      | undefined;

    if (!order) throw new Error('Orden no encontrada.');
    if (order.status !== 'pending') {
      throw new Error('Solo se pueden ejecutar fills sobre órdenes pendientes.');
    }

    const refPrice =
      typeof executionRefPrice === 'number' && Number.isFinite(executionRefPrice) && executionRefPrice > 0
        ? executionRefPrice
        : order.refPrice;

    const fill = calculateSimulatedFill(order.side, order.quantity, refPrice);
    const now = new Date().toISOString();
    const fillId = makeId('fill');

    db.exec('BEGIN IMMEDIATE;');
    try {
      const account = db
        .prepare(
          `SELECT id, name, base_currency as baseCurrency,
                  initial_balance as initialBalance,
                  virtual_deposits as virtualDeposits,
                  available_cash as availableCash,
                  created_at as createdAt, updated_at as updatedAt
           FROM paper_accounts WHERE id = ?`
        )
        .get(order.accountId) as unknown as PaperAccount;

      const nextCash = account.availableCash + fill.cashDelta;
      if (order.side === 'buy' && nextCash < -1e-6) {
        throw new Error(
          `Efectivo virtual insuficiente: disponible ${account.availableCash.toFixed(2)} USDT, requerido ${(fill.grossNotional + fill.totalCost).toFixed(2)} USDT (incluye costes).`
        );
      }

      const openPos = db
        .prepare(
          `SELECT id, quantity, avg_entry_price as avgEntryPrice, realized_pnl as realizedPnL
           FROM paper_positions WHERE account_id = ? AND pair = ? AND status = 'open' LIMIT 1`
        )
        .get(order.accountId, order.pair) as
        | { id: string; quantity: number; avgEntryPrice: number; realizedPnL: number }
        | undefined;

      const posUpdate = applyFillToPosition(
        openPos?.quantity ?? 0,
        openPos?.avgEntryPrice ?? 0,
        order.side,
        order.quantity,
        refPrice
      );

      // Update order -> filled
      db.prepare("UPDATE paper_orders SET status = 'filled', updated_at = ? WHERE id = ?").run(now, order.id);

      // Insert fill record
      db.prepare(
        `INSERT INTO paper_fills
         (id, order_id, account_id, pair, side, quantity, ref_price, fill_price, gross_notional, fee, slippage_cost, executed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        fillId,
        order.id,
        order.accountId,
        order.pair,
        order.side,
        fill.quantity,
        fill.refPrice,
        fill.fillPrice,
        fill.grossNotional,
        fill.fee,
        fill.slippageCost,
        now
      );

      // Update cash & ledger (gross buy/sell + explicit fee/slippage cost)
      db.prepare('UPDATE paper_accounts SET available_cash = ?, updated_at = ? WHERE id = ?').run(
        Math.max(0, nextCash),
        now,
        account.id
      );

      db.prepare(
        `INSERT INTO paper_ledger (id, account_id, entry_type, symbol, amount, reference_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(makeId('ldg'), account.id, order.side, order.pair, fill.grossNotional, fillId, now);

      db.prepare(
        `INSERT INTO paper_ledger (id, account_id, entry_type, symbol, amount, reference_id, created_at)
         VALUES (?, ?, 'fee', ?, ?, ?, ?)`
      ).run(makeId('ldg'), account.id, order.pair, fill.totalCost, fillId, now);

      // Update or create position
      if (openPos) {
        db.prepare(
          `UPDATE paper_positions
           SET quantity = ?, avg_entry_price = ?, realized_pnl = realized_pnl + ?,
               status = ?, closed_at = ?
           WHERE id = ?`
        ).run(
          posUpdate.newQuantity,
          posUpdate.newAvgEntryPrice,
          posUpdate.realizedPnLDelta,
          posUpdate.closed ? 'closed' : 'open',
          posUpdate.closed ? now : null,
          openPos.id
        );
      } else if (order.side === 'buy') {
        db.prepare(
          `INSERT INTO paper_positions
           (id, account_id, pair, quantity, avg_entry_price, realized_pnl, status, opened_at, closed_at)
           VALUES (?, ?, ?, ?, ?, 0, 'open', ?, NULL)`
        ).run(makeId('pos'), order.accountId, order.pair, posUpdate.newQuantity, posUpdate.newAvgEntryPrice, now);
      }

      // Verify mandatory accounting invariant before committing!
      const updatedAccount: PaperAccount = { ...account, availableCash: Math.max(0, nextCash) };
      const totals = this.getTotals(account.id);
      const check = verifyPaperSnapshot(updatedAccount, totals);
      if (!check.balanced) {
        throw new Error(`Operación revertida por invariante contable: ${check.errors[0]}`);
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    this.dbManager.recordAudit(
      'sistema',
      'info',
      `Fill PAPER ejecutado (${order.side.toUpperCase()} ${order.pair})`,
      `Qty ${fill.quantity.toFixed(6)} · Ref ${fill.refPrice.toFixed(2)} · Costes ${fill.totalCost.toFixed(2)} USDT.`
    );
    return this.getState();
  }
}
