import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Menu, RefreshCw, X } from 'lucide-react';
import type { NavSection, SystemStatusSnapshot } from './types/system';
import type { EngineMarketSnapshot, SixAgentRunResult, TradingPair } from './domain';
import { systemClient } from './lib/systemClient';
import { AppSidebar } from './components/AppSidebar';
import { InicioView } from './components/InicioView';
import { MercadoView } from './components/MercadoView';
import { AgentesView } from './components/AgentesView';
import { CarteraPaperView } from './components/CarteraPaperView';
import { EstrategiasView } from './components/EstrategiasView';
import { SistemaView } from './components/SistemaView';
import type { PaperStateDto } from './lib/paperClient';

const SECTION_TITLES: Record<NavSection, string> = {
  inicio: 'Inicio',
  mercado: 'Mercado',
  agentes: 'Agentes',
  cartera: 'Cartera PAPER',
  estrategias: 'Estrategias',
  sistema: 'Sistema y seguridad',
};

export default function App() {
  const [status, setStatus] = useState<SystemStatusSnapshot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>('inicio');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  const [selectedPair, setSelectedPair] = useState<TradingPair>('BTC/USDT');
  const [marketSnapshot, setMarketSnapshot] = useState<EngineMarketSnapshot | null>(null);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [lastAgentRun, setLastAgentRun] = useState<SixAgentRunResult | null>(null);
  const [paperState, setPaperState] = useState<PaperStateDto | null>(null);

  const loadStatus = useCallback(async () => {
    setBootError(null);
    try {
      const snap = await systemClient.getStatus();
      setStatus(snap);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'No se pudo consultar el backend local.');
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const handleStatusUpdated = useCallback((next: SystemStatusSnapshot, message?: string) => {
    setStatus(next);
    if (message) {
      setNotice({ text: message, tone: 'info' });
    }
  }, []);

  const handleMarketUpdated = useCallback(
    (snap: EngineMarketSnapshot | null, err: string | null) => {
      setMarketSnapshot(snap);
      setMarketError(err);
    },
    []
  );

  const handleRunDiagnostics = useCallback(async () => {
    setBusy(true);
    try {
      const next = await systemClient.runDiagnostics();
      setStatus(next);
      setNotice({
        text: next.writesBlocked
          ? 'Diagnóstico con errores: escrituras bloqueadas.'
          : 'Diagnóstico completado: las 3 bases SQLite están íntegras.',
        tone: next.writesBlocked ? 'error' : 'info',
      });
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'No se pudo ejecutar el diagnóstico.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }, []);

  if (!status) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 text-center space-y-4">
          {bootError ? (
            <>
              <AlertCircle className="h-6 w-6 text-[#DC2626] mx-auto" aria-hidden="true" />
              <div className="space-y-1">
                <h1 className="text-sm font-semibold text-[#0F172A]">
                  Backend local no disponible
                </h1>
                <p className="text-xs text-slate-500">{bootError}</p>
              </div>
              <button
                type="button"
                onClick={() => void loadStatus()}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Reintentar conexión
              </button>
            </>
          ) : (
            <div className="space-y-1.5 py-2">
              <p className="font-display text-base font-bold text-[#0F172A]">
                Trading Inteligente
              </p>
              <p className="text-xs text-slate-500">
                INICIANDO · Comprobando integridad de SQLite...
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <AppSidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        systemState={status.state}
        appVersion={status.appVersion}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="lg:pl-[252px] flex min-h-screen flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 backdrop-blur px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Abrir menú de navegación"
              className="lg:hidden rounded-md p-2 -ml-2 text-slate-600 hover:bg-slate-100 hover:text-[#0F172A]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <p className="text-sm text-slate-500 truncate whitespace-nowrap">
              Trading Inteligente{' '}
              <span aria-hidden="true" className="mx-1.5 text-slate-300">
                /
              </span>
              <span className="font-medium text-[#0F172A]">
                {SECTION_TITLES[activeSection]}
              </span>
            </p>
          </div>

          <span className="hidden sm:inline font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            PAPER · {status.state} · Sin servidor · v1.0.0
          </span>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1240px] w-full mx-auto">
          {notice && (
            <div
              role={notice.tone === 'error' ? 'alert' : 'status'}
              className={`mb-5 flex items-center justify-between gap-3 rounded-md border px-4 py-2.5 text-xs ${
                notice.tone === 'error'
                  ? 'border-red-200 bg-red-50 text-[#991B1B]'
                  : 'border-slate-200 bg-white text-[#0F172A]'
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Cerrar aviso"
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {activeSection === 'inicio' && (
            <InicioView
              status={status}
              busy={busy}
              onRunDiagnostics={handleRunDiagnostics}
              onNavigate={setActiveSection}
              selectedPair={selectedPair}
              marketAvailable={marketSnapshot ? marketSnapshot.available : null}
              marketFresh={marketSnapshot?.reliableForAnalysis ?? false}
              marketError={marketError}
              lastSupervisorDecision={lastAgentRun?.envelopes.supervisor.data ?? null}
              paperCash={paperState?.account?.availableCash ?? null}
              paperBalanced={paperState?.invariant?.balanced ?? null}
            />
          )}

          {activeSection === 'mercado' && (
            <MercadoView
              selectedPair={selectedPair}
              onSelectPair={setSelectedPair}
              snapshot={marketSnapshot}
              onSnapshotUpdated={handleMarketUpdated}
            />
          )}

          {activeSection === 'agentes' && (
            <AgentesView
              selectedPair={selectedPair}
              onSelectPair={setSelectedPair}
              snapshot={marketSnapshot}
              onSnapshotUpdated={handleMarketUpdated}
              lastRun={lastAgentRun}
              onRunCompleted={setLastAgentRun}
            />
          )}

          {activeSection === 'cartera' && (
            <CarteraPaperView
              marketSnapshot={marketSnapshot}
              onPaperUpdated={setPaperState}
            />
          )}

          {activeSection === 'estrategias' && <EstrategiasView />}

          {activeSection === 'sistema' && (
            <SistemaView
              status={status}
              busy={busy}
              onRunDiagnostics={handleRunDiagnostics}
              onStatusUpdated={handleStatusUpdated}
            />
          )}
        </main>
      </div>
    </div>
  );
}
