import type {
  AutomationRecoverySummary,
  JobExecutionRecord,
  JobTriggerSource,
  ScheduledJobSpec,
  TradingPair,
  WorkManagerMapping,
} from '../domain';

export interface AutomationJobView {
  job: ScheduledJobSpec;
  workManager: WorkManagerMapping;
}

export interface AutomationStateDto {
  jobs: AutomationJobView[];
  recovery: AutomationRecoverySummary;
  recentExecutions: JobExecutionRecord[];
  permanentBackgroundProcess: false;
  pwaRule: string;
}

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
    throw new Error('No se pudo conectar con el servicio local de automatización.');
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Error de automatización (${response.status}).`;
    throw new Error(msg);
  }
  return data as T;
}

export const automationClient = {
  getState: () => requestJson<AutomationStateDto>('/api/automation/state'),

  reconcile: () =>
    requestJson<AutomationStateDto>('/api/automation/reconcile', {
      method: 'POST',
    }),

  updateJob: (
    jobId: string,
    patch: { intervalMinutes?: number; pair?: TradingPair; enabled?: boolean }
  ) =>
    requestJson<AutomationStateDto>(`/api/automation/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  runJob: (jobId: string, triggerSource: JobTriggerSource = 'manual') =>
    requestJson<{ execution: JobExecutionRecord; state: AutomationStateDto }>(
      `/api/automation/jobs/${encodeURIComponent(jobId)}/run`,
      {
        method: 'POST',
        body: JSON.stringify({ triggerSource }),
      }
    ),
};
