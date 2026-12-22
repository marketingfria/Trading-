import { AlertTriangle, ArrowUpRight, CheckCircle2, Database, RefreshCw } from 'lucide-react';
import type { NavSection, SystemStatusSnapshot } from '../types/system';
import type { SupervisorDecisionOutput } from '../domain';
import { formatBytes, formatDateTime } from '../lib/systemClient';

interface InicioViewProps {
  status: SystemStatusSnapshot;
  busy: boolean;
  onRunDiagnostics: () => Promise<void>;
  onNavigate: (section: NavSection) => void;
  selectedPair: string;
  marketAvailable: boolean | null;
  marketFresh: boolean;
  marketError: string | null;
  lastSupervisorDecision: SupervisorDecisionOutput | null;
  paperCash: number | null;
  paperBalanced: boolean | null;
}

const STATE_COLOR: Record<SystemStatusSnapshot['state'], string> = {
  INICIANDO: 'text-slate-600',
  READY: 'text-[#059669]',
  ANALYZING: 'text-[#1D4ED8]',
  PAPER: 'text-[#059669]',
  PAUSED: 'text-[#D97706]',
  STOPPED: 'text-slate-600',
  DEGRADED: 'text-[#D97706]',
  ERROR: 'text-[#DC2626]',
};

export function InicioView({
  status,
  busy,
  onRunDiagnostics,
  onNavigate,
  selectedPair,
  marketAvailable,
  marketFresh,
  marketError,
  lastSupervisorDecision,
  paperCash,
  paperBalanced,
}: InicioViewProps) {
  const allDbsOk = status.databases.every((db) => db.integrityOk && db.foreignKeysOk);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            Panel principal
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Modo PAPER exclusivamente · {status.stateReason}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRunDiagnostics()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          Ejecutar diagnóstico
        </button>
      </div>

      {status.writesBlocked && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#991B1B]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#DC2626] shrink-0" aria-hidden="true" />
            <span>
              Escrituras bloqueadas por fallo de integridad SQLite. Ve a Sistema y seguridad para restaurar una copia verificada.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('sistema')}
            className="font-semibold underline whitespace-nowrap"
          >
            Abrir recuperación
          </button>
        </div>
      )}

      {/* Honest live state KPI row */}
      <section
        aria-label="Estado operativo del sistema"
        className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden"
      >
        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs text-slate-500">Estado general</p>
          <p className={`mt-1 font-mono text-xl font-semibold tabular-nums ${STATE_COLOR[status.state]}`}>
            {status.state}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            Modo: {status.mode}
          </p>
        </div>

        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs text-slate-500">Motor local / SQLite</p>
          <p
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              allDbsOk ? 'text-[#059669]' : 'text-[#DC2626]'
            }`}
          >
            {allDbsOk ? '3 / 3 OK' : 'Con alertas'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            paper · evidence · security
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('mercado')}
          className="bg-white p-4 sm:p-5 text-left hover:bg-slate-50/70 transition-colors"
        >
          <p className="text-xs text-slate-500">Datos públicos ({selectedPair})</p>
          <p
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              marketAvailable === true && marketFresh
                ? 'text-[#059669]'
                : marketAvailable === true
                  ? 'text-[#D97706]'
                  : marketError
                    ? 'text-[#D97706]'
                    : 'text-[#1D4ED8]'
            }`}
          >
            {marketAvailable === true
              ? marketFresh
                ? 'Activos'
                : 'Revisar'
              : marketError
                ? 'Sin red'
                : 'Abrir motor'}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {marketAvailable === true
              ? marketFresh
                ? 'Velas cerradas verificadas'
                : 'Hay temporalidades con aviso'
              : marketError
                ? 'No se usan datos antiguos'
                : 'Consulta pública (Fase 3)'}
          </p>
        </button>

        <div className="bg-white p-4 sm:p-5">
          <p className="text-xs text-slate-500">Último diagnóstico</p>
          <p className="mt-1 font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
            {formatDateTime(status.lastDiagnosticAt)}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            {status.interruptedTasks.length} tarea(s) interrumpida(s)
          </p>
        </div>
      </section>

      {/* Main grid: SQLite stores + Roadmap */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 items-start">
        <section className="xl:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Almacenes SQLite separados
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Cada dominio conserva su propia base de datos con migraciones y verificación independientes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sistema')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0 mt-0.5"
            >
              Gestionar
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {status.databases.map((db) => (
              <div key={db.name} className="px-5 py-4 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <Database className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-mono text-sm font-semibold text-[#0F172A]">
                      {db.fileName}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">{db.purpose}</p>
                  </div>
                </div>
                <div className="text-right font-mono text-xs tabular-nums shrink-0 whitespace-nowrap">
                  <p className={db.integrityOk ? 'text-[#059669] font-semibold' : 'text-[#DC2626] font-semibold'}>
                    {db.integrityOk ? 'Íntegra' : 'Error'} · v{db.schemaVersion}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {db.tableCount} tablas · {formatBytes(db.sizeBytes)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="xl:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-[#0F172A]">Plan de construcción (7 fases)</h2>
            <p className="text-xs text-slate-500">
              {status.phases.filter((p) => p.status === 'completada').length} / {status.phases.length} completadas y auditadas · v{status.appVersion}.
            </p>
          </div>
          <ol className="divide-y divide-slate-100">
            {status.phases.map((p) => (
              <li key={p.phase} className="px-5 py-3 flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-[#0F172A]">
                    <span className="font-mono text-slate-400 mr-1.5">F{p.phase}</span>
                    {p.name}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{p.summary}</p>
                </div>
                <span
                  className={`font-mono text-[10px] uppercase shrink-0 mt-0.5 ${
                    p.status === 'completada'
                      ? 'text-[#059669] font-semibold'
                      : p.status === 'siguiente'
                      ? 'text-[#1D4ED8] font-semibold'
                      : 'text-slate-400'
                  }`}
                >
                  {p.status === 'completada' ? (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Auditada
                    </span>
                  ) : p.status === 'siguiente' ? (
                    'Siguiente'
                  ) : (
                    'Pendiente'
                  )}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {/* Honest status footer for unstarted modules */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-[#0F172A] mb-3">
          Estado de coordinación, cartera y estrategias
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <p className="font-medium text-[#0F172A]">Seis agentes</p>
            {lastSupervisorDecision ? (
              <p className="mt-0.5 text-slate-500">
                {lastSupervisorDecision.pair}:{' '}
                <span className="font-mono font-semibold text-[#0F172A]">
                  {lastSupervisorDecision.decision}
                </span>{' '}
                ({lastSupervisorDecision.execution}).{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('agentes')}
                  className="text-[#1D4ED8] hover:underline"
                >
                  Ver reporte
                </button>
              </p>
            ) : (
              <p className="mt-0.5 text-slate-500">
                Motor activo (F4). Decisión por defecto:{' '}
                <span className="font-mono font-semibold text-slate-700">WAIT</span>.{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('agentes')}
                  className="text-[#1D4ED8] hover:underline"
                >
                  Ejecutar ciclo
                </button>
              </p>
            )}
          </div>
          <div>
            <p className="font-medium text-[#0F172A]">Cartera PAPER</p>
            <p className="mt-0.5 text-slate-500">
              {paperCash !== null ? (
                <>
                  Disponible:{' '}
                  <span className="font-mono font-semibold text-[#0F172A]">
                    {paperCash.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
                  </span>{' '}
                  ({paperBalanced ? 'cuadrada' : 'revisar'}).{' '}
                </>
              ) : (
                <>Almacén <span className="font-mono">paper.db</span> v2 operativo. </>
              )}
              <button
                type="button"
                onClick={() => onNavigate('cartera')}
                className="text-[#1D4ED8] hover:underline"
              >
                Gestionar
              </button>
            </p>
          </div>
          <div>
            <p className="font-medium text-[#0F172A]">Estrategias y Holdout</p>
            <p className="mt-0.5 text-slate-500">
              <span className="font-mono">evidence.db</span> v2 con <span className="font-mono">holdout_locked = 1</span>.{' '}
              <button
                type="button"
                onClick={() => onNavigate('estrategias')}
                className="text-[#1D4ED8] hover:underline"
              >
                Evaluar
              </button>
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
