import crypto from 'node:crypto';
import {
  DEFAULT_STRATEGIES,
  canApproveStrategyFromEvidence,
  evaluateStrategyWithHoldout,
  validateHoldoutMutation,
  type Candle,
  type EvaluationSplit,
  type StrategyDefinition,
  type StrategyStatus,
  type TradingPair,
} from '../../src/domain';
import { type DbManager } from '../protection/dbManager';

export interface StoredEvidenceRecord {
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

export interface HoldoutAuditRecord {
  id: string;
  strategyId: string;
  strategyVersion: string;
  split: EvaluationSplit;
  action: string;
  blocked: boolean;
  detail: string;
  createdAt: string;
}

export interface StrategyStateView {
  strategy: StrategyDefinition;
  evidences: StoredEvidenceRecord[];
  approvalGate: { allowed: boolean; reason: string };
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

export class EvidenceService {
  constructor(private readonly dbManager: DbManager) {}

  public ensureSeeded(): void {
    const db = this.dbManager.getHandle('evidence');
    const now = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT OR IGNORE INTO strategies
       (id, version, name, status, holdout_locked, config_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of DEFAULT_STRATEGIES) {
      stmt.run(s.id, s.version, s.name, s.status, s.holdoutLocked ? 1 : 0, JSON.stringify(s), now);
    }
  }

  public listStrategies(): {
    items: StrategyStateView[];
    holdoutAudit: HoldoutAuditRecord[];
  } {
    this.ensureSeeded();
    const db = this.dbManager.getHandle('evidence');

    const rows = db
      .prepare(
        `SELECT id, version, name, status, holdout_locked as holdoutLocked, config_json as configJson
         FROM strategies ORDER BY id ASC`
      )
      .all() as {
      id: string;
      version: string;
      name: string;
      status: StrategyStatus;
      holdoutLocked: number;
      configJson: string;
    }[];

    const items: StrategyStateView[] = rows.map((row) => {
      const parsed = JSON.parse(row.configJson) as StrategyDefinition;
      const strategy: StrategyDefinition = {
        ...parsed,
        id: row.id,
        version: row.version,
        name: row.name,
        status: row.status,
        holdoutLocked: row.holdoutLocked === 1,
      };

      const evRows = db
        .prepare(
          `SELECT id, strategy_id as strategyId, strategy_version as strategyVersion,
                  split, metrics_json as metricsJson, recorded_at as recordedAt
           FROM evaluation_evidence
           WHERE strategy_id = ? AND strategy_version = ?
           ORDER BY recorded_at DESC LIMIT 12`
        )
        .all(row.id, row.version) as {
        id: string;
        strategyId: string;
        strategyVersion: string;
        split: EvaluationSplit;
        metricsJson: string;
        recordedAt: string;
      }[];

      const evidences: StoredEvidenceRecord[] = evRows.map((ev) => ({
        id: ev.id,
        strategyId: ev.strategyId,
        strategyVersion: ev.strategyVersion,
        split: ev.split,
        metrics: JSON.parse(ev.metricsJson) as StoredEvidenceRecord['metrics'],
        recordedAt: ev.recordedAt,
      }));

      // Evaluate approval gate using latest record per split
      const latestBySplit = ['in_sample', 'out_of_sample', 'holdout']
        .map((sp) => evidences.find((e) => e.split === sp))
        .filter((e): e is StoredEvidenceRecord => Boolean(e))
        .map((e) => ({
          split: e.split,
          netReturnPct: e.metrics.netReturnPct,
          maxDrawdownPct: e.metrics.maxDrawdownPct,
          tradesCount: e.metrics.tradesCount,
        }));

      const approvalGate = canApproveStrategyFromEvidence(latestBySplit);
      return { strategy, evidences, approvalGate };
    });

    const holdoutAudit = db
      .prepare(
        `SELECT id, strategy_id as strategyId, strategy_version as strategyVersion,
                split, action, blocked, detail, created_at as createdAt
         FROM holdout_audit ORDER BY created_at DESC LIMIT 20`
      )
      .all() as {
      id: string;
      strategyId: string;
      strategyVersion: string;
      split: EvaluationSplit;
      action: string;
      blocked: number;
      detail: string;
      createdAt: string;
    }[];

    return {
      items,
      holdoutAudit: holdoutAudit.map((r) => ({ ...r, blocked: r.blocked === 1 })),
    };
  }

