import React from 'react';
import {
  Activity,
  Bot,
  CandlestickChart,
  FlaskConical,
  Home,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import type { NavSection, SystemState } from '../types/system';

interface AppSidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  systemState: SystemState;
  appVersion: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: {
  id: NavSection;
  label: string;
  phaseHint?: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'inicio', label: 'Inicio', icon: Home },
  { id: 'mercado', label: 'Mercado', phaseHint: 'F3', icon: CandlestickChart },
  { id: 'agentes', label: 'Agentes', phaseHint: 'F4', icon: Bot },
  { id: 'cartera', label: 'Cartera PAPER', phaseHint: 'F5', icon: Wallet },
  { id: 'estrategias', label: 'Estrategias', phaseHint: 'F5', icon: FlaskConical },
  { id: 'sistema', label: 'Sistema y seguridad', phaseHint: 'v1.0', icon: ShieldCheck },
];

const STATE_COLOR: Record<SystemState, string> = {
  INICIANDO: 'text-slate-600',
  READY: 'text-[#059669]',
  ANALYZING: 'text-[#1D4ED8]',
  PAPER: 'text-[#059669]',
  PAUSED: 'text-[#D97706]',
  STOPPED: 'text-slate-600',
  DEGRADED: 'text-[#D97706]',
  ERROR: 'text-[#DC2626]',
};

export function AppSidebar({
  activeSection,
  onSelectSection,
  systemState,
  appVersion,
  mobileOpen,
  onCloseMobile,
}: AppSidebarProps) {
  const handleSelect = (id: NavSection) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200/80">
        <button
          type="button"
          onClick={() => handleSelect('inicio')}
          className="flex items-center gap-2.5 text-left rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#0F172A] text-white shrink-0">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <span className="block font-display text-sm font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
              Trading Inteligente
            </span>
            <span className="block font-mono text-[10px] text-slate-400">
              PAPER · LOCAL-FIRST
            </span>
          </div>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Cerrar menú"
          className="lg:hidden rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Navegación principal" className="flex-1 px-3 py-5 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8] ${
                isActive
                  ? 'bg-[#F1F5F9] text-[#0F172A]'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-[#0F172A]'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-[#1D4ED8]' : 'text-slate-400'}`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.phaseHint && (
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  {item.phaseHint}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 px-5 py-4 space-y-1.5">
        <p className="text-[11px] text-slate-500">Estado del sistema</p>
        <p className={`font-mono text-sm font-semibold tabular-nums ${STATE_COLOR[systemState]}`}>
          {systemState}
        </p>
        <p className="font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
          v{appVersion} · 3× SQLite
        </p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-[252px]">
        {navContent}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menú lateral"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="fixed inset-y-0 left-0 w-[268px] max-w-[85vw] shadow-xl">
            {navContent}
          </div>
        </div>
      )}
    </>
  );
}
