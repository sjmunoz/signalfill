import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, FormEvent, ReactNode } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  CreditCard,
  Download,
  LayoutList,
  LoaderCircle,
  LogOut,
  Phone,
  Play,
  Plus,
  Radar,
  ShieldCheck,
  SlidersHorizontal,
  Webhook,
  X
} from 'lucide-react';
import { MascotMark } from './MascotMark';
import {
  applyPromptSuggestion,
  createHubSpotPair,
  createRule,
  deleteRule,
  dismissPromptSuggestion,
  fetchDiscoveryText,
  fetchExportBundle,
  fetchHubSpotProperties,
  fetchWorkspaceState,
  importRulesJson,
  loadStarterPack,
  openBillingPortal,
  simulateCall,
  startCheckout,
  testHubSpotConnection,
  toggleRule,
  updateRulePrompt,
  updateWorkspace
} from '../api';
import type {
  AiMode,
  BillingInterval,
  CallLog,
  CallProvider,
  CrmObjectType,
  ExtractedFieldResult,
  ExtractionRule,
  HubSpotPropertySummary,
  HubspotWriteMode,
  PlanDefinition,
  PromptSuggestion,
  ValueType,
  Workspace,
  WorkspaceState
} from '../types';
import { AiSetupGuide } from './AiSetupGuide';
import { OnboardingWizard } from './OnboardingWizard';

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

type ViewId = 'properties' | 'calls' | 'webhooks' | 'hubspot' | 'billing' | 'setup' | 'discovery';

const NAV_GROUPS: Array<Array<{ id: ViewId; label: string; icon: typeof Phone }>> = [
  [
    { id: 'properties', label: 'Properties', icon: LayoutList },
    { id: 'calls', label: 'Call Feed', icon: Phone }
  ],
  [
    { id: 'webhooks', label: 'Webhooks & Test', icon: Webhook },
    { id: 'hubspot', label: 'HubSpot Safety', icon: ShieldCheck },
    { id: 'billing', label: 'AI & Billing', icon: CreditCard }
  ],
  [
    { id: 'setup', label: 'AI Setup', icon: Bot },
    { id: 'discovery', label: 'Agent Discovery', icon: Radar }
  ]
];
const VIEW_IDS = NAV_GROUPS.flat().map((item) => item.id);

const PROVIDER_LABEL: Record<CallProvider, string> = {
  gong: 'Gong',
  fathom: 'Fathom',
  google_meet: 'Google Meet',
  fireflies: 'Fireflies',
  chorus: 'Chorus',
  grain: 'Grain',
  avoma: 'Avoma',
  generic: 'Generic'
};
const WEBHOOK_PROVIDERS: CallProvider[] = [
  'gong',
  'fathom',
  'google_meet',
  'fireflies',
  'chorus',
  'grain',
  'generic'
];

const OBJECT_LABEL: Record<CrmObjectType, string> = {
  deals: 'Deals',
  contacts: 'Contacts',
  companies: 'Companies'
};

const WRITE_MODES: Array<{ id: HubspotWriteMode; label: string; short: string; detail: string }> = [
  {
    id: 'fill_empty_only',
    label: 'Fill empty fields only',
    short: 'empty fields only',
    detail: 'A field that already has a value is never touched. Recommended.'
  },
  {
    id: 'dry_run',
    label: 'Dry run',
    short: 'dry run',
    detail: 'Calls are read and logged here, and nothing is written to HubSpot.'
  },
  {
    id: 'live_write',
    label: 'Overwrite',
    short: 'overwriting existing values',
    detail: 'Every call replaces what is there, including values a person typed.'
  }
];

const AI_MODES: Array<{ id: AiMode; label: string; detail: string }> = [
  {
    id: 'managed_hydrogen',
    label: 'Managed Gemini 4 Hydrogen',
    detail: 'Default high-margin engine included in your plan (1M context).'
  },
  {
    id: 'managed_sonnet',
    label: 'Managed Claude Sonnet',
    detail: 'Anthropic Sonnet included in your plan up to the monthly limit.'
  },
  {
    id: 'byok_gemini',
    label: 'Your Gemini API key',
    detail: 'Tokens are billed directly to your Google AI Studio account.'
  },
  {
    id: 'byok_anthropic',
    label: 'Your Anthropic key',
    detail: 'Tokens are billed to your own Anthropic account.'
  },
  {
    id: 'byok_openai',
    label: 'Your OpenAI key',
    detail: 'Tokens are billed to your own OpenAI account.'
  }
];

// Mirrors BLOCKED_HUBSPOT_PROPERTIES in server/hubspot.ts, which is what enforces it.
const PROTECTED_FIELDS = [
  'dealstage',
  'pipeline',
  'amount',
  'closedate',
  'createdate',
  'hubspot_owner_id',
  'email',
  'domain',
  'lifecyclestage'
];

const DISCOVERY_PATHS = ['/robots.txt', '/.well-known/agent.json', '/openapi.json', '/pricing.json'];

// Same threshold the MCP server uses for `onlyLowConfidence`.
const LOW_CONFIDENCE = 0.85;

const SAMPLE_TRANSCRIPT = `[03:15] Jordan (Prospect): We heard about SignalFill from an AI search on Perplexity.
[09:42] Jordan (Prospect): Our CFO Claire Dawson signs off on every SaaS contract over $15k, and we have $45,000 budgeted in Q1.
[16:10] Jordan (Prospect): We tested Gong + Zapier before, but neither updated a separate HubSpot reason property.
[27:30] AE: Let us connect your HubSpot Private App token on Wednesday at 1pm PT.`;

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500';
const FIELD =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-slate-900 transition placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-3 focus:ring-indigo-500/15 sm:text-sm';
const PANEL = 'rounded-2xl border border-slate-200 bg-white';

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

interface Population {
  call: CallLog;
  result: ExtractedFieldResult;
}

type RunTask = (key: string, task: () => Promise<void>) => Promise<void>;
type Notify = (type: 'ok' | 'err', text: string) => void;
type CopyText = (text: string, label: string) => void;

