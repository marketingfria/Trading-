import type {
  AuditEvent,
  BackupRestoreResult,
  BackupVerifyResult,
  SystemStatusSnapshot,
} from '../types/system';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new Error('No se pudo conectar con el backend local de Trading Inteligente.');
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Error del servidor (${response.status}).`;
    throw new Error(message);
  }

  return data as T;
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export const systemClient = {
  getStatus: () => requestJson<SystemStatusSnapshot>('/api/system/status'),

  runDiagnostics: () =>
    requestJson<SystemStatusSnapshot>('/api/system/diagnostics', {
      method: 'POST',
    }),

  getAudit: (category = 'todos', limit = 80) =>
    requestJson<{ events: AuditEvent[] }>(
      `/api/system/audit?category=${encodeURIComponent(category)}&limit=${encodeURIComponent(String(limit))}`
    ),

  async exportBackup(password?: string): Promise<{ blob: Blob; fileName: string; encrypted: boolean }> {
    const res = await fetch('/api/system/backups/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(password ? { password } : {}),
    });
    if (!res.ok) {
      let msg = `No se pudo exportar la copia (${res.status}).`;
      try {
        const data = await res.json();
        if (data?.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const fileName = res.headers.get('X-Backup-Filename') || 'trading-inteligente.tibak';
    const encrypted = res.headers.get('X-Backup-Encrypted') === '1';
    return { blob, fileName, encrypted };
  },

  async verifyBackup(
    fileBase64: string,
    fileName: string,
    password?: string
  ): Promise<BackupVerifyResult> {
    const res = await fetch('/api/system/backups/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileBase64, fileName, password }),
    });
    return (await res.json()) as BackupVerifyResult;
  },

  async restoreBackup(
    fileBase64: string,
    fileName: string,
    password?: string
  ): Promise<BackupRestoreResult> {
    const res = await fetch('/api/system/backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileBase64, fileName, password }),
    });
    return (await res.json()) as BackupRestoreResult;
  },

  getReleaseReadiness: () =>
    requestJson<import('../domain').ReleaseReadinessReport>('/api/system/release-readiness'),

  runReleaseCheck: () =>
    requestJson<import('../domain').ReleaseReadinessReport>('/api/system/release-readiness/check', {
      method: 'POST',
    }),

  async downloadReleaseManifest(): Promise<void> {
    const res = await fetch('/api/system/release-manifest');
    if (!res.ok) {
      throw new Error('No se pudo descargar el manifiesto de transición Android.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'release-manifest-1.0.0.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return 'Sin registro';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
