import { useEffect, useState } from 'react';
import { fetchWorkspaceState, logoutSession, startCheckout } from './api';
import { Dashboard } from './components/Dashboard';
import { LandingPage } from './components/LandingPage';
import type { BillingInterval, PlanId, WorkspaceState } from './types';

export default function App() {
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [view, setView] = useState<'landing' | 'dashboard'>('landing');
  const [error, setError] = useState<string | null>(null);
  const [authBanner, setAuthBanner] = useState<string | null>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [view]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('auth_error');
    if (authErr) setAuthBanner(`Sign-in error: ${authErr}`);

    const savedId = localStorage.getItem('signalfill_workspace_id') || 'default';
    fetchWorkspaceState(savedId)
      .then((data) => {
        setState(data);
        if (data.user || window.location.hash.startsWith('#dashboard')) {
          setView('dashboard');
        }
      })
      .catch(() => {
        fetchWorkspaceState('default')
          .then(setState)
          .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'));
      });
  }, []);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white text-slate-900 p-6">
        <div className="max-w-md text-center space-y-2">
          <h1 className="text-lg font-semibold">Unable to connect to SignalFill API</h1>
          <p className="text-sm text-slate-500">{error}</p>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white text-slate-500 text-sm">
        Loading SignalFill...
      </div>
    );
  }

  if (view === 'landing') {
    return (
      <LandingPage
        plans={state.plans}
        user={state.user}
        googleOAuthConfigured={state.integrations.googleOAuthConfigured}
        authError={authBanner}
        onAuthenticated={async (
          nextState: WorkspaceState,
          targetPlan?: PlanId,
          targetInterval: BillingInterval = 'annual'
        ) => {
          localStorage.setItem('signalfill_workspace_id', nextState.workspace.id);
          if (targetPlan && targetPlan !== 'trial') {
            try {
              const checkout = await startCheckout(
                nextState.workspace.id,
                targetPlan,
                targetInterval
              );
              if (checkout.mode === 'stripe' && checkout.checkoutUrl) {
                window.location.href = checkout.checkoutUrl;
                return;
              }
              setState(checkout.state);
            } catch {
              setState(nextState);
            }
          } else {
            setState(nextState);
          }
          window.location.hash = 'dashboard';
          setView('dashboard');
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        }}
        onOpenDemo={() => {
          window.location.hash = 'dashboard';
          setView('dashboard');
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        }}
      />
    );
  }

  return (
    <Dashboard
      state={state}
      onStateChange={(next) => setState(next)}
      onBackToLanding={() => {
        window.location.hash = '';
        setView('landing');
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      }}
      onLogout={async () => {
        await logoutSession();
        localStorage.removeItem('signalfill_workspace_id');
        const fresh = await fetchWorkspaceState('default');
        setState(fresh);
        window.location.hash = '';
        setView('landing');
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      }}
    />
  );
}
