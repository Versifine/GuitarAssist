import type { AppState, LogEntry, Plan, PlanDiff, ServerInfo } from '../types';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = Array.isArray(data.errors)
      ? data.errors.join('\n')
      : data.error || `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function fetchState(): Promise<AppState> {
  return jsonFetch<AppState>('/api/state');
}

export function fetchServerInfo(): Promise<ServerInfo> {
  return jsonFetch<ServerInfo>('/api/server-info');
}

export function createLog(payload: Omit<LogEntry, 'id' | 'timestamp' | 'date'> & { date?: string }) {
  return jsonFetch<{ ok: boolean; entry: LogEntry; logs: AppState['logs']; summary: AppState['summary'] }>(
    '/api/logs',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function deleteLog(id: string) {
  return jsonFetch<{ ok: boolean; logs: AppState['logs']; summary: AppState['summary'] }>(
    `/api/logs/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );
}

export function fetchBrief(): Promise<{ markdown: string; exportedAt: string }> {
  return jsonFetch('/api/export/brief');
}

export function fetchBundleJson(): Promise<Record<string, unknown>> {
  return jsonFetch('/api/export/bundle');
}

export function importPlan(planJson: unknown, dryRun: boolean) {
  return jsonFetch<{
    valid: boolean;
    dryRun?: boolean;
    applied?: boolean;
    backupPath?: string | null;
    diff: PlanDiff;
    plan?: Plan;
    summary?: AppState['summary'];
  }>(`/api/import/plan?dryRun=${dryRun ? 'true' : 'false'}`, {
    method: 'POST',
    body: JSON.stringify(planJson),
  });
}

export function importBundle(bundleJson: unknown, dryRun: boolean) {
  return jsonFetch<{
    valid: boolean;
    dryRun?: boolean;
    applied?: boolean;
    diff: { planDiff: PlanDiff; logsCount: { before: number; after: number } };
    profile?: AppState['profile'];
    plan?: AppState['plan'];
    logs?: AppState['logs'];
    summary?: AppState['summary'];
  }>(`/api/import/bundle?dryRun=${dryRun ? 'true' : 'false'}`, {
    method: 'POST',
    body: JSON.stringify(bundleJson),
  });
}
