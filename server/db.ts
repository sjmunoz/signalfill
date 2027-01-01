import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decryptSecret, encryptSecret } from './security.js';
import type {
  AiMode,
  CallLog,
  CrmObjectType,
  ExtractionRule,
  HubspotWriteMode,
  PlanId,
  PromptSuggestion,
  ValueType,
  Workspace,
  WorkspaceSecretsRow
} from './types.js';

let db: DatabaseSync | null = null;

export function getDbPath(): string {
  return process.env.SIGNALFILL_DB_PATH || path.resolve(process.cwd(), 'data', 'signalfill.db');
}

export function getDb(): DatabaseSync {
  if (db) return db;
  const dbPath = getDbPath();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedDefaultWorkspaceIfEmpty(db);
  return db;
}

export function resetDbForTests(): void {
  if (db) {
    db.close();
    db = null;
  }
}

function initSchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      plan_id TEXT NOT NULL DEFAULT 'trial',
      subscription_status TEXT NOT NULL DEFAULT 'trialing',
      stripe_customer_id TEXT,
      stripe_subscription_id TEXT,
      ai_mode TEXT NOT NULL DEFAULT 'managed_sonnet',
      byok_api_key TEXT,
      hubspot_token TEXT,
      hubspot_sandbox_mode INTEGER NOT NULL DEFAULT 1,
      hubspot_write_mode TEXT NOT NULL DEFAULT 'fill_empty_only',
      hubspot_portal_label TEXT,
      webhook_token TEXT NOT NULL UNIQUE,
      webhook_secret TEXT NOT NULL,
      require_webhook_secret INTEGER NOT NULL DEFAULT 1,
      sync_paused INTEGER NOT NULL DEFAULT 0,
      calls_used_this_month INTEGER NOT NULL DEFAULT 0,
      tokens_used_this_month INTEGER NOT NULL DEFAULT 0,
      estimated_ai_cost_usd_this_month REAL NOT NULL DEFAULT 0,
      usage_period_start TEXT NOT NULL DEFAULT '',
      hard_stop_at_limit INTEGER NOT NULL DEFAULT 1,
      onboarding_step INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'email',
      google_id TEXT UNIQUE,
      avatar_url TEXT,
      default_workspace_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (default_workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS extraction_rules (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      crm_object TEXT NOT NULL DEFAULT 'deals',
      value_property TEXT NOT NULL,
      reason_property TEXT NOT NULL,
      value_type TEXT NOT NULL DEFAULT 'string',
      enum_options TEXT NOT NULL DEFAULT '[]',
      prompt TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS call_logs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      external_call_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      meeting_title TEXT NOT NULL,
      participants TEXT NOT NULL DEFAULT '[]',
      crm_object TEXT NOT NULL DEFAULT 'deals',
      crm_record_id TEXT,
      duration_minutes INTEGER NOT NULL DEFAULT 0,
      transcript_excerpt TEXT NOT NULL,
      status TEXT NOT NULL,
      ai_mode_used TEXT NOT NULL,
      model_used TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      results TEXT NOT NULL DEFAULT '[]',
      hubspot_response_summary TEXT NOT NULL DEFAULT '',
      error_message TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS prompt_suggestions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      value_property TEXT NOT NULL,
      current_prompt TEXT NOT NULL,
      suggested_prompt TEXT NOT NULL,
      diagnosis TEXT NOT NULL,
      author_agent TEXT NOT NULL DEFAULT 'Claude MCP Agent',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (rule_id) REFERENCES extraction_rules(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_rules_workspace ON extraction_rules(workspace_id);
    CREATE INDEX IF NOT EXISTS idx_calls_workspace_created ON call_logs(workspace_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_calls_dedupe ON call_logs(workspace_id, provider, external_call_id);
    CREATE INDEX IF NOT EXISTS idx_suggestions_workspace ON prompt_suggestions(workspace_id, created_at DESC);
  `);

  // Safe additive migration for existing SQLite volumes
  try {
    database.exec("ALTER TABLE workspaces ADD COLUMN usage_period_start TEXT NOT NULL DEFAULT ''");
  } catch {
    // Column already exists
  }
}

function maskSecret(secret: string | null): string | null {
  if (!secret) return null;
  if (secret.length <= 10) return '••••••••';
  return `${secret.slice(0, 6)}••••${secret.slice(-4)}`;
}

function mapWorkspaceRow(row: Record<string, unknown>): Workspace {
  const byok = decryptSecret((row.byok_api_key as string | null) ?? null);
  const hsToken = decryptSecret((row.hubspot_token as string | null) ?? null);
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    planId: String(row.plan_id) as PlanId,
    subscriptionStatus: String(row.subscription_status || 'trialing'),
    stripeCustomerId: (row.stripe_customer_id as string | null) ?? null,
    stripeSubscriptionId: (row.stripe_subscription_id as string | null) ?? null,
    aiMode: String(row.ai_mode) as AiMode,
    byokApiKeyMasked: maskSecret(byok),
    hasByokApiKey: Boolean(byok),
    hubspotConnected: Boolean(hsToken),
    hubspotSandboxMode: Boolean(row.hubspot_sandbox_mode),
    hubspotWriteMode: (String(row.hubspot_write_mode || 'fill_empty_only') as HubspotWriteMode),
    hubspotPortalLabel: (row.hubspot_portal_label as string | null) ?? null,
    webhookToken: String(row.webhook_token),
    webhookSecret: String(row.webhook_secret),
    requireWebhookSecret: row.require_webhook_secret === undefined ? true : Boolean(row.require_webhook_secret),
    syncPaused: Boolean(row.sync_paused),
    callsUsedThisMonth: Number(row.calls_used_this_month ?? 0),
    tokensUsedThisMonth: Number(row.tokens_used_this_month ?? 0),
    estimatedAiCostUsdThisMonth: Number(row.estimated_ai_cost_usd_this_month ?? 0),
    usagePeriodStart: String(row.usage_period_start || row.created_at || new Date().toISOString()),
    hardStopAtLimit: Boolean(row.hard_stop_at_limit),
    onboardingStep: Number(row.onboarding_step ?? 1),
    createdAt: String(row.created_at)
  };
}

function mapRuleRow(row: Record<string, unknown>): ExtractionRule {
  let enumOptions: string[] = [];
  try {
    enumOptions = JSON.parse(String(row.enum_options || '[]'));
  } catch {
    enumOptions = [];
  }
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    name: String(row.name),
    crmObject: String(row.crm_object) as CrmObjectType,
    valueProperty: String(row.value_property),
    reasonProperty: String(row.reason_property),
    valueType: String(row.value_type) as ValueType,
    enumOptions,
    prompt: String(row.prompt),
    enabled: Boolean(row.enabled),
    createdAt: String(row.created_at)
  };
}

function mapCallRow(row: Record<string, unknown>): CallLog {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    externalCallId: String(row.external_call_id),
    provider: String(row.provider) as CallLog['provider'],
    meetingTitle: String(row.meeting_title),
    participants: JSON.parse(String(row.participants || '[]')),
    crmObject: String(row.crm_object) as CrmObjectType,
    crmRecordId: (row.crm_record_id as string | null) ?? null,
    durationMinutes: Number(row.duration_minutes ?? 0),
    transcriptExcerpt: String(row.transcript_excerpt ?? ''),
    status: String(row.status) as CallLog['status'],
    aiModeUsed: String(row.ai_mode_used) as AiMode,
    modelUsed: String(row.model_used),
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    latencyMs: Number(row.latency_ms ?? 0),
    results: JSON.parse(String(row.results || '[]')),
    hubspotResponseSummary: String(row.hubspot_response_summary ?? ''),
    errorMessage: (row.error_message as string | null) ?? null,
    createdAt: String(row.created_at)
  };
}

export const STARTER_RULE_PACKS: Record<
  string,
  Array<{
    name: string;
    crmObject: CrmObjectType;
    valueProperty: string;
    reasonProperty: string;
    valueType: ValueType;
    enumOptions: string[];
    prompt: string;
  }>
> = {
  meddpicc: [
    {
      name: 'Economic Buyer',
      crmObject: 'deals',
      valueProperty: 'meddpicc_economic_buyer',
      reasonProperty: 'meddpicc_economic_buyer_reason',
      valueType: 'string',
      enumOptions: [],
      prompt:
        'Identify the person with final budget sign-off authority (name and title). If only mentioned indirectly, state who holds approval power.'
    },
    {
      name: 'Budget Confirmed',
      crmObject: 'deals',
      valueProperty: 'budget_confirmed_amount',
      reasonProperty: 'budget_confirmed_reason',
      valueType: 'string',
      enumOptions: [],
      prompt:
        'Extract any confirmed or target budget range, annual spend limit, or financial approval constraint discussed on the call.'
    },
    {
      name: 'Competitor Mentioned',
      crmObject: 'deals',
      valueProperty: 'primary_competitor',
      reasonProperty: 'primary_competitor_reason',
      valueType: 'string',
      enumOptions: [],
      prompt:
        'Extract the primary competitor or incumbent tool the prospect compared us against (e.g., Clari, Gong Forecast, Zapier, manual RevOps). Return "None mentioned" if none.'
    },
    {
      name: 'Next Step & Timeline',
      crmObject: 'deals',
      valueProperty: 'next_step_commitment',
      reasonProperty: 'next_step_commitment_reason',
      valueType: 'string',
      enumOptions: [],
      prompt:
        'Extract the concrete next milestone, owner, and target date agreed to before the call ended.'
    }
  ],
  marketing_ops: [
    {
      name: 'Lead Attribution Source',
      crmObject: 'contacts',
      valueProperty: 'self_reported_attribution',
      reasonProperty: 'self_reported_attribution_reason',
      valueType: 'string',
      enumOptions: [],
      prompt:
        'Extract how the prospect said they first heard about or evaluated the product (podcast, LinkedIn, referral, AI search/ChatGPT, Google, outbound).'
    },
    {
      name: 'Primary Pain Trigger',
      crmObject: 'deals',
      valueProperty: 'primary_pain_trigger',
      reasonProperty: 'primary_pain_trigger_reason',
      valueType: 'string',
      enumOptions: [],
      prompt:
        'Summarize the urgent operational pain or broken workflow that triggered them to take this call right now.'
    },
    {
      name: 'Buying Stage Fit',
      crmObject: 'deals',
      valueProperty: 'buying_intent_tier',
      reasonProperty: 'buying_intent_tier_reason',
      valueType: 'enum',
      enumOptions: ['High Intent', 'Medium Intent', 'Early Research', 'Not a Fit'],
      prompt:
        'Classify buying intent into one of: High Intent, Medium Intent, Early Research, or Not a Fit based on urgency, authority, and timeline.'
    }
  ]
};

function seedDefaultWorkspaceIfEmpty(database: DatabaseSync): void {
  const countRow = database.prepare('SELECT COUNT(*) as cnt FROM workspaces').get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const workspaceId = 'ws_demo_autopilot';
  const now = new Date().toISOString();

  database
    .prepare(
      `INSERT INTO workspaces (
        id, name, email, plan_id, ai_mode, byok_api_key, hubspot_token,
        hubspot_sandbox_mode, hubspot_write_mode, hubspot_portal_label,
        webhook_token, webhook_secret, require_webhook_secret, sync_paused,
        calls_used_this_month, tokens_used_this_month, estimated_ai_cost_usd_this_month,
        usage_period_start, hard_stop_at_limit, onboarding_step, created_at
      ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 1, 'fill_empty_only', ?, ?, ?, 0, 0, 2, 19450, 0.0442, ?, 1, 3, ?)`
    )
    .run(
      workspaceId,
      'Acme RevOps Team',
      'ops@acme-saas.example',
      'autopilot',
      'managed_hydrogen',
      'HubSpot Sandbox (Demo Portal #48219)',
      'wh_acme_demo_8f42',
      'sf_sec_demo_91b7e4c2',
      now,
      now
    );

  const insertRule = database.prepare(
    `INSERT INTO extraction_rules (
      id, workspace_id, name, crm_object, value_property, reason_property,
      value_type, enum_options, prompt, enabled, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );

  for (const r of STARTER_RULE_PACKS.meddpicc) {
    insertRule.run(
      `rule_${crypto.randomBytes(5).toString('hex')}`,
      workspaceId,
      r.name,
      r.crmObject,
      r.valueProperty,
      r.reasonProperty,
      r.valueType,
      JSON.stringify(r.enumOptions),
      r.prompt,
      now
    );
  }

  const seedCalls = [
    {
      id: 'call_seed_1',
      externalCallId: 'gong_9841201',
      provider: 'gong',
      meetingTitle: 'Discovery Call — Northstar Logistics ($72k ARR)',
      participants: ['Maya Lin (AE)', 'Devon Brooks (Dir. RevOps)', 'Sarah Chen (VP Finance)'],
      crmObject: 'deals',
      crmRecordId: 'deal_7741290',
      durationMinutes: 38,
      transcriptExcerpt:
        'Devon: Our Salesforce-to-HubSpot notes are a mess. Nobody fills MEDDPICC fields. Sarah Chen signs off on anything over $50k and wants a security + proposal packet by Friday. We looked at Zapier + custom prompts and Gong Engage, both broke when properties needed audit reasons...',
      status: 'sandbox_synced',
      aiModeUsed: 'managed_sonnet',
      modelUsed: 'claude-sonnet-4-5',
      inputTokens: 8900,
      outputTokens: 920,
      estimatedCostUsd: 0.0405,
      latencyMs: 1840,
      results: [
        {
          ruleId: 'seed_1',
          ruleName: 'Economic Buyer',
          crmObject: 'deals',
          valueProperty: 'meddpicc_economic_buyer',
          reasonProperty: 'meddpicc_economic_buyer_reason',
          value: 'Sarah Chen (VP Finance)',
          reason:
            'Devon explicitly confirmed that Sarah Chen holds final sign-off authority for all spend above $50,000.',
          quote: 'Sarah Chen signs off on anything over $50k and wants a security + proposal packet by Friday.',
          confidence: 0.97
        },
        {
          ruleId: 'seed_2',
          ruleName: 'Budget Confirmed',
          crmObject: 'deals',
          valueProperty: 'budget_confirmed_amount',
          reasonProperty: 'budget_confirmed_reason',
          value: '$72,000/yr target (>$50k requires VP Finance)',
          reason: 'Prospect scoped annual budget around $72k ARR and noted the $50k approval threshold.',
          quote: 'We have $72k earmarked in Q1 RevOps tooling if we consolidate the manual data-entry tools.',
          confidence: 0.91
        },
        {
          ruleId: 'seed_3',
          ruleName: 'Competitor Mentioned',
          crmObject: 'deals',
          valueProperty: 'primary_competitor',
          reasonProperty: 'primary_competitor_reason',
          value: 'Zapier + Gong Engage',
          reason:
            'Prospect previously tested DIY Zapier automations and Gong Engage, which lacked dual-property audit reasoning.',
          quote: 'We looked at Zapier + custom prompts and Gong Engage, both broke when properties needed audit reasons.',
          confidence: 0.95
        },
        {
          ruleId: 'seed_4',
          ruleName: 'Next Step & Timeline',
          crmObject: 'deals',
          valueProperty: 'next_step_commitment',
          reasonProperty: 'next_step_commitment_reason',
          value: 'Send security packet & proposal by Friday; Finance review Tuesday',
          reason: 'AE committed to delivering security docs and pricing proposal by Friday ahead of Tuesday VP Finance review.',
          quote: 'Get us the SOC2 summary and proposal by Friday and Sarah will review on Tuesday morning.',
          confidence: 0.96
        }
      ],
      hubspotResponseSummary: 'Sandbox PATCH /crm/v3/objects/deals/deal_7741290 (8 properties updated: 4 values + 4 reasons)',
      createdAt: new Date(Date.now() - 1000 * 60 * 42).toISOString()
    },
    {
      id: 'call_seed_2',
      externalCallId: 'fathom_330184',
      provider: 'fathom',
      meetingTitle: 'Fathom Sync — Velocity BioTech Onboarding Scope',
      participants: ['Alex Rivera (AE)', 'Priya Nair (Head of Marketing Ops)'],
      crmObject: 'deals',
      crmRecordId: 'deal_8820144',
      durationMinutes: 26,
      transcriptExcerpt:
        'Priya: Frankly our marketing attribution fields are empty half the time. Our CFO Ben Marcus controls tooling spend under $25k. Right now we use Fathom and HubSpot Professional and want every call to auto-tag why a field changed...',
      status: 'sandbox_synced',
      aiModeUsed: 'managed_sonnet',
      modelUsed: 'claude-sonnet-4-5',
      inputTokens: 8650,
      outputTokens: 980,
      estimatedCostUsd: 0.0537,
      latencyMs: 1620,
      results: [
        {
          ruleId: 'seed_1',
          ruleName: 'Economic Buyer',
          crmObject: 'deals',
          valueProperty: 'meddpicc_economic_buyer',
          reasonProperty: 'meddpicc_economic_buyer_reason',
          value: 'Ben Marcus (CFO)',
          reason: 'Priya confirmed CFO Ben Marcus approves all SaaS tooling spend.',
          quote: 'Our CFO Ben Marcus controls tooling spend under $25k.',
          confidence: 0.94
        },
        {
          ruleId: 'seed_2',
          ruleName: 'Budget Confirmed',
          crmObject: 'deals',
          valueProperty: 'budget_confirmed_amount',
          reasonProperty: 'budget_confirmed_reason',
          value: 'Under $25,000/yr fast-track',
          reason: 'Under $25k sits inside the CFO discretionary bucket without board procurement.',
          quote: 'Anything under $25k Ben can sign this month without legal redlines.',
          confidence: 0.92
        },
        {
          ruleId: 'seed_3',
          ruleName: 'Competitor Mentioned',
          crmObject: 'deals',
          valueProperty: 'primary_competitor',
          reasonProperty: 'primary_competitor_reason',
          value: 'None mentioned (manual HubSpot entry)',
          reason: 'No competing transcript-to-CRM tool named; current state is manual rep entry.',
          quote: 'Our reps just skip HubSpot updates completely after Fathom calls.',
          confidence: 0.89
        },
        {
          ruleId: 'seed_4',
          ruleName: 'Next Step & Timeline',
          crmObject: 'deals',
          valueProperty: 'next_step_commitment',
          reasonProperty: 'next_step_commitment_reason',
          value: 'Live Fathom webhook test on Thursday 2pm ET',
          reason: 'Scheduled 20-minute working session Thursday 2pm ET to connect Fathom webhook.',
          quote: 'Let us connect our Fathom webhook on Thursday at 2pm Eastern.',
          confidence: 0.95
        }
      ],
      hubspotResponseSummary: 'Sandbox PATCH /crm/v3/objects/deals/deal_8820144 (8 properties updated: 4 values + 4 reasons)',
      createdAt: new Date(Date.now() - 1000 * 60 * 14).toISOString()
    }
  ];

  const insertCall = database.prepare(
    `INSERT INTO call_logs (
      id, workspace_id, external_call_id, provider, meeting_title, participants,
      crm_object, crm_record_id, duration_minutes, transcript_excerpt, status,
      ai_mode_used, model_used, input_tokens, output_tokens, estimated_cost_usd,
      latency_ms, results, hubspot_response_summary, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  );

  for (const c of seedCalls) {
    insertCall.run(
      c.id,
      workspaceId,
      c.externalCallId,
      c.provider,
      c.meetingTitle,
      JSON.stringify(c.participants),
      c.crmObject,
      c.crmRecordId,
      c.durationMinutes,
      c.transcriptExcerpt,
      c.status,
      c.aiModeUsed,
      c.modelUsed,
      c.inputTokens,
      c.outputTokens,
      c.estimatedCostUsd,
      c.latencyMs,
      JSON.stringify(c.results),
      c.hubspotResponseSummary,
      c.createdAt
    );
  }
}

export function getWorkspaceById(id: string): Workspace | null {
  const row = getDb().prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapWorkspaceRow(row) : null;
}

export function getDefaultWorkspace(): Workspace {
  const row = getDb()
    .prepare('SELECT * FROM workspaces ORDER BY created_at ASC LIMIT 1')
    .get() as Record<string, unknown>;
  return mapWorkspaceRow(row);
}

export function getWorkspaceByWebhookToken(token: string): Workspace | null {
  const row = getDb().prepare('SELECT * FROM workspaces WHERE webhook_token = ?').get(token) as
    | Record<string, unknown>
    | undefined;
  return row ? mapWorkspaceRow(row) : null;
}

export function getWorkspaceSecrets(id: string): WorkspaceSecretsRow | null {
  const row = getDb()
    .prepare('SELECT id, byok_api_key, hubspot_token FROM workspaces WHERE id = ?')
    .get(id) as WorkspaceSecretsRow | undefined;
  if (!row) return null;
  return {
    id: row.id,
    byok_api_key: decryptSecret(row.byok_api_key),
    hubspot_token: decryptSecret(row.hubspot_token)
  };
}

export function createWorkspace(input: {
  name: string;
  email: string;
  planId?: PlanId;
  starterPack?: 'meddpicc' | 'marketing_ops';
}): Workspace {
  const database = getDb();
  const id = `ws_${crypto.randomBytes(6).toString('hex')}`;
  const webhookToken = `wh_${crypto.randomBytes(8).toString('hex')}`;
  const webhookSecret = `sf_sec_${crypto.randomBytes(10).toString('hex')}`;
  const now = new Date().toISOString();
  const planId = input.planId ?? 'trial';

  database
    .prepare(
      `INSERT INTO workspaces (
        id, name, email, plan_id, ai_mode, hubspot_sandbox_mode, hubspot_portal_label,
        webhook_token, webhook_secret, calls_used_this_month, tokens_used_this_month,
        estimated_ai_cost_usd_this_month, usage_period_start, hard_stop_at_limit, onboarding_step, created_at
      ) VALUES (?, ?, ?, ?, 'managed_hydrogen', 1, 'HubSpot Sandbox (Ready)', ?, ?, 0, 0, 0, ?, 1, 1, ?)`
    )
    .run(id, input.name, input.email, planId, webhookToken, webhookSecret, now, now);

  const pack = STARTER_RULE_PACKS[input.starterPack ?? 'meddpicc'] ?? STARTER_RULE_PACKS.meddpicc;
  const insertRule = database.prepare(
    `INSERT INTO extraction_rules (
      id, workspace_id, name, crm_object, value_property, reason_property,
      value_type, enum_options, prompt, enabled, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  for (const r of pack) {
    insertRule.run(
      `rule_${crypto.randomBytes(5).toString('hex')}`,
      id,
      r.name,
      r.crmObject,
      r.valueProperty,
      r.reasonProperty,
      r.valueType,
      JSON.stringify(r.enumOptions),
      r.prompt,
      now
    );
  }

  return getWorkspaceById(id)!;
}

export function updateWorkspaceSettings(
  id: string,
  patch: {
    name?: string;
    planId?: PlanId;
    subscriptionStatus?: string;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    resetMonthlyCalls?: boolean;
    aiMode?: AiMode;
    byokApiKey?: string | null;
    hubspotToken?: string | null;
    hubspotSandboxMode?: boolean;
    hubspotWriteMode?: HubspotWriteMode;
    hubspotPortalLabel?: string | null;
    requireWebhookSecret?: boolean;
    syncPaused?: boolean;
    hardStopAtLimit?: boolean;
    onboardingStep?: number;
    rotateSecret?: boolean;
  }
): Workspace | null {
  const existing = getWorkspaceById(id);
  if (!existing) return null;

  const updates: string[] = [];
  const params: Array<string | number | null> = [];

  if (patch.name !== undefined) {
    updates.push('name = ?');
    params.push(patch.name);
  }
  if (patch.planId !== undefined) {
    updates.push('plan_id = ?');
    params.push(patch.planId);
  }
  if (patch.subscriptionStatus !== undefined) {
    updates.push('subscription_status = ?');
    params.push(patch.subscriptionStatus);
  }
  if (patch.stripeCustomerId !== undefined) {
    updates.push('stripe_customer_id = ?');
    params.push(patch.stripeCustomerId);
  }
  if (patch.stripeSubscriptionId !== undefined) {
    updates.push('stripe_subscription_id = ?');
    params.push(patch.stripeSubscriptionId);
  }
  if (patch.resetMonthlyCalls) {
    updates.push('calls_used_this_month = 0');
    updates.push('tokens_used_this_month = 0');
    updates.push('estimated_ai_cost_usd_this_month = 0');
    updates.push('usage_period_start = ?');
    params.push(new Date().toISOString());
  }
  if (patch.aiMode !== undefined) {
    updates.push('ai_mode = ?');
    params.push(patch.aiMode);
  }
  if (patch.byokApiKey !== undefined) {
    updates.push('byok_api_key = ?');
    params.push(encryptSecret(patch.byokApiKey));
  }
  if (patch.hubspotToken !== undefined) {
    updates.push('hubspot_token = ?');
    params.push(encryptSecret(patch.hubspotToken));
  }
  if (patch.hubspotSandboxMode !== undefined) {
    updates.push('hubspot_sandbox_mode = ?');
    params.push(patch.hubspotSandboxMode ? 1 : 0);
  }
  if (patch.hubspotWriteMode !== undefined) {
    updates.push('hubspot_write_mode = ?');
    params.push(patch.hubspotWriteMode);
  }
  if (patch.hubspotPortalLabel !== undefined) {
    updates.push('hubspot_portal_label = ?');
    params.push(patch.hubspotPortalLabel);
  }
  if (patch.requireWebhookSecret !== undefined) {
    updates.push('require_webhook_secret = ?');
    params.push(patch.requireWebhookSecret ? 1 : 0);
  }
  if (patch.syncPaused !== undefined) {
    updates.push('sync_paused = ?');
    params.push(patch.syncPaused ? 1 : 0);
  }
  if (patch.hardStopAtLimit !== undefined) {
    updates.push('hard_stop_at_limit = ?');
    params.push(patch.hardStopAtLimit ? 1 : 0);
  }
  if (patch.onboardingStep !== undefined) {
    updates.push('onboarding_step = ?');
    params.push(patch.onboardingStep);
  }
  if (patch.rotateSecret) {
    updates.push('webhook_secret = ?');
    params.push(`sf_sec_${crypto.randomBytes(10).toString('hex')}`);
  }

  if (updates.length > 0) {
    params.push(id);
    getDb()
      .prepare(`UPDATE workspaces SET ${updates.join(', ')} WHERE id = ?`)
      .run(...params);
  }

  return getWorkspaceById(id);
}

export function listRules(workspaceId: string): ExtractionRule[] {
  const rows = getDb()
    .prepare('SELECT * FROM extraction_rules WHERE workspace_id = ? ORDER BY created_at ASC')
    .all(workspaceId) as Array<Record<string, unknown>>;
  return rows.map(mapRuleRow);
}

export function createRule(
  workspaceId: string,
  input: {
    name: string;
    crmObject: CrmObjectType;
    valueProperty: string;
    reasonProperty: string;
    valueType: ValueType;
    enumOptions?: string[];
    prompt: string;
    enabled?: boolean;
  }
): ExtractionRule {
  const id = `rule_${crypto.randomBytes(5).toString('hex')}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO extraction_rules (
        id, workspace_id, name, crm_object, value_property, reason_property,
        value_type, enum_options, prompt, enabled, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      workspaceId,
      input.name.trim(),
      input.crmObject,
      input.valueProperty.trim(),
      input.reasonProperty.trim(),
      input.valueType,
      JSON.stringify(input.enumOptions ?? []),
      input.prompt.trim(),
      input.enabled === false ? 0 : 1,
      now
    );

  const row = getDb().prepare('SELECT * FROM extraction_rules WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  return mapRuleRow(row);
}

export function updateRule(
  workspaceId: string,
  ruleId: string,
  patch: Partial<{
    name: string;
    crmObject: CrmObjectType;
    valueProperty: string;
    reasonProperty: string;
    valueType: ValueType;
    enumOptions: string[];
    prompt: string;
    enabled: boolean;
  }>
): ExtractionRule | null {
  const row = getDb()
    .prepare('SELECT * FROM extraction_rules WHERE id = ? AND workspace_id = ?')
    .get(ruleId, workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const updates: string[] = [];
  const params: Array<string | number> = [];

  if (patch.name !== undefined) {
    updates.push('name = ?');
    params.push(patch.name.trim());
  }
  if (patch.crmObject !== undefined) {
    updates.push('crm_object = ?');
    params.push(patch.crmObject);
  }
  if (patch.valueProperty !== undefined) {
    updates.push('value_property = ?');
    params.push(patch.valueProperty.trim());
  }
  if (patch.reasonProperty !== undefined) {
    updates.push('reason_property = ?');
    params.push(patch.reasonProperty.trim());
  }
  if (patch.valueType !== undefined) {
    updates.push('value_type = ?');
    params.push(patch.valueType);
  }
  if (patch.enumOptions !== undefined) {
    updates.push('enum_options = ?');
    params.push(JSON.stringify(patch.enumOptions));
  }
  if (patch.prompt !== undefined) {
    updates.push('prompt = ?');
    params.push(patch.prompt.trim());
  }
  if (patch.enabled !== undefined) {
    updates.push('enabled = ?');
    params.push(patch.enabled ? 1 : 0);
  }

  if (updates.length > 0) {
    params.push(ruleId, workspaceId);
    getDb()
      .prepare(`UPDATE extraction_rules SET ${updates.join(', ')} WHERE id = ? AND workspace_id = ?`)
      .run(...params);
  }

  const updated = getDb()
    .prepare('SELECT * FROM extraction_rules WHERE id = ?')
    .get(ruleId) as Record<string, unknown>;
  return mapRuleRow(updated);
}

export function deleteRule(workspaceId: string, ruleId: string): boolean {
  const result = getDb()
    .prepare('DELETE FROM extraction_rules WHERE id = ? AND workspace_id = ?')
    .run(ruleId, workspaceId);
  return result.changes > 0;
}

export function listCallLogs(workspaceId: string, limit = 30): CallLog[] {
  const rows = getDb()
    .prepare('SELECT * FROM call_logs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(workspaceId, limit) as Array<Record<string, unknown>>;
  return rows.map(mapCallRow);
}

export function findCallByExternalId(
  workspaceId: string,
  provider: string,
  externalCallId: string
): CallLog | null {
  const row = getDb()
    .prepare(
      'SELECT * FROM call_logs WHERE workspace_id = ? AND provider = ? AND external_call_id = ?'
    )
    .get(workspaceId, provider, externalCallId) as Record<string, unknown> | undefined;
  return row ? mapCallRow(row) : null;
}

export function resetUsageIfNewPeriod(workspaceId: string): void {
  const ws = getWorkspaceById(workspaceId);
  if (!ws) return;
  const startMs = Date.parse(ws.usagePeriodStart);
  const thirtyDaysMs = 1000 * 60 * 60 * 24 * 30;
  if (Number.isFinite(startMs) && Date.now() - startMs >= thirtyDaysMs) {
    updateWorkspaceSettings(workspaceId, { resetMonthlyCalls: true });
  }
}

export function reserveCallQuotaAtomic(
  workspaceId: string,
  callLimit: number | null,
  maxMonthlyAiCostUsd: number | null
): { reserved: boolean; reason?: string } {
  const database = getDb();
  const res = database
    .prepare(
      `UPDATE workspaces
       SET calls_used_this_month = calls_used_this_month + 1
       WHERE id = ?
         AND (? IS NULL OR calls_used_this_month < ?)
         AND (? IS NULL OR estimated_ai_cost_usd_this_month < ?)`
    )
    .run(
      workspaceId,
      callLimit,
      callLimit,
      maxMonthlyAiCostUsd,
      maxMonthlyAiCostUsd
    );

  if (res.changes === 1) {
    return { reserved: true };
  }

  const latest = getWorkspaceById(workspaceId);
  if (latest && maxMonthlyAiCostUsd !== null && latest.estimatedAiCostUsdThisMonth >= maxMonthlyAiCostUsd) {
    return {
      reserved: false,
      reason: `Monthly AI spend circuit breaker ($${maxMonthlyAiCostUsd.toFixed(2)}) reached.`
    };
  }
  return {
    reserved: false,
    reason: `Monthly call limit (${callLimit}) reached.`
  };
}

export function releaseCallQuotaReservation(workspaceId: string): void {
  getDb()
    .prepare(
      'UPDATE workspaces SET calls_used_this_month = MAX(0, calls_used_this_month - 1) WHERE id = ?'
    )
    .run(workspaceId);
}

export function insertCallLogAndIncrementUsage(
  log: Omit<CallLog, 'id' | 'createdAt'>,
  incrementQuota: boolean,
  alreadyReservedCallSlot = false
): CallLog {
  const database = getDb();
  const id = `call_${crypto.randomBytes(6).toString('hex')}`;
  const createdAt = new Date().toISOString();

  database
    .prepare(
      `INSERT INTO call_logs (
        id, workspace_id, external_call_id, provider, meeting_title, participants,
        crm_object, crm_record_id, duration_minutes, transcript_excerpt, status,
        ai_mode_used, model_used, input_tokens, output_tokens, estimated_cost_usd,
        latency_ms, results, hubspot_response_summary, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      log.workspaceId,
      log.externalCallId,
      log.provider,
      log.meetingTitle,
      JSON.stringify(log.participants),
      log.crmObject,
      log.crmRecordId,
      log.durationMinutes,
      log.transcriptExcerpt,
      log.status,
      log.aiModeUsed,
      log.modelUsed,
      log.inputTokens,
      log.outputTokens,
      log.estimatedCostUsd,
      log.latencyMs,
      JSON.stringify(log.results),
      log.hubspotResponseSummary,
      log.errorMessage,
      createdAt
    );

  if (incrementQuota) {
    const callIncrement = alreadyReservedCallSlot ? 0 : 1;
    database
      .prepare(
        `UPDATE workspaces
         SET calls_used_this_month = calls_used_this_month + ?,
             tokens_used_this_month = tokens_used_this_month + ?,
             estimated_ai_cost_usd_this_month = ROUND(estimated_ai_cost_usd_this_month + ?, 5)
         WHERE id = ?`
      )
      .run(callIncrement, log.inputTokens + log.outputTokens, log.estimatedCostUsd, log.workspaceId);
  }

  const saved = database.prepare('SELECT * FROM call_logs WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  return mapCallRow(saved);
}

function mapSuggestionRow(row: Record<string, unknown>): PromptSuggestion {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    ruleId: String(row.rule_id),
    valueProperty: String(row.value_property),
    currentPrompt: String(row.current_prompt),
    suggestedPrompt: String(row.suggested_prompt),
    diagnosis: String(row.diagnosis),
    authorAgent: String(row.author_agent || 'Claude MCP Agent'),
    status: String(row.status) as PromptSuggestion['status'],
    createdAt: String(row.created_at)
  };
}

export function listPromptSuggestions(workspaceId: string): PromptSuggestion[] {
  const rows = getDb()
    .prepare('SELECT * FROM prompt_suggestions WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(workspaceId) as Array<Record<string, unknown>>;
  return rows.map(mapSuggestionRow);
}

export function createPromptSuggestion(input: {
  workspaceId: string;
  ruleId: string;
  valueProperty: string;
  currentPrompt: string;
  suggestedPrompt: string;
  diagnosis: string;
  authorAgent?: string;
}): PromptSuggestion {
  const id = `sug_${crypto.randomBytes(5).toString('hex')}`;
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO prompt_suggestions (
        id, workspace_id, rule_id, value_property, current_prompt, suggested_prompt,
        diagnosis, author_agent, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .run(
      id,
      input.workspaceId,
      input.ruleId,
      input.valueProperty,
      input.currentPrompt,
      input.suggestedPrompt.trim(),
      input.diagnosis.trim(),
      input.authorAgent?.trim() || 'Claude MCP Agent',
      createdAt
    );

  const row = getDb().prepare('SELECT * FROM prompt_suggestions WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  return mapSuggestionRow(row);
}

export function resolvePromptSuggestion(
  workspaceId: string,
  suggestionId: string,
  action: 'apply' | 'dismiss'
): PromptSuggestion | null {
  const row = getDb()
    .prepare('SELECT * FROM prompt_suggestions WHERE id = ? AND workspace_id = ?')
    .get(suggestionId, workspaceId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const suggestion = mapSuggestionRow(row);
  if (action === 'apply') {
    updateRule(workspaceId, suggestion.ruleId, { prompt: suggestion.suggestedPrompt });
    getDb()
      .prepare("UPDATE prompt_suggestions SET status = 'applied' WHERE id = ?")
      .run(suggestionId);
  } else {
    getDb()
      .prepare("UPDATE prompt_suggestions SET status = 'dismissed' WHERE id = ?")
      .run(suggestionId);
  }

  const updated = getDb()
    .prepare('SELECT * FROM prompt_suggestions WHERE id = ?')
    .get(suggestionId) as Record<string, unknown>;
  return mapSuggestionRow(updated);
}
