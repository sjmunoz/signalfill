import { useEffect, useId, useRef, useState } from 'react';
import { Check, Eye, EyeOff, LoaderCircle, X } from 'lucide-react';
import { loginDemoGoogle, loginWithPassword, signupWithPassword } from '../api';
import type { BillingInterval, PlanDefinition, WorkspaceState } from '../types';

export type AuthMode = 'signup' | 'login';
type StarterPack = 'meddpicc' | 'marketing_ops';

/** Must match the minimum enforced by POST /api/auth/signup. */
const MIN_PASSWORD = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function GoogleIcon() {
  return (
    <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
}

/** Sliding segmented control built on native radios, so arrow keys work for free. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className = ''
}: SegmentedProps<T>) {
  const group = useId();
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );

  return (
    <div role="radiogroup" aria-label={label} className={`sf-seg ${className}`}>
      <span
        aria-hidden="true"
        className="sf-seg-thumb"
        style={{
          width: `calc((100% - 6px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`
        }}
      />
      {options.map((o) => (
        <label key={o.value}>
          <input
            type="radio"
            name={group}
            checked={o.value === value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: string | null }) {
  return children ? (
    <p id={id} className="sf-fill mt-1.5 text-sm text-rose-700">
      {children}
    </p>
  ) : null;
}

interface AuthFormProps {
  mode: AuthMode;
  googleOAuthConfigured: boolean;
  onAuthenticated: (state: WorkspaceState) => void;
  onModeChange: (mode: AuthMode) => void;
  /** Ask for the email first and reveal the remaining signup fields after it. */
  progressive?: boolean;
  /** Tighten spacing inside the modal dialog so short viewports keep the submit button visible. */
  compact?: boolean;
  autoFocusEmail?: boolean;
  initialError?: string | null;
}