function viewFromHash(): ViewId {
  const hash = window.location.hash;
  if (hash.includes('checkout=')) return 'billing';
  const id = hash.replace(/^#dashboard\/?/, '') as ViewId;
  return VIEW_IDS.includes(id) ? id : 'properties';
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Try again.';
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

function isEmpty(value: ExtractedFieldResult['value']): boolean {
  return value === null || value === '';
}

function needsCheck({ call, result }: Population): boolean {
  return isEmpty(result.value) || result.confidence < LOW_CONFIDENCE || call.status === 'failed';
}

function populationsFor(rule: ExtractionRule, calls: CallLog[]): Population[] {
  return calls.flatMap((call) =>
    call.results
      .filter(
        (r) =>
          r.ruleId === rule.id ||
          (r.valueProperty === rule.valueProperty && r.crmObject === rule.crmObject)
      )
      .map((result) => ({ call, result }))
  );
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatDay(iso: string): string {
  const date = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === new Date().toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

function syncStatus(call: CallLog): { label: string; tone: string } {
  switch (call.status) {
    case 'synced': {
      const kept = call.hubspotResponseSummary.match(/preserved (\d+)/)?.[1];
      return {
        label: kept
          ? `Synced to HubSpot, ${plural(Number(kept), 'existing value')} kept`
          : 'Synced to HubSpot',
        tone: 'text-emerald-700'
      };
    }
    case 'sandbox_synced':
      return { label: 'Synced to sandbox', tone: 'text-slate-500' };
    case 'dry_run':
      return { label: 'Dry run, not written', tone: 'text-slate-500' };
    case 'paused':
      return { label: 'Skipped, sync paused', tone: 'text-amber-700' };
    case 'backfill_blocked':
      return { label: 'Skipped, call >72h old (backfill)', tone: 'text-amber-700' };
    case 'quota_blocked':
      return { label: 'Skipped, call limit reached', tone: 'text-amber-700' };
    case 'failed':
      return { label: 'HubSpot sync failed', tone: 'text-rose-700' };
  }
}

/** Splits `next` into runs, marking the words that are not in `prev` (word-level LCS). */
function markAdded(prev: string, next: string): Array<{ text: string; added: boolean }> {
  const a = prev.match(/\S+/g) ?? [];
  const b = next.match(/\S+\s*/g) ?? [];
  const plain = [{ text: next, added: false }];
  if (a.length * b.length > 1_000_000) return plain;

  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] =
        a[i] === b[j].trimEnd() ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  // Mostly rewritten: highlighting nearly everything would only add noise.
  if (lcs[0][0] < b.length * 0.35) return plain;

  const runs: Array<{ text: string; added: boolean }> = [];
  let i = 0;
  for (let j = 0; j < b.length; j++) {
    while (i < a.length && a[i] !== b[j].trimEnd() && lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    const added = !(i < a.length && a[i] === b[j].trimEnd());
    if (!added) i++;
    const last = runs[runs.length - 1];
    if (last && last.added === added) last.text += b[j];
    else runs.push({ text: b[j], added });
  }
  return runs;
}

function mcpUrl(workspace: Workspace): string {
  return `${window.location.origin}/api/mcp?token=${workspace.webhookToken}`;
}

function mcpConfig(workspace: Workspace): string {
  return JSON.stringify(
    {
      mcpServers: {
        signalfill: {
          type: 'http',
          url: mcpUrl(workspace),
          headers: { Authorization: `Bearer ${workspace.webhookSecret}` }
        }
      }
    },
    null,
    2
  );
}

function debugPrompt(rule: ExtractionRule, populations: Population[]): string {
  const suspects = populations.filter(needsCheck).slice(0, 5);
  const examples = suspects
    .map(
      ({ call, result }) =>
        `- "${call.meetingTitle}" (${PROVIDER_LABEL[call.provider]}, ${call.createdAt}): value ${JSON.stringify(result.value)}, confidence ${Math.round(result.confidence * 100)}%. Reason: ${result.reason}`
    )
    .join('\n');

  return `Investigate how SignalFill fills one HubSpot property from my sales calls, and suggest a better extraction prompt.

Property: ${rule.crmObject}.${rule.valueProperty} (reason saved in ${rule.reasonProperty})
Rule: ${rule.name} (ruleId: ${rule.id})
Type: ${rule.valueType}${rule.enumOptions.length ? `, options: ${rule.enumOptions.join(', ')}` : ''}

Current prompt:
"""
${rule.prompt}
"""

${
  suspects.length
    ? `Populations that look wrong (empty, below ${LOW_CONFIDENCE * 100}% confidence, or failed to sync):\n${examples}`
    : `None of the ${populations.length} recent populations were flagged automatically, so check them for subtler mistakes.`
}

Steps:
1. With the SignalFill MCP server, call inspect_property_populations with valueProperty "${rule.valueProperty}". If the server is not connected, ask me for the JSON dump instead.
2. Compare each value and reason with its quote and transcript excerpt. Tell me which are wrong and what they have in common.
3. Call suggest_prompt_improvement with ruleId "${rule.id}", your diagnosis, and the improved prompt. I will review it in SignalFill.

Do not call update_property_prompt unless I ask you to.`;
}

/** Diagnostic bundle for sharing with an agent. Settings are allow-listed so secrets stay out. */
async function buildDump(workspaceId: string, focus?: ExtractionRule): Promise<string> {
  const bundle = await fetchExportBundle(workspaceId);
  const ws = (bundle.workspace ?? {}) as Partial<Workspace>;
  return JSON.stringify(
    {
      exportedAt: bundle.exportedAt,
      ...(focus ? { focusProperty: focus.valueProperty, focusRuleId: focus.id } : {}),
      workspace: {
        id: ws.id,
        name: ws.name,
        planId: ws.planId,
        aiMode: ws.aiMode,
        hubspotWriteMode: ws.hubspotWriteMode,
        hubspotSandboxMode: ws.hubspotSandboxMode,
        syncPaused: ws.syncPaused
      },
      rules: bundle.rules,
      calls: bundle.calls,
      suggestions: bundle.suggestions
    },
    null,
    2
  );
}

function parseRulesJson(text: string): Array<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That isn’t valid JSON. Paste the whole array, from [ to ].');
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) throw new Error('Paste a JSON array of properties.');
  return list as Array<Record<string, unknown>>;
}

/* -------------------------------------------------------------------------- */
/* UI primitives                                                              */
/* -------------------------------------------------------------------------- */

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline' | 'ghost' | 'danger';
  loading?: boolean;
  icon?: typeof Phone;
}

const BUTTON_VARIANT = {
  primary: 'bg-slate-900 text-white hover:bg-slate-700',
  outline: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  danger: 'bg-rose-600 text-white hover:bg-rose-700'
};

function Button({
  variant = 'outline',
  loading,
  icon: Icon,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 motion-reduce:active:scale-100 ${BUTTON_VARIANT[variant]} ${FOCUS} ${className}`}
    >
      {loading ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      ) : (
        Icon && <Icon className="size-4" aria-hidden />
      )}
      {children}
    </button>
  );
}

function Switch({
  checked,
  onChange,
  label,
  disabled,
  tone = 'bg-emerald-600'
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  tone?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 shrink-0 cursor-pointer rounded-full transition-colors duration-200 disabled:cursor-default ${FOCUS} ${
        checked ? tone : 'bg-slate-300'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? 'translate-x-4' : ''
        }`}
      />
    </button>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex max-w-full overflow-x-auto rounded-lg bg-slate-100 p-0.5"
    >
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          aria-pressed={value === opt.id}
          onClick={() => onChange(opt.id)}
          className={`h-8 shrink-0 cursor-pointer rounded-md px-3 text-sm font-medium whitespace-nowrap transition ${FOCUS} focus-visible:-outline-offset-2 ${
            value === opt.id
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function PropertyPill({ children }: { children: ReactNode }) {
  return (
    <code className="inline-block max-w-full break-all rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700 sm:break-normal">
      {children}
    </code>
  );
}

function Labeled({
  label,
  hint,
  children
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-900">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[13px] text-slate-500">{hint}</span>}
    </label>
  );
}

function ViewHeader({
  title,
  detail,
  actions
}: {
  title: string;
  detail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {detail && <p className="mt-1 max-w-prose text-sm text-slate-500">{detail}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

function Section({
  title,
  detail,
  aside,
  children
}: {
  title: string;
  detail?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className={`${PANEL} p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
          {detail && <p className="mt-1 max-w-prose text-sm text-slate-500">{detail}</p>}
        </div>
        {aside}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

function RadioRow({
  name,
  checked,
  onSelect,
  label,
  detail,
  disabled
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  label: string;
  detail: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex cursor-pointer gap-3 px-4 py-3 transition-colors hover:bg-slate-50">
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="mt-0.5 size-4 shrink-0 accent-slate-900"
      />
      <span>
        <span className="block text-sm font-medium text-slate-900">{label}</span>
        <span className="mt-0.5 block text-sm text-slate-500">{detail}</span>
      </span>
    </label>
  );
}

/** Height-animated disclosure body. Collapsed content is inert, so it can't be tabbed into. */
function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      inert={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      }`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/**
 * Right-side sheet on a native modal <dialog>: focus trap, Esc and inert background come from the
 * browser. The page scrim lives inside the dialog so both can animate on open and close.
 */
function Sheet({
  open,
  onClose,
  label,
  wide,
  toast,
  children
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  wide?: boolean;
  toast: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const { overflow, scrollbarGutter } = root.style;
    if (window.innerWidth > root.clientWidth) root.style.scrollbarGutter = 'stable';
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = overflow;
      root.style.scrollbarGutter = scrollbarGutter;
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      className="group/sheet fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-transparent p-0 text-slate-900 transition-[display,overlay] transition-discrete duration-300 backdrop:bg-transparent motion-reduce:duration-0"
    >
      <div
        aria-hidden
        onPointerDown={onClose}
        className="absolute inset-0 bg-slate-900/25 opacity-0 transition-opacity duration-300 group-open/sheet:opacity-100 motion-reduce:transition-none starting:group-open/sheet:opacity-0"
      />
      <div
        className={`absolute inset-y-0 right-0 flex w-full translate-x-[105%] flex-col overflow-hidden bg-white shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-open/sheet:translate-x-0 motion-reduce:transition-none sm:inset-y-2 sm:right-2 sm:rounded-2xl starting:group-open/sheet:translate-x-[105%] ${
          wide ? 'sm:w-[min(62rem,calc(100vw-3rem))]' : 'sm:w-[min(34rem,calc(100vw-3rem))]'
        }`}
      >
        {children}
      </div>
      {open && toast}
    </dialog>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Close"
      onClick={onClick}
      className={`grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 ${FOCUS}`}
    >
      <X className="size-5" aria-hidden />
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Properties                                                                 */
/* -------------------------------------------------------------------------- */

function PropertyRow({
  rule,
  populations,
  suggestionCount,
  hasDraft,
  onOpen
}: {
  rule: ExtractionRule;
  populations: Population[];
  suggestionCount: number;
  hasDraft: boolean;
  onOpen: () => void;
}) {
  const toCheck = populations.filter(needsCheck).length;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`group flex w-full cursor-pointer items-center gap-4 px-5 py-5 text-left transition-colors hover:bg-slate-50 ${FOCUS} focus-visible:-outline-offset-2`}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:gap-8">
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span
                className={`text-[15px] font-medium ${rule.enabled ? 'text-slate-900' : 'text-slate-500'}`}
              >
                {rule.name}
              </span>
              <span className="text-[13px] text-slate-500">{OBJECT_LABEL[rule.crmObject]}</span>
              {suggestionCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                  <SlidersHorizontal className="size-3" aria-hidden />
                  {plural(suggestionCount, 'suggestion')}
                </span>
              )}
              {hasDraft && <span className="text-xs text-amber-700">Unsaved edit</span>}
            </span>
            <span className="mt-2 flex flex-wrap gap-1.5">
              <PropertyPill>{rule.valueProperty}</PropertyPill>
              <PropertyPill>{rule.reasonProperty}</PropertyPill>
            </span>
            <span className="mt-2 block truncate text-sm text-slate-500">{rule.prompt}</span>
          </span>

          <span className="flex shrink-0 items-center gap-6 text-[13px] sm:justify-end">
            <span className="flex gap-2 tabular-nums sm:w-28 sm:flex-col sm:gap-0.5 sm:text-right">
              <span className="text-slate-700">{plural(populations.length, 'population')}</span>
              {toCheck > 0 && <span className="text-amber-700">{toCheck} to check</span>}
            </span>
            <span className="inline-flex w-16 items-center gap-1.5 text-slate-600">
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${rule.enabled ? 'bg-emerald-500' : 'bg-slate-300'}`}
              />
              {rule.enabled ? 'Active' : 'Paused'}
            </span>
          </span>
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500"
        />
      </button>
    </li>
  );
}

function PopulationItem({ population }: { population: Population }) {
  const { call, result } = population;
  const sync = syncStatus(call);
  const low = result.confidence < LOW_CONFIDENCE;
  return (
    <li className="py-5 first:pt-0">
      <div className="flex items-baseline justify-between gap-4">
        <p
          className={`min-w-0 text-[15px] font-medium break-words ${
            isEmpty(result.value) ? 'text-amber-700' : 'text-slate-900'
          }`}
        >
          {isEmpty(result.value) ? 'Left empty' : String(result.value)}
        </p>
        <span
          className={`shrink-0 text-[13px] tabular-nums ${low ? 'font-medium text-amber-700' : 'text-slate-500'}`}
        >
          {Math.round(result.confidence * 100)}% confident
        </span>
      </div>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{result.reason}</p>
      {result.quote ? (
        <blockquote className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-sm leading-relaxed text-slate-600">
          &ldquo;{result.quote}&rdquo;
        </blockquote>
      ) : (
        <p className="mt-2 text-[13px] text-amber-700">No supporting quote</p>
      )}
      <p className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-slate-500">
        <span className="text-slate-700">{call.meetingTitle}</span>
        <span>{PROVIDER_LABEL[call.provider]}</span>
        <time dateTime={call.createdAt}>{formatTime(call.createdAt)}</time>
        <span className={sync.tone}>{sync.label}</span>
      </p>
      {call.errorMessage && (
        <p className="mt-1.5 text-[13px] break-words text-rose-700">{call.errorMessage}</p>
      )}
    </li>
  );
}

