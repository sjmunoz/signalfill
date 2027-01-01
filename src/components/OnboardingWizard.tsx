import { useEffect, useState } from 'react';
import { Check, Copy, LoaderCircle } from 'lucide-react';
import type { CallProvider, ExtractionRule, Workspace } from '../types';

interface OnboardingWizardProps {
  workspace: Workspace;
  rules: ExtractionRule[];
  onCopy: (text: string, label: string) => void;
  /** Handlers reject on failure: the step then stays open and shows the message. */
  onSimulateTest: () => Promise<void>;
  onTestHubSpot: (token: string) => Promise<void>;
  onUseSandbox: () => Promise<void>;
  onSetStep: (step: number) => Promise<void>;
  onCreateAllPairs: () => Promise<void>;
}

const STEPS = ['Connect webhook', 'Connect HubSpot key', 'Test a call'];
const DONE_STEP = STEPS.length + 1;

const RECORDERS: Array<{ id: CallProvider; label: string }> = [
  { id: 'fathom', label: 'Fathom' },
  { id: 'gong', label: 'Gong' },
  { id: 'google_meet', label: 'Google Meet' },
  { id: 'fireflies', label: 'Fireflies' },
  { id: 'chorus', label: 'Chorus' },
  { id: 'grain', label: 'Grain' },
  { id: 'generic', label: 'Other' }
];

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500';
const PRIMARY = `inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-3.5 text-sm font-medium text-white transition hover:bg-slate-700 disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;
const QUIET = `inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;
const FIELD =
  'h-9 rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 transition placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-3 focus:ring-indigo-500/15 sm:text-sm';