export function AuthForm({
  mode,
  googleOAuthConfigured,
  onAuthenticated,
  onModeChange,
  progressive = false,
  compact = false,
  autoFocusEmail = false,
  initialError = null
}: AuthFormProps) {
  const id = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [starterPack, setStarterPack] = useState<StarterPack>('meddpicc');
  const [showPassword, setShowPassword] = useState(false);
  const [expanded, setExpanded] = useState(!progressive);
  const [busy, setBusy] = useState<'google' | 'email' | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [checked, setChecked] = useState({ name: false, email: false, password: false });

  const signingUp = mode === 'signup';
  const emailValid = EMAIL_PATTERN.test(email.trim());
  const passwordValid = signingUp ? password.length >= MIN_PASSWORD : password.length > 0;
  const charsLeft = MIN_PASSWORD - password.length;

  const nameError = signingUp && checked.name && !name.trim() ? 'Enter your name.' : null;
  const emailError =
    checked.email && !emailValid ? 'Enter a full email address, like you@company.com.' : null;
  const passwordError =
    checked.password && !passwordValid
      ? !signingUp || !password
        ? 'Enter your password.'
        : `Use at least ${MIN_PASSWORD} characters. ${charsLeft} more to go.`
      : null;

  // Emphasis follows the person: Google leads until they start using email.
  const emailLeads = progressive ? expanded : email.length > 0;

  useEffect(() => {
    // Avoid popping the on-screen keyboard over the Google button on touch devices.
    if (autoFocusEmail && window.matchMedia('(pointer: fine)').matches) {
      emailRef.current?.focus();
    }
  }, [autoFocusEmail]);

  useEffect(() => {
    setChecked({ name: false, email: false, password: false });
    setError((current) => (current === initialError ? current : null));
  }, [mode, initialError]);

  async function run(kind: 'google' | 'email', request: () => Promise<WorkspaceState>) {
    setBusy(kind);
    setError(null);
    try {
      onAuthenticated(await request());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  }

  function handleGoogle() {
    if (googleOAuthConfigured) {
      setBusy('google');
      window.location.href = '/api/auth/google';
      return;
    }
    void run('google', () => loginDemoGoogle());
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;

    if (!expanded) {
      setChecked((c) => ({ ...c, email: true }));
      if (!emailValid) {
        emailRef.current?.focus();
        return;
      }
      setExpanded(true);
      // The fields are inert until React commits the expanded state.
      requestAnimationFrame(() => nameRef.current?.focus({ preventScroll: true }));
      return;
    }

    setChecked({ name: true, email: true, password: true });
    if (!emailValid) return emailRef.current?.focus();
    if (signingUp && !name.trim()) return nameRef.current?.focus();
    if (!passwordValid) return passwordRef.current?.focus();

    void run('email', () =>
      signingUp
        ? signupWithPassword({
            name: name.trim(),
            companyName: `${name.trim()}'s Workspace`,
            email: email.trim(),
            password,
            starterPack
          })
        : loginWithPassword({ email: email.trim(), password })
    );
  }

  const submitLabel = !expanded
    ? 'Continue with email'
    : signingUp
      ? 'Create free account'
      : 'Sign in';

  return (
    <div>
      <button
        type="button"
        disabled={busy !== null}
        onClick={handleGoogle}
        className={`sf-btn sf-btn-lg w-full ${emailLeads ? 'sf-btn-secondary' : 'sf-btn-primary'}`}
      >
        {busy === 'google' ? (
          <LoaderCircle className="w-[18px] h-[18px] animate-spin" aria-hidden="true" />
        ) : (
          <GoogleIcon />
        )}
        {googleOAuthConfigured ? 'Continue with Google' : 'Continue with Google (demo)'}
      </button>

      <div
        className={`flex items-center gap-3 ${compact ? 'my-2.5' : 'my-4'} text-sm text-slate-500`}
        aria-hidden="true"
      >
        <span className="h-px flex-1 bg-slate-200" />
        or
        <span className="h-px flex-1 bg-slate-200" />
      </div>

      <form onSubmit={handleSubmit} noValidate>
        <label htmlFor={`${id}-email`} className="block mb-1 text-sm font-medium text-slate-800">
          Work email
        </label>
        <input
          ref={emailRef}
          id={`${id}-email`}
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => email && setChecked((c) => ({ ...c, email: true }))}
          aria-invalid={emailError !== null}
          aria-describedby={emailError ? `${id}-email-error` : undefined}
          className="sf-input"
        />
        <FieldError id={`${id}-email-error`}>{emailError}</FieldError>

        <div className={`sf-fold ${expanded && signingUp ? 'is-open' : ''}`} inert={!(expanded && signingUp)}>
          <div>
            <label
              htmlFor={`${id}-name`}
              className={`block ${compact ? 'mt-2.5' : 'mt-3.5'} mb-1 text-sm font-medium text-slate-800`}
            >
              Your name
            </label>
            <input
              ref={nameRef}
              id={`${id}-name`}
              type="text"
              name="name"
              autoComplete="name"
              placeholder="Alex Rivera"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={nameError !== null}
              aria-describedby={nameError ? `${id}-name-error` : undefined}
              className="sf-input mb-1"
            />
            <FieldError id={`${id}-name-error`}>{nameError}</FieldError>
          </div>
        </div>

        <div className={`sf-fold ${expanded ? 'is-open' : ''}`} inert={!expanded}>
          <div>
            <label
              htmlFor={`${id}-password`}
              className={`block ${compact ? 'mt-2' : 'mt-3'} mb-1 text-sm font-medium text-slate-800`}
            >
              Password
            </label>
            <div className="relative">
              <input
                ref={passwordRef}
                id={`${id}-password`}
                type={showPassword ? 'text' : 'password'}
                name="password"
                autoComplete={signingUp ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onBlur={() => password && setChecked((c) => ({ ...c, password: true }))}
                aria-invalid={passwordError !== null}
                aria-describedby={
                  passwordError
                    ? `${id}-password-error`
                    : signingUp
                      ? `${id}-password-hint`
                      : undefined
                }
                className="sf-input pr-12"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="sf-focus absolute inset-y-0 right-0 w-11 grid place-items-center rounded-xl text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <FieldError id={`${id}-password-error`}>{passwordError}</FieldError>
            {signingUp && !passwordError && (
              <p
                id={`${id}-password-hint`}
                className={`mt-1.5 flex items-center gap-1.5 text-sm transition-colors ${
                  passwordValid ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {passwordValid && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                At least {MIN_PASSWORD} characters
              </p>
            )}
          </div>
        </div>

        <div className={`sf-fold ${expanded && signingUp ? 'is-open' : ''}`} inert={!(expanded && signingUp)}>
          <div>
            <p className="mt-3.5 mb-1.5 text-sm font-medium text-slate-800">Starter rules</p>
            <Segmented
              label="Starter rules"
              value={starterPack}
              onChange={setStarterPack}
              options={[
                { value: 'meddpicc', label: 'Sales (MEDDPICC)' },
                { value: 'marketing_ops', label: 'Marketing ops' }
              ]}
              className="mb-1"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="sf-fill mt-3.5 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
          >
            {error}
            {signingUp && /already exists/i.test(error) && (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => onModeChange('login')}
                  className="sf-focus font-medium underline underline-offset-4 cursor-pointer"
                >
                  Go to sign in
                </button>
              </>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={busy !== null}
          className={`sf-btn sf-btn-lg w-full mt-3.5 ${emailLeads ? 'sf-btn-primary' : 'sf-btn-secondary'}`}
        >
          {busy === 'email' && (
            <LoaderCircle className="w-[18px] h-[18px] animate-spin" aria-hidden="true" />
          )}
          {submitLabel}
        </button>
      </form>
    </div>
  );
}

interface AuthModalProps {
  initialMode: AuthMode;
  googleOAuthConfigured: boolean;
  onClose: () => void;
  onAuthenticated: (state: WorkspaceState, interval?: BillingInterval) => void;
  /** Paid plan the person picked, if they came from pricing. */
  plan?: PlanDefinition | null;
  initialInterval?: BillingInterval;
}

export function AuthModal({
  initialMode,
  googleOAuthConfigured,
  onClose,
  onAuthenticated,
  plan = null,
  initialInterval = 'annual'
}: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [interval, setInterval] = useState<BillingInterval>(initialInterval);
  const [closing, setClosing] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // A native modal <dialog> gives us the focus trap, Esc and inert background.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    if (!closing) return;
    // close() returns focus to the opener, then fires onClose below.
    const timer = window.setTimeout(() => dialogRef.current?.close(), 160);
    return () => window.clearTimeout(timer);
  }, [closing]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={`sf-dialog ${closing ? 'is-closing' : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        setClosing(true);
      }}
      onClose={onClose}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setClosing(true);
      }}
    >
      <div className="p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-950">
            {mode === 'signup' ? 'Create your account' : 'Sign in to SignalFill'}
          </h2>
          <button
            type="button"
            onClick={() => setClosing(true)}
            aria-label="Close"
            className="sf-focus -mt-1.5 -mr-2 w-11 h-11 shrink-0 grid place-items-center rounded-full text-slate-500 hover:text-slate-950 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>
        <Segmented
          label="Sign up or sign in"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'signup', label: 'Sign up' },
            { value: 'login', label: 'Sign in' }
          ]}
          className="mt-3.5 mb-3.5"
        />

        {mode === 'signup' && plan ? (
          <div className="mb-4 rounded-xl border border-slate-200 bg-sand/75 p-3">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-semibold text-slate-950">{plan.name} plan</span>
              <span className="text-xs text-slate-600">Cancel anytime before day 7</span>
            </div>
            <p className="mt-1 mb-2.5 text-xs leading-snug text-slate-600">
              {interval === 'annual'
                ? `7 days free, then $${(plan.priceMonthlyUsd * 12).toLocaleString('en-US')}/yr ($${plan.priceMonthlyUsd}/mo).`
                : `7 days free, then $${plan.priceMonthlyBillingUsd}/mo billed monthly.`}
            </p>
            <Segmented
              label="Billing cadence"
              value={interval}
              onChange={setInterval}
              options={[
                { value: 'annual', label: `Annual ($${plan.priceMonthlyUsd}/mo)` },
                { value: 'monthly', label: `Monthly ($${plan.priceMonthlyBillingUsd}/mo)` }
              ]}
            />
          </div>
        ) : (
          <p className="mb-3.5 text-sm leading-snug text-slate-600">
            {mode === 'login'
              ? 'Sign in to open your workspace.'
              : 'Explore sample calls in sandbox mode, or start a 7-day trial anytime.'}
          </p>
        )}

        <AuthForm
          mode={mode}
          progressive
          compact
          googleOAuthConfigured={googleOAuthConfigured}
          onAuthenticated={(state) => onAuthenticated(state, interval)}
          onModeChange={setMode}
          autoFocusEmail
        />
      </div>
    </dialog>
  );
}