function SuggestionCard({
  suggestion,
  rule,
  hasDraft,
  busy,
  onApply,
  onDismiss
}: {
  suggestion: PromptSuggestion;
  rule: ExtractionRule;
  hasDraft: boolean;
  busy: string | null;
  onApply: () => void;
  onDismiss: () => void;
}) {
  const runs = useMemo(
    () => markAdded(rule.prompt, suggestion.suggestedPrompt),
    [rule.prompt, suggestion.suggestedPrompt]
  );
  return (
    <article className="rounded-xl border border-indigo-200 bg-white p-4">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
        <SlidersHorizontal className="size-4 text-indigo-600" aria-hidden />
        Suggested prompt
      </h3>
      <p className="mt-0.5 text-[13px] text-slate-500">
        {suggestion.authorAgent}, {formatTime(suggestion.createdAt)}
      </p>
      <p className="mt-3 text-sm leading-relaxed text-slate-700">{suggestion.diagnosis}</p>
      <p className="mt-3 max-h-60 overflow-y-auto rounded-lg bg-slate-50 px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap text-slate-900">
        {runs.map((run, i) =>
          run.added ? (
            <mark key={i} className="rounded-sm bg-indigo-100 text-indigo-950">
              {run.text}
            </mark>
          ) : (
            <span key={i}>{run.text}</span>
          )
        )}
      </p>
      {suggestion.currentPrompt !== rule.prompt && (
        <p className="mt-2 text-[13px] text-amber-700">
          The prompt has changed since this was suggested.
        </p>
      )}
      {hasDraft && (
        <p className="mt-2 text-[13px] text-amber-700">Applying replaces your unsaved edit.</p>
      )}
      <div className="mt-3 flex gap-2">
        <Button
          variant="primary"
          loading={busy === `apply:${suggestion.id}`}
          disabled={busy !== null}
          onClick={onApply}
        >
          Apply suggestion
        </Button>
        <Button
          variant="ghost"
          loading={busy === `dismiss:${suggestion.id}`}
          disabled={busy !== null}
          onClick={onDismiss}
        >
          Dismiss
        </Button>
      </div>
    </article>
  );
}

