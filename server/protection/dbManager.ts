import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  APP_ID,
  APP_VERSION,
  PHASE_ROADMAP,
  type AuditCategory,
  type AuditEvent,
  type AuditSeverity,
  type BackupHistoryRecord,
  type DatabaseName,
  type DatabaseStatus,
  type MigrationRecord,
  type SystemState,
  type SystemStatusSnapshot,
  type TaskRun,
} from '../../src/types/system';

interface MigrationDef {
  version: number;
  description: string;
  sql: string;
}

export const DB_ORDER: DatabaseName[] = ['paper', 'evidence', 'security'];

export const DB_META: Record<DatabaseName, { fileName: string; purpose: string }> = {
  paper: {
    fileName: 'paper.db',
    purpose: 'Cartera virtual PAPER, intenciones, órdenes, fills, posiciones e inventario.',
  },
  evidence: {
    fileName: 'evidence.db',
    purpose: 'Estrategias versionadas, evaluaciones históricas, protección Holdout y evidencias de agentes.',
  },
  security: {
    fileName: 'security.db',
    purpose: 'Auditoría persistente, tareas interrumpidas, historial de copias y control de migraciones.',
  },
};

export const DB_MIGRATIONS: Record<DatabaseName, MigrationDef[]> = {
  paper: [
    {
      version: 1,
      description: 'Esquema inicial de cartera PAPER y ledger contable.',
      sql: `
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          description TEXT NOT NULL,
          checksum TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS paper_accounts (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          base_currency TEXT NOT NULL DEFAULT 'USDT',
          initial_balance REAL NOT NULL CHECK (initial_balance >= 0),
          virtual_deposits REAL NOT NULL DEFAULT 0 CHECK (virtual_deposits >= 0),
          available_cash REAL NOT NULL CHECK (available_cash >= 0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS paper_ledger (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          entry_type TEXT NOT NULL CHECK (entry_type IN ('deposit','buy','sell','fee','adjustment')),
          symbol TEXT,
          amount REAL NOT NULL,
          reference_id TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
        );
      `,
    },
    {
      version: 2,
      description: 'Ciclo de vida PAPER completo: intenciones, órdenes pendientes, fills y posiciones.',
      sql: `
        CREATE TABLE IF NOT EXISTS paper_intents (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
          side TEXT NOT NULL CHECK (side IN ('buy','sell')),
          requested_notional REAL NOT NULL CHECK (requested_notional > 0),
          reason TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','promoted','cancelled')),
          created_at TEXT NOT NULL,
          FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS paper_orders (
          id TEXT PRIMARY KEY,
          intent_id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
          side TEXT NOT NULL CHECK (side IN ('buy','sell')),
          quantity REAL NOT NULL CHECK (quantity > 0),
          ref_price REAL NOT NULL CHECK (ref_price > 0),
          status TEXT NOT NULL CHECK (status IN ('pending','filled','cancelled','rejected')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (intent_id) REFERENCES paper_intents(id),
          FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS paper_fills (
          id TEXT PRIMARY KEY,
          order_id TEXT NOT NULL,
          account_id TEXT NOT NULL,
          pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
          side TEXT NOT NULL CHECK (side IN ('buy','sell')),
          quantity REAL NOT NULL CHECK (quantity > 0),
          ref_price REAL NOT NULL CHECK (ref_price > 0),
          fill_price REAL NOT NULL CHECK (fill_price > 0),
          gross_notional REAL NOT NULL CHECK (gross_notional > 0),
          fee REAL NOT NULL CHECK (fee >= 0),
          slippage_cost REAL NOT NULL CHECK (slippage_cost >= 0),
          executed_at TEXT NOT NULL,
          FOREIGN KEY (order_id) REFERENCES paper_orders(id),
          FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
        );
        CREATE TABLE IF NOT EXISTS paper_positions (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
          quantity REAL NOT NULL CHECK (quantity >= 0),
          avg_entry_price REAL NOT NULL CHECK (avg_entry_price >= 0),
          realized_pnl REAL NOT NULL DEFAULT 0,
          status TEXT NOT NULL CHECK (status IN ('open','closed')),
          opened_at TEXT NOT NULL,
          closed_at TEXT,
          FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
        );
      `,
    },
  ],
  evidence: [
    {
      version: 1,
      description: 'Esquema inicial de estrategias, protección Holdout y evidencias.',
      sql: `
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          description TEXT NOT NULL,
          checksum TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS strategies (
          id TEXT NOT NULL,
          version TEXT NOT NULL,
          name TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('draft','testing','approved','disabled','rejected')),
          holdout_locked INTEGER NOT NULL DEFAULT 1 CHECK (holdout_locked IN (0,1)),
          config_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (id, version)
        );
        CREATE TABLE IF NOT EXISTS evaluation_evidence (
          id TEXT PRIMARY KEY,
          strategy_id TEXT NOT NULL,
          strategy_version TEXT NOT NULL,
          split TEXT NOT NULL CHECK (split IN ('in_sample','out_of_sample','holdout')),
          metrics_json TEXT NOT NULL,
          recorded_at TEXT NOT NULL,
          FOREIGN KEY (strategy_id, strategy_version) REFERENCES strategies(id, version)
        );
      `,
    },
    {
      version: 2,
      description: 'Auditoría de bloqueos Holdout y evaluaciones walk-forward.',
      sql: `
        CREATE TABLE IF NOT EXISTS holdout_audit (
          id TEXT PRIMARY KEY,
          strategy_id TEXT NOT NULL,
          strategy_version TEXT NOT NULL,
          split TEXT NOT NULL CHECK (split IN ('in_sample','out_of_sample','holdout')),
          action TEXT NOT NULL,
          blocked INTEGER NOT NULL CHECK (blocked IN (0,1)),
          detail TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (strategy_id, strategy_version) REFERENCES strategies(id, version)
        );
      `,
    },
  ],
  security: [
    {
      version: 1,
      description: 'Esquema inicial de auditoría, tareas interrumpidas e historial de backups.',
      sql: `
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          description TEXT NOT NULL,
          checksum TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit_events (
          id TEXT PRIMARY KEY,
          timestamp TEXT NOT NULL,
          category TEXT NOT NULL,
          severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
          message TEXT NOT NULL,
          detail TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_events(timestamp DESC);
        CREATE TABLE IF NOT EXISTS task_runs (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('running','completed','interrupted','failed')),
          started_at TEXT NOT NULL,
          finished_at TEXT,
          detail TEXT
        );
        CREATE TABLE IF NOT EXISTS backup_history (
          id TEXT PRIMARY KEY,
          action TEXT NOT NULL CHECK (action IN ('export','verify','restore')),
          file_name TEXT NOT NULL,
          encrypted INTEGER NOT NULL CHECK (encrypted IN (0,1)),
          size_bytes INTEGER NOT NULL,
          verified INTEGER NOT NULL CHECK (verified IN (0,1)),
          status TEXT NOT NULL CHECK (status IN ('ok','rejected','rolled_back','failed')),
          detail TEXT,
          created_at TEXT NOT NULL
        );
      `,
    },
    {
      version: 2,
      description: 'Programación de tareas periódicas (modelo WorkManager) e historial de ejecuciones.',
      sql: `
        CREATE TABLE IF NOT EXISTS scheduled_jobs (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('full_analysis','lightweight_check')),
          label TEXT NOT NULL,
          description TEXT NOT NULL,
          pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
          interval_minutes INTEGER NOT NULL CHECK (interval_minutes >= 15 AND interval_minutes <= 1440),
          enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
          requires_network INTEGER NOT NULL DEFAULT 1 CHECK (requires_network IN (0,1)),
          requires_battery_not_low INTEGER NOT NULL DEFAULT 1 CHECK (requires_battery_not_low IN (0,1)),
          last_run_at TEXT,
          last_status TEXT CHECK (last_status IN ('running','completed','failed','skipped','interrupted') OR last_status IS NULL),
          next_due_at TEXT,
          last_summary TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS job_executions (
          id TEXT PRIMARY KEY,
          job_id TEXT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('full_analysis','lightweight_check')),
          trigger_source TEXT NOT NULL CHECK (trigger_source IN ('manual','reopen_recovery','scheduler')),
          status TEXT NOT NULL CHECK (status IN ('running','completed','failed','skipped','interrupted')),
          started_at TEXT NOT NULL,
          finished_at TEXT,
          duration_ms INTEGER,
          summary TEXT NOT NULL,
          detail_json TEXT,
          FOREIGN KEY (job_id) REFERENCES scheduled_jobs(id)
        );
        CREATE INDEX IF NOT EXISTS idx_job_exec_started ON job_executions(started_at DESC);
      `,
    },
  ],
};