export function OnboardingWizard({
  workspace,
  rules,
  onCopy,
  onSimulateTest,
  onTestHubSpot,
  onUseSandbox,
  onSetStep,
  onCreateAllPairs
}: OnboardingWizardProps) {
  const current = Math.max(1, workspace.onboardingStep);
  const [viewing, setViewing] = useState(current);
  const [recorder, setRecorder] = useState<CallProvider>('fathom');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setViewing(current);
    setError(null);
  }, [current]);

  if (current >= DONE_STEP) return null;

  const webhookUrl = `${window.location.origin}/api/webhooks/${recorder}/${workspace.webhookToken}`;
  const activeRules = rules.filter((r) => r.enabled).length;

  async function run(key: string, task: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  }

  // Revisiting an earlier step never moves progress backwards.
  async function complete(step: number) {
    if (step + 1 > current) await onSetStep(step + 1);
    else setViewing(step + 1);
  }

  const spinner = <LoaderCircle className="size-4 animate-spin" aria-hidden />;

  return (
    <section
      aria-label="Setup"
      className="mb-8 rounded-2xl border border-slate-200 bg-white px-5 py-4"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Next step</h2>
        <ol className="flex flex-1 items-center gap-x-3 max-sm:order-last max-sm:basis-full sm:flex-wrap sm:gap-x-5 sm:gap-y-1">
          {STEPS.map((label, i) => {
            const step = i + 1;
            const done = step < current;
            const selected = step === viewing;
            return (
              <li key={label}>
                <button
                  type="button"
                  disabled={step > current || busy !== null}
                  aria-current={selected ? 'step' : undefined}
                  onClick={() => {
                    setViewing(step);
                    setError(null);
                  }}
                  className={`inline-flex min-h-9 items-center gap-2 rounded-md px-1.5 py-1 text-sm transition-colors enabled:cursor-pointer ${FOCUS} ${
                    selected
                      ? 'font-medium text-slate-900'
                      : 'text-slate-500 enabled:hover:text-slate-900'
                  }`}
                >
                  <span
                    className={`grid size-5 place-items-center rounded-full text-xs font-medium tabular-nums transition-colors ${
                      done
                        ? 'bg-emerald-100 text-emerald-800'
                        : selected
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {done ? <Check className="size-3" strokeWidth={3} aria-label="Done" /> : step}
                  </span>
                  <span className={selected ? 'whitespace-nowrap' : 'whitespace-nowrap max-sm:sr-only'}>
                    {label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run('hide', () => onSetStep(DONE_STEP))}
          className={`ml-auto inline-flex min-h-9 cursor-pointer items-center rounded-md px-2 text-sm text-slate-500 transition-colors hover:text-slate-900 ${FOCUS}`}
        >
          Skip setup
        </button>
      </div>

      <div
        key={viewing}
        className="mt-4 border-t border-slate-100 pt-4 transition-opacity duration-300 starting:opacity-0"
      >
        {viewing === 1 && (
          <>
            <p className="mb-3 text-sm text-slate-600">
              Paste this URL into your call recorder&rsquo;s webhook settings
              {workspace.requireWebhookSecret && (
                <>
                  , with the secret in an{' '}
                  <code className="text-[13px] text-slate-900">x-signalfill-secret</code> header
                </>
              )}
              .
            </p>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Call recorder"
                value={recorder}
                onChange={(e) => setRecorder(e.target.value as CallProvider)}
                className={`${FIELD} cursor-pointer`}
              >
                {RECORDERS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
              <input
                readOnly
                aria-label="Webhook URL"
                value={webhookUrl}
                onFocus={(e) => e.currentTarget.select()}
                className={`${FIELD} min-w-0 flex-1 basis-56 font-mono text-ellipsis sm:text-[13px]`}
              />
              <button
                type="button"
                className={QUIET}
                onClick={() => onCopy(webhookUrl, 'webhook URL')}
              >
                <Copy className="size-4" aria-hidden />
                Copy URL
              </button>
              {workspace.requireWebhookSecret && (
                <button
                  type="button"
                  className={QUIET}
                  onClick={() => onCopy(workspace.webhookSecret, 'webhook secret')}
                >
                  <Copy className="size-4" aria-hidden />
                  Copy secret
                </button>
              )}
              <button
                type="button"
                disabled={busy !== null}
                className={PRIMARY}
                onClick={() => run('webhook', () => complete(1))}
              >
                {busy === 'webhook' && spinner}
                I&rsquo;ve added it
              </button>
            </div>
          </>
        )}

        {viewing === 2 && (
          <>
            <p className="mb-3 text-sm text-slate-600">
              In HubSpot, open Settings, Integrations, Private Apps. Create an app with read and
              write access to deals and contacts, and no delete scopes. Then paste its token.
            </p>
            {workspace.planId === 'trial' && (
              <p className="mb-3 rounded-lg bg-orange-50/70 px-3 py-2 text-xs text-orange-900">
                Sandbox mode lets you test sample calls freely. Live HubSpot writes require a
                7-day trial plan under <strong className="font-semibold">AI &amp; Billing</strong>{' '}
                (annual default, or +50% month-to-month).
              </p>
            )}
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run('hubspot', async () => {
                  await onTestHubSpot(token.trim());
                  setToken('');
                  await complete(2);
                });
              }}
            >
              <input
                type="password"
                autoComplete="off"
                aria-label="HubSpot private app token"
                placeholder="pat-na1-…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className={`${FIELD} min-w-0 flex-1 basis-56 font-mono sm:text-[13px]`}
              />
              <button type="submit" disabled={busy !== null || !token.trim()} className={PRIMARY}>
                {busy === 'hubspot' && spinner}
                Connect
              </button>
              <button
                type="button"
                disabled={busy !== null}
                className={QUIET}
                onClick={() =>
                  run('sandbox', async () => {
                    await onUseSandbox();
                    await complete(2);
                  })
                }
              >
                {busy === 'sandbox' && spinner}
                Use the sandbox for now
              </button>
            </form>
          </>
        )}

        {viewing === 3 && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <p className="min-w-0 flex-1 basis-72 text-sm text-slate-600">
              Run a sample call through your {activeRules} active{' '}
              {activeRules === 1 ? 'property' : 'properties'}, then open one to see what was filled
              in and why.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== null || activeRules === 0}
                className={QUIET}
                onClick={() => run('pairs', onCreateAllPairs)}
              >
                {busy === 'pairs' && spinner}
                Create fields in HubSpot
              </button>
              <button
                type="button"
                disabled={busy !== null}
                className={PRIMARY}
                onClick={() =>
                  run('test', async () => {
                    await onSimulateTest();
                    await complete(3);
                  })
                }
              >
                {busy === 'test' && spinner}
                Run test call
              </button>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-rose-700">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
