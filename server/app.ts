import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  attachAuthMiddleware,
  buildGoogleAuthUrl,
  createSession,
  createUserRecord,
  deleteSessionFromReq,
  exchangeGoogleCode,
  findUserByEmail,
  getAppBaseUrl,
  getAuthContext,
  hashPassword,
  isGoogleOAuthConfigured,
  upsertGoogleUser,
  verifyGoogleStateCookie,
  verifyPassword
} from './auth.js';
import { registerAgentDiscoveryRoutes } from './agentDiscovery.js';
import {
  createBillingPortalSession,
  createCheckoutSession,
  handleStripeWebhookEvent,
  isStripeConfigured,
  verifyStripeWebhookSignature
} from './billing.js';
import {
  createPromptSuggestion,
  createRule,
  createWorkspace,
  deleteRule,
  findCallByExternalId,
  getDefaultWorkspace,
  getWorkspaceById,
  getWorkspaceByWebhookToken,
  getWorkspaceSecrets,
  insertCallLogAndIncrementUsage,
  listCallLogs,
  listPromptSuggestions,
  listRules,
  reserveCallQuotaAtomic,
  resetUsageIfNewPeriod,
  resolvePromptSuggestion,
  STARTER_RULE_PACKS,
  updateRule,
  updateWorkspaceSettings
} from './db.js';
import { registerMcpRoutes } from './mcp.js';
import { runBatchedExtraction } from './extractor.js';
import {
  createHubSpotPropertyPair,
  isBlockedHubSpotProperty,
  listHubSpotProperties,
  syncResultsToHubSpot,
  testHubSpotToken
} from './hubspot.js';
import { getCallLimitForWorkspace, isByokMode, PLANS } from './plans.js';
import {
  constantTimeEqual,
  createRateLimiter,
  redactSensitiveText,
  securityHeadersMiddleware
} from './security.js';
import {
  buildSampleWebhookPayload,
  normalizeCallWebhook,
  normalizeProvider
} from './webhooks.js';
import type {
  AiMode,
  BillingInterval,
  CallProvider,
  CrmObjectType,
  HubspotWriteMode,
  PlanId,
  ValueType,
  Workspace
} from './types.js';

const DEMO_WORKSPACE_ID = 'ws_demo_autopilot';

function resolveWorkspace(idParam: string | undefined, req?: Request): Workspace | null {
  if (!idParam || idParam === 'default') {
    if (req) {
      const auth = getAuthContext(req);
      if (auth) {
        const authedWs = getWorkspaceById(auth.workspaceId);
        if (authedWs) return authedWs;
      }
    }
    return getDefaultWorkspace();
  }
  return getWorkspaceById(idParam);
}

function authorizeWorkspace(
  req: Request,
  res: Response,
  idParam: string | undefined
): Workspace | null {
  const ws = resolveWorkspace(idParam, req);
  if (!ws) {
    res.status(404).json({ error: 'Workspace not found' });
    return null;
  }

  // Public demo sandbox is open for safe read/simulation without authentication
  if (ws.id === DEMO_WORKSPACE_ID) {
    return ws;
  }

  const auth = getAuthContext(req);
  if (auth && auth.workspaceId === ws.id) {
    return ws;
  }

  // Allow headless agent/CI access with workspace's secret token in Authorization or header
  const headerSecret =
    (typeof req.headers['x-signalfill-secret'] === 'string' && req.headers['x-signalfill-secret']) ||
    (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '');
  if (headerSecret && constantTimeEqual(headerSecret, ws.webhookSecret)) {
    return ws;
  }

  res.status(auth ? 403 : 401).json({
    error: auth
      ? 'Forbidden: you do not have access to this workspace.'
      : 'Authentication required. Please sign in to access this workspace.'
  });
  return null;
}

function verifyWebhookAuth(req: Request, rawBodyText: string, ws: Workspace): boolean {
  if (!ws.requireWebhookSecret) return true;

  const secretHeader = req.headers['x-signalfill-secret'];
  if (typeof secretHeader === 'string' && secretHeader.length > 0) {
    return constantTimeEqual(secretHeader.trim(), ws.webhookSecret);
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return constantTimeEqual(authHeader.slice(7).trim(), ws.webhookSecret);
  }

  const sigHeader = req.headers['x-signalfill-signature'];
  if (typeof sigHeader === 'string' && sigHeader.length > 0) {
    const cleanSig = sigHeader.replace(/^sha256=/i, '').trim();
    const expected = crypto
      .createHmac('sha256', ws.webhookSecret)
      .update(rawBodyText)
      .digest('hex');
    return constantTimeEqual(cleanSig, expected);
  }

  return false;
}

