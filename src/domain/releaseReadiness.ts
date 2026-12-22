/**
 * Verificación pura de preparación Release v1.0.0 y transición a Android (Fase 7).
 * Cero dependencias de Node.js, Express, React ni llamadas de red (portable 1:1 a Kotlin/Python/CI).
 */

export const STABLE_PACKAGE_ID = 'com.tradinginteligente.paper';
export const RELEASE_VERSION = '1.0.0';

export type ReleaseCheckCategory =
  | 'identidad'
  | 'sqlite'
  | 'seguridad'
  | 'agentes'
  | 'plataforma';

export type ReleaseCheckSeverity = 'blocker' | 'recommended';

export interface ReleaseCheckItem {
  id: string;
  category: ReleaseCheckCategory;
  severity: ReleaseCheckSeverity;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ReleaseReadinessInput {
  appId: string;
  appVersion: string;
  mode: 'PAPER';
  writesBlocked: boolean;
  databases: {
    name: 'paper' | 'evidence' | 'security';
    integrityOk: boolean;
    foreignKeysOk: boolean;
    schemaVersion: number;
    expectedVersion: number;
  }[];
  holdoutLockedCount: number;
  totalStrategies: number;
  agentsCount: number;
  agentsWithRealOrderPermission: number;
  agentsRequiringRemoteServer: number;
  verifiedBackupCount: number;
  pwaManifestPresent: boolean;
  serviceWorkerPresent: boolean;
  androidManifestSpecPresent: boolean;
  androidGuidePresent: boolean;
}

export interface ReleaseReadinessReport {
  checkedAt: string;
  packageId: string;
  version: string;
  status: 'ready_for_android_build' | 'blocked';
  blockingFailures: number;
  recommendedWarnings: number;
  passedCount: number;
  totalCount: number;
  headline: string;
  honestNote: string;
  checks: ReleaseCheckItem[];
}

export interface AndroidPortMapEntry {
  sourceModule: string;
  targetLayer: string;
  androidTarget: string;
  phase: string;
}

export const ANDROID_PORT_MAP: AndroidPortMapEntry[] = [
  {
    sourceModule: 'src/domain/contracts.ts',
    targetLayer: 'Python 3.11 + Kotlin',
    androidTarget: 'bridge/contracts.py · model/Contracts.kt',
    phase: 'F2',
  },
  {
    sourceModule: 'src/domain/marketQuality.ts',
    targetLayer: 'Python 3.11 (Chaquopy)',
    androidTarget: 'engine/market_quality.py',
    phase: 'F3',
  },
  {
    sourceModule: 'src/domain/technicalEngine.ts',
    targetLayer: 'Python 3.11 (Chaquopy)',
    androidTarget: 'engine/technical.py',
    phase: 'F3',
  },
  {
    sourceModule: 'src/domain/multiTimeframe.ts',
    targetLayer: 'Python 3.11 (Chaquopy)',
    androidTarget: 'engine/multi_timeframe.py',
    phase: 'F3',
  },
  {
    sourceModule: 'src/domain/agentsEngine.ts',
    targetLayer: 'Python 3.11 (Chaquopy)',
    androidTarget: 'agents/pipeline.py (6 agentes)',
    phase: 'F4',
  },
  {
    sourceModule: 'src/domain/paperLedger.ts',
    targetLayer: 'Python 3.11 + SQLite',
    androidTarget: 'paper/ledger.py (paper.db v2)',
    phase: 'F5',
  },
  {
    sourceModule: 'src/domain/backtestEngine.ts',
    targetLayer: 'Python 3.11 + SQLite',
    androidTarget: 'evidence/backtest.py (evidence.db v2)',
    phase: 'F5',
  },
  {
    sourceModule: 'src/domain/automationScheduler.ts',
    targetLayer: 'Kotlin (Android)',
    androidTarget: 'work/TradingWorkScheduler.kt (WorkManager)',
    phase: 'F6',
  },
  {
    sourceModule: 'server/protection/*',
    targetLayer: 'Kotlin + SQLite + Keystore',
    androidTarget: 'storage/DbProtection.kt · BackupCrypto.kt',
    phase: 'F1',
  },
];

export function validateStablePackageId(appId: string): boolean {
  return appId === STABLE_PACKAGE_ID;
}

export function parseSemver(version: string): [number, number, number] | null {
  const clean = version.trim().split('-')[0];
  const parts = clean.split('.');
  if (parts.length !== 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return [nums[0], nums[1], nums[2]];
}

export function isVersionNonDecreasing(previous: string, next: string): boolean {
  const a = parseSemver(previous);
  const b = parseSemver(next);
  if (!a || !b) return false;
  if (b[0] !== a[0]) return b[0] > a[0];
  if (b[1] !== a[1]) return b[1] > a[1];
  return b[2] >= a[2];
}

export function evaluateReleaseReadiness(
  input: ReleaseReadinessInput,
  nowIso: string = new Date().toISOString()
): ReleaseReadinessReport {
  const allThreePresent =
    ['paper', 'evidence', 'security'].every((name) =>
      input.databases.some((d) => d.name === name)
    ) && input.databases.length === 3;

  const allDbsHealthy =
    allThreePresent &&
    input.databases.every((d) => d.integrityOk && d.foreignKeysOk) &&
    !input.writesBlocked;

  const allMigrationsCurrent =
    allThreePresent &&
    input.databases.every((d) => d.schemaVersion === d.expectedVersion && d.schemaVersion >= 2);

  const checks: ReleaseCheckItem[] = [
    {
      id: 'pkg-id',
      category: 'identidad',
      severity: 'blocker',
      label: 'Identidad de paquete estable',
      passed: validateStablePackageId(input.appId),
      detail: validateStablePackageId(input.appId)
        ? `Paquete fijado: ${input.appId}`
        : `Paquete inesperado (${input.appId}); debe mantenerse ${STABLE_PACKAGE_ID} para conservar SQLite al actualizar.`,
    },
    {
      id: 'semver-valid',
      category: 'identidad',
      severity: 'blocker',
      label: 'Versión semántica válida (PAPER)',
      passed: parseSemver(input.appVersion) !== null && input.mode === 'PAPER',
      detail: `Versión ${input.appVersion} · modo ${input.mode} exclusivamente.`,
    },
    {
      id: 'sqlite-integrity',
      category: 'sqlite',
      severity: 'blocker',
      label: 'Integridad SQLite ×3 y claves foráneas',
      passed: allDbsHealthy,
      detail: allDbsHealthy
        ? 'paper.db, evidence.db y security.db íntegras con FK activas y escrituras habilitadas.'
        : 'Una o más bases SQLite fallaron integridad, FK o tienen escrituras bloqueadas.',
    },
    {
      id: 'sqlite-migrations',
      category: 'sqlite',
      severity: 'blocker',
      label: 'Migraciones transaccionales v2 al día',
      passed: allMigrationsCurrent,
      detail: input.databases
        .map((d) => `${d.name} v${d.schemaVersion}/${d.expectedVersion}`)
        .join(' · '),
    },
    {
      id: 'holdout-lock',
      category: 'seguridad',
      severity: 'blocker',
      label: 'Protección Holdout activa',
      passed: input.totalStrategies > 0 && input.holdoutLockedCount === input.totalStrategies,
      detail: `${input.holdoutLockedCount}/${input.totalStrategies} estrategias con holdout_locked = 1.`,
    },
    {
      id: 'no-real-orders',
      category: 'agentes',
      severity: 'blocker',
      label: 'Seis agentes sin ejecución real ni servidor remoto',
      passed:
        input.agentsCount === 6 &&
        input.agentsWithRealOrderPermission === 0 &&
        input.agentsRequiringRemoteServer === 0,
      detail: `${input.agentsCount} agentes · ${input.agentsWithRealOrderPermission} con orden real · ${input.agentsRequiringRemoteServer} con dependencia remota.`,
    },
    {
      id: 'pwa-offline',
      category: 'plataforma',
      severity: 'blocker',
      label: 'Base PWA offline segura presente',
      passed: input.pwaManifestPresent && input.serviceWorkerPresent,
      detail:
        input.pwaManifestPresent && input.serviceWorkerPresent
          ? 'manifest.webmanifest y sw.js presentes (rutas /api/* excluidas de caché).'
          : 'Falta manifest.webmanifest o sw.js.',
    },
    {
      id: 'android-spec',
      category: 'plataforma',
      severity: 'blocker',
      label: 'Manifiesto de transición y guía Android',
      passed: input.androidManifestSpecPresent && input.androidGuidePresent,
      detail:
        input.androidManifestSpecPresent && input.androidGuidePresent
          ? 'release-manifest.json y ANDROID_RELEASE_GUIDE.md verificados en el repositorio.'
          : 'Falta la especificación o guía de empaquetado Android.',
    },
    {
      id: 'verified-backup',
      category: 'seguridad',
      severity: 'recommended',
      label: 'Copia de seguridad cifrada verificada',
      passed: input.verifiedBackupCount > 0,
      detail:
        input.verifiedBackupCount > 0
          ? `${input.verifiedBackupCount} copia(s) verificada(s) registrada(s) en security.db.`
          : 'Recomendado exportar y verificar al menos un archivo .tibak cifrado antes de actualizar.',
    },
  ];

  const blockingFailures = checks.filter((c) => c.severity === 'blocker' && !c.passed).length;
  const recommendedWarnings = checks.filter(
    (c) => c.severity === 'recommended' && !c.passed
  ).length;
  const passedCount = checks.filter((c) => c.passed).length;
  const status = blockingFailures === 0 ? 'ready_for_android_build' : 'blocked';

  return {
    checkedAt: nowIso,
    packageId: input.appId,
    version: input.appVersion,
    status,
    blockingFailures,
    recommendedWarnings,
    passedCount,
    totalCount: checks.length,
    headline:
      status === 'ready_for_android_build'
        ? `Versión ${input.appVersion} lista para empaquetado Android y firma externa.`
        : `Release bloqueado: ${blockingFailures} comprobación(es) crítica(s) pendiente(s).`,
    honestNote:
      'La firma del APK con keystore permanente y las pruebas en teléfono físico se ejecutan fuera de este entorno web (en tu equipo o GitHub Actions con secretos privados).',
    checks,
  };
}