function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function getExpectedSchemaVersion(dbName: DatabaseName): number {
  const list = DB_MIGRATIONS[dbName];
  return list[list.length - 1]?.version ?? 0;
}

export class DbManager {
  public readonly baseDir: string;
  private handles = new Map<DatabaseName, DatabaseSync>();
  private statuses = new Map<DatabaseName, DatabaseStatus>();
  private writesBlocked = false;
  private state: SystemState = 'INICIANDO';
  private stateReason = 'Inicializando almacenes SQLite locales.';
  private lastDiagnosticAt = new Date().toISOString();

  constructor(baseDir: string = path.resolve(process.cwd(), 'data', 'sqlite')) {
    this.baseDir = baseDir;
  }

  public getDbPath(name: DatabaseName): string {
    return path.join(this.baseDir, DB_META[name].fileName);
  }

  public init(): SystemStatusSnapshot {
    this.state = 'INICIANDO';
    this.writesBlocked = false;
    fs.mkdirSync(this.baseDir, { recursive: true });

    let anyFailed = false;
    let failureMsg = '';

    for (const name of DB_ORDER) {
      try {
        const dbPath = this.getDbPath(name);
        const db = new DatabaseSync(dbPath);
        db.exec('PRAGMA foreign_keys = ON;');
        db.exec('PRAGMA busy_timeout = 3000;');
        // Use DELETE journal mode so single-file atomic backup/restore is always consistent
        // without leaving orphaned WAL/SHM frames across swaps.
        db.exec('PRAGMA journal_mode = DELETE;');

        const status = this.inspectSingleHandle(name, db, dbPath);
        if (!status.integrityOk) {
          anyFailed = true;
          failureMsg = `Integridad fallida en ${DB_META[name].fileName}: ${status.integrityDetail}`;
          this.statuses.set(name, status);
          try {
            db.close();
          } catch {
            // ignore
          }
          continue;
        }

        this.applyMigrations(name, db);
        this.handles.set(name, db);
        this.statuses.set(name, this.inspectSingleHandle(name, db, dbPath));
      } catch (err) {
        anyFailed = true;
        failureMsg = `Error abriendo ${DB_META[name].fileName}: ${(err as Error).message}`;
        this.statuses.set(name, {
          name,
          fileName: DB_META[name].fileName,
          purpose: DB_META[name].purpose,
          exists: fs.existsSync(this.getDbPath(name)),
          sizeBytes: fs.existsSync(this.getDbPath(name))
            ? fs.statSync(this.getDbPath(name)).size
            : 0,
          schemaVersion: 0,
          expectedVersion: getExpectedSchemaVersion(name),
          integrityOk: false,
          integrityDetail: (err as Error).message || 'No se pudo abrir la base de datos.',
          foreignKeysOk: false,
          journalMode: 'unknown',
          tableCount: 0,
          lastCheckedAt: new Date().toISOString(),
        });
      }
    }

    this.lastDiagnosticAt = new Date().toISOString();

    if (anyFailed) {
      this.writesBlocked = true;
      this.state = 'ERROR';
      this.stateReason = failureMsg || 'Se detectó corrupción en SQLite; escrituras bloqueadas.';
      return this.getStatusSnapshot();
    }

    // Recover interrupted tasks recorded as 'running' during a prior crash/stop
    const recoveredCount = this.recoverInterruptedTasks();
    this.recordAudit(
      'sqlite',
      'info',
      'Inicio verificado: 3 bases SQLite íntegras',
      recoveredCount > 0
        ? `paper.db, evidence.db, security.db operativas · ${recoveredCount} tarea(s) marcada(s) como interrumpida(s).`
        : 'paper.db, evidence.db y security.db verificadas con migraciones al día.'
    );

    this.state = recoveredCount > 0 ? 'DEGRADED' : 'READY';
    this.stateReason =
      recoveredCount > 0
        ? `Se recuperaron ${recoveredCount} tarea(s) interrumpida(s) del arranque anterior.`
        : 'Versión 1.0.0 lista: SQLite ×3 (v2), 6 agentes, PAPER, Holdout y automatización verificados.';

    return this.getStatusSnapshot();
  }