function buildWorkspaceState(workspaceId?: string, req?: Request) {
  const workspace = resolveWorkspace(workspaceId, req);
  if (!workspace) return null;
  const rules = listRules(workspace.id);
  const calls = listCallLogs(workspace.id, 40);
  const suggestions = listPromptSuggestions(workspace.id);
  const plan = PLANS[workspace.planId];
  const isByok = isByokMode(workspace.aiMode) && workspace.hasByokApiKey;
  const monthlyCallLimit = getCallLimitForWorkspace(workspace.planId, isByok);
  const auth = req ? getAuthContext(req) : null;

  return {
    user: auth?.user ?? null,
    integrations: {
      googleOAuthConfigured: isGoogleOAuthConfigured(),
      stripeConfigured: isStripeConfigured(),
      managedHydrogenConfigured: Boolean(process.env.GEMINI_API_KEY),
      managedSonnetConfigured: Boolean(process.env.ANTHROPIC_API_KEY)
    },
    workspace,
    plan,
    monthlyCallLimit,
    isByok,
    rules,
    calls,
    suggestions,
    plans: Object.values(PLANS),
    starterPacks: Object.keys(STARTER_RULE_PACKS)
  };
}

export function createApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);

  const authLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'auth'
  });
  const signupLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: 'signup'
  });
  const webhookLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    keyPrefix: 'webhooks'
  });

  // Stripe webhook MUST receive raw unparsed body for HMAC signature verification
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json' }),
    (req: Request, res: Response) => {
      const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
      const rawBody = req.body as Buffer;
      if (webhookSecret) {
        const sig = req.headers['stripe-signature'] as string | undefined;
        if (!verifyStripeWebhookSignature(rawBody, sig, webhookSecret)) {
          res.status(400).json({ error: 'Invalid Stripe webhook signature' });
          return;
        }
      }

      try {
        const event = JSON.parse(rawBody.toString('utf8')) as {
          type: string;
          data?: { object?: Record<string, unknown> };
        };
        const result = handleStripeWebhookEvent(event);
        res.json({ received: true, ...result });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid Stripe event payload'
        });
      }
    }
  );

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBodyText?: string }).rawBodyText = buf.toString('utf8');
      }
    })
  );
  app.use(attachAuthMiddleware);

  registerAgentDiscoveryRoutes(app);
  registerMcpRoutes(app);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'signalfill',
      googleOAuthConfigured: isGoogleOAuthConfigured(),
      stripeConfigured: isStripeConfigured(),
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/plans', (_req: Request, res: Response) => {
    res.json({ plans: Object.values(PLANS) });
  });

  // ---------------------------------------------------------------------------
  // AUTHENTICATION: Email/Password + Google OAuth 2.0 + Session Cookie
  // ---------------------------------------------------------------------------

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const auth = getAuthContext(req);
    res.json({
      authenticated: Boolean(auth),
      user: auth?.user ?? null,
      workspaceId: auth?.workspaceId ?? null,
      googleOAuthConfigured: isGoogleOAuthConfigured(),
      stripeConfigured: isStripeConfigured()
    });
  });

  app.post('/api/auth/signup', signupLimiter, (req: Request, res: Response) => {
    const name = String(req.body?.name ?? '').trim();
    const companyName = String(req.body?.companyName ?? name).trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const starterPack =
      req.body?.starterPack === 'marketing_ops' ? 'marketing_ops' : 'meddpicc';

    if (!name || !email || !email.includes('@') || password.length < 8) {
      res.status(400).json({
        error: 'Provide a name, valid email, and password (minimum 8 characters).'
      });
      return;
    }

    if (findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    const ws = createWorkspace({ name: companyName || name, email, planId: 'trial', starterPack });
    const user = createUserRecord({
      email,
      name,
      passwordHash: hashPassword(password),
      authProvider: 'email',
      defaultWorkspaceId: ws.id
    });

    createSession(user.id, ws.id, res);
    res.status(201).json({
      ...buildWorkspaceState(ws.id),
      user
    });
  });

  app.post('/api/auth/login', authLimiter, (req: Request, res: Response) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    const user = findUserByEmail(email);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    createSession(user.id, user.defaultWorkspaceId, res);
    res.json({
      ...buildWorkspaceState(user.defaultWorkspaceId),
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl,
        authProvider: user.authProvider,
        defaultWorkspaceId: user.defaultWorkspaceId,
        createdAt: user.createdAt
      }
    });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    deleteSessionFromReq(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/google', (req: Request, res: Response) => {
    if (!isGoogleOAuthConfigured()) {
      res.status(503).json({
        error:
          'Google OAuth is not configured yet. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your environment, or use local Demo Google Sign-In.'
      });
      return;
    }
    const url = buildGoogleAuthUrl(req, res);
    res.redirect(url);
  });

  app.get('/api/auth/google/callback', async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';

    if (!isGoogleOAuthConfigured()) {
      res.redirect('/?auth_error=google_not_configured');
      return;
    }
    if (!code || !verifyGoogleStateCookie(req, state)) {
      res.redirect('/?auth_error=invalid_oauth_state');
      return;
    }

    try {
      const profile = await exchangeGoogleCode(req, code);
      const { user, workspace } = upsertGoogleUser({
        googleId: profile.id,
        email: profile.email,
        name: profile.name,
        avatarUrl: profile.picture,
        createWorkspaceFn: () =>
          createWorkspace({
            name: `${profile.name}'s Workspace`,
            email: profile.email,
            planId: 'trial',
            starterPack: 'meddpicc'
          })
      });
      createSession(user.id, workspace.id, res);
      res.redirect('/#dashboard');
    } catch (err) {
      const msg = encodeURIComponent(err instanceof Error ? err.message : 'google_auth_failed');
      res.redirect(`/?auth_error=${msg}`);
    }
  });

  app.post('/api/auth/google/demo', authLimiter, (req: Request, res: Response) => {
    if (isGoogleOAuthConfigured()) {
      res.status(400).json({ error: 'Use /api/auth/google when Google OAuth is configured.' });
      return;
    }
    const email = String(req.body?.email || 'revops.lead@google-workspace.example').trim();
    const name = String(req.body?.name || 'Alex Rivera (Google)').trim();

    const { user, workspace } = upsertGoogleUser({
      googleId: `demo_google_${email.toLowerCase()}`,
      email,
      name,
      avatarUrl: null,
      createWorkspaceFn: () =>
        createWorkspace({
          name: `${name.replace(/\s*\(Google\)$/, '')} Team`,
          email,
          planId: 'trial',
          starterPack: 'meddpicc'
        })
    });

    createSession(user.id, workspace.id, res);
    res.json({
      ...buildWorkspaceState(workspace.id),
      user
    });
  });

  // ---------------------------------------------------------------------------
  // BILLING: Stripe Checkout & Billing Portal (Workspace Authorized)
  // ---------------------------------------------------------------------------

  app.post('/api/billing/checkout', async (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.body?.workspaceId || 'default'));
    if (!ws) return;

    const planRaw = String(req.body?.planId || 'autopilot');
    const planId: PlanId =
      planRaw === 'scale' ? 'scale' : planRaw === 'growth' ? 'growth' : 'autopilot';
    const interval: BillingInterval =
      req.body?.interval === 'monthly' ? 'monthly' : 'annual';

    try {
      const result = await createCheckoutSession({
        workspace: ws,
        planId,
        interval,
        baseUrl: getAppBaseUrl(req)
      });
      res.json({
        ...result,
        state: buildWorkspaceState(ws.id, req)
      });
    } catch (err) {
      res.status(502).json({
        error: redactSensitiveText(
          err instanceof Error ? err.message : 'Checkout session creation failed'
        )
      });
    }
  });

  app.post('/api/billing/portal', async (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.body?.workspaceId || 'default'));
    if (!ws) return;

    if (!ws.stripeCustomerId) {
      res.status(400).json({
        error: 'No live Stripe customer on this workspace yet (currently in Trial/Sandbox billing).'
      });
      return;
    }

    try {
      const portal = await createBillingPortalSession({
        customerId: ws.stripeCustomerId,
        returnUrl: `${getAppBaseUrl(req)}/#dashboard`
      });
      res.json(portal);
    } catch (err) {
      res.status(502).json({
        error: redactSensitiveText(err instanceof Error ? err.message : 'Billing portal failed')
      });
    }
  });

  // Instant self-serve Free Trial signup (creates workspace + issues session cookie)
  app.post('/api/trial-signup', signupLimiter, (req: Request, res: Response) => {
    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const starterPack =
      req.body?.starterPack === 'marketing_ops' ? 'marketing_ops' : 'meddpicc';

    if (!name || !email || !email.includes('@')) {
      res.status(400).json({ error: 'Please provide a valid company/team name and email.' });
      return;
    }

    const ws = createWorkspace({ name, email, planId: 'trial', starterPack });
    const existingUser = findUserByEmail(email);
    const user =
      existingUser ??
      createUserRecord({
        email,
        name,
        passwordHash: null,
        authProvider: 'email',
        defaultWorkspaceId: ws.id
      });
    createSession(user.id, ws.id, res);

    const state = buildWorkspaceState(ws.id);
    res.status(201).json({
      message: 'Free Trial workspace provisioned.',
      webhookUrls: {
        gong: `/api/webhooks/gong/${ws.webhookToken}`,
        fathom: `/api/webhooks/fathom/${ws.webhookToken}`,
        fireflies: `/api/webhooks/fireflies/${ws.webhookToken}`,
        google_meet: `/api/webhooks/google_meet/${ws.webhookToken}`,
        generic: `/api/webhooks/generic/${ws.webhookToken}`
      },
      ...state,
      user
    });
  });

  // Get workspace state
  app.get('/api/workspaces/:id', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;
    res.json(buildWorkspaceState(ws.id, req));
  });

  // Update workspace settings (with safety guards on demo sandbox)
  app.patch('/api/workspaces/:id', async (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const body = req.body ?? {};
    if (
      ws.id === DEMO_WORKSPACE_ID &&
      (body.hubspotToken || body.byokApiKey)
    ) {
      res.status(403).json({
        error:
          'For your security, real API keys and HubSpot tokens cannot be saved to the public demo sandbox. Create a free account first.'
      });
      return;
    }

    const validPlans = new Set<PlanId>(['trial', 'autopilot', 'growth', 'scale']);
    const validAiModes = new Set<AiMode>([
      'managed_hydrogen',
      'managed_sonnet',
      'byok_gemini',
      'byok_anthropic',
      'byok_openai',
      'sandbox'
    ]);
    const validWriteModes = new Set<HubspotWriteMode>([
      'live_write',
      'fill_empty_only',
      'dry_run'
    ]);

    const patch: Parameters<typeof updateWorkspaceSettings>[1] = {};
    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
    if (body.planId === 'trial') patch.planId = 'trial';
    else if (validPlans.has(body.planId) && process.env.NODE_ENV === 'test') {
      patch.planId = body.planId;
    }
    if (validAiModes.has(body.aiMode)) patch.aiMode = body.aiMode;
    if (body.byokApiKey !== undefined) {
      patch.byokApiKey = body.byokApiKey ? String(body.byokApiKey).trim() : null;
    }
    if (body.hubspotToken !== undefined) {
      patch.hubspotToken = body.hubspotToken ? String(body.hubspotToken).trim() : null;
    }
    if (typeof body.hubspotSandboxMode === 'boolean') {
      patch.hubspotSandboxMode = body.hubspotSandboxMode;
    }
    if (validWriteModes.has(body.hubspotWriteMode)) {
      patch.hubspotWriteMode = body.hubspotWriteMode;
    }
    if (body.hubspotPortalLabel !== undefined) {
      patch.hubspotPortalLabel = body.hubspotPortalLabel;
    }
    if (typeof body.requireWebhookSecret === 'boolean') {
      patch.requireWebhookSecret = body.requireWebhookSecret;
    }
    if (typeof body.syncPaused === 'boolean') {
      patch.syncPaused = body.syncPaused;
    }
    if (typeof body.onboardingStep === 'number') {
      patch.onboardingStep = body.onboardingStep;
    }
    if (body.rotateSecret === true) {
      patch.rotateSecret = true;
    }

    updateWorkspaceSettings(ws.id, patch);
    res.json(buildWorkspaceState(ws.id, req));
  });

  // Test & connect HubSpot Private App Token
  app.post('/api/workspaces/:id/hubspot/test', async (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    if (ws.id === DEMO_WORKSPACE_ID) {
      res.status(403).json({
        ok: false,
        error:
          'For security, connect live HubSpot tokens inside your own private account (Sign Up free in 10 seconds) rather than the public demo sandbox.'
      });
      return;
    }

    const tokenInput = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const secrets = getWorkspaceSecrets(ws.id);
    const token = tokenInput || secrets?.hubspot_token || '';

    if (!token) {
      res.status(400).json({ ok: false, error: 'Paste a HubSpot Private App token (pat-...) first.' });
      return;
    }

    const result = await testHubSpotToken(token);
    if (result.ok) {
      updateWorkspaceSettings(ws.id, {
        hubspotToken: token,
        hubspotSandboxMode: false,
        hubspotPortalLabel: `${result.portalLabel} (${result.propertyCount ?? 0} deal fields)`
      });
    }

    res.status(result.ok ? 200 : 400).json({
      ...result,
      state: buildWorkspaceState(ws.id, req)
    });
  });

  // List HubSpot properties (live or sandbox)
  app.get('/api/workspaces/:id/hubspot/properties', async (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const obj = String(req.query.object || 'deals').toLowerCase() as CrmObjectType;
    const crmObject: CrmObjectType =
      obj === 'contacts' || obj === 'companies' ? obj : 'deals';
    const secrets = getWorkspaceSecrets(ws.id);
    try {
      const properties = await listHubSpotProperties(
        ws.hubspotSandboxMode ? null : secrets?.hubspot_token ?? null,
        crmObject
      );
      res.json({ crmObject, sandbox: ws.hubspotSandboxMode || !secrets?.hubspot_token, properties });
    } catch (err) {
      res.status(502).json({
        error: redactSensitiveText(
          err instanceof Error ? err.message : 'Failed to fetch HubSpot properties'
        )
      });
    }
  });

  // 1-click create BOTH value + reason properties in HubSpot
  app.post('/api/workspaces/:id/hubspot/property-pair', async (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const label = String(req.body?.label ?? '').trim();
    const valueProperty = String(req.body?.valueProperty ?? '').trim();
    const reasonProperty = String(req.body?.reasonProperty ?? '').trim();
    const crmObject: CrmObjectType =
      req.body?.crmObject === 'contacts' || req.body?.crmObject === 'companies'
        ? req.body.crmObject
        : 'deals';

    if (!label || !valueProperty || !reasonProperty) {
      res
        .status(400)
        .json({ error: 'label, valueProperty, and reasonProperty are required.' });
      return;
    }

    const secrets = getWorkspaceSecrets(ws.id);
    const outcome = await createHubSpotPropertyPair({
      token: ws.hubspotSandboxMode ? null : secrets?.hubspot_token ?? null,
      crmObject,
      label,
      valueProperty,
      reasonProperty
    });
    res.status(outcome.ok ? 200 : 400).json(outcome);
  });

  // Add a custom dual-property prompt rule
  app.post('/api/workspaces/:id/rules', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const existingRules = listRules(ws.id);
    const plan = PLANS[ws.planId];
    if (plan.maxRules !== null && existingRules.length >= plan.maxRules) {
      res.status(403).json({
        error: `Free Trial supports up to ${plan.maxRules} rules. Upgrade to Autopilot ($99/mo) for unlimited prompt rules.`
      });
      return;
    }

    const name = String(req.body?.name ?? '').trim();
    const valueProperty = String(req.body?.valueProperty ?? '').trim().toLowerCase();
    const reasonProperty = String(req.body?.reasonProperty ?? '').trim().toLowerCase();
    const prompt = String(req.body?.prompt ?? '').trim();
    const crmObject: CrmObjectType =
      req.body?.crmObject === 'contacts' || req.body?.crmObject === 'companies'
        ? req.body.crmObject
        : 'deals';
    const validTypes = new Set<ValueType>(['string', 'enum', 'number', 'boolean']);
    const valueType: ValueType = validTypes.has(req.body?.valueType) ? req.body.valueType : 'string';
    const enumOptions: string[] = Array.isArray(req.body?.enumOptions)
      ? req.body.enumOptions.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [];

    if (!name || !valueProperty || !reasonProperty || !prompt) {
      res.status(400).json({
        error: 'Rule name, valueProperty, reasonProperty, and extraction prompt are required.'
      });
      return;
    }

    if (valueProperty === reasonProperty) {
      res.status(400).json({
        error: 'Target Value Property and Reasoning Property must be two distinct HubSpot fields.'
      });
      return;
    }

    if (isBlockedHubSpotProperty(valueProperty) || isBlockedHubSpotProperty(reasonProperty)) {
      res.status(400).json({
        error:
          'Protected HubSpot system/pipeline properties (like dealstage, amount, closedate, email, hs_*) cannot be overwritten. Use custom snake_case properties.'
      });
      return;
    }

    const rule = createRule(ws.id, {
      name,
      crmObject,
      valueProperty,
      reasonProperty,
      valueType,
      enumOptions,
      prompt
    });
    res.status(201).json({ rule, state: buildWorkspaceState(ws.id, req) });
  });

  // 1-click import JSON rules generated by a Claude agent
  app.post('/api/workspaces/:id/rules/import', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const rawList = Array.isArray(req.body?.rules) ? req.body.rules : null;
    if (!rawList || rawList.length === 0) {
      res.status(400).json({ error: 'Provide a non-empty "rules" JSON array.' });
      return;
    }

    const existing = listRules(ws.id);
    const plan = PLANS[ws.planId];
    const existingProps = new Set(existing.map((r) => r.valueProperty));
    let added = 0;
    const skipped: string[] = [];

    for (const item of rawList) {
      if (plan.maxRules !== null && existing.length + added >= plan.maxRules) {
        skipped.push(`${item?.name || 'rule'} (plan rule limit reached)`);
        continue;
      }
      const name = String(item?.name ?? '').trim();
      const valueProperty = String(item?.valueProperty ?? '').trim().toLowerCase();
      const reasonProperty = String(
        item?.reasonProperty || (valueProperty ? `${valueProperty}_reason` : '')
      )
        .trim()
        .toLowerCase();
      const prompt = String(item?.prompt ?? '').trim();
      if (!name || !valueProperty || !reasonProperty || !prompt || valueProperty === reasonProperty) {
        skipped.push(`${name || 'invalid'} (missing fields)`);
        continue;
      }
      if (isBlockedHubSpotProperty(valueProperty) || isBlockedHubSpotProperty(reasonProperty)) {
        skipped.push(`${valueProperty} (protected property blocked)`);
        continue;
      }
      if (existingProps.has(valueProperty)) {
        skipped.push(`${valueProperty} (already exists)`);
        continue;
      }

      const crmObject: CrmObjectType =
        item?.crmObject === 'contacts' || item?.crmObject === 'companies'
          ? item.crmObject
          : 'deals';
      const validTypes = new Set<ValueType>(['string', 'enum', 'number', 'boolean']);
      const valueType: ValueType = validTypes.has(item?.valueType) ? item.valueType : 'string';
      const enumOptions = Array.isArray(item?.enumOptions)
        ? item.enumOptions.map((s: unknown) => String(s).trim()).filter(Boolean)
        : [];

      createRule(ws.id, {
        name,
        crmObject,
        valueProperty,
        reasonProperty,
        valueType,
        enumOptions,
        prompt
      });
      existingProps.add(valueProperty);
      added += 1;
    }

    res.status(201).json({ added, skipped, state: buildWorkspaceState(ws.id, req) });
  });

  // Load a starter prompt pack (meddpicc | marketing_ops)
  app.post('/api/workspaces/:id/rules/pack', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const packKey = String(req.body?.pack ?? 'meddpicc');
    const pack = STARTER_RULE_PACKS[packKey];
    if (!pack) {
      res.status(400).json({ error: `Unknown pack "${packKey}"` });
      return;
    }

    const existing = listRules(ws.id);
    const existingProps = new Set(existing.map((r) => r.valueProperty));
    const plan = PLANS[ws.planId];
    let added = 0;

    for (const item of pack) {
      if (existingProps.has(item.valueProperty)) continue;
      if (plan.maxRules !== null && existing.length + added >= plan.maxRules) break;
      createRule(ws.id, item);
      added += 1;
    }

    res.json({ added, state: buildWorkspaceState(ws.id, req) });
  });

  app.patch('/api/workspaces/:id/rules/:ruleId', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    if (
      (req.body?.valueProperty && isBlockedHubSpotProperty(String(req.body.valueProperty))) ||
      (req.body?.reasonProperty && isBlockedHubSpotProperty(String(req.body.reasonProperty)))
    ) {
      res.status(400).json({ error: 'Protected HubSpot system property cannot be used.' });
      return;
    }

    const updated = updateRule(ws.id, String(req.params.ruleId), req.body ?? {});
    if (!updated) {
      res.status(404).json({ error: 'Rule not found' });
      return;
    }

    res.json({ rule: updated, state: buildWorkspaceState(ws.id, req) });
  });

  app.delete('/api/workspaces/:id/rules/:ruleId', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const deleted = deleteRule(ws.id, String(req.params.ruleId));
    if (!deleted) {
      res.status(404).json({ error: 'Rule not found' });
      return;
    }

    res.json({ deleted: true, state: buildWorkspaceState(ws.id, req) });
  });

  // Export diagnostic JSON bundle (properties + prompts + call reasoning + suggestions)
  app.get('/api/workspaces/:id/export', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;
    res.json({
      exportedAt: new Date().toISOString(),
      ...buildWorkspaceState(ws.id, req)
    });
  });

  // Create or resolve agent prompt improvement suggestions
  app.post('/api/workspaces/:id/suggestions', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const rules = listRules(ws.id);
    const rule =
      rules.find((r) => r.id === String(req.body?.ruleId || '')) ||
      rules.find((r) => r.valueProperty === String(req.body?.valueProperty || ''));
    const suggestedPrompt = String(req.body?.suggestedPrompt || '').trim();
    const diagnosis = String(req.body?.diagnosis || '').trim();

    if (!rule || !suggestedPrompt || !diagnosis) {
      res.status(400).json({ error: 'ruleId/valueProperty, suggestedPrompt, and diagnosis are required.' });
      return;
    }

    const suggestion = createPromptSuggestion({
      workspaceId: ws.id,
      ruleId: rule.id,
      valueProperty: rule.valueProperty,
      currentPrompt: rule.prompt,
      suggestedPrompt,
      diagnosis,
      authorAgent: req.body?.authorAgent ? String(req.body.authorAgent) : undefined
    });
    res.status(201).json({ suggestion, state: buildWorkspaceState(ws.id, req) });
  });

  app.post('/api/workspaces/:id/suggestions/:suggestionId/apply', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;
    const updated = resolvePromptSuggestion(ws.id, String(req.params.suggestionId), 'apply');
    if (!updated) {
      res.status(404).json({ error: 'Suggestion not found' });
      return;
    }
    res.json({ suggestion: updated, state: buildWorkspaceState(ws.id, req) });
  });

  app.post('/api/workspaces/:id/suggestions/:suggestionId/dismiss', (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;
    const updated = resolvePromptSuggestion(ws.id, String(req.params.suggestionId), 'dismiss');
    if (!updated) {
      res.status(404).json({ error: 'Suggestion not found' });
      return;
    }
    res.json({ suggestion: updated, state: buildWorkspaceState(ws.id, req) });
  });

  // Shared call ingestion handler (used by real webhooks AND UI 1-click simulator)
  async function processIncomingCall(params: {
    workspaceId: string;
    provider: CallProvider;
    payload: Record<string, unknown>;
    req?: Request;
  }) {
    resetUsageIfNewPeriod(params.workspaceId);
    const ws = getWorkspaceById(params.workspaceId);
    if (!ws) {
      return { statusCode: 404, body: { error: 'Workspace not found' } };
    }

    const normalized = normalizeCallWebhook(params.provider, params.payload);
    if (!normalized.transcript) {
      return {
        statusCode: 400,
        body: {
          error:
            'Webhook payload missing transcript text. Expected "transcript", "transcript_text", or "utterances".'
        }
      };
    }

    const existing = findCallByExternalId(ws.id, normalized.provider, normalized.externalCallId);
    if (existing) {
      return {
        statusCode: 200,
        body: {
          deduplicated: true,
          call: existing,
          state: buildWorkspaceState(ws.id, params.req)
        }
      };
    }

    if (normalized.callStartedAt && !normalized.allowBackfill) {
      const startedMs = Date.parse(normalized.callStartedAt);
      const seventyTwoHoursMs = 1000 * 60 * 60 * 72;
      if (Number.isFinite(startedMs) && Date.now() - startedMs > seventyTwoHoursMs) {
        const blockedBackfill = insertCallLogAndIncrementUsage(
          {
            workspaceId: ws.id,
            externalCallId: normalized.externalCallId,
            provider: normalized.provider,
            meetingTitle: normalized.meetingTitle,
            participants: normalized.participants,
            crmObject: normalized.crmObject,
            crmRecordId: normalized.crmRecordId,
            durationMinutes: normalized.durationMinutes,
            transcriptExcerpt: normalized.transcript.slice(0, 320),
            status: 'backfill_blocked',
            aiModeUsed: ws.aiMode,
            modelUsed: 'backfill-guard',
            inputTokens: 0,
            outputTokens: 0,
            estimatedCostUsd: 0,
            latencyMs: 0,
            results: [],
            hubspotResponseSummary:
              'Blocked historical backfill (>72h old) to protect monthly call quota.',
            errorMessage:
              'Call timestamp is older than 72 hours. Pass allowBackfill: true or run a gated backfill pack.'
          },
          false
        );
        return {
          statusCode: 409,
          body: {
            error: blockedBackfill.errorMessage,
            call: blockedBackfill,
            state: buildWorkspaceState(ws.id, params.req)
          }
        };
      }
    }

    if (ws.syncPaused) {
      const pausedCall = insertCallLogAndIncrementUsage(
        {
          workspaceId: ws.id,
          externalCallId: normalized.externalCallId,
          provider: normalized.provider,
          meetingTitle: normalized.meetingTitle,
          participants: normalized.participants,
          crmObject: normalized.crmObject,
          crmRecordId: normalized.crmRecordId,
          durationMinutes: normalized.durationMinutes,
          transcriptExcerpt: normalized.transcript.slice(0, 320),
          status: 'paused',
          aiModeUsed: ws.aiMode,
          modelUsed: 'sync-paused',
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
          latencyMs: 0,
          results: [],
          hubspotResponseSummary: 'Kill switch active: CRM sync paused by workspace admin.',
          errorMessage: 'Workspace sync is paused. Resume sync in HubSpot Safety Controls.'
        },
        false
      );
      return {
        statusCode: 202,
        body: { paused: true, call: pausedCall, state: buildWorkspaceState(ws.id, params.req) }
      };
    }

    const secrets = getWorkspaceSecrets(ws.id);
    const isByok = isByokMode(ws.aiMode) && Boolean(secrets?.byok_api_key);
    const monthlyLimit = getCallLimitForWorkspace(ws.planId, isByok);
    const plan = PLANS[ws.planId];
    const costCap = isByok ? null : plan.maxMonthlyAiCostUsd;

    const reservation = reserveCallQuotaAtomic(ws.id, monthlyLimit, costCap);
    if (!reservation.reserved) {
      const blocked = insertCallLogAndIncrementUsage(
        {
          workspaceId: ws.id,
          externalCallId: normalized.externalCallId,
          provider: normalized.provider,
          meetingTitle: normalized.meetingTitle,
          participants: normalized.participants,
          crmObject: normalized.crmObject,
          crmRecordId: normalized.crmRecordId,
          durationMinutes: normalized.durationMinutes,
          transcriptExcerpt: normalized.transcript.slice(0, 320),
          status: 'quota_blocked',
          aiModeUsed: ws.aiMode,
          modelUsed: 'blocked-at-cap',
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
          latencyMs: 0,
          results: [],
          hubspotResponseSummary: `Blocked: ${reservation.reason}`,
          errorMessage: `${reservation.reason} Upgrade your plan or switch to BYOK.`
        },
        false
      );

      return {
        statusCode: 429,
        body: {
          error: blocked.errorMessage,
          call: blocked,
          state: buildWorkspaceState(ws.id, params.req)
        }
      };
    }

    const rules = listRules(ws.id);
    const boundedTranscript = normalized.transcript.slice(0, plan.maxTranscriptChars);

    let extraction;
    try {
      extraction = await runBatchedExtraction({
        aiMode: ws.aiMode,
        byokApiKey: secrets?.byok_api_key ?? null,
        meetingTitle: normalized.meetingTitle,
        participants: normalized.participants,
        transcript: boundedTranscript,
        rules
      });
    } catch (err) {
      const errMsg = redactSensitiveText(
        err instanceof Error ? err.message : 'AI extraction failed'
      );
      const estInputTokens = Math.ceil(boundedTranscript.length / 4);
      const failedCall = insertCallLogAndIncrementUsage(
        {
          workspaceId: ws.id,
          externalCallId: normalized.externalCallId,
          provider: normalized.provider,
          meetingTitle: normalized.meetingTitle,
          participants: normalized.participants,
          crmObject: normalized.crmObject,
          crmRecordId: normalized.crmRecordId,
          durationMinutes: normalized.durationMinutes,
          transcriptExcerpt: boundedTranscript.slice(0, 320),
          status: 'failed',
          aiModeUsed: ws.aiMode,
          modelUsed: 'extraction-error',
          inputTokens: estInputTokens,
          outputTokens: 0,
          estimatedCostUsd: 0,
          latencyMs: 0,
          results: [],
          hubspotResponseSummary: 'Extraction failed before HubSpot sync.',
          errorMessage: errMsg
        },
        true,
        true
      );
      return {
        statusCode: 502,
        body: { error: errMsg, call: failedCall, state: buildWorkspaceState(ws.id, params.req) }
      };
    }

    const hsSync = await syncResultsToHubSpot({
      token: secrets?.hubspot_token ?? null,
      sandboxMode: ws.hubspotSandboxMode,
      writeMode: ws.hubspotWriteMode,
      defaultObject: normalized.crmObject,
      recordId: normalized.crmRecordId,
      contactEmail: normalized.contactEmail,
      results: extraction.results
    });

    const savedCall = insertCallLogAndIncrementUsage(
      {
        workspaceId: ws.id,
        externalCallId: normalized.externalCallId,
        provider: normalized.provider,
        meetingTitle: normalized.meetingTitle,
        participants: normalized.participants,
        crmObject: normalized.crmObject,
        crmRecordId: normalized.crmRecordId,
        durationMinutes: normalized.durationMinutes,
        transcriptExcerpt: boundedTranscript.slice(0, 320),
        status: hsSync.status,
        aiModeUsed: extraction.aiModeUsed,
        modelUsed: extraction.modelUsed,
        inputTokens: extraction.inputTokens,
        outputTokens: extraction.outputTokens,
        estimatedCostUsd: extraction.estimatedCostUsd,
        latencyMs: extraction.latencyMs,
        results: extraction.results,
        hubspotResponseSummary: hsSync.summary,
        errorMessage: hsSync.errorMessage
      },
      true,
      true
    );

    return {
      statusCode: 200,
      body: {
        call: savedCall,
        state: buildWorkspaceState(ws.id, params.req)
      }
    };
  }

  // Public webhook receiver with strict constant-time secret / HMAC verification
  app.post(
    '/api/webhooks/:provider/:webhookToken',
    webhookLimiter,
    async (req: Request, res: Response) => {
      const provider = normalizeProvider(String(req.params.provider));
      const token = String(req.params.webhookToken);
      const ws = getWorkspaceByWebhookToken(token);
      if (!ws) {
        res.status(404).json({ error: 'Unknown webhook token' });
        return;
      }

      const rawBodyText = (req as Request & { rawBodyText?: string }).rawBodyText || JSON.stringify(req.body ?? {});
      if (!verifyWebhookAuth(req, rawBodyText, ws)) {
        res.status(401).json({
          error:
            'Missing or invalid webhook secret. Pass "x-signalfill-secret: <secret>" or HMAC "x-signalfill-signature".'
        });
        return;
      }

      try {
        const outcome = await processIncomingCall({
          workspaceId: ws.id,
          provider,
          payload: (req.body as Record<string, unknown>) ?? {},
          req
        });
        res.status(outcome.statusCode).json(outcome.body);
      } catch (err) {
        res.status(500).json({
          error: redactSensitiveText(
            err instanceof Error ? err.message : 'Webhook processing failed'
          )
        });
      }
    }
  );

  // UI Simulator (authorized to workspace owner or demo sandbox)
  app.post('/api/workspaces/:id/simulate-call', async (req: Request, res: Response) => {
    const ws = authorizeWorkspace(req, res, String(req.params.id));
    if (!ws) return;

    const provider = normalizeProvider(String(req.body?.provider ?? 'gong'));
    const customPayload = req.body?.payload as Record<string, unknown> | undefined;
    const payload =
      customPayload && Object.keys(customPayload).length > 0
        ? customPayload
        : buildSampleWebhookPayload(provider);

    try {
      const outcome = await processIncomingCall({
        workspaceId: ws.id,
        provider,
        payload,
        req
      });
      res.status(outcome.statusCode).json(outcome.body);
    } catch (err) {
      res.status(500).json({
        error: redactSensitiveText(err instanceof Error ? err.message : 'Simulation failed')
      });
    }
  });

  // Serve built Vite SPA in production
  const distClient = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(path.join(distClient, 'index.html'))) {
    app.use(express.static(distClient));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distClient, 'index.html'));
    });
  }

  return app;
}
