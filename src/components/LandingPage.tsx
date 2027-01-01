import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Copy, Lock, Plus } from 'lucide-react';
import type { BillingInterval, PlanDefinition, PlanId, UserAccount, WorkspaceState } from '../types';
import { AgentPipeline3D, PropertyName } from './AgentPipeline3D';
import { AuthModal, Segmented } from './AuthModal';
import { MascotMark, MascotSquad } from './MascotMark';
import type { AuthMode } from './AuthModal';

interface LandingPageProps {
  plans: PlanDefinition[];
  user: UserAccount | null;
  googleOAuthConfigured: boolean;
  authError?: string | null;
  onAuthenticated: (
    state: WorkspaceState,
    targetPlan?: PlanId,
    targetInterval?: BillingInterval
  ) => void;
  onOpenDemo: () => void;
}

/* ---------------------------------- Content --------------------------------- */

const STEPS = [
  {
    title: 'Paste one webhook URL into your call recorder',
    body: 'Works with Gong, Fathom, Google Meet, Fireflies, Chorus, Grain, and Avoma.'
  },
  {
    title: 'Connect HubSpot',
    body: 'Paste a Private App token. SignalFill matches each call to the right deal or contact.'
  },
  {
    title: 'Turn on your rules',
    body: 'Start with the MEDDPICC or marketing ops pack, then add your own in plain English. SignalFill creates both properties for each rule.'
  }
];

const SETUP_PROMPT = `Help me set up SignalFill, which reads my sales calls and fills two HubSpot properties per field: the value, and a *_reason property with the transcript quote.

Walk me through these steps one at a time and wait for me to confirm each one:

1. Create a HubSpot Private App with only these scopes: crm.objects.deals.read, crm.objects.deals.write, crm.objects.contacts.read, crm.objects.contacts.write, crm.schemas.deals.write. No delete or admin scopes.
2. Ask which call recorder I use, then show me where to paste my SignalFill webhook URL and the x-signalfill-secret header.
3. Ask me three short questions about my sales process, then write my rules as a JSON array I can import: [{"name","crmObject","valueProperty","reasonProperty","valueType","enumOptions","prompt"}].
4. Help me send a test call and check both properties. Keep SignalFill in Fill-Empty-Only or dry-run mode until I am ready.

Never ask me to paste a token or secret into this chat.`;

const PROTECTED_FIELDS = [
  'dealstage',
  'amount',
  'closedate',
  'pipeline',
  'hubspot_owner_id',
  'lifecyclestage',
  'hs_*'
];

const SCOPES = [
  'crm.objects.deals.read',
  'crm.objects.deals.write',
  'crm.objects.contacts.read',
  'crm.objects.contacts.write',
  'crm.schemas.deals.write'
];

const FAQ = [
  {
    q: 'Which call recorders work with SignalFill?',
    a: 'Gong, Fathom, Google Meet, Fireflies, Chorus, Grain, and Avoma. Any other tool that sends a transcript by webhook, including Zapier or Make, works with the generic endpoint.'
  },
  {
    q: 'What if nobody mentions it on the call?',
    a: 'SignalFill does not guess. The property stays empty or marked not mentioned, and the reason property explains that it was not discussed on the call.'
  },
  {
    q: 'How does it find the right deal or contact?',
    a: 'If the webhook includes a HubSpot record ID, SignalFill updates that record directly. Otherwise it matches the contact by email and follows the association to their deal.'
  },
  {
    q: 'What happens when I reach my monthly call limit?',
    a: 'Every plan enforces a hard monthly call limit, so there are no surprise overage bills. You can upgrade anytime, or optionally plug in your own API key in workspace settings for higher volume.'
  },
  {
    q: 'Can I try it without connecting HubSpot?',
    a: 'Yes. New workspaces start in sandbox mode. You can run sample calls and inspect both HubSpot properties before anything connects to your CRM.'
  },
  {
    q: 'Can automated tools or scripts set this up?',
    a: 'Yes. Machine-readable endpoints are published at /.well-known/agent.json and /openapi.json, and workspaces can be provisioned through POST /api/trial-signup.'
  }
];