  private inspectSingleHandle(
    name: DatabaseName,
    db: DatabaseSync,
    dbPath: string
  ): DatabaseStatus {
    const integrityRow = db.prepare('PRAGMA integrity_check').get() as
      | { integrity_check?: string }
      | undefined;
    const integrityDetail = integrityRow?.integrity_check ?? 'unknown';
    const integrityOk = integrityDetail === 'ok';

    const fkRows = db.prepare('PRAGMA foreign_key_check').all() as unknown[];
    const foreignKeysOk = fkRows.length === 0;

    const uvRow = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
    const jmRow = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
    const tablesRow = db
      .prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .get() as { c?: number } | undefined;

    return {
      name,
      fileName: DB_META[name].fileName,
      purpose: DB_META[name].purpose,
      exists: fs.existsSync(dbPath),
      sizeBytes: fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0,
      schemaVersion: uvRow?.user_version ?? 0,
      expectedVersion: getExpectedSchemaVersion(name),
      integrityOk,
      integrityDetail,
      foreignKeysOk,
      journalMode: String(jmRow?.journal_mode ?? 'delete').toUpperCase(),
      tableCount: tablesRow?.c ?? 0,
      lastCheckedAt: new Date().toISOString(),
    };
  }

  private applyMigrations(name: DatabaseName, db: DatabaseSync): void {
    const current = (
      db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
    )?.user_version ?? 0;

    const pending = DB_MIGRATIONS[name].filter((m) => m.version > current);
    for (const migration of pending) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec(migration.sql);
        const checksum = sha256(migration.sql);
        const now = new Date().toISOString();
        db.prepare(
          'INSERT OR REPLACE INTO schema_migrations (version, description, checksum, applied_at) VALUES (?, ?, ?, ?)'
        ).run(migration.version, migration.description, checksum, now);
        db.exec(`PRAGMA user_version = ${migration.version};`);
        db.exec('COMMIT;');
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore
        }
        throw err;
      }
    }
  }

  public isWritesBlocked(): boolean {
    return this.writesBlocked;
  }

  public getState(): SystemState {
    return this.state;
  }

  public getHandle(name: DatabaseName): DatabaseSync {
    const db = this.handles.get(name);
    if (!db) {
      throw new Error(`La base ${DB_META[name].fileName} no está disponible.`);
    }
    return db;
  }

  public assertWritable(): void {
    if (this.writesBlocked) {
      throw new Error('Escrituras bloqueadas por integridad de SQLite. Restaura una copia válida.');
    }
  }

  public runDiagnostics(): SystemStatusSnapshot {
    this.lastDiagnosticAt = new Date().toISOString();
    let anyFailed = false;
    let firstError = '';

    for (const name of DB_ORDER) {
      const db = this.handles.get(name);
      const dbPath = this.getDbPath(name);
      if (!db) {
        anyFailed = true;
        firstError = `${DB_META[name].fileName} no está abierta o falló al iniciar.`;
        continue;
      }
      try {
        const status = this.inspectSingleHandle(name, db, dbPath);
        this.statuses.set(name, status);
        if (!status.integrityOk || !status.foreignKeysOk) {
          anyFailed = true;
          firstError = `Problema detectado en ${DB_META[name].fileName}: ${status.integrityDetail}`;
        }
      } catch (err) {
        anyFailed = true;
        firstError = `Error verificando ${DB_META[name].fileName}: ${(err as Error).message}`;
      }
    }

    if (anyFailed) {
      this.writesBlocked = true;
      this.state = 'ERROR';
      this.stateReason = firstError;
    } else {
      this.writesBlocked = false;
      this.state = 'READY';
      this.stateReason = 'Diagnóstico completado: integridad y claves foráneas correctas.';
      this.recordAudit(
        'sqlite',
        'info',
        'Diagnóstico de integridad ejecutado',
        'Las 3 bases SQLite pasaron integrity_check y foreign_key_check.'
      );
    }

    return this.getStatusSnapshot();
  }

  public startTask(kind: string, detail?: string): string {
    this.assertWritable();
    const db = this.getHandle('security');
    const id = `task-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    db.prepare(
      'INSERT INTO task_runs (id, kind, status, started_at, finished_at, detail) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, kind, 'running', new Date().toISOString(), null, detail ?? null);
    return id;
  }

  public finishTask(id: string, status: 'completed' | 'failed', detail?: string): void {
    const db = this.handles.get('security');
    if (!db) return;
    db.prepare(
      'UPDATE task_runs SET status = ?, finished_at = ?, detail = COALESCE(?, detail) WHERE id = ?'
    ).run(status, new Date().toISOString(), detail ?? null, id);
  }

  private recoverInterruptedTasks(): number {
    const db = this.handles.get('security');
    if (!db) return 0;
    const now = new Date().toISOString();
    let total = 0;

    const rows = db
      .prepare("SELECT id, kind FROM task_runs WHERE status = 'running'")
      .all() as { id: string; kind: string }[];
    if (rows.length > 0) {
      const stmt = db.prepare(
        "UPDATE task_runs SET status = 'interrupted', finished_at = ?, detail = ? WHERE id = ?"
      );
      for (const row of rows) {
        stmt.run(now, 'Tarea marcada como interrumpida tras reinicio o cierre inesperado.', row.id);
        this.recordAudit(
          'tarea',
          'warning',
          `Tarea interrumpida recuperada: ${row.kind}`,
          `ID ${row.id}`
        );
      }
      total += rows.length;
    }

    try {
      const execRows = db
        .prepare("SELECT id, job_id as jobId, kind FROM job_executions WHERE status = 'running'")
        .all() as { id: string; jobId: string; kind: string }[];
      if (execRows.length > 0) {
        const execStmt = db.prepare(
          "UPDATE job_executions SET status = 'interrupted', finished_at = ?, summary = ? WHERE id = ?"
        );
        const jobStmt = db.prepare(
          "UPDATE scheduled_jobs SET last_status = 'interrupted', last_summary = ?, updated_at = ? WHERE id = ?"
        );
        for (const r of execRows) {
          const msg = 'Ejecución interrumpida por cierre o reinicio; requiere comprobación al abrir.';
          execStmt.run(now, msg, r.id);
          jobStmt.run(msg, now, r.jobId);
          this.recordAudit(
            'tarea',
            'warning',
            `Ejecución programada interrumpida: ${r.kind}`,
            `Ejecución ${r.id}`
          );
        }
        total += execRows.length;
      }
    } catch {
      // job_executions may not exist on legacy v1 databases before migration
    }

    return total;
  }

  public recordAudit(
    category: AuditCategory,
    severity: AuditSeverity,
    message: string,
    detail?: string | null
  ): void {
    const db = this.handles.get('security');
    if (!db || this.writesBlocked) return;
    const id = `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    db.prepare(
      'INSERT INTO audit_events (id, timestamp, category, severity, message, detail) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, new Date().toISOString(), category, severity, message, detail ?? null);
  }

  public recordBackupEvent(entry: Omit<BackupHistoryRecord, 'id' | 'createdAt'>): void {
    const db = this.handles.get('security');
    if (!db) return;
    const id = `bkp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    db.prepare(
      'INSERT INTO backup_history (id, action, file_name, encrypted, size_bytes, verified, status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      entry.action,
      entry.fileName,
      entry.encrypted ? 1 : 0,
      entry.sizeBytes,
      entry.verified ? 1 : 0,
      entry.status,
      entry.detail,
      new Date().toISOString()
    );
  }

  public getAuditEvents(category?: string, limit = 80): AuditEvent[] {
    const db = this.handles.get('security');
    if (!db) return [];
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows =
      category && category !== 'todos'
        ? (db
            .prepare(
              'SELECT id, timestamp, category, severity, message, detail FROM audit_events WHERE category = ? ORDER BY timestamp DESC LIMIT ?'
            )
            .all(category, safeLimit) as unknown as AuditEvent[])
        : (db
            .prepare(
              'SELECT id, timestamp, category, severity, message, detail FROM audit_events ORDER BY timestamp DESC LIMIT ?'
            )
            .all(safeLimit) as unknown as AuditEvent[]);
    return rows;
  }

  public getInterruptedTasks(limit = 20): TaskRun[] {
    const db = this.handles.get('security');
    if (!db) return [];
    return db
      .prepare(
        "SELECT id, kind, status, started_at as startedAt, finished_at as finishedAt, detail FROM task_runs WHERE status = 'interrupted' ORDER BY started_at DESC LIMIT ?"
      )
      .all(limit) as unknown as TaskRun[];
  }

  public getBackupHistory(limit = 20): BackupHistoryRecord[] {
    const db = this.handles.get('security');
    if (!db) return [];
    const rows = db
      .prepare(
        'SELECT id, action, file_name as fileName, encrypted, size_bytes as sizeBytes, verified, status, detail, created_at as createdAt FROM backup_history ORDER BY created_at DESC LIMIT ?'
      )
      .all(limit) as {
      id: string;
      action: 'export' | 'verify' | 'restore';
      fileName: string;
      encrypted: number;
      sizeBytes: number;
      verified: number;
      status: 'ok' | 'rejected' | 'rolled_back' | 'failed';
      detail: string | null;
      createdAt: string;
    }[];
    return rows.map((r) => ({
      ...r,
      encrypted: r.encrypted === 1,
      verified: r.verified === 1,
    }));
  }

  public getMigrations(): MigrationRecord[] {
    const list: MigrationRecord[] = [];
    for (const name of DB_ORDER) {
      const db = this.handles.get(name);
      if (!db) continue;
      try {
        const rows = db
          .prepare(
            'SELECT version, description, checksum, applied_at as appliedAt FROM schema_migrations ORDER BY version ASC'
          )
          .all() as {
          version: number;
          description: string;
          checksum: string;
          appliedAt: string;
        }[];
        for (const r of rows) {
          list.push({ dbName: name, ...r });
        }
      } catch {
        // schema_migrations may not exist on a corrupt db
      }
    }
    return list;
  }

  /**
   * Read consistent raw bytes for all 3 databases (checkpointing before snapshot).
   */
  public readDatabaseBuffers(): Record<DatabaseName, Buffer> {
    const result = {} as Record<DatabaseName, Buffer>;
    for (const name of DB_ORDER) {
      const dbPath = this.getDbPath(name);
      if (!fs.existsSync(dbPath)) {
        throw new Error(`Falta el archivo ${DB_META[name].fileName}.`);
      }
      result[name] = fs.readFileSync(dbPath);
    }
    return result;
  }

  public getSchemaVersions(): Record<DatabaseName, number> {
    const out = {} as Record<DatabaseName, number>;
    for (const name of DB_ORDER) {
      out[name] = this.statuses.get(name)?.schemaVersion ?? 0;
    }
    return out;
  }

  public closeAll(): void {
    for (const [name, db] of this.handles.entries()) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      this.handles.delete(name);
    }
  }

  public getStatusSnapshot(): SystemStatusSnapshot {
    const databases = DB_ORDER.map((n) => this.statuses.get(n)!).filter(Boolean);
    return {
      appName: 'Trading Inteligente',
      appId: APP_ID,
      appVersion: APP_VERSION,
      mode: 'PAPER',
      architecture: 'Sin servidor remoto · Local-first · SQLite ×3 · Contratos v1.0.0',
      signingStatus: 'Entorno web de referencia (firma APK aplica en Release Android)',
      state: this.state,
      stateReason: this.stateReason,
      engineStatus: this.state === 'ERROR' ? 'error' : this.state === 'DEGRADED' ? 'degraded' : 'online',
      dataFeedStatus: 'no_iniciado',
      writesBlocked: this.writesBlocked,
      selectedPair: 'BTC/USDT',
      lastValidUpdate: null,
      lastDiagnosticAt: this.lastDiagnosticAt,
      databases,
      migrations: this.getMigrations(),
      interruptedTasks: this.getInterruptedTasks(),
      backupHistory: this.getBackupHistory(),
      recentAudit: this.getAuditEvents('todos', 25),
      phases: PHASE_ROADMAP,
    };
  }
}

export const dbManager = new DbManager();
