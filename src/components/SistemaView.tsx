import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Lock,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  AuditCategory,
  BackupRestoreResult,
  BackupVerifyResult,
  SystemStatusSnapshot,
} from '../types/system';
import { fileToBase64, formatBytes, formatDateTime, systemClient } from '../lib/systemClient';
import { AutomationPanel } from './AutomationPanel';
import { ReleasePanel } from './ReleasePanel';

interface SistemaViewProps {
  status: SystemStatusSnapshot;
  busy: boolean;
  onRunDiagnostics: () => Promise<void>;
  onStatusUpdated: (next: SystemStatusSnapshot, message?: string) => void;
}

const AUDIT_FILTERS: { id: 'todos' | AuditCategory; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'sqlite', label: 'SQLite' },
  { id: 'backup', label: 'Respaldos' },
  { id: 'restauracion', label: 'Restauración' },
  { id: 'tarea', label: 'Tareas' },
  { id: 'seguridad', label: 'Seguridad' },
];

export function SistemaView({
  status,
  busy,
  onRunDiagnostics,
  onStatusUpdated,
}: SistemaViewProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  // Export state
  const [exportPassword, setExportPassword] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  // Verify / Restore state
  const [selectedFile, setSelectedFile] = useState<{ name: string; base64: string; size: number } | null>(null);
  const [restorePassword, setRestorePassword] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [verifyResult, setVerifyResult] = useState<BackupVerifyResult | null>(null);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);

  // Audit filter
  const [auditFilter, setAuditFilter] = useState<'todos' | AuditCategory>('todos');

  const filteredAudit = useMemo(() => {
    if (auditFilter === 'todos') return status.recentAudit;
    return status.recentAudit.filter((e) => e.category === auditFilter);
  }, [status.recentAudit, auditFilter]);

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setExportMsg(null);
    const trimmed = exportPassword.trim();
    if (trimmed.length > 0 && trimmed.length < 8) {
      setExportMsg({
        text: 'La contraseña de cifrado debe tener al menos 8 caracteres.',
        tone: 'error',
      });
      return;
    }

    setExporting(true);
    try {
      const { blob, fileName, encrypted } = await systemClient.exportBackup(trimmed || undefined);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportPassword('');
      setExportMsg({
        text: encrypted
          ? `Respaldo cifrado AES-256-GCM descargado (${fileName}).`
          : `Respaldo local sin cifrar descargado (${fileName}).`,
        tone: 'ok',
      });
      const fresh = await systemClient.getStatus();
      onStatusUpdated(fresh);
    } catch (err) {
      setExportMsg({
        text: err instanceof Error ? err.message : 'No se pudo exportar la copia.',
        tone: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifyResult(null);
    setRestoreResult(null);
    setConfirmRestore(false);
    if (file.size > 32 * 1024 * 1024) {
      setVerifyResult({
        valid: false,
        encrypted: false,
        requiresPassword: false,
        manifest: null,
        sqliteChecks: {},
        error: 'El archivo supera el límite máximo permitido (32 MB).',
      });
      e.target.value = '';
      return;
    }
    const base64 = await fileToBase64(file);
    setSelectedFile({ name: file.name, base64, size: file.size });
    e.target.value = '';
  };

  const handleVerify = async () => {
    if (!selectedFile) return;
    setVerifying(true);
    setRestoreResult(null);
    setConfirmRestore(false);
    try {
      const res = await systemClient.verifyBackup(
        selectedFile.base64,
        selectedFile.name,
        restorePassword || undefined
      );
      setVerifyResult(res);
      const fresh = await systemClient.getStatus();
      onStatusUpdated(fresh);
    } catch (err) {
      setVerifyResult({
        valid: false,
        encrypted: false,
        requiresPassword: false,
        manifest: null,
        sqliteChecks: {},
        error: err instanceof Error ? err.message : 'Error al verificar la copia.',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleRestore = async () => {
    if (!selectedFile || !verifyResult?.valid) return;
    setRestoring(true);
    try {
      const res = await systemClient.restoreBackup(
        selectedFile.base64,
        selectedFile.name,
        restorePassword || undefined
      );
      setRestoreResult(res);
      setConfirmRestore(false);
      if (res.status) {
        onStatusUpdated(
          res.status,
          res.restored ? 'Copia restaurada y verificada en las 3 bases SQLite.' : undefined
        );
      }
      if (res.restored) {
        setSelectedFile(null);
        setRestorePassword('');
        setVerifyResult(null);
      }
    } catch (err) {
      setRestoreResult({
        restored: false,
        rolledBack: false,
        manifest: null,
        status: null,
        error: err instanceof Error ? err.message : 'Error al ejecutar la restauración.',
      });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            Sistema y seguridad
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Integridad SQLite, migraciones, copias cifradas AES-256-GCM, restauración segura y registro de auditoría.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRunDiagnostics()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          Verificar integridad ahora
        </button>
      </div>

      {/* Database cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {status.databases.map((db) => (
          <div key={db.name} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                <h2 className="font-mono text-sm font-semibold text-[#0F172A]">
                  {db.fileName}
                </h2>
              </div>
              <span
                className={`font-mono text-xs font-semibold ${
                  db.integrityOk ? 'text-[#059669]' : 'text-[#DC2626]'
                }`}
              >
                {db.integrityOk ? 'OK' : 'ERROR'}
              </span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">{db.purpose}</p>
            <dl className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 font-mono text-[11px] tabular-nums">
              <div>
                <dt className="text-slate-400">Esquema</dt>
                <dd className="text-[#0F172A]">
                  v{db.schemaVersion} / v{db.expectedVersion}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Tamaño</dt>
                <dd className="text-[#0F172A]">{formatBytes(db.sizeBytes)}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Tablas / FK</dt>
                <dd className="text-[#0F172A]">
                  {db.tableCount} · {db.foreignKeysOk ? 'FK OK' : 'FK Error'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-400">Journal</dt>
                <dd className="text-[#0F172A]">{db.journalMode}</dd>
              </div>
            </dl>
          </div>
        ))}
      </section>

      {/* Fase 6: Automatización (WorkManager / recuperación al abrir) */}
      <AutomationPanel
        onAuditChanged={async () => {
          const fresh = await systemClient.getStatus();
          onStatusUpdated(fresh);
        }}
      />

      {/* Fase 7: Release v1.0.0 y transición a Android */}
      <ReleasePanel
        onAuditChanged={async () => {
          const fresh = await systemClient.getStatus();
          onStatusUpdated(fresh);
        }}
      />

      {/* Export + Verify/Restore */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <form
          onSubmit={handleExport}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Lock className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Exportar copia de seguridad cifrada
            </h2>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Empaqueta <span className="font-mono">paper.db</span>,{' '}
            <span className="font-mono">evidence.db</span> y{' '}
            <span className="font-mono">security.db</span> en formato <span className="font-mono">TI_BACKUP_V1</span>. Si ingresas contraseña (mín. 8 caracteres), se cifra con <span className="font-mono">scrypt + AES-256-GCM</span>.
          </p>

          <div>
            <label htmlFor="export-pw" className="block text-xs font-medium text-slate-700 mb-1.5">
              Contraseña de cifrado (recomendada)
            </label>
            <input
              id="export-pw"
              type="password"
              autoComplete="new-password"
              value={exportPassword}
              onChange={(e) => {
                setExportPassword(e.target.value);
                setExportMsg(null);
              }}
              placeholder="Mínimo 8 caracteres..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          {exportMsg && (
            <p
              role={exportMsg.tone === 'error' ? 'alert' : 'status'}
              className={`text-xs ${
                exportMsg.tone === 'error' ? 'text-[#DC2626]' : 'text-[#059669]'
              }`}
            >
              {exportMsg.text}
            </p>
          )}

          <button
            type="submit"
            disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {exporting ? 'Generando copia...' : 'Descargar respaldo .tibak'}
          </button>
        </form>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <ShieldCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Verificar y restaurar copia (10 pasos)
            </h2>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            La copia se autentica y se verifica en una carpeta temporal con{' '}
            <span className="font-mono">PRAGMA integrity_check</span> antes de tocar las bases activas. Si algo falla, se revierte automáticamente.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-slate-50"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Seleccionar archivo .tibak
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".tibak,application/octet-stream"
              onChange={handlePickFile}
              className="hidden"
            />
            {selectedFile && (
              <span className="font-mono text-xs text-slate-600 truncate max-w-xs">
                {selectedFile.name} ({formatBytes(selectedFile.size)})
              </span>
            )}
          </div>

          <div>
            <label htmlFor="restore-pw" className="block text-xs font-medium text-slate-700 mb-1.5">
              Contraseña (si la copia está cifrada)
            </label>
            <input
              id="restore-pw"
              type="password"
              autoComplete="off"
              value={restorePassword}
              onChange={(e) => {
                setRestorePassword(e.target.value);
                setVerifyResult(null);
                setConfirmRestore(false);
              }}
              placeholder="Introduce la contraseña..."
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleVerify()}
              disabled={!selectedFile || verifying}
              className="rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {verifying ? 'Verificando...' : '1. Verificar sin restaurar'}
            </button>

            {verifyResult?.valid && !confirmRestore && (
              <button
                type="button"
                onClick={() => setConfirmRestore(true)}
                className="rounded-md bg-[#D97706] px-3.5 py-2 text-xs font-medium text-white hover:bg-amber-700"
              >
                2. Restaurar esta copia
              </button>
            )}

            {verifyResult?.valid && confirmRestore && (
              <>
                <button
                  type="button"
                  onClick={() => void handleRestore()}
                  disabled={restoring}
                  className="rounded-md bg-[#DC2626] px-3.5 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {restoring ? 'Restaurando...' : 'Confirmar restauración'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRestore(false)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
              </>
            )}
          </div>

          {verifyResult && (
            <div
              role={verifyResult.valid ? 'status' : 'alert'}
              className={`rounded-md border px-3.5 py-3 text-xs space-y-1.5 ${
                verifyResult.valid
                  ? 'border-emerald-200 bg-emerald-50 text-[#065F46]'
                  : 'border-red-200 bg-red-50 text-[#991B1B]'
              }`}
            >
              <p className="font-semibold flex items-center gap-1.5">
                {verifyResult.valid ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                {verifyResult.valid
                  ? 'Copia verificada: formato, autenticación e integridad SQLite OK.'
                  : verifyResult.error}
              </p>
              {verifyResult.manifest && (
                <p className="font-mono text-[11px] opacity-90">
                  Creada: {formatDateTime(verifyResult.manifest.createdAt)} ·{' '}
                  {verifyResult.encrypted ? 'Cifrada' : 'Sin cifrar'} · paper v
                  {verifyResult.manifest.schemaVersions.paper} / evidence v
                  {verifyResult.manifest.schemaVersions.evidence} / security v
                  {verifyResult.manifest.schemaVersions.security}
                </p>
              )}
            </div>
          )}

          {restoreResult && (
            <p
              role={restoreResult.restored ? 'status' : 'alert'}
              className={`text-xs font-medium ${
                restoreResult.restored ? 'text-[#059669]' : 'text-[#DC2626]'
              }`}
            >
              {restoreResult.restored
                ? 'Restauración completada y verificada correctamente.'
                : restoreResult.error}
            </p>
          )}
        </section>
      </div>

      {/* Metadata: Identity / Migrations / Backups / Interrupted Tasks */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#0F172A] border-b border-slate-100 pb-2.5">
            Identidad y migraciones aplicadas
          </h2>
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-slate-500">Paquete</dt>
              <dd className="font-mono text-[#0F172A] mt-0.5">{status.appId}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Versión</dt>
              <dd className="font-mono text-[#0F172A] mt-0.5">{status.appVersion}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-slate-500">Firma Android</dt>
              <dd className="text-slate-700 mt-0.5">{status.signingStatus}</dd>
            </div>
          </dl>

          <div className="pt-2 border-t border-slate-100 divide-y divide-slate-100">
            {status.migrations.map((m) => (
              <div key={`${m.dbName}-${m.version}`} className="py-2 text-xs">
                <p className="font-mono font-medium text-[#0F172A]">
                  {m.dbName}.db · v{m.version}
                </p>
                <p className="text-slate-500">{m.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#0F172A] border-b border-slate-100 pb-2.5">
            Historial de respaldos ({status.backupHistory.length})
          </h2>
          {status.backupHistory.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              Aún no se han exportado ni verificado copias de seguridad.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[210px] overflow-y-auto">
              {status.backupHistory.map((b) => (
                <div key={b.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-[#0F172A] truncate">
                      <span className="font-mono uppercase text-[10px] text-[#1D4ED8] mr-1.5">
                        {b.action}
                      </span>
                      {b.fileName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {b.encrypted ? 'Cifrado' : 'Sin cifrar'} · {formatBytes(b.sizeBytes)} ·{' '}
                      {b.detail ?? b.status}
                    </p>
                  </div>
                  <span
                    className={`font-mono text-[10px] uppercase shrink-0 ${
                      b.status === 'ok' ? 'text-[#059669]' : 'text-[#DC2626]'
                    }`}
                  >
                    {b.status}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-[#0F172A] mb-1">
              Tareas interrumpidas ({status.interruptedTasks.length})
            </h3>
            {status.interruptedTasks.length === 0 ? (
              <p className="text-[11px] text-slate-500">Ninguna tarea pendiente de recuperación.</p>
            ) : (
              <ul className="space-y-1 text-[11px] text-[#D97706]">
                {status.interruptedTasks.map((t) => (
                  <li key={t.id} className="font-mono">
                    {t.kind} · {formatDateTime(t.startedAt)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Audit Log */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Registro de auditoría persistente ({filteredAudit.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
            {AUDIT_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setAuditFilter(f.id)}
                aria-pressed={auditFilter === f.id}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  auditFilter === f.id
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
          {filteredAudit.map((ev) => (
            <div
              key={ev.id}
              className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-xs hover:bg-slate-50/70"
            >
              <div className="min-w-0">
                <p className="font-medium text-[#0F172A]">
                  <span
                    className={`mr-2 font-mono uppercase text-[10px] ${
                      ev.severity === 'critical'
                        ? 'text-[#DC2626]'
                        : ev.severity === 'warning'
                        ? 'text-[#D97706]'
                        : 'text-[#1D4ED8]'
                    }`}
                  >
                    {ev.category}
                  </span>
                  {ev.message}
                </p>
                {ev.detail && <p className="mt-0.5 text-slate-500">{ev.detail}</p>}
              </div>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                {formatDateTime(ev.timestamp)}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