  public recordBacktestEvaluation(strategyId: string, candles: Candle[]) {
    this.dbManager.assertWritable();
    this.ensureSeeded();
    const list = this.listStrategies().items;
    const found = list.find((i) => i.strategy.id === strategyId);
    if (!found) {
      throw new Error(`Estrategia "${strategyId}" no encontrada.`);
    }

    const report = evaluateStrategyWithHoldout(found.strategy, candles);
    const db = this.dbManager.getHandle('evidence');
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      const insertEv = db.prepare(
        `INSERT INTO evaluation_evidence (id, strategy_id, strategy_version, split, metrics_json, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const s of report.splits) {
        insertEv.run(
          makeId('ev'),
          found.strategy.id,
          found.strategy.version,
          s.split,
          JSON.stringify({
            barsCount: s.barsCount,
            tradesCount: s.tradesCount,
            winRatePct: s.winRatePct,
            grossReturnPct: s.grossReturnPct,
            netReturnPct: s.netReturnPct,
            maxDrawdownPct: s.maxDrawdownPct,
            totalCostPct: s.totalCostPct,
            feeTrapTrades: s.feeTrapTrades,
            flippedByFees: s.flippedByFees,
            passed: s.passed,
            note: s.note,
            pair: report.pair,
            timeframe: report.timeframe,
          }),
          now
        );
      }

      // Move draft -> testing once evaluated (never auto-approve)
      if (found.strategy.status === 'draft' || found.strategy.status === 'disabled') {
        db.prepare("UPDATE strategies SET status = 'testing' WHERE id = ? AND version = ?").run(
          found.strategy.id,
          found.strategy.version
        );
      }
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    this.dbManager.recordAudit(
      'sistema',
      'info',
      `Evaluación IS/OOS/Holdout registrada (${found.strategy.id})`,
      report.verdictReason
    );
    return { report, state: this.listStrategies() };
  }

  public attemptParameterMutation(
    strategyId: string,
    readingSplit: EvaluationSplit,
    note: string
  ): { allowed: boolean; errors: string[]; state: ReturnType<EvidenceService['listStrategies']> } {
    this.dbManager.assertWritable();
    this.ensureSeeded();
    const found = this.listStrategies().items.find((i) => i.strategy.id === strategyId);
    if (!found) throw new Error('Estrategia no encontrada.');

    const check = validateHoldoutMutation(found.strategy, true, readingSplit);
    const db = this.dbManager.getHandle('evidence');
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO holdout_audit
       (id, strategy_id, strategy_version, split, action, blocked, detail, created_at)
       VALUES (?, ?, ?, ?, 'mutate_parameters', ?, ?, ?)`
    ).run(
      makeId('hld'),
      found.strategy.id,
      found.strategy.version,
      readingSplit,
      check.valid ? 0 : 1,
      check.valid
        ? `Cambio permitido sobre partición ${readingSplit}: ${note.slice(0, 120)}`
        : check.errors[0],
      now
    );

    if (!check.valid) {
      this.dbManager.recordAudit(
        'seguridad',
        'warning',
        `Bloqueo Holdout ejecutado (${found.strategy.id})`,
        check.errors[0]
      );
    }

    return { allowed: check.valid, errors: check.errors, state: this.listStrategies() };
  }

  public updateStrategyStatus(strategyId: string, nextStatus: StrategyStatus) {
    this.dbManager.assertWritable();
    this.ensureSeeded();
    const found = this.listStrategies().items.find((i) => i.strategy.id === strategyId);
    if (!found) throw new Error('Estrategia no encontrada.');

    if (nextStatus === 'approved' && !found.approvalGate.allowed) {
      throw new Error(`Aprobación bloqueada: ${found.approvalGate.reason}`);
    }

    const db = this.dbManager.getHandle('evidence');
    db.prepare('UPDATE strategies SET status = ? WHERE id = ? AND version = ?').run(
      nextStatus,
      found.strategy.id,
      found.strategy.version
    );

    this.dbManager.recordAudit(
      'sistema',
      'info',
      `Estado de estrategia actualizado (${found.strategy.id})`,
      `Nuevo estado: ${nextStatus}.`
    );
    return this.listStrategies();
  }
}
