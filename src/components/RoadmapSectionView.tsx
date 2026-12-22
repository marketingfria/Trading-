import type { NavSection } from '../types/system';
import {
  AGENT_REGISTRY,
  CONTRACT_VERSION,
  DOMAIN_MODULES,
  SUPPORTED_PAIRS,
  TIMEFRAME_ORDER,
  TIMEFRAME_SPECS,
} from '../domain';

export function RoadmapSectionView({
  section,
}: {
  section: Exclude<NavSection, 'inicio' | 'sistema'>;
}) {
  if (section === 'agentes') {
    return (
      <div className="space-y-6">
        <div className="border-b border-slate-200 pb-4">
          <p className="font-mono text-xs font-medium text-[#1D4ED8]">
            Contratos v{CONTRACT_VERSION} auditados (F2) · Lógica activa en Fase 4
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
            Centro de inteligencia (6 agentes)
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Contratos puros sin servidor remoto ni permisos de ejecución real. Compatibles 1:1 con Kotlin/Python.
          </p>
        </div>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 pl-5 pr-3 font-medium">Agente</th>
                  <th className="py-2.5 px-3 font-medium">Depende de</th>
                  <th className="py-2.5 px-3 font-medium">Responsabilidad</th>
                  <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">Ejecución real</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {AGENT_REGISTRY.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3.5 pl-5 pr-3">
                      <span className="block font-medium text-[#0F172A]">{a.name}</span>
                      <span className="mt-0.5 block font-mono text-[11px] text-slate-400">
                        {a.domain}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 font-mono text-[11px] leading-snug text-slate-500 max-w-[180px]">
                      {a.dependsOn.length > 0 ? a.dependsOn.join(', ') : '—'}
                    </td>
                    <td className="py-3.5 px-3 text-slate-600 leading-relaxed">
                      {a.responsibility}
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right font-mono text-[#DC2626] whitespace-nowrap">
                      Bloqueada
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-xs">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Invariantes verificados del Supervisor (Fase 2)
          </h2>
          <p className="text-slate-600 leading-relaxed">
            El validador <span className="font-mono">validateSupervisorDecision</span> impide emitir{' '}
            <span className="font-mono font-semibold text-[#0F172A]">APPROVED</span> o{' '}
            <span className="font-mono font-semibold text-[#0F172A]">PAPER_ALLOWED</span> si algún agente previo falló, hay incidencias bloqueantes, costes desconocidos o falta confirmación multitemporal. Por defecto, la decisión siempre es{' '}
            <span className="font-mono font-semibold text-[#0F172A]">WAIT / NOT_AUTHORIZED</span>.
          </p>
        </section>
      </div>
    );
  }

  if (section === 'mercado') {
    return (
      <div className="space-y-6">
        <div className="border-b border-slate-200 pb-4">
          <p className="font-mono text-xs font-medium text-[#1D4ED8]">
            Contratos v{CONTRACT_VERSION} auditados (F2) · Ingesta en Fase 3
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
            Mercado y análisis técnico
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Validación estricta de velas cerradas, continuidad y frescura sin depender de servidores propios.
          </p>
        </div>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Temporalidades registradas ({TIMEFRAME_ORDER.length})
            </h2>
            <span className="font-mono text-xs text-slate-500">
              Pares: {SUPPORTED_PAIRS.join(' · ')}
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {TIMEFRAME_ORDER.map((tf) => {
              const spec = TIMEFRAME_SPECS[tf];
              return (
                <div
                  key={tf}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                >
                  <div className="flex items-baseline gap-4">
                    <span className="font-mono text-sm font-semibold text-[#0F172A] w-10">{tf}</span>
                    <span className="text-slate-700">{spec.role}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    Frescura máx.: {Math.round(spec.maxStaleMs / 60000)} min
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <p className="text-xs text-slate-500">
          Ninguna cotización antigua o ficticia se muestra aquí. La consulta pública y los indicadores técnicos se habilitarán en la Fase 3.
        </p>
      </div>
    );
  }

  if (section === 'cartera') {
    return (
      <div className="space-y-6">
        <div className="border-b border-slate-200 pb-4">
          <p className="font-mono text-xs font-medium text-[#1D4ED8]">
            Contratos v{CONTRACT_VERSION} auditados (F2) · Ejecución en Fase 5
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
            Cartera PAPER
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Contabilidad virtual local con invariante auditado y ciclo de vida separado.
          </p>
        </div>

        <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
          <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-6">
            <p className="sm:w-52 shrink-0 text-sm font-medium text-[#0F172A]">Ecuación contable</p>
            <p className="font-mono text-slate-700 leading-relaxed">
              Saldo inicial + depósitos virtuales − compras + ventas − costes = efectivo disponible
            </p>
          </div>
          <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-6">
            <p className="sm:w-52 shrink-0 text-sm font-medium text-[#0F172A]">Ciclo de orden</p>
            <p className="font-mono text-slate-700">
              intent → pending_order → fill → position → closed
            </p>
          </div>
          <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-6">
            <p className="sm:w-52 shrink-0 text-sm font-medium text-[#0F172A]">Persistencia</p>
            <p className="text-slate-600">
              Almacén aislado <span className="font-mono">paper.db</span> (v1) operativo con restricciones CHECK y claves foráneas.
            </p>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-[#0F172A]">Mapa modular sin servidor</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {DOMAIN_MODULES.map((m) => (
              <div key={m.name} className="px-5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-[#0F172A]">{m.name}</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-slate-500">{m.target}</span>
                </div>
                <span
                  className={`font-mono text-[10px] uppercase shrink-0 ${
                    m.status === 'activa' ? 'text-[#059669] font-semibold' : 'text-slate-400'
                  }`}
                >
                  {m.status === 'activa' ? 'Activa' : m.status.replace('_', ' ')}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  // estrategias
  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <p className="font-mono text-xs font-medium text-[#1D4ED8]">
          Contratos v{CONTRACT_VERSION} auditados (F2) · Evaluación en Fase 5
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
          Estrategias y evidencias
        </h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Registro versionado con protección Holdout verificada por contrato.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-6">
          <p className="sm:w-52 shrink-0 text-sm font-medium text-[#0F172A]">Bloqueo Holdout</p>
          <p className="text-slate-600 leading-relaxed">
            El validador <span className="font-mono">validateHoldoutMutation</span> bloquea cualquier ajuste de parámetros sobre la partición <span className="font-mono">holdout</span> mientras <span className="font-mono">holdout_locked = 1</span>.
          </p>
        </div>
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-6">
          <p className="sm:w-52 shrink-0 text-sm font-medium text-[#0F172A]">Particiones exigidas</p>
          <p className="font-mono text-slate-700">in_sample → out_of_sample → holdout</p>
        </div>
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-6">
          <p className="sm:w-52 shrink-0 text-sm font-medium text-[#0F172A]">Almacén aislado</p>
          <p className="text-slate-600">
            Tablas <span className="font-mono">strategies</span> y <span className="font-mono">evaluation_evidence</span> ya verificadas en <span className="font-mono">evidence.db</span> (v1).
          </p>
        </div>
      </section>
    </div>
  );
}
