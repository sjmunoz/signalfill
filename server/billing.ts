import crypto from 'node:crypto';
import { getDb, updateWorkspaceSettings } from './db.js';
import { PLANS } from './plans.js';
import type { BillingInterval, PlanId, Workspace } from './types.js';

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

function getPriceIdForPlan(planId: PlanId, interval: BillingInterval): string | null {
  const key = planId.toUpperCase();
  const specific = process.env[`STRIPE_PRICE_${key}_${interval.toUpperCase()}`];
  if (specific) return specific;
  if (interval === 'annual') {
    return process.env[`STRIPE_PRICE_${key}`] || null;
  }
  return null;
}

export async function createCheckoutSession(params: {
  workspace: Workspace;
  planId: PlanId;
  interval?: BillingInterval;
  baseUrl: string;
}): Promise<{
  mode: 'stripe' | 'sandbox';
  checkoutUrl: string | null;
  sessionId?: string;
}> {
  const { workspace, planId, interval = 'annual', baseUrl } = params;
  const plan = PLANS[planId];
  if (!plan || plan.priceMonthlyUsd <= 0) {
    throw new Error('Checkout is only required for paid plans (Autopilot, Growth, or Scale).');
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SANDBOX_BILLING !== '1') {
      throw new Error(
        'Stripe checkout is not configured yet in this environment. Set STRIPE_SECRET_KEY to accept live upgrades.'
      );
    }
    updateWorkspaceSettings(workspace.id, {
      planId,
      subscriptionStatus: 'trialing',
      resetMonthlyCalls: true
    });
    return { mode: 'sandbox', checkoutUrl: null };
  }

  const body = new URLSearchParams({
    mode: 'subscription',
    payment_method_collection: 'always',
    success_url: `${baseUrl}/#dashboard?checkout=success&plan=${planId}&interval=${interval}`,
    cancel_url: `${baseUrl}/#dashboard?checkout=canceled`,
    client_reference_id: workspace.id,
    customer_email: workspace.email,
    'metadata[workspaceId]': workspace.id,
    'metadata[planId]': planId,
    'metadata[interval]': interval,
    'subscription_data[trial_period_days]': String(plan.trialDays || 7),
    'subscription_data[metadata][workspaceId]': workspace.id,
    'subscription_data[metadata][planId]': planId,
    'subscription_data[metadata][interval]': interval
  });

  const configuredPriceId = getPriceIdForPlan(planId, interval);
  if (configuredPriceId) {
    body.set('line_items[0][price]', configuredPriceId);
    body.set('line_items[0][quantity]', '1');
  } else {
    const unitAmountCents =
      interval === 'annual' ? plan.priceMonthlyUsd * 12 * 100 : plan.priceMonthlyBillingUsd * 100;
    body.set('line_items[0][price_data][currency]', 'usd');
    body.set('line_items[0][price_data][unit_amount]', String(unitAmountCents));
    body.set('line_items[0][price_data][recurring][interval]', interval === 'annual' ? 'year' : 'month');
    body.set(
      'line_items[0][price_data][product_data][name]',
      `SignalFill ${plan.name} (${interval === 'annual' ? 'Annual' : 'Monthly'})`
    );
    body.set('line_items[0][price_data][product_data][description]', plan.tagline);
    body.set('line_items[0][quantity]', '1');
  }

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${secretKey}`,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Stripe Checkout failed (${res.status}): ${err.slice(0, 220)}`);
  }

  const session = (await res.json()) as { id: string; url: string | null };
  return {
    mode: 'stripe',
    checkoutUrl: session.url,
    sessionId: session.id
  };
}

export async function createBillingPortalSession(params: {
  customerId: string;
  returnUrl: string;
}): Promise<{ url: string }> {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error('STRIPE_SECRET_KEY is not configured.');
  }

  const res = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${secretKey}`,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      customer: params.customerId,
      return_url: params.returnUrl
    })
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Stripe Portal failed (${res.status}): ${err.slice(0, 200)}`);
  }

  const data = (await res.json()) as { url: string };
  return { url: data.url };
}

export function verifyStripeWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  webhookSecret: string
): boolean {
  if (!signatureHeader) return false;
  const parts = new Map<string, string>();
  for (const item of signatureHeader.split(',')) {
    const [k, v] = item.split('=');
    if (k && v) parts.set(k.trim(), v.trim());
  }
  const timestamp = parts.get('t');
  const v1 = parts.get('v1');
  if (!timestamp || !v1) return false;

  const payload = `${timestamp}.${typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8')}`;
  const expected = crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');

  const a = Buffer.from(v1, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function handleStripeWebhookEvent(event: {
  type: string;
  data?: { object?: Record<string, unknown> };
}): { handled: boolean; action?: string } {
  const obj = event.data?.object ?? {};
  const metadata = (obj.metadata as Record<string, unknown> | undefined) ?? {};

  if (event.type === 'checkout.session.completed') {
    const workspaceId =
      String(obj.client_reference_id || metadata.workspaceId || '').trim() || null;
    const planRaw = String(metadata.planId || 'autopilot');
    const planId: PlanId =
      planRaw === 'scale' ? 'scale' : planRaw === 'growth' ? 'growth' : 'autopilot';
    if (!workspaceId) return { handled: false };

    updateWorkspaceSettings(workspaceId, {
      planId,
      subscriptionStatus: 'active',
      stripeCustomerId: obj.customer ? String(obj.customer) : null,
      stripeSubscriptionId: obj.subscription ? String(obj.subscription) : null,
      resetMonthlyCalls: true
    });
    return { handled: true, action: `activated_${planId}` };
  }

  if (event.type === 'customer.subscription.updated') {
    const subId = obj.id ? String(obj.id) : null;
    const status = obj.status ? String(obj.status) : 'active';
    const workspaceId = metadata.workspaceId ? String(metadata.workspaceId) : null;
    const planRaw = metadata.planId ? String(metadata.planId) : undefined;
    const planId: PlanId | undefined =
      planRaw === 'scale' || planRaw === 'growth' || planRaw === 'autopilot' || planRaw === 'trial'
        ? planRaw
        : undefined;

    if (workspaceId) {
      updateWorkspaceSettings(workspaceId, {
        ...(planId ? { planId } : {}),
        subscriptionStatus: status,
        stripeSubscriptionId: subId
      });
      return { handled: true, action: `subscription_${status}` };
    }
  }

  if (event.type === 'customer.subscription.deleted') {
    const subId = obj.id ? String(obj.id) : null;
    if (subId) {
      const row = getDb()
        .prepare('SELECT id FROM workspaces WHERE stripe_subscription_id = ?')
        .get(subId) as { id: string } | undefined;
      if (row) {
        updateWorkspaceSettings(row.id, {
          planId: 'trial',
          subscriptionStatus: 'canceled',
          stripeSubscriptionId: null
        });
        return { handled: true, action: 'downgraded_to_trial' };
      }
    }
  }

  if (event.type === 'invoice.payment_succeeded') {
    const customerId = obj.customer ? String(obj.customer) : null;
    if (customerId) {
      const row = getDb()
        .prepare('SELECT id FROM workspaces WHERE stripe_customer_id = ?')
        .get(customerId) as { id: string } | undefined;
      if (row) {
        updateWorkspaceSettings(row.id, {
          subscriptionStatus: 'active',
          resetMonthlyCalls: true
        });
        return { handled: true, action: 'reset_monthly_quota' };
      }
    }
  }

  return { handled: false };
}
