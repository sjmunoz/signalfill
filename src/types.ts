export type PlanId = 'trial' | 'autopilot' | 'growth' | 'scale';
export type BillingInterval = 'annual' | 'monthly';
export type CallProvider =
  | 'gong'
  | 'fathom'
  | 'fireflies'
  | 'chorus'
  | 'grain'
  | 'avoma'
  | 'google_meet'
  | 'generic';
export type AiMode =
  | 'managed_hydrogen'
  | 'managed_sonnet'
  | 'byok_gemini'
  | 'byok_anthropic'
  | 'byok_openai'
  | 'sandbox';
export type CrmObjectType = 'deals' | 'contacts' | 'companies';
export type ValueType = 'string' | 'enum' | 'number' | 'boolean';
export type HubspotWriteMode = 'live_write' | 'fill_empty_only' | 'dry_run';

export interface UserAccount {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  authProvider: 'email' | 'google';
  defaultWorkspaceId: string;
  createdAt: string;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  priceMonthlyUsd: number;
  priceMonthlyBillingUsd: number;
  trialDays: number;
  includedManagedCalls: number;
  byokCallsLimit: number | null;
  maxRules: number | null;
  maxTranscriptChars: number;
  maxMonthlyAiCostUsd: number;
  overagePerCallUsd: number;
  tagline: string;
  features: string[];
}

export interface Workspace {
  id: string;
  name: string;
  email: string;
  planId: PlanId;
  subscriptionStatus: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  aiMode: AiMode;
  byokApiKeyMasked: string | null;
  hasByokApiKey: boolean;
  hubspotConnected: boolean;
  hubspotSandboxMode: boolean;
  hubspotWriteMode: HubspotWriteMode;
  hubspotPortalLabel: string | null;
  webhookToken: string;
  webhookSecret: string;
  requireWebhookSecret: boolean;
  syncPaused: boolean;
  callsUsedThisMonth: number;
  tokensUsedThisMonth: number;
  estimatedAiCostUsdThisMonth: number;
  usagePeriodStart: string;
  hardStopAtLimit: boolean;
  onboardingStep: number;
  createdAt: string;
}

export interface ExtractionRule {
  id: string;
  workspaceId: string;
  name: string;
  crmObject: CrmObjectType;
  valueProperty: string;
  reasonProperty: string;
  valueType: ValueType;
  enumOptions: string[];
  prompt: string;
  enabled: boolean;
  createdAt: string;
}

export interface ExtractedFieldResult {
  ruleId: string;
  ruleName: string;
  crmObject: CrmObjectType;
  valueProperty: string;
  reasonProperty: string;
  value: string | number | boolean | null;
  reason: string;
  quote: string | null;
  confidence: number;
}

export interface CallLog {
  id: string;
  workspaceId: string;
  externalCallId: string;
  provider: CallProvider;
  meetingTitle: string;
  participants: string[];
  crmObject: CrmObjectType;
  crmRecordId: string | null;
  durationMinutes: number;
  transcriptExcerpt: string;
  status:
    | 'synced'
    | 'sandbox_synced'
    | 'dry_run'
    | 'paused'
    | 'backfill_blocked'
    | 'quota_blocked'
    | 'failed';
  aiModeUsed: AiMode;
  modelUsed: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  results: ExtractedFieldResult[];
  hubspotResponseSummary: string;
  errorMessage: string | null;
  createdAt: string;
}

export interface HubSpotPropertySummary {
  name: string;
  label: string;
  type: string;
  fieldType: string;
}

export interface PromptSuggestion {
  id: string;
  workspaceId: string;
  ruleId: string;
  valueProperty: string;
  currentPrompt: string;
  suggestedPrompt: string;
  diagnosis: string;
  authorAgent: string;
  status: 'pending' | 'applied' | 'dismissed';
  createdAt: string;
}

export interface WorkspaceState {
  user: UserAccount | null;
  integrations: {
    googleOAuthConfigured: boolean;
    stripeConfigured: boolean;
    managedHydrogenConfigured: boolean;
    managedSonnetConfigured: boolean;
  };
  workspace: Workspace;
  plan: PlanDefinition;
  monthlyCallLimit: number | null;
  isByok: boolean;
  rules: ExtractionRule[];
  calls: CallLog[];
  suggestions: PromptSuggestion[];
  plans: PlanDefinition[];
  starterPacks: string[];
}
