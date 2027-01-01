import { useState } from 'react';
import {
  BookOpen,
  Bot,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  Upload,
  Webhook
} from 'lucide-react';
import type { ExtractionRule, Workspace } from '../types';

interface AiSetupGuideProps {
  workspace: Workspace;
  rules: ExtractionRule[];
  onCopy: (text: string, label: string) => void;
  onImportRules: (rules: Array<Record<string, unknown>>) => Promise<void>;
}

export function AiSetupGuide({
  workspace,
  rules,
  onCopy,
  onImportRules
}: AiSetupGuideProps) {
  const [selectedPromptId, setSelectedPromptId] = useState<
    'master' | 'hubspot' | 'webhook' | 'rules'
  >('master');
  const [jsonInput, setJsonInput] = useState(`[
  {
    "name": "Champion",
    "crmObject": "deals",
    "valueProperty": "meddpicc_champion",
    "reasonProperty": "meddpicc_champion_reason",
    "valueType": "string",
    "enumOptions": [],
    "prompt": "Identify the internal champion actively advocating for our solution and why they care."
  }
]`);
  const [importing, setImporting] = useState(false);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://app.signalfill.com';
  const webhookBase = `${origin}/api/webhooks/<provider>/${workspace.webhookToken}`;
  const maskedSecret = `${workspace.webhookSecret.slice(0, 8)}••••••••`;

  function makePrompts(includeRealSecret: boolean) {
    const secretVal = includeRealSecret ? workspace.webhookSecret : maskedSecret;
    return {
      master: {
        title: '1. Full Autopilot Setup Prompt (Paste into Claude)',
        subtitle:
          'Give this prompt to Claude Desktop, claude.ai, or Claude Code to walk through safe HubSpot scopes, webhook wiring, and custom rules.',
        body: `You are my AI RevOps integration assistant. Help me safely set up SignalFill (${origin}) so my sales/marketing calls automatically fill TWO HubSpot properties per insight (the value property + the *_reason proof property).

My SignalFill workspace details:
- Workspace: ${workspace.name}
- Webhook URL template: ${webhookBase} (replace <provider> with gong, fathom, google_meet, fireflies, chorus, or generic)
- Webhook Auth Header: x-signalfill-secret: ${secretVal}
- Current HubSpot Write Safety Mode: ${workspace.hubspotWriteMode}
- Active Rules (${rules.length}): ${rules.map((r) => `${r.valueProperty} + ${r.reasonProperty}`).join(', ') || 'None yet'}

Walk me through these 4 steps ONE AT A TIME, waiting for my confirmation after each:
1. HUBSPOT LEAST-PRIVILEGE KEY: Tell me exact clicks to create a HubSpot Private App with ONLY crm.objects.deals.read, crm.objects.deals.write, crm.objects.contacts.read, crm.objects.contacts.write, and crm.schemas.deals.write (NO delete or admin scopes). Tell me to keep SignalFill in "fill_empty_only" or "dry_run" mode while testing.
2. CALL RECORDER WEBHOOK: Ask which call tool I use (Gong, Fathom, Google Meet, Fireflies, Zapier/Make) and give me the exact pasteable webhook URL + x-signalfill-secret header + JSON payload mapping.
3. CUSTOM DUAL-PROPERTY RULES: Ask 3 quick questions about my sales/marketing process, then output a valid JSON array matching [{"name","crmObject","valueProperty","reasonProperty","valueType","enumOptions","prompt"}] so I can 1-click import it into SignalFill.
4. SAFE LIVE TEST: Give me one curl command or UI button click to send a test transcript and verify both the value field and *_reason field populated safely without overwriting human data.`
      },
      hubspot: {
        title: '2. Safe HubSpot Private App Prompt (Minimal Permissions)',
        subtitle:
          'Use this when you want Claude to audit and walk you through granting the smallest possible HubSpot write permissions.',
        body: `Guide me step-by-step to create a minimal-permission HubSpot Private App for SignalFill.
Rules for safety:
- NEVER ask me to enable any ".delete" scopes or super-admin scopes.
- ONLY enable: crm.objects.deals.read, crm.objects.deals.write, crm.objects.contacts.read, crm.objects.contacts.write, crm.schemas.deals.write, crm.schemas.contacts.write.
- Explain how SignalFill's "fill_empty_only" mode prevents overwriting human-entered fields and how core fields (dealstage, amount, closedate, hubspot_owner_id) are hard-blocked.
- Once I paste my pat-... token into SignalFill, tell me how to run a dry-run test first.`
      },
      webhook: {
        title: '3. Gong / Fathom / Google Meet Webhook Prompt',
        subtitle:
          'Paste into Claude alongside a screenshot or description of your call recorder settings so Claude wires the exact webhook + secret header.',
        body: `Help me connect my call recorder to SignalFill.
My endpoint:
- Gong: ${origin}/api/webhooks/gong/${workspace.webhookToken}
- Fathom: ${origin}/api/webhooks/fathom/${workspace.webhookToken}
- Google Meet / Zapier / Make: ${origin}/api/webhooks/google_meet/${workspace.webhookToken}
- Fireflies: ${origin}/api/webhooks/fireflies/${workspace.webhookToken}
Required security header:
- x-signalfill-secret: ${secretVal}

Ask me which call recorder (or Zapier/Make workflow) I have open right now, and give me exact click-by-click instructions plus a test curl payload including contact_email so SignalFill matches the right HubSpot Deal automatically.`
      },
      rules: {
        title: '4. Rule & Prompt Generator (Outputs SignalFill JSON)',
        subtitle:
          'Tell Claude your sales playbook (MEDDPICC, SPICED, BANT, Marketing Attribution) and paste the JSON output below to import.',
        body: `Design 5 custom dual-property extraction rules for SignalFill based on my business. First ask me what we sell, our CRM object (deals or contacts), and what reps forget to fill in HubSpot.
Then output ONLY a JSON array (no extra prose) matching this exact schema:
[
  {
    "name": "Rule Display Name",
    "crmObject": "deals",
    "valueProperty": "snake_case_hubspot_field",
    "reasonProperty": "snake_case_hubspot_field_reason",
    "valueType": "string",
    "enumOptions": [],
    "prompt": "Clear instruction for Claude Sonnet to extract the value + transcript evidence."
  }
]
Important: never use protected HubSpot core fields (dealstage, amount, closedate, hubspot_owner_id, email, hs_*).`
      }
    };
  }

  const displayPrompts = makePrompts(false);
  const copyPrompts = makePrompts(true);

  async function handleImport() {
    setImporting(true);
    try {
      const parsed = JSON.parse(jsonInput);
      const list = Array.isArray(parsed) ? parsed : parsed?.rules;
      if (!Array.isArray(list)) {
        throw new Error('Paste a JSON array of rule objects.');
      }
      await onImportRules(list);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Invalid JSON');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600">
            <Bot className="w-3.5 h-3.5" />
            AI-Native Setup
          </div>
          <h1 className="text-lg font-semibold text-slate-900">
            Let Claude set up SignalFill for you
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            Copy a prompt below into Claude Desktop, claude.ai, or Claude Code. Secrets are masked
            on screen and included when copied.
          </p>
        </div>

        <button
          onClick={() =>
            onCopy(copyPrompts.master.body, 'Master Claude Setup Prompt (includes secret)')
          }
          className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium flex items-center gap-2 cursor-pointer shrink-0 transition"
        >
          <Copy className="w-3.5 h-3.5" />
          Copy Master Prompt
        </button>
      </div>

      {/* Prompt Selector + Copy Box */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['master', '1. Full Setup'],
              ['hubspot', '2. Safe HubSpot Key'],
              ['webhook', '3. Webhook Wiring'],
              ['rules', '4. Rules Generator']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setSelectedPromptId(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                selectedPromptId === id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {displayPrompts[selectedPromptId].title}
            </h2>
            <p className="text-xs text-slate-500">{displayPrompts[selectedPromptId].subtitle}</p>
          </div>
          <button
            onClick={() =>
              onCopy(
                copyPrompts[selectedPromptId].body,
                `${displayPrompts[selectedPromptId].title} (includes secret)`
              )
            }
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Prompt
          </button>
        </div>

        <pre className="rounded-lg border border-slate-200 bg-slate-50 text-slate-700 p-4 text-xs overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-72 font-mono">
          {displayPrompts[selectedPromptId].body}
        </pre>
      </div>

      {/* 1-Click Import Rules JSON from Claude */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <Upload className="w-4 h-4 text-slate-500" />
            Import JSON rules from Claude
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Paste the JSON array Claude outputs to add all rules at once. Protected HubSpot system
            fields are automatically blocked.
          </p>
        </div>

        <textarea
          rows={6}
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono text-slate-800 focus:outline-none focus:border-indigo-500"
        />

        <button
          disabled={importing}
          onClick={handleImport}
          className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
        >
          <Upload className="w-3.5 h-3.5" />
          {importing ? 'Importing...' : 'Import Claude Rules JSON'}
        </button>
      </div>

      {/* Visual Step-by-Step Tutorials */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <KeyRound className="w-4 h-4 text-slate-500" />
            Safe HubSpot setup (60 seconds)
          </div>
          <ol className="list-decimal pl-4 space-y-1.5 text-xs text-slate-600 leading-relaxed">
            <li>
              In HubSpot: <b>Settings → Integrations → Private Apps → Create a private app</b>.
            </li>
            <li>
              Enable <b>only</b> read/write for Deals &amp; Contacts (
              <code>crm.objects.deals.read</code>, <code>crm.objects.deals.write</code>,{' '}
              <code>crm.objects.contacts.read</code>, <code>crm.objects.contacts.write</code>,{' '}
              <code>crm.schemas.deals.write</code>). Never enable Delete scopes.
            </li>
            <li>
              Keep SignalFill on <b>Fill Empty Only</b> or <b>Dry-Run</b> write mode until you
              verify your first test call.
            </li>
          </ol>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Webhook className="w-4 h-4 text-slate-500" />
            Gong, Fathom &amp; Google Meet webhooks
          </div>
          <ol className="list-decimal pl-4 space-y-1.5 text-xs text-slate-600 leading-relaxed">
            <li>
              Copy your provider URL from <b>Webhooks &amp; Test</b>.
            </li>
            <li>
              Set method to <code>POST</code> JSON in Gong, Fathom, or Zapier/Make.
            </li>
            <li>
              Add header <code>x-signalfill-secret: {maskedSecret}</code> (copy full secret in the
              Webhooks tab).
            </li>
            <li>
              Include <code>hubspot_deal_id</code> or <code>contact_email</code> to match the right
              HubSpot Deal automatically.
            </li>
          </ol>
        </div>
      </div>

      {/* Security Guarantees Summary */}
      <div className="border border-slate-200 bg-white rounded-xl p-5 space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Lock className="w-4 h-4 text-emerald-600" />
          Write-access safety guarantees
        </div>
        <div className="grid sm:grid-cols-2 gap-2 text-xs text-slate-600">
          <div className="flex items-start gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>AES-256-GCM encryption at rest for HubSpot tokens &amp; BYOK keys</span>
          </div>
          <div className="flex items-start gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>Protected core fields (dealstage, amount, closedate, hs_*) hard-blocked</span>
          </div>
          <div className="flex items-start gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>Transcript prompt-injection isolation (&lt;call_transcript_untrusted&gt;)</span>
          </div>
          <div className="flex items-start gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>Instant Kill Switch + Dry-Run &amp; Fill-Empty-Only HubSpot modes</span>
          </div>
        </div>
        <div className="pt-1 text-[11px] text-slate-500 flex items-center gap-1.5">
          <BookOpen className="w-3.5 h-3.5" />
          <span>
            Also exposed for agents at <code>/setup/claude-prompt.txt</code> and{' '}
            <code>/docs/setup-guide.md</code>.
          </span>
        </div>
      </div>
    </div>
  );
}