const AGENT_LINKS = [
  { href: '/openapi.json', label: 'OpenAPI' },
  { href: '/.well-known/agent.json', label: 'Agent card' },
  { href: '/pricing.json', label: 'Pricing JSON' },
  { href: '/robots.txt', label: 'robots.txt' }
];

const AUTH_ERRORS: Record<string, string> = {
  google_not_configured: "Google sign-in isn't set up on this server. Use your email instead.",
  invalid_oauth_state: 'That Google sign-in expired. Try again.'
};

function describeAuthError(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = raw.replace(/^Sign-in error:\s*/, '');
  return AUTH_ERRORS[code] ?? `Google sign-in didn't finish: ${code}`;
}

/* ---------------------------- Why two properties ---------------------------- */

function Bubble({ who, children }: { who: string; children: string }) {
  return (
    <p className="text-[15px] leading-relaxed">
      <span className="font-semibold text-slate-950">{who}</span> {children}
    </p>
  );
}

function WhyTwo() {
  const [approved, setApproved] = useState(false);

  return (
    <section id="why-two" className="border-t border-slate-950/8 bg-sand">
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-16 sm:py-20 lg:py-28">
        <h2 className="max-w-4xl text-3xl sm:text-5xl lg:text-[3.25rem] font-semibold tracking-[-0.035em] leading-[1.06] text-balance text-slate-950">
          Why two properties? Because someone always asks &quot;says who?&quot;
        </h2>

        <div className="mt-10 sm:mt-12 grid grid-cols-1 lg:grid-cols-[minmax(0,0.84fr)_minmax(0,1fr)] gap-5 items-stretch">
          <div className="flex flex-col rounded-[1.25rem] bg-stone-200/75 ring-1 ring-slate-950/6 p-6 sm:p-8 text-slate-700">
            <h3 className="text-xl font-semibold tracking-tight text-slate-900">
              One property: an automation overwrites the field
            </h3>
            <div className="mt-6 rounded-xl bg-slate-50 border border-slate-200/80 p-4">
              <PropertyName name="economic_buyer" />
              <p className="mt-2 text-base sm:text-lg text-slate-500 line-through">
                Dana Ruiz, typed in by the rep
              </p>
              <p className="text-2xl font-semibold tracking-tight text-slate-900">Sarah Chen</p>
              <p className="mt-3 border-t border-slate-200 pt-3 text-[15px] text-slate-600">
                Changed by an integration. No reason given.
              </p>
            </div>
            <div className="mt-auto pt-7 space-y-1.5">
              <Bubble who="VP Sales">Who&apos;s Sarah Chen?</Bubble>
              <Bubble who="RevOps">No idea. I&apos;ll go listen to the call.</Bubble>
            </div>
          </div>

          <div className="flex flex-col rounded-[1.25rem] bg-white p-6 sm:p-8 text-slate-950 ring-2 ring-slate-950 shadow-sm">
            <h3 className="text-xl font-semibold tracking-tight">
              Two properties: the answer, with its proof next to it
            </h3>
            <div className="mt-6 grid grid-cols-1 sm:grid-cols-[minmax(0,0.84fr)_minmax(0,1fr)] gap-3">
              <div className="flex flex-col gap-3 rounded-xl bg-slate-50 border border-slate-200 p-4">
                <div>
                  <PropertyName name="meddpicc_economic_buyer" />
                  <p className="mt-2 text-2xl font-semibold leading-tight tracking-tight text-balance">
                    Sarah Chen (VP Finance)
                  </p>
                </div>
                <p className="mt-auto border-t border-slate-200 pt-3 text-[15px] text-slate-600">
                  Structured for reports, lists, and workflows.
                </p>
              </div>
              <div className="flex flex-col rounded-xl bg-slate-50 border border-slate-200 p-4">
                <PropertyName name="meddpicc_economic_buyer_reason" />
                <p className="mt-2 text-[15px] leading-relaxed text-slate-700">
                  Devon named Sarah as the final approver.
                </p>
                <p className="mt-2.5 border-l-2 border-signal pl-2.5 text-sm text-slate-600">
                  &quot;Sarah Chen, our VP Finance, signs off on anything over $50k.&quot;
                </p>
              </div>
            </div>
            <div className="mt-auto pt-7 space-y-1.5 text-slate-700">
              <Bubble who="VP Sales">Who&apos;s Sarah Chen?</Bubble>
              <Bubble who="RevOps">Their VP Finance. The quote is on the deal.</Bubble>
            </div>
          </div>
        </div>

        {/* Rule refinement */}
        <div className="mt-16 pt-16 lg:mt-24 lg:pt-24 border-t border-slate-950/10 grid grid-cols-1 lg:grid-cols-[minmax(0,0.84fr)_minmax(0,1fr)] gap-10 lg:gap-16 items-center">
          <div>
            <h2 className="text-3xl sm:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.1] text-balance text-slate-950">
              When a property misses, tighten the rule in one click
            </h2>
            <p className="mt-4 sm:mt-5 max-w-[34rem] text-base sm:text-lg leading-relaxed text-slate-600">
              SignalFill reviews the logged reasons from recent calls, spots why a field came back
              empty or off-target, and drafts a tighter rule for you to approve.
            </p>
          </div>

          <div className="overflow-hidden rounded-[1.25rem] bg-slate-950 ring-1 ring-white/10 text-[15px] leading-relaxed text-slate-300 shadow-lg shadow-slate-950/10">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 sm:px-6 pt-5">
              <h3 className="font-semibold text-white">Suggested rule update</h3>
              <span className="text-slate-400">
                <PropertyName name="primary_competitor" />
              </span>
            </div>
            <p className="px-5 sm:px-6 pt-2 text-slate-300">
              Three calls came back empty. Each buyer was weighing an in-house build, and the
              current rule only asks about vendors.
            </p>
            <div className="mt-5">
              <p
                className={`grid grid-cols-[1rem_minmax(0,1fr)] gap-2 px-5 sm:px-6 py-3 transition-colors duration-300 ${
                  approved ? 'text-slate-500' : 'bg-white/5 text-slate-300'
                }`}
              >
                <span aria-hidden="true">&minus;</span>
                <del className={approved ? '' : 'no-underline'}>
                  Which competing vendor did they mention?
                </del>
              </p>
              <p className="grid grid-cols-[1rem_minmax(0,1fr)] gap-2 bg-emerald-500/15 border-l-2 border-emerald-400 px-5 sm:px-6 py-3 font-medium text-emerald-100">
                <span aria-hidden="true">+</span>
                <ins className="no-underline">
                  What else are they considering? Include in-house builds.
                </ins>
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 sm:px-6 py-4">
              <p aria-live="polite" className={approved ? 'text-emerald-300' : 'text-slate-300'}>
                {approved ? 'Approved. Future calls use this rule.' : 'Waiting for your approval.'}
              </p>
              <button
                type="button"
                onClick={() => setApproved((a) => !a)}
                className="sf-btn sf-btn-light min-w-28"
              >
                {approved ? 'Undo' : 'Approve'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ----------------------------- Setup assistant ------------------------------ */

function CopySetupPrompt() {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (status === 'idle') return;
    const timer = window.setTimeout(() => setStatus('idle'), 2400);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(SETUP_PROMPT);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <div className="sf-panel overflow-hidden flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div className="min-w-0">
          <h3 className="font-semibold text-slate-950">Setup prompt for your assistant</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Optional checklist for any ops or coding assistant.
          </p>
        </div>
        <button type="button" onClick={copy} className="sf-btn sf-btn-secondary min-w-32 shrink-0">
          {status === 'copied' ? (
            <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          ) : (
            <Copy className="w-4 h-4" aria-hidden="true" />
          )}
          <span aria-live="polite">
            {status === 'copied'
              ? 'Copied'
              : status === 'failed'
                ? 'Select to copy'
                : 'Copy prompt'}
          </span>
        </button>
      </div>
      <div className="relative">
        <pre
          tabIndex={0}
          aria-label="Setup prompt text"
          className="sf-focus h-72 sm:h-80 overflow-y-auto whitespace-pre-wrap wrap-anywhere p-5 pb-10 text-[13px] leading-relaxed text-slate-700"
        >
          {SETUP_PROMPT}
        </pre>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-white to-transparent"
        />
      </div>
    </div>
  );
}

/* ----------------------------------- Page ----------------------------------- */

export function LandingPage({
  plans,
  user,
  googleOAuthConfigured,
  authError,
  onAuthenticated,
  onOpenDemo
}: LandingPageProps) {
  const [auth, setAuth] = useState<{
    mode: AuthMode;
    plan?: PlanDefinition;
    interval?: BillingInterval;
  } | null>(null);
  const [interval, setInterval] = useState<BillingInterval>('annual');
  const [signupVisible, setSignupVisible] = useState(true);
  const signupRef = useRef<HTMLDivElement>(null);
  const monthlyBilling = interval === 'monthly';

  // The nav button stays hidden while the hero form is visible, so there is only
  // ever one signup action on screen.
  useEffect(() => {
    const target = signupRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) =>
      setSignupVisible(entry.isIntersecting)
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const autopilotPlan = plans.find((p) => p.id === 'autopilot') ?? null;

  function startSignup(plan?: PlanDefinition) {
    if (user) onOpenDemo();
    else setAuth({ mode: 'signup', plan: plan ?? autopilotPlan ?? undefined, interval });
  }

  const authNotice = describeAuthError(authError);

  return (
    <div className="min-h-screen bg-ivory text-slate-900">
      {auth && (
        <AuthModal
          initialMode={auth.mode}
          plan={auth.plan && auth.plan.priceMonthlyUsd > 0 ? auth.plan : null}
          initialInterval={auth.interval ?? interval}
          googleOAuthConfigured={googleOAuthConfigured}
          onClose={() => setAuth(null)}
          onAuthenticated={(state, chosenInterval) => {
            setAuth(null);
            onAuthenticated(state, auth.plan?.id, chosenInterval);
          }}
        />
      )}

      <header className="sticky top-0 z-30 border-b border-slate-950/8 bg-ivory/85 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <a href="#top" className="sf-focus flex items-center gap-2 sm:gap-2.5 rounded-lg min-w-0">
            <MascotMark className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
            <span className="text-base sm:text-[17px] font-semibold tracking-tight text-slate-950 truncate">
              SignalFill
            </span>
          </a>

          <nav aria-label="Main" className="flex items-center gap-1 text-sm sm:text-[15px] shrink-0">
            {[
              ['#why-two', 'Why two properties'],
              ['#how-it-works', 'Setup'],
              ['#security', 'Security'],
              ['#pricing', 'Pricing']
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="sf-focus hidden lg:block rounded-lg px-3 py-2 text-slate-600 hover:text-slate-950 transition-colors"
              >
                {label}
              </a>
            ))}
            {user ? (
              <button
                type="button"
                onClick={onOpenDemo}
                className="sf-btn sf-btn-secondary ml-1 sm:ml-2 max-sm:min-h-10 max-sm:px-3"
              >
                Dashboard
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setAuth({ mode: 'login' })}
                  className="sf-focus min-h-10 sm:min-h-11 rounded-lg px-2.5 sm:px-3 font-medium whitespace-nowrap text-slate-900 hover:text-slate-600 transition-colors cursor-pointer"
                >
                  Sign in
                </button>
                {!signupVisible && (
                  <button
                    type="button"
                    onClick={() => startSignup()}
                    className="sf-btn sf-btn-primary sf-fill ml-0.5 sm:ml-1 max-sm:min-h-10 max-sm:px-3 max-sm:text-sm whitespace-nowrap"
                  >
                    Start trial
                  </button>
                )}
              </>
            )}
          </nav>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="max-w-7xl mx-auto px-4 sm:px-8 pt-6 pb-14 sm:pt-9 sm:pb-16 lg:pt-8 lg:pb-20">
          {authNotice && (
            <p
              role="alert"
              className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800"
            >
              {authNotice}
            </p>
          )}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-7 lg:gap-10">
            <div className="max-w-[44rem]">
              <h1 className="text-[2.25rem] sm:text-5xl lg:text-[3.5rem] font-semibold tracking-[-0.04em] leading-[1.04] text-slate-950">
                Reps won&apos;t update HubSpot.{' '}
                <span className="block">Their calls will.</span>
              </h1>
              <p className="mt-4 text-base sm:text-xl leading-normal text-slate-700">
                Every Gong, Fathom, Google Meet, or Fireflies call runs your rules. Each rule fills
                two HubSpot properties: the answer, and{' '}
                <mark className="sf-mark is-drawn whitespace-nowrap">the quote that proves it</mark>.
              </p>
            </div>

            <div ref={signupRef} className="shrink-0">
              {user ? (
                <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2">
                  <button
                    type="button"
                    onClick={onOpenDemo}
                    className="sf-btn sf-btn-lg sf-btn-primary px-6"
                  >
                    Open your dashboard
                    <ArrowRight className="w-[18px] h-[18px]" aria-hidden="true" />
                  </button>
                  <p className="text-xs text-slate-600">Signed in as {user.email}</p>
                </div>
              ) : (
                <div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <button
                      type="button"
                      onClick={() => startSignup()}
                      className="sf-btn sf-btn-lg sf-btn-primary px-6"
                    >
                      Start 7-day free trial
                      <ArrowRight className="w-[18px] h-[18px]" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={onOpenDemo}
                      className="sf-btn sf-btn-lg sf-btn-secondary px-5"
                    >
                      Explore sandbox
                    </button>
                  </div>
                  <p className="mt-2.5 text-[13px] text-slate-600">
                    7-day free trial, then $99/mo billed annually.
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-7 sm:mt-8 min-w-0">
            <AgentPipeline3D />
          </div>
        </section>

        <WhyTwo />

        {/* Setup */}
        <section id="how-it-works" className="border-t border-slate-950/8 bg-ivory">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 py-16 sm:py-20 lg:py-28 grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-20 items-start">
            <div>
              <h2 className="text-3xl sm:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.1] text-balance text-slate-950">
                Set it up in three steps
              </h2>
              <ol className="mt-8 sm:mt-10 space-y-7 sm:space-y-8">
                {STEPS.map((step, i) => (
                  <li key={step.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-4">
                    <span className="w-9 h-9 rounded-full bg-sand ring-1 ring-slate-950/10 grid place-items-center text-[15px] font-semibold text-slate-950 tabular-nums">
                      {i + 1}
                    </span>
                    <div className="pt-0.5">
                      <h3 className="text-lg font-semibold text-slate-950">{step.title}</h3>
                      <p className="mt-1.5 leading-relaxed text-slate-600">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div>
              <CopySetupPrompt />
            </div>
          </div>
        </section>

        {/* Security */}
        <section id="security" className="bg-slate-950 text-white">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 py-16 sm:py-20 lg:py-28">
            <h2 className="max-w-2xl text-3xl sm:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.1] text-balance">
              It can&apos;t touch your pipeline, and by default it never overwrites your reps
            </h2>

            <div className="mt-12 sm:mt-14 grid md:grid-cols-2 gap-x-16 lg:gap-x-20 gap-y-10 sm:gap-y-12">
              <div className="border-t border-white/15 pt-6">
                <h3 className="text-lg font-semibold">Core fields are locked</h3>
                <p className="mt-2 leading-relaxed text-slate-300">
                  SignalFill refuses to write to these, whatever a rule says.
                </p>
                <ul className="mt-5 flex flex-wrap gap-2">
                  {PROTECTED_FIELDS.map((field) => (
                    <li
                      key={field}
                      className="inline-flex items-center gap-2 rounded-lg bg-white/8 px-2.5 py-1.5 font-mono text-[13px] text-slate-200"
                    >
                      <Lock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                      {field}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border-t border-white/15 pt-6">
                <h3 className="text-lg font-semibold">Fill-Empty-Only is on by default</h3>
                <p className="mt-2 leading-relaxed text-slate-300">
                  If a property already has a value, SignalFill leaves it alone.
                </p>
                <dl className="mt-5 text-[15px]">
                  <div className="flex justify-between gap-4 border-b border-white/10 py-2.5">
                    <dt className="text-slate-300">Typed in by a rep</dt>
                    <dd className="font-medium">Kept</dd>
                  </div>
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="text-slate-300">Empty</dt>
                    <dd className="font-medium text-orange-200">Filled from the call</dd>
                  </div>
                </dl>
              </div>

              <div className="border-t border-white/15 pt-6">
                <h3 className="text-lg font-semibold">Only the HubSpot access it needs</h3>
                <p className="mt-2 leading-relaxed text-slate-300">
                  Five scopes cover deals and contacts. No delete or admin access.
                </p>
                <ul className="mt-5 space-y-1.5 font-mono text-[13px] text-slate-200">
                  {SCOPES.map((scope) => (
                    <li key={scope}>{scope}</li>
                  ))}
                </ul>
              </div>

              <div className="border-t border-white/15 pt-6">
                <h3 className="text-lg font-semibold">Tokens are encrypted at rest</h3>
                <p className="mt-2 leading-relaxed text-slate-300">
                  Your HubSpot token is stored with AES-256-GCM encryption, and you can revoke
                  access in HubSpot at any time.
                </p>
                <dl className="mt-5 text-[15px]">
                  <div className="flex justify-between gap-4 border-b border-white/10 py-2.5">
                    <dt className="text-slate-300">You paste</dt>
                    <dd className="font-mono text-[13px] leading-6">pat-na1-4c1e&hellip;</dd>
                  </div>
                  <div className="flex justify-between gap-4 py-2.5">
                    <dt className="text-slate-300">We store</dt>
                    <dd className="font-mono text-[13px] leading-6 text-orange-200">
                      enc:v1:Jx0qT9&hellip;
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-t border-slate-950/8 bg-sand">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 py-16 sm:py-20 lg:py-28">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 lg:gap-8">
              <div>
                <h2 className="text-3xl sm:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.1] text-slate-950">
                  Start with a 7-day free trial
                </h2>
                <p className="mt-3 max-w-xl text-base sm:text-lg leading-relaxed text-slate-600">
                  Try sample calls in the sandbox first, or start a 7-day trial on any paid plan.
                  Annual billing saves 33% over month-to-month.
                </p>
              </div>
              <div className="w-full sm:w-auto shrink-0">
                <Segmented
                  label="Billing cadence"
                  value={interval}
                  onChange={setInterval}
                  options={[
                    { value: 'annual', label: 'Annual' },
                    { value: 'monthly', label: 'Monthly (+50%)' }
                  ]}
                  className="w-full sm:w-auto sm:min-w-[17rem]"
                />
              </div>
            </div>

            <div className="mt-10 sm:mt-12 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch">
              {plans.map((plan) => {
                const featured = plan.id === 'autopilot';
                const free = plan.priceMonthlyUsd === 0;
                const strong = featured ? 'text-white' : 'text-slate-950';
                const price = monthlyBilling ? plan.priceMonthlyBillingUsd : plan.priceMonthlyUsd;
                const calls = plan.includedManagedCalls;
                const visibleFeatures = plan.features.filter(
                  (f) => !/^\d[\d,]*\s+(sample\s+)?calls|managed .*calls|with BYOK/i.test(f)
                );

                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col rounded-[1.25rem] p-6 ${
                      featured
                        ? 'bg-slate-950 text-slate-300 ring-1 ring-slate-950 shadow-lg shadow-slate-950/12'
                        : free
                          ? 'bg-ivory/80 text-slate-600 ring-1 ring-slate-950/8'
                          : 'bg-white text-slate-600 ring-1 ring-slate-950/10'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className={`text-lg font-semibold ${strong}`}>{plan.name}</h3>
                      {featured && (
                        <span className="text-xs font-medium text-orange-300">Recommended</span>
                      )}
                      {free && (
                        <span className="text-xs font-medium text-slate-500">Sample testing</span>
                      )}
                    </div>
                    <p className="mt-1.5 text-[15px] leading-relaxed md:min-h-[3.25rem]">
                      {plan.tagline}
                    </p>
                    <div className="mt-5">
                      <p className="flex items-baseline gap-1.5">
                        <span
                          className={`text-4xl xl:text-[2.625rem] font-semibold tracking-[-0.04em] tabular-nums ${strong}`}
                        >
                          ${price}
                        </span>
                        <span className="text-sm whitespace-nowrap">/ month</span>
                      </p>
                      <p
                        className={`mt-1 text-[13px] ${
                          featured ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        {free
                          ? 'No card required'
                          : monthlyBilling
                            ? `7 days free, then $${price}/mo`
                            : `7 days free, then $${(price * 12).toLocaleString('en-US')}/yr`}
                      </p>
                    </div>
                    <p
                      className={`mt-5 border-y py-3 text-[15px] font-medium ${strong} ${
                        featured ? 'border-white/15' : 'border-slate-200'
                      }`}
                    >
                      {free
                        ? `${calls.toLocaleString('en-US')} sample calls`
                        : `${calls.toLocaleString('en-US')} calls a month`}
                    </p>

                    <ul className="mt-5 mb-7 space-y-3 text-[15px] leading-snug">
                      {visibleFeatures.map((f) => (
                        <li key={f} className="flex items-start gap-2.5">
                          <Check
                            className={`w-4 h-4 mt-0.5 shrink-0 ${
                              featured ? 'text-emerald-400' : 'text-slate-900'
                            }`}
                            aria-hidden="true"
                          />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>

                    <button
                      type="button"
                      onClick={() => startSignup(plan)}
                      className={`sf-btn w-full mt-auto ${
                        featured ? 'sf-btn-light' : 'sf-btn-secondary'
                      }`}
                    >
                      {user
                        ? 'Open dashboard'
                        : free
                          ? 'Try sandbox'
                          : featured
                            ? 'Start 7-day free trial'
                            : 'Start 7-day trial'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-slate-950/8 bg-ivory">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 py-16 sm:py-20 lg:py-28 grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-8 lg:gap-20">
            <h2 className="text-3xl sm:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.1] text-slate-950">
              Questions
            </h2>
            <div className="divide-y divide-slate-200 border-y border-slate-200">
              {FAQ.map((item) => (
                <details key={item.q} className="sf-faq">
                  <summary className="sf-focus flex items-center justify-between gap-6 rounded-lg py-5 text-base sm:text-lg font-medium text-slate-950 cursor-pointer">
                    {item.q}
                    <Plus className="w-5 h-5 shrink-0 text-slate-500" aria-hidden="true" />
                  </summary>
                  <p className="max-w-[62ch] pb-6 text-[15px] sm:text-base leading-relaxed text-slate-600">
                    {item.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Close */}
        <section className="border-t border-slate-950/8 bg-sand text-slate-950">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 py-16 sm:py-20 lg:py-28 flex flex-col md:flex-row md:items-center justify-between gap-8">
            <div>
              <MascotSquad className="mb-6 sm:mb-7 flex items-end gap-1" />
              <h2 className="max-w-3xl text-3xl sm:text-5xl lg:text-[3.25rem] font-semibold tracking-[-0.035em] leading-[1.06] text-balance">
                Let the next call update HubSpot
              </h2>
            </div>
            <button
              type="button"
              onClick={() => startSignup()}
              className="sf-btn sf-btn-lg sf-btn-primary w-full sm:w-auto shrink-0 px-7"
            >
              {user ? 'Open your dashboard' : 'Start 7-day free trial'}
              <ArrowRight className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          </div>
        </section>
      </main>

      <footer id="agent-discovery" className="border-t border-slate-950/8 bg-ivory text-sm text-slate-600">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 py-8 flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
          <span className="flex items-center gap-2.5">
            <MascotMark className="w-6 h-6" />© {new Date().getFullYear()} SignalFill
          </span>
          <nav aria-label="Developer endpoints" className="flex flex-wrap gap-x-6 gap-y-2">
            {AGENT_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="sf-focus rounded py-1 hover:text-slate-950 transition-colors"
              >
                {link.label}
              </a>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
