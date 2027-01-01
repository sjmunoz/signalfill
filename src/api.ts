import type {
  AiMode,
  BillingInterval,
  CallProvider,
  CrmObjectType,
  HubSpotPropertySummary,
  HubspotWriteMode,
  PlanId,
  ValueType,
  WorkspaceState
} from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    ...init
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export function fetchWorkspaceState(id = 'default'): Promise<WorkspaceState> {
  return requestJson<WorkspaceState>(`/api/workspaces/${encodeURIComponent(id)}`);
}

export function signupWithPassword(input: {
  name: string;
  companyName?: string;
  email: string;
  password: string;
  starterPack: 'meddpicc' | 'marketing_ops';
}): Promise<WorkspaceState> {
  return requestJson<WorkspaceState>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function loginWithPassword(input: {
  email: string;
  password: string;
}): Promise<WorkspaceState> {
  return requestJson<WorkspaceState>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function logoutSession(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
}

export function loginDemoGoogle(input?: {
  email?: string;
  name?: string;
}): Promise<WorkspaceState> {
  return requestJson<WorkspaceState>('/api/auth/google/demo', {
    method: 'POST',
    body: JSON.stringify(input ?? {})
  });
}

export function signupTrial(input: {
  name: string;
  email: string;
  starterPack: 'meddpicc' | 'marketing_ops';
}): Promise<WorkspaceState> {
  return requestJson<WorkspaceState>('/api/trial-signup', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function startCheckout(
  workspaceId: string,
  planId: PlanId,
  interval: BillingInterval = 'annual'
): Promise<{
  mode: 'stripe' | 'sandbox';
  checkoutUrl: string | null;
  state: WorkspaceState;
}> {
  return requestJson('/api/billing/checkout', {
    method: 'POST',
    body: JSON.stringify({ workspaceId, planId, interval })
  });
}

export function openBillingPortal(workspaceId: string): Promise<{ url: string }> {
  return requestJson('/api/billing/portal', {
    method: 'POST',
    body: JSON.stringify({ workspaceId })
  });
}

export function updateWorkspace(
  id: string,
  patch: Partial<{
    name: string;
    planId: PlanId;
    aiMode: AiMode;
    byokApiKey: string | null;
    hubspotToken: string | null;
    hubspotSandboxMode: boolean;
    hubspotWriteMode: HubspotWriteMode;
    requireWebhookSecret: boolean;
    syncPaused: boolean;
    hardStopAtLimit: boolean;
    onboardingStep: number;
    rotateSecret: boolean;
  }>
): Promise<WorkspaceState> {
  return requestJson<WorkspaceState>(`/api/workspaces/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch)
  });
}

export function testHubSpotConnection(
  id: string,
  token: string
): Promise<{
  ok: boolean;
  portalLabel: string;
  propertyCount?: number;
  error?: string;
  state: WorkspaceState;
}> {
  return requestJson(`/api/workspaces/${encodeURIComponent(id)}/hubspot/test`, {
    method: 'POST',
    body: JSON.stringify({ token })
  });
}

export function fetchHubSpotProperties(
  id: string,
  object: CrmObjectType
): Promise<{
  crmObject: CrmObjectType;
  sandbox: boolean;
  properties: HubSpotPropertySummary[];
}> {
  return requestJson(
    `/api/workspaces/${encodeURIComponent(id)}/hubspot/properties?object=${encodeURIComponent(object)}`
  );
}

export function createHubSpotPair(
  id: string,
  input: {
    crmObject: CrmObjectType;
    label: string;
    valueProperty: string;
    reasonProperty: string;
  }
): Promise<{ ok: boolean; sandbox: boolean; message: string }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(id)}/hubspot/property-pair`, {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function createRule(
  id: string,
  input: {
    name: string;
    crmObject: CrmObjectType;
    valueProperty: string;
    reasonProperty: string;
    valueType: ValueType;
    enumOptions: string[];
    prompt: string;
  }
): Promise<{ state: WorkspaceState }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(id)}/rules`, {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export function toggleRule(
  id: string,
  ruleId: string,
  enabled: boolean
): Promise<{ state: WorkspaceState }> {
  return requestJson(
    `/api/workspaces/${encodeURIComponent(id)}/rules/${encodeURIComponent(ruleId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ enabled })
    }
  );
}

export function updateRulePrompt(
  id: string,
  ruleId: string,
  prompt: string
): Promise<{ state: WorkspaceState }> {
  return requestJson(
    `/api/workspaces/${encodeURIComponent(id)}/rules/${encodeURIComponent(ruleId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ prompt })
    }
  );
}

export function applyPromptSuggestion(
  id: string,
  suggestionId: string
): Promise<{ state: WorkspaceState }> {
  return requestJson(
    `/api/workspaces/${encodeURIComponent(id)}/suggestions/${encodeURIComponent(suggestionId)}/apply`,
    { method: 'POST' }
  );
}

export function dismissPromptSuggestion(
  id: string,
  suggestionId: string
): Promise<{ state: WorkspaceState }> {
  return requestJson(
    `/api/workspaces/${encodeURIComponent(id)}/suggestions/${encodeURIComponent(suggestionId)}/dismiss`,
    { method: 'POST' }
  );
}

export function fetchExportBundle(id: string): Promise<Record<string, unknown>> {
  return requestJson(`/api/workspaces/${encodeURIComponent(id)}/export`);
}

export function deleteRule(id: string, ruleId: string): Promise<{ state: WorkspaceState }> {
  return requestJson(
    `/api/workspaces/${encodeURIComponent(id)}/rules/${encodeURIComponent(ruleId)}`,
    {
      method: 'DELETE'
    }
  );
}

export function importRulesJson(
  id: string,
  rules: Array<Record<string, unknown>>
): Promise<{ added: number; skipped: string[]; state: WorkspaceState }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(id)}/rules/import`, {
    method: 'POST',
    body: JSON.stringify({ rules })
  });
}

export function loadStarterPack(
  id: string,
  pack: 'meddpicc' | 'marketing_ops'
): Promise<{ added: number; state: WorkspaceState }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(id)}/rules/pack`, {
    method: 'POST',
    body: JSON.stringify({ pack })
  });
}

export function simulateCall(
  id: string,
  provider: CallProvider,
  payload?: Record<string, unknown>
): Promise<{ call: WorkspaceState['calls'][number]; state: WorkspaceState }> {
  return requestJson(`/api/workspaces/${encodeURIComponent(id)}/simulate-call`, {
    method: 'POST',
    body: JSON.stringify({ provider, payload })
  });
}

export async function fetchDiscoveryText(path: string): Promise<string> {
  const res = await fetch(path);
  return res.text();
}
