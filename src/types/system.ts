/**
 * Contratos compartidos de Trading Inteligente (v1.0 — Fase 1: Protección).
 * Diseñados para ser portables 1:1 entre el backend local y la capa Kotlin / Chaquopy / Python.
 */

export type SystemState =
  | 'INICIANDO'
  | 'READY'
  | 'ANALYZING'
  | 'PAPER'
  | 'PAUSED'
  | 'STOPPED'
  | 'DEGRADED'
  | 'ERROR';

export type NavSection =
  | 'inicio'
  | 'mercado'
  | 'agentes'
  | 'cartera'
  | 'estrategias'
  | 'sistema';

export type DatabaseName = 'paper' | 'evidence' | 'security';

export interface MigrationRecord {
  dbName: DatabaseName;
  version: number;
  description: string;
  checksum: string;
  appliedAt: string;
}

export interface DatabaseStatus {
  name: DatabaseName;
  fileName: string;
  purpose: string;
  exists: boolean;
  sizeBytes: number;
  schemaVersion: number;
  expectedVersion: number;
  integrityOk: boolean;
  integrityDetail: string;
  foreignKeysOk: boolean;
  journalMode: string;
  tableCount: number;
  lastCheckedAt: string;
}

export type AuditSeverity = 'info' | 'warning' | 'critical';

export type AuditCategory =
  | 'sistema'
  | 'sqlite'
  | 'migracion'
  | 'backup'
  | 'restauracion'
  | 'tarea'
  | 'seguridad';

export interface AuditEvent {
  id: string;
  timestamp: string;
  category: AuditCategory;
  severity: AuditSeverity;
  message: string;
  detail: string | null;
}

export type TaskStatus = 'running' | 'completed' | 'interrupted' | 'failed';

export interface TaskRun {
  id: string;
  kind: string;
  status: TaskStatus;
  startedAt: string;
  finishedAt: string | null;
  detail: string | null;
}

export interface BackupHistoryRecord {
  id: string;
  action: 'export' | 'verify' | 'restore';
  fileName: string;
  encrypted: boolean;
  sizeBytes: number;
  verified: boolean;
  status: 'ok' | 'rejected' | 'rolled_back' | 'failed';
  detail: string | null;
  createdAt: string;
}

export interface BackupManifest {
  format: 'TI_BACKUP_V1';
  appId: string;
  appVersion: string;
  createdAt: string;
  encrypted: boolean;
  schemaVersions: Record<DatabaseName, number>;
  checksums: Record<DatabaseName, string>;
  sizes: Record<DatabaseName, number>;
}

export interface BackupVerifyResult {
  valid: boolean;
  encrypted: boolean;
  requiresPassword: boolean;
  manifest: BackupManifest | null;
  sqliteChecks: Partial<Record<DatabaseName, { ok: boolean; detail: string; schemaVersion: number }>>;
  error: string | null;
}

export interface BackupRestoreResult {
  restored: boolean;
  rolledBack: boolean;
  manifest: BackupManifest | null;
  status: SystemStatusSnapshot | null;
  error: string | null;
}

export interface PhaseProgressItem {
  phase: number;
  name: string;
  status: 'completada' | 'siguiente' | 'pendiente';
  summary: string;
}

export interface SystemStatusSnapshot {
  appName: string;
  appId: string;
  appVersion: string;
  mode: 'PAPER';
  architecture: string;
  signingStatus: string;
  state: SystemState;
  stateReason: string;
  engineStatus: 'online' | 'degraded' | 'error';
  dataFeedStatus: 'no_iniciado' | 'disponible' | 'sin_conexion';
  writesBlocked: boolean;
  selectedPair: 'BTC/USDT' | 'ETH/USDT' | 'SOL/USDT';
  lastValidUpdate: string | null;
  lastDiagnosticAt: string;
  databases: DatabaseStatus[];
  migrations: MigrationRecord[];
  interruptedTasks: TaskRun[];
  backupHistory: BackupHistoryRecord[];
  recentAudit: AuditEvent[];
  phases: PhaseProgressItem[];
}

export const PHASE_ROADMAP: PhaseProgressItem[] = [
  {
    phase: 1,
    name: 'Protección',
    status: 'completada',
    summary: 'SQLite separado (paper/evidence/security), migraciones, integridad, respaldo cifrado y recuperación.',
  },
  {
    phase: 2,
    name: 'Organización',
    status: 'completada',
    summary: 'Contratos puros v1.0.0 sin servidor remoto, validadores e invariantes portables Kotlin/Python.',
  },
  {
    phase: 3,
    name: 'Motor',
    status: 'completada',
    summary: 'Datos públicos, control de frescura/velas cerradas, indicadores y coordinador multitemporal.',
  },
  {
    phase: 4,
    name: 'Seis agentes',
    status: 'completada',
    summary: 'Agentes Mercado, Técnico, Multitemporal, Oportunidades, Riesgo y Supervisor con contratos.',
  },
  {
    phase: 5,
    name: 'PAPER completo',
    status: 'completada',
    summary: 'Ciclo intención → orden → fill → posición → cierre, comisiones, inventario y Holdout.',
  },
  {
    phase: 6,
    name: 'Automatización',
    status: 'completada',
    summary: 'Programación de tareas periódicas (WorkManager / PWA offline) y recuperación al abrir.',
  },
  {
    phase: 7,
    name: 'Release',
    status: 'completada',
    summary: 'Identidad estable com.tradinginteligente.paper, v1.0.0, manifiesto Android y guía de firma/pruebas.',
  },
];

export const APP_ID = 'com.tradinginteligente.paper';
export const APP_VERSION = '1.0.0';