function PropertyDetail({
  rule,
  workspace,
  populations,
  suggestions,
  draft,
  busy,
  onDraft,
  onStateChange,
  onSimulate,
  onClose,
  run,
  notify,
  copy
}: {
  rule: ExtractionRule;
  workspace: Workspace;
  populations: Population[];
  suggestions: PromptSuggestion[];
  draft: string | undefined;
  busy: string | null;
  onDraft: (next: string | undefined) => void;
  onStateChange: (next: WorkspaceState) => void;
  onSimulate: () => void;
  onClose: () => void;
  run: RunTask;
  notify: Notify;
  copy: CopyText;
}) {
  const [filter, setFilter] = useState<'all' | 'check'>('all');
  const [showAll, setShowAll] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const suggestionsRef = useRef<HTMLDivElement>(null);

  const toCheck = populations.filter(needsCheck);
  const filtered = filter === 'check' ? toCheck : populations;
  const visible = showAll ? filtered : filtered.slice(0, 8);

  const prompt = draft ?? rule.prompt;
  const dirty = draft !== undefined && draft !== rule.prompt;

  const savePrompt = () =>
    run('prompt', async () => {
      const res = await updateRulePrompt(workspace.id, rule.id, prompt.trim());
      onStateChange(res.state);
      onDraft(undefined);
      notify('ok', 'Prompt saved. It applies from the next call.');
    });

  const copyDump = () =>
    run('dump-copy', async () => {
      // Handing the clipboard a promise keeps the click's permission alive during the fetch.
      const text = buildDump(workspace.id, rule);
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' }))
        })
      ]);
      notify('ok', 'Copied JSON dump.');
    });

  const downloadDump = () =>
    run('dump-download', async () => {
      const text = await buildDump(workspace.id, rule);
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `signalfill-${rule.valueProperty}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

  return (
    <>
      <header className="border-b border-slate-200 py-4 pr-3 pl-5 sm:pl-6">
        <div className="flex items-center gap-3">
          <h2 className="min-w-0 flex-1 text-lg font-semibold tracking-tight">{rule.name}</h2>
          <div className="flex h-9 shrink-0 items-center gap-2.5">
            <span className="text-[13px] text-slate-600">{rule.enabled ? 'Active' : 'Paused'}</span>
            <Switch
              label={`Fill ${rule.name} from new calls`}
              checked={rule.enabled}
              disabled={busy !== null}
              onChange={(next) =>
                run('toggle', async () =>
                  onStateChange((await toggleRule(workspace.id, rule.id, next)).state)
                )
              }
            />
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pr-2">
          <PropertyPill>{rule.valueProperty}</PropertyPill>
          <PropertyPill>{rule.reasonProperty}</PropertyPill>
          <span className="ml-1 text-[13px] text-slate-500">{OBJECT_LABEL[rule.crmObject]}</span>
        </div>
        {suggestions.length > 0 && (
          <button
            type="button"
            onClick={() => suggestionsRef.current?.scrollIntoView({ behavior: 'smooth' })}
            className={`mt-2 inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md text-[13px] font-medium text-indigo-700 lg:hidden ${FOCUS}`}
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
            See {plural(suggestions.length, 'suggestion')}
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:overflow-hidden">
        <section
          aria-label="Populations"
          className="px-6 py-5 lg:overflow-y-auto lg:overscroll-contain"
        >
          <div className="mb-5 flex min-h-9 flex-wrap items-center justify-between gap-3">
            <h3 className="text-[15px] font-semibold">Populations</h3>
            {toCheck.length > 0 && (
              <Segmented
                label="Filter populations"
                value={filter}
                onChange={setFilter}
                options={[
                  { id: 'all', label: `All ${populations.length}` },
                  { id: 'check', label: `To check ${toCheck.length}` }
                ]}
              />
            )}
          </div>

          {visible.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {visible.map((p) => (
                <PopulationItem key={p.call.id} population={p} />
              ))}
            </ul>
          ) : (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-600">
                {!rule.enabled
                  ? 'This property is paused, so new calls skip it.'
                  : filter === 'check'
                    ? 'Nothing left to check.'
                    : 'No call has filled this property yet.'}
              </p>
              {rule.enabled && filter === 'all' && (
                <Button
                  className="mt-4"
                  icon={Play}
                  loading={busy === 'simulate'}
                  disabled={busy !== null}
                  onClick={onSimulate}
                >
                  Simulate call
                </Button>
              )}
            </div>
          )}

          {filtered.length > visible.length && (
            <Button variant="ghost" className="mt-2 w-full" onClick={() => setShowAll(true)}>
              Show all {filtered.length}
            </Button>
          )}
        </section>

        <div className="space-y-7 border-t border-slate-200 bg-slate-50/70 px-6 py-5 lg:overflow-y-auto lg:overscroll-contain lg:border-t-0 lg:border-l">
          {suggestions.length > 0 && (
            <div ref={suggestionsRef} className="space-y-3">
              {suggestions.map((s) => (
                <SuggestionCard
                  key={s.id}
                  suggestion={s}
                  rule={rule}
                  hasDraft={dirty}
                  busy={busy}
                  onApply={() =>
                    run(`apply:${s.id}`, async () => {
                      const res = await applyPromptSuggestion(workspace.id, s.id);
                      onStateChange(res.state);
                      onDraft(undefined);
                      notify('ok', 'Suggestion applied. It takes effect from the next call.');
                    })
                  }
                  onDismiss={() =>
                    run(`dismiss:${s.id}`, async () => {
                      const res = await dismissPromptSuggestion(workspace.id, s.id);
                      onStateChange(res.state);
                      notify('ok', 'Suggestion dismissed.');
                    })
                  }
                />
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (dirty && prompt.trim()) void savePrompt();
            }}
          >
            <label
              htmlFor={`prompt-${rule.id}`}
              className="mb-2 block text-[15px] font-semibold text-slate-900"
            >
              Prompt
            </label>
            <textarea
              id={`prompt-${rule.id}`}
              value={prompt}
              onChange={(e) => onDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              rows={5}
              className={`${FIELD} field-sizing-content max-h-80 min-h-32 resize-none leading-relaxed`}
            />
            <Collapse open={dirty}>
              <div className="flex gap-2 p-1 pt-3">
                <Button
                  type="submit"
                  variant="primary"
                  loading={busy === 'prompt'}
                  disabled={busy !== null || !prompt.trim()}
                >
                  Save prompt
                </Button>
                <Button variant="ghost" onClick={() => onDraft(undefined)}>
                  Revert
                </Button>
              </div>
            </Collapse>
          </form>

          <section>
            <h3 className="text-[15px] font-semibold">HubSpot fields</h3>
            <p className="mt-1 mb-3 text-sm text-slate-500">
              Creates the value and reason fields on {OBJECT_LABEL[rule.crmObject].toLowerCase()}
              {workspace.hubspotSandboxMode ? ' in the sandbox' : ''}.
            </p>
            <Button
              loading={busy === 'pair'}
              disabled={busy !== null}
              onClick={() =>
                run('pair', async () => {
                  const res = await createHubSpotPair(workspace.id, {
                    crmObject: rule.crmObject,
                    label: rule.name,
                    valueProperty: rule.valueProperty,
                    reasonProperty: rule.reasonProperty
                  });
                  notify(res.ok ? 'ok' : 'err', res.message);
                })
              }
            >
              Create both in HubSpot
            </Button>
          </section>

          <section>
            <h3 className="text-[15px] font-semibold">Investigate with Claude</h3>
            <p className="mt-1 mb-3 text-sm text-slate-500">
              Connect the MCP server once, then paste the debug prompt. Claude&rsquo;s suggestions
              show up here for you to approve.
            </p>
            <div className="flex flex-col items-start gap-2">
              <Button
                icon={Copy}
                onClick={() => copy(mcpConfig(workspace), 'MCP config. It contains your secret')}
              >
                Copy MCP server config
              </Button>
              <Button
                icon={Copy}
                onClick={() => copy(debugPrompt(rule, populations), 'debug prompt')}
              >
                Copy debug prompt for Claude
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  icon={Copy}
                  loading={busy === 'dump-copy'}
                  disabled={busy !== null}
                  onClick={copyDump}
                >
                  Copy JSON dump
                </Button>
                <Button
                  icon={Download}
                  loading={busy === 'dump-download'}
                  disabled={busy !== null}
                  onClick={downloadDump}
                >
                  Download
                </Button>
              </div>
            </div>
          </section>

          <section className="border-t border-slate-200 pt-4">
            {confirmDelete ? (
              <>
                <p className="mb-3 text-sm text-slate-700">
                  Delete this property and its prompt? The fields and values in HubSpot stay.
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="danger"
                    loading={busy === 'delete'}
                    disabled={busy !== null}
                    onClick={() =>
                      run('delete', async () => {
                        const res = await deleteRule(workspace.id, rule.id);
                        onClose();
                        onDraft(undefined);
                        onStateChange(res.state);
                        notify('ok', `Deleted ${rule.name}.`);
                      })
                    }
                  >
                    Delete
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </Button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className={`cursor-pointer rounded-md text-sm text-slate-500 transition-colors hover:text-rose-700 ${FOCUS}`}
              >
                Delete property
              </button>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Add property                                                               */
/* -------------------------------------------------------------------------- */

const EMPTY_FORM = {
  name: '',
  crmObject: 'deals' as CrmObjectType,
  valueProperty: '',
  reasonProperty: '',
  valueType: 'string' as ValueType,
  enumText: '',
  prompt: ''
};

function toPropertyName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]/g, '_');
}

function isProtected(name: string): boolean {
  return name.startsWith('hs_') || PROTECTED_FIELDS.includes(name);
}

function valueTypeFromHubSpot(type: string): ValueType {
  if (type === 'enumeration') return 'enum';
  if (type === 'number') return 'number';
  if (type === 'bool') return 'boolean';
  return 'string';
}

function AddProperty({
  open,
  state,
  busy,
  onStateChange,
  onCreated,
  onUpgrade,
  onClose,
  run,
  notify
}: {
  open: boolean;
  state: WorkspaceState;
  busy: string | null;
  onStateChange: (next: WorkspaceState) => void;
  onCreated: (ruleId: string) => void;
  onUpgrade: () => void;
  onClose: () => void;
  run: RunTask;
  notify: Notify;
}) {
  const { workspace, rules, plan } = state;
  const [mode, setMode] = useState<'new' | 'packs' | 'import'>('new');
  const [form, setForm] = useState(EMPTY_FORM);
  const [reasonTouched, setReasonTouched] = useState(false);
  const [known, setKnown] = useState<HubSpotPropertySummary[]>([]);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [json, setJson] = useState('');
  const [skipped, setSkipped] = useState<string[]>([]);

  const patch = (next: Partial<typeof EMPTY_FORM>) => setForm((prev) => ({ ...prev, ...next }));

  useEffect(() => {
    if (!open) return;
    let stale = false;
    fetchHubSpotProperties(workspace.id, form.crmObject)
      .then((res) => {
        if (stale) return;
        setKnown(res.properties);
        setLookupFailed(false);
      })
      .catch(() => {
        if (stale) return;
        setKnown([]);
        setLookupFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [open, workspace.id, workspace.hubspotSandboxMode, form.crmObject]);

  const atLimit = plan.maxRules !== null && rules.length >= plan.maxRules;
  const blocked = [form.valueProperty, form.reasonProperty].find((n) => n && isProtected(n));
  const taken = rules.find(
    (r) => r.valueProperty === form.valueProperty && r.crmObject === form.crmObject
  );
  const sameField = form.valueProperty !== '' && form.valueProperty === form.reasonProperty;
  const problem = blocked
    ? `${blocked} is a protected HubSpot field, so SignalFill never writes to it.`
    : sameField
      ? 'The value and the reason need two different fields.'
      : null;

  function setValueProperty(raw: string) {
    const name = toPropertyName(raw);
    const match = known.find((p) => p.name === name);
    patch({
      valueProperty: name,
      ...(reasonTouched ? {} : { reasonProperty: name ? `${name}_reason` : '' }),
      ...(match
        ? { valueType: valueTypeFromHubSpot(match.type), name: form.name || match.label }
        : {})
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run('add', async () => {
      const before = new Set(rules.map((r) => r.id));
      const { enumText, ...input } = form;
      const res = await createRule(workspace.id, {
        ...input,
        enumOptions:
          form.valueType === 'enum'
            ? enumText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : []
      });
      onStateChange(res.state);
      setForm(EMPTY_FORM);
      setReasonTouched(false);
      notify('ok', `Added ${input.name}.`);
      const created = res.state.rules.find((r) => !before.has(r.id));
      if (created) onCreated(created.id);
      else onClose();
    });
  }

  const addPack = (pack: 'meddpicc' | 'marketing_ops') =>
    run(`pack:${pack}`, async () => {
      const res = await loadStarterPack(workspace.id, pack);
      onStateChange(res.state);
      if (res.added === 0) {
        notify('err', 'Nothing added. You already have these, or your plan is full.');
        return;
      }
      notify('ok', `Added ${plural(res.added, 'property', 'properties')}.`);
      onClose();
    });

  return (
    <>
      <header className="flex items-center gap-4 border-b border-slate-200 py-3 pr-3 pl-6">
        <h2 className="flex-1 text-lg font-semibold tracking-tight">Add property</h2>
        <CloseButton onClick={onClose} />
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-5">
        {atLimit && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span>
              {plan.name} includes {plan.maxRules} properties, and you&rsquo;re using all of them.
            </span>
            <Button onClick={onUpgrade}>See plans</Button>
          </div>
        )}

        <Segmented
          label="How to add"
          value={mode}
          onChange={setMode}
          options={[
            { id: 'new', label: 'New' },
            { id: 'packs', label: 'Starter packs' },
            { id: 'import', label: 'Import JSON' }
          ]}
        />

        {mode === 'new' && (
          <form onSubmit={submit} className="space-y-5">
            <Labeled label="HubSpot object">
              <select
                value={form.crmObject}
                onChange={(e) => patch({ crmObject: e.target.value as CrmObjectType })}
                className={FIELD}
              >
                {(Object.keys(OBJECT_LABEL) as CrmObjectType[]).map((id) => (
                  <option key={id} value={id}>
                    {OBJECT_LABEL[id]}
                  </option>
                ))}
              </select>
            </Labeled>

            <Labeled
              label="Value field"
              hint={
                taken
                  ? `${taken.name} already fills this field.`
                  : lookupFailed
                    ? 'Couldn’t load your HubSpot fields. Type the internal name instead.'
                    : 'Pick an existing field, or type a new internal name.'
              }
            >
              <input
                required
                list="hubspot-property-options"
                autoComplete="off"
                spellCheck={false}
                placeholder="meddpicc_champion"
                value={form.valueProperty}
                onChange={(e) => setValueProperty(e.target.value)}
                className={`${FIELD} font-mono sm:text-[13px]`}
              />
              <datalist id="hubspot-property-options">
                {known
                  .filter((p) => !p.name.endsWith('_reason') && !isProtected(p.name))
                  .map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.label}
                    </option>
                  ))}
              </datalist>
            </Labeled>

            <Labeled label="Reason field" hint="Where the explanation and quote are saved.">
              <input
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="meddpicc_champion_reason"
                value={form.reasonProperty}
                onChange={(e) => {
                  setReasonTouched(true);
                  patch({ reasonProperty: toPropertyName(e.target.value) });
                }}
                className={`${FIELD} font-mono sm:text-[13px]`}
              />
            </Labeled>

            {problem && (
              <p role="alert" className="text-sm text-rose-700">
                {problem}
              </p>
            )}

            <div className="grid gap-5 sm:grid-cols-2">
              <Labeled label="Name">
                <input
                  required
                  placeholder="Champion"
                  value={form.name}
                  onChange={(e) => patch({ name: e.target.value })}
                  className={FIELD}
                />
              </Labeled>
              <Labeled label="Type">
                <select
                  value={form.valueType}
                  onChange={(e) => patch({ valueType: e.target.value as ValueType })}
                  className={FIELD}
                >
                  <option value="string">Text</option>
                  <option value="enum">Dropdown</option>
                  <option value="number">Number</option>
                  <option value="boolean">True or false</option>
                </select>
              </Labeled>
            </div>

            {form.valueType === 'enum' && (
              <Labeled label="Options" hint="Separate with commas.">
                <input
                  required
                  placeholder="High intent, Medium intent, Not a fit"
                  value={form.enumText}
                  onChange={(e) => patch({ enumText: e.target.value })}
                  className={FIELD}
                />
              </Labeled>
            )}

            <Labeled label="Prompt" hint="What to look for in the call.">
              <textarea
                required
                rows={4}
                placeholder="Who inside the account is actively pushing for us, and why do they care?"
                value={form.prompt}
                onChange={(e) => patch({ prompt: e.target.value })}
                className={`${FIELD} field-sizing-content min-h-28 resize-none leading-relaxed`}
              />
            </Labeled>

            <Button
              type="submit"
              variant="primary"
              loading={busy === 'add'}
              disabled={busy !== null || atLimit || problem !== null}
            >
              Add property
            </Button>
          </form>
        )}

        {mode === 'packs' && (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {(
              [
                ['meddpicc', 'MEDDPICC', 'Sales qualification fields, such as economic buyer.'],
                ['marketing_ops', 'Marketing ops', 'Attribution and intent fields for marketing.']
              ] as const
            ).map(([id, label, detail]) => (
              <li key={id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">{label}</p>
                  <p className="mt-0.5 text-sm text-slate-500">{detail}</p>
                </div>
                <Button
                  loading={busy === `pack:${id}`}
                  disabled={busy !== null || atLimit}
                  onClick={() => addPack(id)}
                >
                  Add
                </Button>
              </li>
            ))}
          </ul>
        )}

        {mode === 'import' && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run('import', async () => {
                const res = await importRulesJson(workspace.id, parseRulesJson(json));
                onStateChange(res.state);
                setSkipped(res.skipped);
                notify(
                  res.added > 0 ? 'ok' : 'err',
                  res.added > 0
                    ? `Imported ${plural(res.added, 'property', 'properties')}.`
                    : 'Nothing was imported.'
                );
                if (res.added > 0) setJson('');
                if (res.skipped.length === 0) onClose();
              });
            }}
          >
            <Labeled
              label="JSON array"
              hint="Claude can write this for you: use the rules prompt in AI Setup."
            >
              <textarea
                required
                rows={12}
                spellCheck={false}
                placeholder={
                  '[\n  {\n    "name": "Champion",\n    "crmObject": "deals",\n    "valueProperty": "meddpicc_champion",\n    "prompt": "Who is pushing for us internally?"\n  }\n]'
                }
                value={json}
                onChange={(e) => setJson(e.target.value)}
                className={`${FIELD} resize-y font-mono sm:text-[13px]`}
              />
            </Labeled>
            {skipped.length > 0 && (
              <div className="text-sm text-amber-800">
                <p className="font-medium">Skipped</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {skipped.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            )}
            <Button
              type="submit"
              variant="primary"
              loading={busy === 'import'}
              disabled={busy !== null || !json.trim() || atLimit}
            >
              Import
            </Button>
          </form>
        )}
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Calls                                                                      */
/* -------------------------------------------------------------------------- */

function CallResults({
  call,
  onOpenRule
}: {
  call: CallLog;
  onOpenRule: (result: ExtractedFieldResult) => void;
}) {
  return (
    <div>
      {call.errorMessage && (
        <p className="mb-3 text-sm break-words text-rose-700">{call.errorMessage}</p>
      )}
      {call.results.length > 0 && (
        <ul className="space-y-1">
          {call.results.map((result) => (
            <li key={`${result.ruleId}:${result.valueProperty}`}>
              <button
                type="button"
                onClick={() => onOpenRule(result)}
                className={`-mx-3 grid w-[calc(100%+1.5rem)] cursor-pointer gap-x-6 gap-y-1 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-slate-100/70 sm:grid-cols-[11rem_minmax(0,1fr)] ${FOCUS} focus-visible:-outline-offset-2`}
              >
                <span className="text-sm text-slate-500">{result.ruleName}</span>
                <span className="min-w-0">
                  <span className="flex items-baseline justify-between gap-4">
                    <span
                      className={`min-w-0 text-sm font-medium break-words ${
                        isEmpty(result.value) ? 'text-amber-700' : 'text-slate-900'
                      }`}
                    >
                      {isEmpty(result.value) ? 'Left empty' : String(result.value)}
                    </span>
                    <span
                      className={`shrink-0 text-[13px] tabular-nums ${
                        result.confidence < LOW_CONFIDENCE ? 'text-amber-700' : 'text-slate-500'
                      }`}
                    >
                      {Math.round(result.confidence * 100)}%
                    </span>
                  </span>
                  <span className="mt-0.5 block text-sm text-slate-600">{result.reason}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[13px] break-words text-slate-500">
        {call.hubspotResponseSummary}
        {call.inputTokens + call.outputTokens > 0 &&
          ` · ${call.modelUsed}, ${(call.inputTokens + call.outputTokens).toLocaleString()} tokens, ${(call.latencyMs / 1000).toFixed(1)}s`}
      </p>
    </div>
  );
}

function CallRow({
  call,
  onOpenRule
}: {
  call: CallLog;
  onOpenRule: (result: ExtractedFieldResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const sync = syncStatus(call);
  const filled = call.results.filter((r) => !isEmpty(r.value)).length;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex w-full cursor-pointer items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-slate-50 ${FOCUS} focus-visible:-outline-offset-2`}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium text-slate-900">{call.meetingTitle}</span>
          <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-slate-500">
            <span>{PROVIDER_LABEL[call.provider]}</span>
            <time dateTime={call.createdAt}>
              {new Date(call.createdAt).toLocaleTimeString(undefined, {
                hour: 'numeric',
                minute: '2-digit'
              })}
            </time>
            <span>{call.durationMinutes} min</span>
            <span className={sync.tone}>{sync.label}</span>
          </span>
        </span>
        {call.results.length > 0 && (
          <span className="shrink-0 text-[13px] text-slate-600 tabular-nums">
            {filled} of {call.results.length} filled
          </span>
        )}
        <ChevronDown
          aria-hidden
          className={`size-4 shrink-0 text-slate-400 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <Collapse open={open}>
        <div className="px-5 pt-1 pb-5">
          <CallResults call={call} onOpenRule={onOpenRule} />
        </div>
      </Collapse>
    </li>
  );
}

function CallsView({
  calls,
  busy,
  onSimulate,
  onOpenRule
}: {
  calls: CallLog[];
  busy: string | null;
  onSimulate: () => void;
  onOpenRule: (result: ExtractedFieldResult) => void;
}) {
  const days = new Map<string, CallLog[]>();
  for (const call of calls) {
    const day = formatDay(call.createdAt);
    days.set(day, [...(days.get(day) ?? []), call]);
  }
  return (
    <>
      <ViewHeader
        title="Call Feed"
        detail="Your most recent calls, newest first."
        actions={
          <Button
            icon={Play}
            loading={busy === 'simulate'}
            disabled={busy !== null}
            onClick={onSimulate}
          >
            Simulate call
          </Button>
        }
      />
      {calls.length === 0 ? (
        <p className={`${PANEL} px-6 py-14 text-center text-sm text-slate-600`}>
          No calls yet. They appear here as soon as your recorder sends one.
        </p>
      ) : (
        <div className="space-y-8">
          {[...days].map(([day, dayCalls]) => (
            <section key={day}>
              <h2 className="mb-2.5 text-sm font-medium text-slate-500">{day}</h2>
              <ul className={`${PANEL} divide-y divide-slate-100 overflow-hidden`}>
                {dayCalls.map((call) => (
                  <CallRow key={call.id} call={call} onOpenRule={onOpenRule} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Webhooks & Test                                                            */
/* -------------------------------------------------------------------------- */

interface SettingsViewProps {
  state: WorkspaceState;
  busy: string | null;
  onStateChange: (next: WorkspaceState) => void;
  run: RunTask;
  notify: Notify;
}

function WebhooksView({
  state,
  busy,
  onStateChange,
  run,
  notify,
  copy,
  simulate,
  onOpenRule
}: SettingsViewProps & {
  copy: CopyText;
  simulate: (provider: CallProvider, payload?: Record<string, unknown>) => Promise<CallLog>;
  onOpenRule: (result: ExtractedFieldResult) => void;
}) {
  const { workspace } = state;
  const [revealed, setRevealed] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [provider, setProvider] = useState<CallProvider>('fathom');
  const [title, setTitle] = useState('Discovery call');
  const [dealId, setDealId] = useState('');
  const [transcript, setTranscript] = useState(SAMPLE_TRANSCRIPT);
  const [result, setResult] = useState<CallLog | null>(null);

  return (
    <>
      <ViewHeader
        title="Webhooks & Test"
        detail="Give your call recorder one of these URLs. Each finished call then fills your active properties."
      />
      <div className="space-y-6">
        <ul className={`${PANEL} divide-y divide-slate-100`}>
          {WEBHOOK_PROVIDERS.map((id) => {
            const url = `${window.location.origin}/api/webhooks/${id}/${workspace.webhookToken}`;
            return (
              <li key={id} className="flex items-center gap-4 py-2 pr-2 pl-5">
                <span className="w-24 shrink-0 text-sm font-medium text-slate-900">
                  {PROVIDER_LABEL[id]}
                </span>
                <code className="min-w-0 flex-1 truncate text-[13px] text-slate-500">{url}</code>
                <Button
                  variant="ghost"
                  icon={Copy}
                  aria-label={`Copy ${PROVIDER_LABEL[id]} URL`}
                  onClick={() => copy(url, `${PROVIDER_LABEL[id]} webhook URL`)}
                >
                  Copy
                </Button>
              </li>
            );
          })}
        </ul>

        <Section
          title="Require the webhook secret"
          detail={
            <>
              Reject any request without the secret in an{' '}
              <code className="text-[13px] text-slate-700">x-signalfill-secret</code> header.
            </>
          }
          aside={
            <Switch
              label="Require the webhook secret"
              checked={workspace.requireWebhookSecret}
              disabled={busy !== null}
              onChange={(next) =>
                run('require-secret', async () =>
                  onStateChange(await updateWorkspace(workspace.id, { requireWebhookSecret: next }))
                )
              }
            />
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 basis-56 truncate rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
              {revealed ? workspace.webhookSecret : '•'.repeat(28)}
            </code>
            <Button variant="ghost" onClick={() => setRevealed(!revealed)}>
              {revealed ? 'Hide' : 'Show'}
            </Button>
            <Button
              variant="ghost"
              icon={Copy}
              onClick={() => copy(workspace.webhookSecret, 'webhook secret')}
            >
              Copy
            </Button>
            <Button variant="ghost" onClick={() => setConfirmRotate(true)}>
              Rotate
            </Button>
          </div>
          <Collapse open={confirmRotate}>
            <div className="flex flex-wrap items-center gap-2 p-1 pt-4">
              <p className="flex-1 basis-64 text-sm text-slate-700">
                The old secret stops working right away, for every recorder and MCP client using it.
              </p>
              <Button variant="ghost" onClick={() => setConfirmRotate(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={busy === 'rotate'}
                disabled={busy !== null}
                onClick={() =>
                  run('rotate', async () => {
                    onStateChange(await updateWorkspace(workspace.id, { rotateSecret: true }));
                    setConfirmRotate(false);
                    notify('ok', 'Secret rotated. Update your recorder and MCP clients.');
                  })
                }
              >
                Rotate secret
              </Button>
            </div>
          </Collapse>
        </Section>

        <Section
          title="Test a transcript"
          detail="Runs your active properties against any text. It counts as one call."
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run('test-custom', async () => {
                setResult(null);
                const record = dealId.trim();
                setResult(
                  await simulate(provider, {
                    externalCallId: `custom_${Date.now()}`,
                    meetingTitle: title,
                    crmObject: 'deals',
                    ...(record ? { crmRecordId: record } : {}),
                    transcript
                  })
                );
              });
            }}
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Labeled label="Recorder">
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as CallProvider)}
                  className={FIELD}
                >
                  {WEBHOOK_PROVIDERS.map((id) => (
                    <option key={id} value={id}>
                      {PROVIDER_LABEL[id]}
                    </option>
                  ))}
                </select>
              </Labeled>
              <Labeled label="Call title">
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className={FIELD}
                />
              </Labeled>
              <Labeled label="HubSpot deal ID">
                <input
                  value={dealId}
                  placeholder={workspace.hubspotSandboxMode ? 'Optional in sandbox' : '1234567890'}
                  required={
                    !workspace.hubspotSandboxMode && workspace.hubspotWriteMode !== 'dry_run'
                  }
                  onChange={(e) => setDealId(e.target.value)}
                  className={FIELD}
                />
              </Labeled>
            </div>
            <Labeled label="Transcript">
              <textarea
                required
                rows={7}
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                className={`${FIELD} resize-y font-mono leading-relaxed sm:text-[13px]`}
              />
            </Labeled>
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant="primary"
                loading={busy === 'test-custom'}
                disabled={busy !== null}
              >
                Run transcript
              </Button>
              <Button
                loading={busy === 'test-sample'}
                disabled={busy !== null}
                onClick={() =>
                  run('test-sample', async () => {
                    setResult(null);
                    setResult(await simulate(provider));
                  })
                }
              >
                Send a sample call instead
              </Button>
            </div>
          </form>
          {result && (
            <div className="mt-6 border-t border-slate-100 pt-5 transition-opacity duration-300 starting:opacity-0">
              <h3 className="mb-2 text-sm font-semibold text-slate-900">
                {result.meetingTitle}:{' '}
                <span className={syncStatus(result).tone}>{syncStatus(result).label}</span>
              </h3>
              <CallResults call={result} onOpenRule={onOpenRule} />
            </div>
          )}
        </Section>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* HubSpot Safety                                                             */
/* -------------------------------------------------------------------------- */

function HubSpotView({ state, busy, onStateChange, run, notify }: SettingsViewProps) {
  const { workspace } = state;
  const [token, setToken] = useState('');

  return (
    <>
      <ViewHeader
        title="HubSpot Safety"
        detail="Control what SignalFill can reach in HubSpot, and what it may change."
      />
      <div className="space-y-6">
        <Section
          title="Pause all syncing"
          detail="Kill switch. New calls are still logged, but nothing is extracted or written."
          aside={
            <Switch
              label="Pause all syncing"
              tone="bg-rose-600"
              checked={workspace.syncPaused}
              disabled={busy !== null}
              onChange={(next) =>
                run('pause', async () =>
                  onStateChange(await updateWorkspace(workspace.id, { syncPaused: next }))
                )
              }
            />
          }
        />

        <Section title="When a call comes in">
          <fieldset className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
            <legend className="sr-only">Write mode</legend>
            {WRITE_MODES.map((mode) => (
              <RadioRow
                key={mode.id}
                name="write-mode"
                label={mode.label}
                detail={mode.detail}
                disabled={busy !== null}
                checked={workspace.hubspotWriteMode === mode.id}
                onSelect={() =>
                  run('write-mode', async () => {
                    onStateChange(
                      await updateWorkspace(workspace.id, { hubspotWriteMode: mode.id })
                    );
                    notify('ok', `Write mode is now “${mode.label}”.`);
                  })
                }
              />
            ))}
          </fieldset>
        </Section>

        <Section
          title={workspace.hubspotSandboxMode ? 'Using the sandbox' : 'Connected to HubSpot'}
          detail={
            workspace.hubspotSandboxMode
              ? 'Nothing reaches a real HubSpot account until you connect a token.'
              : workspace.hubspotPortalLabel
          }
          aside={
            workspace.hubspotSandboxMode ? (
              workspace.hubspotConnected && (
                <Button
                  loading={busy === 'go-live'}
                  disabled={busy !== null}
                  onClick={() =>
                    run('go-live', async () => {
                      onStateChange(
                        await updateWorkspace(workspace.id, { hubspotSandboxMode: false })
                      );
                      notify('ok', 'Now using your HubSpot account.');
                    })
                  }
                >
                  Use saved token
                </Button>
              )
            ) : (
              <Button
                loading={busy === 'sandbox'}
                disabled={busy !== null}
                onClick={() =>
                  run('sandbox', async () => {
                    onStateChange(
                      await updateWorkspace(workspace.id, { hubspotSandboxMode: true })
                    );
                    notify('ok', 'Switched to the sandbox.');
                  })
                }
              >
                Switch to sandbox
              </Button>
            )
          }
        >
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run('connect', async () => {
                const res = await testHubSpotConnection(workspace.id, token.trim());
                onStateChange(res.state);
                setToken('');
                notify('ok', `Connected: ${res.portalLabel}`);
              });
            }}
          >
            <div className="min-w-0 flex-1 basis-64">
              <Labeled label="Private app token">
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="pat-na1-…"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className={`${FIELD} font-mono sm:text-[13px]`}
                />
              </Labeled>
            </div>
            <Button
              type="submit"
              variant="primary"
              loading={busy === 'connect'}
              disabled={busy !== null || !token.trim()}
            >
              Test and connect
            </Button>
          </form>
          <ol className="mt-5 list-decimal space-y-1.5 pl-5 text-sm text-slate-600 marker:text-slate-400">
            <li>In HubSpot, open Settings, Integrations, Private Apps, and create an app.</li>
            <li>
              Allow <code className="text-[13px]">crm.objects.deals</code> and{' '}
              <code className="text-[13px]">crm.objects.contacts</code>, read and write.
            </li>
            <li>
              Add <code className="text-[13px]">crm.schemas.deals.write</code> and{' '}
              <code className="text-[13px]">crm.schemas.contacts.write</code> so SignalFill can
              create fields. Leave delete scopes off.
            </li>
          </ol>
        </Section>

        <Section
          title="Protected fields"
          detail="SignalFill refuses to write to these, whatever the write mode."
        >
          <div className="flex flex-wrap gap-1.5">
            {PROTECTED_FIELDS.map((name) => (
              <PropertyPill key={name}>{name}</PropertyPill>
            ))}
            <PropertyPill>hs_*</PropertyPill>
          </div>
        </Section>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* AI & Billing                                                               */
/* -------------------------------------------------------------------------- */

const isByokMode = (mode: AiMode) =>
  mode === 'byok_gemini' || mode === 'byok_anthropic' || mode === 'byok_openai';

function BillingView({ state, busy, onStateChange, run, notify }: SettingsViewProps) {
  const { workspace, plan, plans, monthlyCallLimit, isByok, integrations } = state;
  const [mode, setMode] = useState<AiMode>(workspace.aiMode);
  const [interval, setInterval] = useState<BillingInterval>('annual');
  const [key, setKey] = useState('');

  useEffect(() => setMode(workspace.aiMode), [workspace.aiMode]);

  const used = workspace.callsUsedThisMonth;
  const percent = monthlyCallLimit ? Math.min(100, (used / monthlyCallLimit) * 100) : 0;
  const switchingKeyProvider =
    isByokMode(mode) && isByokMode(workspace.aiMode) && mode !== workspace.aiMode;
  const missingKey =
    isByokMode(mode) && !key.trim() && (!workspace.hasByokApiKey || switchingKeyProvider);
  const changed = mode !== workspace.aiMode || key.trim() !== '';

  const openPortal = () =>
    run('portal', async () => {
      window.location.href = (await openBillingPortal(workspace.id)).url;
    });

  function choosePlan(target: PlanDefinition) {
    // An active Stripe subscription has to be canceled in Stripe, or it keeps billing.
    if (target.id === 'trial' && workspace.stripeSubscriptionId) return openPortal();
    return run(`plan:${target.id}`, async () => {
      if (target.id === 'trial') {
        onStateChange(await updateWorkspace(workspace.id, { planId: 'trial' }));
        notify('ok', `Switched to ${target.name}.`);
        return;
      }
      const checkout = await startCheckout(workspace.id, target.id, interval);
      if (checkout.mode === 'stripe' && checkout.checkoutUrl) {
        window.location.href = checkout.checkoutUrl;
        return;
      }
      onStateChange(checkout.state);
      notify('ok', `Started 7-day ${target.name} (${interval}) trial in sandbox billing. No card was charged.`);
    });
  }

  return (
    <>
      <ViewHeader title="AI & Billing" />
      <div className="space-y-6">
        <Section
          title={
            monthlyCallLimit === null
              ? `${plural(used, 'call')} this month`
              : `${used.toLocaleString()} of ${plural(monthlyCallLimit, 'call')} this month`
          }
          detail={
            isByok
              ? `${plan.name}, on your own key. About $${workspace.estimatedAiCostUsdThisMonth.toFixed(2)} in tokens so far.`
              : plan.name
          }
        >
          {monthlyCallLimit !== null && (
            <div
              role="progressbar"
              aria-label="Calls used this month"
              aria-valuemin={0}
              aria-valuemax={monthlyCallLimit}
              aria-valuenow={Math.min(used, monthlyCallLimit)}
              className="h-1.5 overflow-hidden rounded-full bg-slate-100"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-500 ${percent >= 90 ? 'bg-amber-500' : 'bg-slate-900'}`}
                style={{ width: `${percent}%` }}
              />
            </div>
          )}
          <div className="mt-4 flex items-center justify-between gap-4 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <span>
              Hard quota and spend circuit breaker active, keeping your account within its monthly
              limit.
            </span>
          </div>
        </Section>

        <Section title="AI model">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run('ai-mode', async () => {
                onStateChange(
                  await updateWorkspace(workspace.id, {
                    aiMode: mode,
                    ...(isByokMode(mode) && key.trim() ? { byokApiKey: key.trim() } : {})
                  })
                );
                setKey('');
                notify('ok', 'AI model saved.');
              });
            }}
          >
            <fieldset className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
              <legend className="sr-only">AI model</legend>
              {AI_MODES.map((opt) => (
                <RadioRow
                  key={opt.id}
                  name="ai-mode"
                  label={opt.label}
                  detail={opt.detail}
                  checked={mode === opt.id}
                  onSelect={() => {
                    setMode(opt.id);
                    setKey('');
                  }}
                />
              ))}
            </fieldset>
            {mode === 'managed_hydrogen' && !integrations.managedHydrogenConfigured && (
              <p className="mt-3 text-sm text-amber-700">
                This server has no Gemini API key yet, so managed calls use the built-in sample
                extractor.
              </p>
            )}
            {mode === 'managed_sonnet' && !integrations.managedSonnetConfigured && (
              <p className="mt-3 text-sm text-amber-700">
                This server has no Anthropic key, so managed calls use the built-in sample extractor.
              </p>
            )}
            {isByokMode(mode) && (
              <div className="mt-4">
                <Labeled
                  label="API key"
                  hint={
                    switchingKeyProvider
                      ? 'Your saved key is for another provider, so paste a new one.'
                      : workspace.byokApiKeyMasked
                        ? `Saved: ${workspace.byokApiKeyMasked}. Leave blank to keep it.`
                        : 'Encrypted at rest.'
                  }
                >
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder={
                      mode === 'byok_anthropic'
                        ? 'sk-ant-…'
                        : mode === 'byok_gemini'
                          ? 'AIza…'
                          : 'sk-…'
                    }
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    className={`${FIELD} font-mono sm:text-[13px]`}
                  />
                </Labeled>
              </div>
            )}
            <Button
              type="submit"
              variant="primary"
              className="mt-4"
              loading={busy === 'ai-mode'}
              disabled={busy !== null || !changed || missingKey}
            >
              Save
            </Button>
          </form>
        </Section>

        <Section
          title="Plan"
          detail={
            workspace.stripeCustomerId ? `Subscription: ${workspace.subscriptionStatus}` : undefined
          }
          aside={
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="radiogroup"
                aria-label="Billing cadence"
                className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setInterval('annual')}
                  className={`min-h-9 rounded-md px-3 py-1.5 font-medium cursor-pointer transition sm:min-h-8 sm:py-1 ${
                    interval === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Annual (save 33%)
                </button>
                <button
                  type="button"
                  onClick={() => setInterval('monthly')}
                  className={`min-h-9 rounded-md px-3 py-1.5 font-medium cursor-pointer transition sm:min-h-8 sm:py-1 ${
                    interval === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Monthly (+50%)
                </button>
              </div>
              {workspace.stripeCustomerId && (
                <Button loading={busy === 'portal'} disabled={busy !== null} onClick={openPortal}>
                  Manage billing
                </Button>
              )}
            </div>
          }
        >
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {plans.map((p) => {
              const current = p.id === workspace.planId;
              const price =
                interval === 'monthly' ? p.priceMonthlyBillingUsd : p.priceMonthlyUsd;
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 sm:flex-nowrap"
                >
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="text-sm font-medium text-slate-900">
                      {p.name}
                      <span className="ml-2 font-normal text-slate-600 tabular-nums">
                        {p.priceMonthlyUsd === 0
                          ? 'Free sandbox'
                          : interval === 'monthly'
                            ? `$${price}/mo month-to-month`
                            : `$${price}/mo billed annually`}
                      </span>
                      {p.trialDays > 0 && (
                        <span className="ml-2 inline-block whitespace-nowrap rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-700">
                          7-day trial
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-500">
                      {plural(p.includedManagedCalls, 'managed call')},{' '}
                      {p.byokCallsLimit === null ? 'unlimited' : p.byokCallsLimit} on your own key,{' '}
                      {p.maxRules === null
                        ? 'unlimited properties'
                        : plural(p.maxRules, 'property', 'properties')}
                    </p>
                  </div>
                  {current ? (
                    <span className="inline-flex h-9 items-center gap-1.5 text-sm text-slate-600">
                      <Check className="size-4 text-emerald-600" aria-hidden />
                      Current plan
                    </span>
                  ) : (
                    <Button
                      loading={busy === `plan:${p.id}`}
                      disabled={busy !== null}
                      onClick={() => choosePlan(p)}
                    >
                      {p.priceMonthlyUsd > plan.priceMonthlyUsd ? 'Upgrade' : 'Switch'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* AI Setup & Agent Discovery                                                 */
/* -------------------------------------------------------------------------- */

function McpCard({ workspace, copy }: { workspace: Workspace; copy: CopyText }) {
  const command = `claude mcp add --transport http signalfill "${mcpUrl(workspace)}" --header "Authorization: Bearer ${workspace.webhookSecret}"`;
  const preview = mcpConfig(workspace).replaceAll(workspace.webhookSecret, '••••••••');
  return (
    <Section
      title="Connect Claude over MCP"
      detail="Claude can then read how each property was filled and suggest better prompts. You approve every suggestion in Properties."
    >
      <pre className="overflow-x-auto rounded-xl bg-slate-50 p-4 text-[13px] leading-relaxed text-slate-700">
        {preview}
      </pre>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="primary"
          icon={Copy}
          onClick={() => copy(mcpConfig(workspace), 'MCP config. It contains your secret')}
        >
          Copy MCP server config
        </Button>
        <Button
          icon={Copy}
          onClick={() => copy(command, 'Claude Code command. It contains your secret')}
        >
          Copy Claude Code command
        </Button>
      </div>
    </Section>
  );
}

function DiscoveryView({ copy }: { copy: CopyText }) {
  const [path, setPath] = useState(DISCOVERY_PATHS[0]);
  const [body, setBody] = useState<{ path: string; text: string; failed?: boolean } | null>(null);

  useEffect(() => {
    let stale = false;
    fetchDiscoveryText(path)
      .then((text) => {
        let pretty = text;
        try {
          if (path.endsWith('.json')) pretty = JSON.stringify(JSON.parse(text), null, 2);
        } catch {
          // Not JSON after all: show exactly what the server sent.
        }
        if (!stale) setBody({ path, text: pretty });
      })
      .catch((err) => {
        if (!stale) setBody({ path, text: errorText(err), failed: true });
      });
    return () => {
      stale = true;
    };
  }, [path]);

  const ready = body?.path === path;
  return (
    <>
      <ViewHeader
        title="Agent Discovery"
        detail="What AI search engines and agents read when they look at this app, served live."
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="File"
          value={path}
          onChange={setPath}
          options={DISCOVERY_PATHS.map((p) => ({ id: p, label: p }))}
        />
        <Button
          variant="ghost"
          icon={Copy}
          disabled={!ready || body.failed}
          onClick={() => body && copy(body.text, path)}
        >
          Copy
        </Button>
      </div>
      <pre
        aria-busy={!ready}
        className={`${PANEL} max-h-[70dvh] min-h-64 overflow-auto p-5 text-[13px] leading-relaxed text-slate-700 transition-opacity duration-200 ${ready ? '' : 'opacity-40'} ${body?.failed ? 'text-rose-700' : ''}`}
      >
        {body?.text}
      </pre>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Dashboard shell                                                            */
/* -------------------------------------------------------------------------- */

interface DashboardProps {
  state: WorkspaceState;
  onStateChange: (next: WorkspaceState) => void;
  onBackToLanding: () => void;
  onLogout: () => Promise<void>;
}

export function Dashboard({ state, onStateChange, onBackToLanding, onLogout }: DashboardProps) {
  const { workspace, rules, calls, user, monthlyCallLimit } = state;

  const [view, setView] = useState<ViewId>(viewFromHash);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; type: 'ok' | 'err'; text: string } | null>(null);
  // `open` is separate from `ruleId` so the drawer keeps its content while it slides out.
  const [drawer, setDrawer] = useState<{ ruleId: string | null; open: boolean }>({
    ruleId: null,
    open: false
  });
  const [adding, setAdding] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const notify = useCallback<Notify>((type, text) => {
    setToast((prev) => ({ id: (prev?.id ?? 0) + 1, type, text }));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.type === 'err' ? 8000 : 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const { hash } = window.location;
    if (hash.includes('checkout=')) {
      if (hash.includes('checkout=success')) notify('ok', 'Your new plan is active.');
      else notify('err', 'Checkout canceled. Your plan hasn’t changed.');
      window.history.replaceState(null, '', '#dashboard/billing');
    }
    const sync = () => setView(viewFromHash());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [notify]);

  function navigate(next: ViewId) {
    window.location.hash = next === 'properties' ? 'dashboard' : `dashboard/${next}`;
    setView(next);
    window.scrollTo({ top: 0 });
  }

  const run: RunTask = async (key, task) => {
    setBusy(key);
    try {
      await task();
    } catch (err) {
      notify('err', errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const copy: CopyText = (text, label) => {
    navigator.clipboard.writeText(text).then(
      () => notify('ok', `Copied ${label}.`),
      () => notify('err', 'Your browser blocked the clipboard. Select the text and copy it.')
    );
  };

  async function simulate(
    provider: CallProvider,
    payload?: Record<string, unknown>
  ): Promise<CallLog> {
    let call: CallLog;
    try {
      const res = await simulateCall(workspace.id, provider, payload);
      onStateChange(res.state);
      call = res.call;
    } catch (err) {
      // A call stopped by the monthly limit is still logged, so refresh the feed.
      fetchWorkspaceState(workspace.id).then(onStateChange, () => undefined);
      throw err;
    }

    const filled = call.results.filter((r) => !isEmpty(r.value)).length;
    const summary = `${PROVIDER_LABEL[call.provider]} call read. ${filled} of ${plural(call.results.length, 'property', 'properties')} filled`;
    if (call.status === 'paused') {
      notify('err', 'Syncing is paused, so the call was logged but not read.');
    } else if (call.status === 'failed') {
      notify(
        'err',
        payload
          ? `${summary}, but HubSpot rejected the write.`
          : `${summary}. HubSpot rejected the write because sample calls use a made-up deal.`
      );
    } else {
      notify('ok', call.status === 'dry_run' ? `${summary}, nothing written.` : `${summary}.`);
    }
    return call;
  }

  const simulateSample = () =>
    run('simulate', async () => {
      await simulate('fathom');
    });

  const openRule = (ruleId: string) => {
    setAdding(false);
    setDrawer({ ruleId, open: true });
  };
  const openResult = (result: ExtractedFieldResult) => {
    const rule =
      rules.find((r) => r.id === result.ruleId) ??
      rules.find(
        (r) => r.valueProperty === result.valueProperty && r.crmObject === result.crmObject
      );
    if (rule) openRule(rule.id);
    else notify('err', `${result.ruleName} has been deleted.`);
  };
  const closeDrawer = () => setDrawer((prev) => ({ ...prev, open: false }));

  const setDraft = (ruleId: string, next: string | undefined) =>
    setDrafts(({ [ruleId]: _old, ...rest }) =>
      next === undefined ? rest : { ...rest, [ruleId]: next }
    );

  const populations = useMemo(
    () => new Map(rules.map((rule) => [rule.id, populationsFor(rule, calls)])),
    [rules, calls]
  );
  const pending = state.suggestions.filter((s) => s.status === 'pending');
  const drawerRule = rules.find((r) => r.id === drawer.ruleId);
  const writeMode = WRITE_MODES.find((m) => m.id === workspace.hubspotWriteMode);

  const toastNode = (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-5 z-50 flex justify-center"
    >
      {toast && (
        <div
          key={toast.id}
          className="pointer-events-auto flex max-w-lg items-start gap-2.5 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-xl transition duration-300 ease-out motion-reduce:transition-none starting:translate-y-3 starting:opacity-0"
        >
          {toast.type === 'ok' ? (
            <Check className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden />
          ) : (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-label="Problem" />
          )}
          <span className="min-w-0 break-words">{toast.text}</span>
        </div>
      )}
    </div>
  );

  const nav = (
    <nav
      aria-label="Dashboard"
      className="flex gap-1 overflow-x-auto px-3 pr-7 pb-2 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)] lg:[mask-image:none] lg:flex-col lg:gap-6 lg:overflow-visible lg:pr-3 lg:pb-0"
    >
      {NAV_GROUPS.map((group, i) => (
        <ul key={i} className="flex shrink-0 gap-1 lg:flex-col lg:gap-0.5">
          {group.map(({ id, label, icon: Icon }) => (
            <li key={id}>
              <button
                type="button"
                aria-current={view === id ? 'page' : undefined}
                onClick={() => navigate(id)}
                className={`flex min-h-10 lg:min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm whitespace-nowrap transition-colors ${FOCUS} focus-visible:-outline-offset-2 ${
                  view === id
                    ? 'bg-slate-200/70 font-medium text-slate-900'
                    : 'text-slate-600 hover:bg-slate-200/40 hover:text-slate-900'
                }`}
              >
                <Icon className="hidden size-4 shrink-0 text-slate-500 lg:block" aria-hidden />
                {label}
                {id === 'properties' && pending.length > 0 && (
                  <span
                    title={plural(pending.length, 'prompt suggestion')}
                    className="ml-auto rounded-full bg-indigo-100 px-1.5 text-xs font-medium text-indigo-700 tabular-nums"
                  >
                    {pending.length}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ))}
    </nav>
  );

  const settingsProps: SettingsViewProps = { state, busy, onStateChange, run, notify };

  return (
    <div className="min-h-dvh bg-white text-slate-900 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 lg:flex lg:h-dvh lg:flex-col lg:border-r lg:border-b-0">
        <div className="flex items-center gap-2.5 px-5 py-3 lg:pt-6 lg:pb-7">
          <button
            type="button"
            onClick={onBackToLanding}
            aria-label="SignalFill home"
            className={`grid size-10 lg:size-8 shrink-0 cursor-pointer place-items-center rounded-lg transition hover:opacity-85 ${FOCUS}`}
          >
            <MascotMark className="size-8" />
          </button>
          <span className="min-w-0 truncate text-sm font-semibold">{workspace.name}</span>
          <button
            type="button"
            onClick={user ? () => run('logout', onLogout) : onBackToLanding}
            className={`ml-auto inline-flex min-h-10 shrink-0 cursor-pointer items-center rounded-md px-2 text-sm text-slate-600 hover:text-slate-900 lg:hidden ${FOCUS}`}
          >
            {user ? 'Sign out' : 'Sign up'}
          </button>
        </div>
        {nav}
        <div className="mt-auto hidden space-y-3 px-5 pb-5 text-[13px] text-slate-500 lg:block">
          <button
            type="button"
            onClick={() => navigate('billing')}
            className={`block cursor-pointer rounded-md text-left tabular-nums transition-colors hover:text-slate-900 ${FOCUS}`}
          >
            {monthlyCallLimit === null
              ? `${plural(workspace.callsUsedThisMonth, 'call')} this month`
              : `${workspace.callsUsedThisMonth.toLocaleString()} of ${plural(monthlyCallLimit, 'call')} this month`}
          </button>
          {user ? (
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{user.email}</span>
              <button
                type="button"
                aria-label="Sign out"
                title="Sign out"
                onClick={() => run('logout', onLogout)}
                className={`-mr-2 grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg transition-colors hover:bg-slate-200/60 hover:text-slate-900 ${FOCUS}`}
              >
                <LogOut className="size-4" aria-hidden />
              </button>
            </div>
          ) : (
            <p>
              You&rsquo;re in the shared demo.{' '}
              <button
                type="button"
                onClick={onBackToLanding}
                className={`cursor-pointer rounded-md font-medium text-slate-900 underline underline-offset-2 ${FOCUS}`}
              >
                Sign up
              </button>{' '}
              to connect your HubSpot.
            </p>
          )}
        </div>
      </aside>

      <main className="min-w-0 px-4 py-8 sm:px-8 lg:py-12">
        <div className="mx-auto max-w-4xl">
          {workspace.syncPaused && view !== 'hubspot' && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 py-3 pr-3 pl-5 text-sm text-amber-900">
              <span>Syncing is paused. New calls are logged but not read.</span>
              <Button
                loading={busy === 'resume'}
                disabled={busy !== null}
                onClick={() =>
                  run('resume', async () => {
                    onStateChange(await updateWorkspace(workspace.id, { syncPaused: false }));
                    notify('ok', 'Syncing resumed.');
                  })
                }
              >
                Resume
              </Button>
            </div>
          )}

          <div key={view} className="transition-opacity duration-200 starting:opacity-0">
            {view === 'properties' && (
              <>
                <ViewHeader
                  title="Properties"
                  detail={
                    <button
                      type="button"
                      onClick={() => navigate('hubspot')}
                      className={`cursor-pointer rounded-md text-left transition-colors hover:text-slate-900 ${FOCUS}`}
                    >
                      {workspace.hubspotSandboxMode
                        ? 'Writing to the HubSpot sandbox'
                        : 'Writing to HubSpot'}
                      {writeMode && `, ${writeMode.short}`}
                    </button>
                  }
                  actions={
                    <>
                      <Button
                        icon={Play}
                        loading={busy === 'simulate'}
                        disabled={busy !== null}
                        onClick={simulateSample}
                      >
                        Simulate call
                      </Button>
                      <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
                        Add property
                      </Button>
                    </>
                  }
                />

                <OnboardingWizard
                  workspace={workspace}
                  rules={rules}
                  onCopy={copy}
                  onSimulateTest={async () => {
                    const call = await simulate('fathom');
                    if (call.results.length === 0) {
                      throw new Error(
                        call.errorMessage ?? 'The call was read, but no property is active yet.'
                      );
                    }
                  }}
                  onTestHubSpot={async (token) => {
                    const res = await testHubSpotConnection(workspace.id, token);
                    onStateChange(res.state);
                    notify('ok', `Connected: ${res.portalLabel}`);
                  }}
                  onUseSandbox={async () =>
                    onStateChange(await updateWorkspace(workspace.id, { hubspotSandboxMode: true }))
                  }
                  onSetStep={async (step) =>
                    onStateChange(await updateWorkspace(workspace.id, { onboardingStep: step }))
                  }
                  onCreateAllPairs={async () => {
                    const active = rules.filter((r) => r.enabled);
                    for (const r of active) {
                      await createHubSpotPair(workspace.id, {
                        crmObject: r.crmObject,
                        label: r.name,
                        valueProperty: r.valueProperty,
                        reasonProperty: r.reasonProperty
                      });
                    }
                    notify(
                      'ok',
                      `Created ${plural(active.length * 2, 'field')} in ${workspace.hubspotSandboxMode ? 'the sandbox' : 'HubSpot'}.`
                    );
                  }}
                />

                {rules.length === 0 ? (
                  <div className={`${PANEL} px-6 py-16 text-center`}>
                    <p className="text-[15px] font-medium text-slate-900">
                      Choose the first HubSpot property to fill
                    </p>
                    <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">
                      Write one yourself, or start from a pack for sales or marketing.
                    </p>
                    <Button
                      variant="primary"
                      icon={Plus}
                      className="mt-5"
                      onClick={() => setAdding(true)}
                    >
                      Add property
                    </Button>
                  </div>
                ) : (
                  <ul className={`${PANEL} divide-y divide-slate-100 overflow-hidden`}>
                    {rules.map((rule) => (
                      <PropertyRow
                        key={rule.id}
                        rule={rule}
                        populations={populations.get(rule.id) ?? []}
                        suggestionCount={pending.filter((s) => s.ruleId === rule.id).length}
                        hasDraft={rule.id in drafts && drafts[rule.id] !== rule.prompt}
                        onOpen={() => openRule(rule.id)}
                      />
                    ))}
                  </ul>
                )}
              </>
            )}

            {view === 'calls' && (
              <CallsView
                calls={calls}
                busy={busy}
                onSimulate={simulateSample}
                onOpenRule={openResult}
              />
            )}
            {view === 'webhooks' && (
              <WebhooksView
                {...settingsProps}
                copy={copy}
                simulate={simulate}
                onOpenRule={openResult}
              />
            )}
            {view === 'hubspot' && <HubSpotView {...settingsProps} />}
            {view === 'billing' && <BillingView {...settingsProps} />}
            {view === 'setup' && (
              <>
                <ViewHeader title="AI Setup" detail="Let Claude set up and tune SignalFill." />
                <div className="space-y-6">
                  <McpCard workspace={workspace} copy={copy} />
                  <AiSetupGuide
                    workspace={workspace}
                    rules={rules}
                    onCopy={copy}
                    onImportRules={async (list) => {
                      const res = await importRulesJson(workspace.id, list);
                      onStateChange(res.state);
                      const skippedNote = res.skipped.length
                        ? ` Skipped: ${res.skipped.join(', ')}.`
                        : '';
                      notify(
                        res.added > 0 ? 'ok' : 'err',
                        `Imported ${plural(res.added, 'property', 'properties')}.${skippedNote}`
                      );
                    }}
                  />
                </div>
              </>
            )}
            {view === 'discovery' && <DiscoveryView copy={copy} />}
          </div>
        </div>
      </main>

      <Sheet
        wide
        open={drawer.open && drawerRule !== undefined}
        onClose={closeDrawer}
        label={drawerRule?.name ?? 'Property'}
        toast={toastNode}
      >
        {drawerRule && (
          <PropertyDetail
            key={drawerRule.id}
            rule={drawerRule}
            workspace={workspace}
            populations={populations.get(drawerRule.id) ?? []}
            suggestions={pending.filter((s) => s.ruleId === drawerRule.id)}
            draft={drafts[drawerRule.id]}
            busy={busy}
            onDraft={(next) => setDraft(drawerRule.id, next)}
            onStateChange={onStateChange}
            onSimulate={simulateSample}
            onClose={closeDrawer}
            run={run}
            notify={notify}
            copy={copy}
          />
        )}
      </Sheet>

      <Sheet open={adding} onClose={() => setAdding(false)} label="Add property" toast={toastNode}>
        <AddProperty
          open={adding}
          state={state}
          busy={busy}
          onStateChange={onStateChange}
          onCreated={openRule}
          onUpgrade={() => {
            setAdding(false);
            navigate('billing');
          }}
          onClose={() => setAdding(false)}
          run={run}
          notify={notify}
        />
      </Sheet>

      {!drawer.open && !adding && toastNode}
    </div>
  );
}
