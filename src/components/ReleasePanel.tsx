import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  PackageCheck,
  RefreshCw,
} from 'lucide-react';
import {
  ANDROID_PORT_MAP,
  type ReleaseReadinessReport,
} from '../domain';
import { formatDateTime, systemClient } from '../lib/systemClient';

interface ReleasePanelProps {
  onAuditChanged?: () => Promise<void>;
}

export function ReleasePanel({ onAuditChanged }: ReleasePanelProps) {
  const [report, setReport] = useState<ReleaseReadinessReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const next = await systemClient.getReleaseReadiness();
      setReport(next);
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'No se pudo evaluar la preparación Release.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleRunCheck = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      const next = await systemClient.runReleaseCheck();
      setReport(next);
      setFeedback({
        text: `Verificación registrada en auditoría (${formatDateTime(next.checkedAt)}).`,
        tone: 'ok',
      });
      await onAuditChanged?.();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'No se pudo registrar la verificación.',
        tone: 'error',
      });
    } finally {
      setChecking(false);
    }
  };

  const handleDownloadManifest = async () => {
    setDownloading(true);
    setFeedback(null);
    try {
      await systemClient.downloadReleaseManifest();
      setFeedback({
        text: 'Manifiesto release-manifest-1.0.0.json descargado.',
        tone: 'ok',
      });
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'No se pudo descargar el manifiesto.',
        tone: 'error',
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section
      aria-label="Preparación Release y empaquetado Android"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A] flex items-center gap-2">
            <PackageCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />
            Release v1.0.0 y transición a Android (Fase 7)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Verificación previa al empaquetado <span className="font-mono">Kotlin · Chaquopy · Python 3.11 · SQLite</span> con firma externa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadManifest()}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Descargar manifiesto JSON
          </button>

          <button
            type="button"
            onClick={() => void handleRunCheck()}
            disabled={checking || loading}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
            Verificar Release ahora
          </button>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {loading && !report ? (
          <p className="text-xs text-slate-500 py-2">Evaluando controles de lanzamiento v1.0.0...</p>
        ) : report ? (
          <>
            <div
              className={`rounded-md border px-4 py-3 text-xs flex flex-wrap items-start justify-between gap-3 ${
                report.status === 'ready_for_android_build'
                  ? 'border-emerald-200 bg-emerald-50 text-[#065F46]'
                  : 'border-red-200 bg-red-50 text-[#991B1B]'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {report.status === 'ready_for_android_build' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className="font-semibold">{report.headline}</p>
                  <p className="mt-0.5 opacity-90">{report.honestNote}</p>
                </div>
              </div>
              <span className="font-mono text-[11px] tabular-nums pl-6 sm:pl-0">
                {report.passedCount}/{report.totalCount} OK · {report.blockingFailures} bloq. ·{' '}
                {report.recommendedWarnings} avisos
              </span>
            </div>

            {feedback && (
              <p
                role={feedback.tone === 'error' ? 'alert' : 'status'}
                className={`text-xs font-medium ${
                  feedback.tone === 'error' ? 'text-[#DC2626]' : 'text-[#059669]'
                }`}
              >
                {feedback.text}
              </p>
            )}

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
              {report.checks.map((item) => (
                <div
                  key={item.id}
                  className="px-4 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-[#0F172A]">{item.label}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{item.detail}</p>
                  </div>
                  <span
                    className={`font-mono text-[10px] font-semibold uppercase whitespace-nowrap shrink-0 mt-0.5 ${
                      item.passed
                        ? 'text-[#059669]'
                        : item.severity === 'blocker'
                          ? 'text-[#DC2626]'
                          : 'text-[#D97706]'
                    }`}
                  >
                    {item.passed
                      ? 'OK'
                      : item.severity === 'blocker'
                        ? 'BLOQUEADOR'
                        : 'RECOMENDADO'}
                  </span>
                </div>
              ))}
            </div>

            <div className="pt-1">
              <button
                type="button"
                aria-expanded={showMap}
                onClick={() => setShowMap((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                Mapa de migración 1:1 a Android (Kotlin / Python 3.11)
                {showMap ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              {showMap && (
                <div className="mt-3 overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 text-[11px] text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-medium">Módulo actual</th>
                        <th className="py-2 px-3 font-medium">Capa Android</th>
                        <th className="py-2 px-3 font-medium">Destino equivalente</th>
                        <th className="py-2 px-3 font-medium text-right">Fase</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                      {ANDROID_PORT_MAP.map((row) => (
                        <tr key={row.sourceModule} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3 text-[#0F172A] whitespace-nowrap">{row.sourceModule}</td>
                          <td className="py-2 px-3 text-slate-600 font-sans whitespace-nowrap">{row.targetLayer}</td>
                          <td className="py-2 px-3 text-slate-600">{row.androidTarget}</td>
                          <td className="py-2 px-3 text-right text-[#059669]">{row.phase}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
