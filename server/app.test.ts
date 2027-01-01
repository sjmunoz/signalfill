import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'signalfill-test-'));
process.env.SIGNALFILL_DB_PATH = path.join(tempDir, 'test.db');
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret_123';
process.env.ENCRYPTION_KEY = 'test-aes-gcm-master-key-32-bytes!!';

const { createApp } = await import('./app.js');
const { getDb, resetDbForTests } = await import('./db.js');

let server: Server;
let baseUrl = '';

before(async () => {
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  resetDbForTests();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('Agent discovery & Claude setup endpoints serve robots.txt, agent.json, openapi.json, pricing.json, and claude-prompt.txt', async () => {
  const robotsRes = await fetch(`${baseUrl}/robots.txt`);
  assert.equal(robotsRes.status, 200);
  const robotsBody = await robotsRes.text();
  assert.match(robotsBody, /User-agent: OAI-SearchBot/);
  assert.match(robotsBody, /User-agent: ClaudeBot/);
  assert.match(robotsBody, /User-agent: PerplexityBot/);
  assert.match(robotsBody, /\/\.well-known\/agent\.json/);
  assert.match(robotsBody, /\/openapi\.json/);
  assert.match(robotsBody, /\/api\/mcp/);
  assert.ok(robotsRes.headers.get('link')?.includes('agent-card'));

  const agentRes = await fetch(`${baseUrl}/.well-known/agent.json`);
  assert.equal(agentRes.status, 200);
  const agentJson = (await agentRes.json()) as {
    name: string;
    pricing: unknown[];
    supported_call_providers: string[];
    discovery: { mcp_server: string; claude_setup_prompt: string };
  };
  assert.equal(agentJson.name, 'SignalFill');
  assert.equal(agentJson.pricing.length, 4);
  assert.ok(agentJson.supported_call_providers.includes('google_meet'));
  assert.ok(agentJson.discovery.mcp_server.endsWith('/api/mcp'));

  const claudePromptRes = await fetch(`${baseUrl}/setup/claude-prompt.txt`);
  assert.equal(claudePromptRes.status, 200);
  const claudePrompt = await claudePromptRes.text();
  assert.match(claudePrompt, /HubSpot Private App/);
  assert.match(claudePrompt, /x-signalfill-secret/);

  const openApiRes = await fetch(`${baseUrl}/openapi.json`);
  assert.equal(openApiRes.status, 200);
  const openApiJson = (await openApiRes.json()) as { openapi: string };
  assert.equal(openApiJson.openapi, '3.1.0');

  const pricingRes = await fetch(`${baseUrl}/pricing.json`);
  assert.equal(pricingRes.status, 200);
  const pricingJson = (await pricingRes.json()) as {
    recommended_plan: string;
    default_billing_interval: string;
    monthly_markup_percent: number;
    trial_days: number;
    plans: Array<{ id: string; priceMonthlyUsd: number; priceMonthlyBillingUsd: number; trialDays: number }>;
  };
  assert.equal(pricingJson.recommended_plan, 'autopilot');
  assert.equal(pricingJson.default_billing_interval, 'annual');
  assert.equal(pricingJson.monthly_markup_percent, 50);
  assert.equal(pricingJson.trial_days, 7);
  const autopilotPlan = pricingJson.plans.find((p) => p.id === 'autopilot');
  assert.ok(autopilotPlan);
  assert.equal(autopilotPlan.priceMonthlyUsd, 99);
  assert.equal(autopilotPlan.priceMonthlyBillingUsd, 149);
  assert.equal(autopilotPlan.trialDays, 7);
});

test('Auth signup, login, session cookie, logout, and demo Google OAuth work end-to-end', async () => {
  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Taylor Ops',
      companyName: 'Meridian RevOps',
      email: 'taylor@meridian.example',
      password: 'password123',
      starterPack: 'marketing_ops'
    })
  });
  assert.equal(signupRes.status, 201);
  const setCookie = signupRes.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('sf_session='));
  const cookieHeader = setCookie.split(';')[0];

  const meRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie: cookieHeader }
  });
  const meData = (await meRes.json()) as {
    authenticated: boolean;
    user: { email: string } | null;
  };
  assert.equal(meData.authenticated, true);
  assert.equal(meData.user?.email, 'taylor@meridian.example');

  const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie: cookieHeader }
  });
  assert.equal(logoutRes.status, 200);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'taylor@meridian.example',
      password: 'password123'
    })
  });
  assert.equal(loginRes.status, 200);
  const loginData = (await loginRes.json()) as { user: { email: string } };
  assert.equal(loginData.user.email, 'taylor@meridian.example');

  const demoGoogleRes = await fetch(`${baseUrl}/api/auth/google/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'google.user@example.com',
      name: 'Google Tester'
    })
  });
  assert.equal(demoGoogleRes.status, 200);
  const demoGoogleData = (await demoGoogleRes.json()) as {
    user: { authProvider: string; email: string };
  };
  assert.equal(demoGoogleData.user.authProvider, 'google');
  assert.equal(demoGoogleData.user.email, 'google.user@example.com');
});

test('Security hardening: workspace isolation, AES-256-GCM secret encryption, protected HubSpot fields, and webhook auth', async () => {
  // Create User A workspace
  const signupA = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Alice Sec',
      companyName: 'Alice Corp',
      email: 'alice.sec@example.com',
      password: 'supersecretpassword',
      starterPack: 'meddpicc'
    })
  });
  assert.equal(signupA.status, 201);
  const cookieA = signupA.headers.get('set-cookie')!.split(';')[0];
  const dataA = (await signupA.json()) as {
    workspace: { id: string; webhookToken: string; webhookSecret: string };
  };

  // Unauthenticated access to private workspace is blocked (401)
  const unauthGet = await fetch(`${baseUrl}/api/workspaces/${dataA.workspace.id}`);
  assert.equal(unauthGet.status, 401);

  // Create User B and verify cross-tenant access is blocked (403)
  const signupB = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Bob Sec',
      companyName: 'Bob Corp',
      email: 'bob.sec@example.com',
      password: 'supersecretpassword',
      starterPack: 'meddpicc'
    })
  });
  assert.equal(signupB.status, 201);
  const cookieB = signupB.headers.get('set-cookie')!.split(';')[0];

  const crossGet = await fetch(`${baseUrl}/api/workspaces/${dataA.workspace.id}`, {
    headers: { cookie: cookieB }
  });
  assert.equal(crossGet.status, 403);

  // Demo workspace refuses storing real API keys / HubSpot tokens
  const demoSecretAttempt = await fetch(`${baseUrl}/api/workspaces/ws_demo_autopilot`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hubspotToken: 'pat-na1-should-not-save' })
  });
  assert.equal(demoSecretAttempt.status, 403);

  // Save BYOK key on User A workspace & confirm AES-256-GCM ciphertext in SQLite
  const patchA = await fetch(`${baseUrl}/api/workspaces/${dataA.workspace.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: cookieA },
    body: JSON.stringify({
      aiMode: 'byok_anthropic',
      byokApiKey: 'sk-ant-api03-plaintext-test-9999',
      hubspotWriteMode: 'dry_run'
    })
  });
  assert.equal(patchA.status, 200);
  const patchAData = (await patchA.json()) as {
    workspace: { byokApiKeyMasked: string; hubspotWriteMode: string };
  };
  assert.ok(!patchAData.workspace.byokApiKeyMasked.includes('plaintext'));
  assert.equal(patchAData.workspace.hubspotWriteMode, 'dry_run');

  const rawDbRow = getDb()
    .prepare('SELECT byok_api_key FROM workspaces WHERE id = ?')
    .get(dataA.workspace.id) as { byok_api_key: string };
  assert.ok(rawDbRow.byok_api_key.startsWith('enc:v1:'));
  assert.ok(!rawDbRow.byok_api_key.includes('plaintext'));

  // Reject protected HubSpot core property names (dealstage, amount, hs_*)
  const blockedPropRes = await fetch(`${baseUrl}/api/workspaces/${dataA.workspace.id}/rules`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookieA },
    body: JSON.stringify({
      name: 'Dangerous Stage Override',
      crmObject: 'deals',
      valueProperty: 'dealstage',
      reasonProperty: 'dealstage_reason',
      valueType: 'string',
      prompt: 'Overwrite deal stage'
    })
  });
  assert.equal(blockedPropRes.status, 400);

  // Reject webhook without x-signalfill-secret on User A workspace
  const unauthWh = await fetch(
    `${baseUrl}/api/webhooks/gong/${dataA.workspace.webhookToken}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ externalCallId: 'wh_unauth', transcript: 'Hello' })
    }
  );
  assert.equal(unauthWh.status, 401);

  // Reset BYOK key to managed_sonnet so dry_run simulation doesn't hit real Anthropic API
  await fetch(`${baseUrl}/api/workspaces/${dataA.workspace.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: cookieA },
    body: JSON.stringify({ aiMode: 'managed_sonnet' })
  });

  // Accept webhook with valid HMAC x-signalfill-signature & confirm dry_run status
  const payloadStr = JSON.stringify({
    externalCallId: 'wh_hmac_ok',
    meetingTitle: 'Dry Run Security Test',
    transcript: 'CFO Dana Kim approves $50,000 budget.'
  });
  const sig = crypto
    .createHmac('sha256', dataA.workspace.webhookSecret)
    .update(payloadStr)
    .digest('hex');

  const hmacWh = await fetch(
    `${baseUrl}/api/webhooks/gong/${dataA.workspace.webhookToken}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signalfill-signature': `sha256=${sig}`
      },
      body: payloadStr
    }
  );
  assert.equal(hmacWh.status, 200);
  const hmacData = (await hmacWh.json()) as { call: { status: string } };
  assert.equal(hmacData.call.status, 'dry_run');
});

test('Built-in MCP server, JSON rule import, prompt suggestions, and export bundle work end-to-end', async () => {
  const signup = await fetch(`${baseUrl}/api/trial-signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'MCP Test Team',
      email: 'mcp@test.example',
      starterPack: 'meddpicc'
    })
  });
  assert.equal(signup.status, 201);
  const cookie = signup.headers.get('set-cookie')!.split(';')[0];
  const signupData = (await signup.json()) as {
    workspace: { id: string; webhookToken: string; webhookSecret: string };
  };

  // 1-click JSON rule import
  const importRes = await fetch(`${baseUrl}/api/workspaces/${signupData.workspace.id}/rules/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      rules: [
        {
          name: 'Champion',
          crmObject: 'deals',
          valueProperty: 'meddpicc_champion',
          reasonProperty: 'meddpicc_champion_reason',
          valueType: 'string',
          prompt: 'Identify the internal champion.'
        },
        {
          name: 'Blocked Core Field',
          crmObject: 'deals',
          valueProperty: 'amount',
          reasonProperty: 'amount_reason',
          valueType: 'number',
          prompt: 'Should be skipped'
        }
      ]
    })
  });
  assert.equal(importRes.status, 201);
  const importData = (await importRes.json()) as { added: number; skipped: string[] };
  assert.equal(importData.added, 1);
  assert.equal(importData.skipped.length, 1);

  // MCP Discovery & JSON-RPC tools/list
  const mcpGet = await fetch(`${baseUrl}/api/mcp`);
  assert.equal(mcpGet.status, 200);

  const mcpList = await fetch(
    `${baseUrl}/api/mcp?token=${encodeURIComponent(signupData.workspace.webhookToken)}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${signupData.workspace.webhookSecret}`
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    }
  );
  assert.equal(mcpList.status, 200);
  const mcpListData = (await mcpList.json()) as {
    result: { tools: Array<{ name: string }> };
  };
  assert.ok(mcpListData.result.tools.some((t) => t.name === 'suggest_prompt_improvement'));

  // MCP Agent submits a prompt suggestion
  const mcpSuggest = await fetch(
    `${baseUrl}/api/mcp?token=${encodeURIComponent(signupData.workspace.webhookToken)}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${signupData.workspace.webhookSecret}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'suggest_prompt_improvement',
          arguments: {
            valueProperty: 'meddpicc_champion',
            suggestedPrompt:
              'Identify the internal champion who actively sells internally and cite their title + quote.',
            diagnosis: 'Previous prompt missed champions when they did not say the word champion.'
          }
        }
      })
    }
  );
  assert.equal(mcpSuggest.status, 200);
  const suggestJson = (await mcpSuggest.json()) as {
    result: { content: Array<{ text: string }> };
  };
  const parsedSuggest = JSON.parse(suggestJson.result.content[0].text) as {
    suggestion: { id: string; status: string };
  };
  assert.equal(parsedSuggest.suggestion.status, 'pending');

  // Approve / Apply suggestion via UI API
  const applyRes = await fetch(
    `${baseUrl}/api/workspaces/${signupData.workspace.id}/suggestions/${parsedSuggest.suggestion.id}/apply`,
    {
      method: 'POST',
      headers: { cookie }
    }
  );
  assert.equal(applyRes.status, 200);
  const applyData = (await applyRes.json()) as {
    suggestion: { status: string };
    state: { rules: Array<{ valueProperty: string; prompt: string }> };
  };
  assert.equal(applyData.suggestion.status, 'applied');
  const updatedRule = applyData.state.rules.find((r) => r.valueProperty === 'meddpicc_champion');
  assert.match(updatedRule!.prompt, /cite their title/);

  // Export bundle check
  const exportRes = await fetch(`${baseUrl}/api/workspaces/${signupData.workspace.id}/export`, {
    headers: { cookie }
  });
  assert.equal(exportRes.status, 200);
});

test('Stripe checkout sandbox and HMAC-signed Stripe webhook activate plan & reset usage', async () => {
  const trialRes = await fetch(`${baseUrl}/api/trial-signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Billing Test Team',
      email: 'billing@test.example',
      starterPack: 'meddpicc'
    })
  });
  assert.equal(trialRes.status, 201);
  const cookie = trialRes.headers.get('set-cookie')!.split(';')[0];
  const trialData = (await trialRes.json()) as { workspace: { id: string } };

  const checkoutRes = await fetch(`${baseUrl}/api/billing/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      workspaceId: trialData.workspace.id,
      planId: 'autopilot',
      interval: 'monthly'
    })
  });
  assert.equal(checkoutRes.status, 200);
  const checkoutData = (await checkoutRes.json()) as {
    mode: string;
    state: { workspace: { planId: string } };
  };
  assert.equal(checkoutData.mode, 'sandbox');
  assert.equal(checkoutData.state.workspace.planId, 'autopilot');

  const eventPayload = JSON.stringify({
    type: 'checkout.session.completed',
    data: {
      object: {
        client_reference_id: trialData.workspace.id,
        customer: 'cus_test_123',
        subscription: 'sub_test_123',
        metadata: {
          workspaceId: trialData.workspace.id,
          planId: 'scale'
        }
      }
    }
  });
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto
    .createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET!)
    .update(`${ts}.${eventPayload}`)
    .digest('hex');

  const badSigRes = await fetch(`${baseUrl}/api/billing/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': `t=${ts},v1=bad_signature`
    },
    body: eventPayload
  });
  assert.equal(badSigRes.status, 400);

  const whRes = await fetch(`${baseUrl}/api/billing/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': `t=${ts},v1=${sig}`
    },
    body: eventPayload
  });
  assert.equal(whRes.status, 200);
  const whJson = (await whRes.json()) as { action: string };
  assert.equal(whJson.action, 'activated_scale');

  const wsRes = await fetch(`${baseUrl}/api/workspaces/${trialData.workspace.id}`, {
    headers: { cookie }
  });
  const wsData = (await wsRes.json()) as {
    workspace: { planId: string; stripeCustomerId: string; subscriptionStatus: string };
  };
  assert.equal(wsData.workspace.planId, 'scale');
  assert.equal(wsData.workspace.stripeCustomerId, 'cus_test_123');
  assert.equal(wsData.workspace.subscriptionStatus, 'active');
});

test('Trial signup, custom dual-property rule, Fathom & Google Meet webhook ingestion, dedupe, and quota cap work end-to-end', async () => {
  const signupRes = await fetch(`${baseUrl}/api/trial-signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Costco Ops Test',
      email: 'ops@costco-test.example',
      starterPack: 'meddpicc'
    })
  });
  assert.equal(signupRes.status, 201);
  const cookie = signupRes.headers.get('set-cookie')!.split(';')[0];
  const signupData = (await signupRes.json()) as {
    workspace: { id: string; webhookToken: string; webhookSecret: string; planId: string };
    monthlyCallLimit: number;
    rules: Array<{ valueProperty: string; reasonProperty: string }>;
  };

  assert.equal(signupData.workspace.planId, 'trial');
  assert.equal(signupData.monthlyCallLimit, 15);
  assert.ok(signupData.rules.length >= 4);

  const badRuleRes = await fetch(`${baseUrl}/api/workspaces/${signupData.workspace.id}/rules`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'Invalid Duplicate',
      crmObject: 'deals',
      valueProperty: 'same_prop',
      reasonProperty: 'same_prop',
      valueType: 'string',
      prompt: 'Test'
    })
  });
  assert.equal(badRuleRes.status, 400);

  const goodRuleRes = await fetch(`${baseUrl}/api/workspaces/${signupData.workspace.id}/rules`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'Lead Source',
      crmObject: 'contacts',
      valueProperty: 'self_reported_attribution',
      reasonProperty: 'self_reported_attribution_reason',
      valueType: 'string',
      prompt: 'Extract how the prospect heard about us.'
    })
  });
  assert.equal(goodRuleRes.status, 201);

  const fathomPayload = {
    recording_id: 'fathom_e2e_001',
    meeting_title: 'Fathom Discovery — Test Account',
    duration_minutes: 32,
    hubspot_deal_id: 'deal_e2e_99',
    transcript: [
      {
        timestamp: '03:10',
        speaker_name: 'Alice',
        text: 'We heard about you on a podcast last week and CFO Dana Kim signs off over $20k.'
      },
      {
        timestamp: '11:00',
        speaker_name: 'Alice',
        text: 'We have $40,000 approved and evaluated Chorus earlier this year.'
      }
    ]
  };

  const whRes = await fetch(
    `${baseUrl}/api/webhooks/fathom/${signupData.workspace.webhookToken}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signalfill-secret': signupData.workspace.webhookSecret
      },
      body: JSON.stringify(fathomPayload)
    }
  );
  assert.equal(whRes.status, 200);
  const whData = (await whRes.json()) as {
    call: {
      status: string;
      results: Array<{ valueProperty: string; reasonProperty: string; reason: string; value: unknown }>;
    };
    state: { workspace: { callsUsedThisMonth: number } };
  };
  assert.equal(whData.call.status, 'sandbox_synced');
  assert.equal(whData.call.results.length, 5);
  assert.equal(whData.state.workspace.callsUsedThisMonth, 1);

  const gmeetRes = await fetch(
    `${baseUrl}/api/webhooks/google_meet/${signupData.workspace.webhookToken}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signalfill-secret': signupData.workspace.webhookSecret
      },
      body: JSON.stringify({
        meeting_id: 'gmeet_e2e_002',
        meeting_title: 'Google Meet Sync',
        transcript: 'VP Finance Nora Sterling approves $30,000 budget.'
      })
    }
  );
  assert.equal(gmeetRes.status, 200);

  const dedupeRes = await fetch(
    `${baseUrl}/api/webhooks/fathom/${signupData.workspace.webhookToken}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signalfill-secret': signupData.workspace.webhookSecret
      },
      body: JSON.stringify(fathomPayload)
    }
  );
  assert.equal(dedupeRes.status, 200);
  const dedupeData = (await dedupeRes.json()) as {
    deduplicated: boolean;
    state: { workspace: { callsUsedThisMonth: number } };
  };
  assert.equal(dedupeData.deduplicated, true);
  assert.equal(dedupeData.state.workspace.callsUsedThisMonth, 2);

  for (let i = 3; i <= 15; i++) {
    const res = await fetch(
      `${baseUrl}/api/webhooks/fathom/${signupData.workspace.webhookToken}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-signalfill-secret': signupData.workspace.webhookSecret
        },
        body: JSON.stringify({
          recording_id: `fathom_e2e_${i}`,
          meeting_title: `Call ${i}`,
          transcript: 'Quick check-in call with budget $10k.'
        })
      }
    );
    assert.equal(res.status, 200);
  }

  const blockedRes = await fetch(
    `${baseUrl}/api/webhooks/fathom/${signupData.workspace.webhookToken}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signalfill-secret': signupData.workspace.webhookSecret
      },
      body: JSON.stringify({
        recording_id: 'fathom_e2e_16_over_cap',
        meeting_title: 'Over Cap Call',
        transcript: 'Should be blocked by margin guardrail.'
      })
    }
  );
  assert.equal(blockedRes.status, 429);
});

test('Atomic burst concurrency guard, backfill 72h gate, deterministic dedupe, and dollar spend circuit breaker', async () => {
  const signup = await fetch(`${baseUrl}/api/trial-signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Burst Guard Team',
      email: 'burst@guard.example',
      starterPack: 'meddpicc'
    })
  });
  assert.equal(signup.status, 201);
  const { workspace } = (await signup.json()) as {
    workspace: { id: string; webhookToken: string; webhookSecret: string; aiMode: string };
  };
  assert.equal(workspace.aiMode, 'managed_hydrogen');

  // 1. Historical backfill (>72h old) is blocked with 409 unless allowBackfill=true
  const tenDaysAgo = new Date(Date.now() - 1000 * 60 * 60 * 24 * 10).toISOString();
  const backfillRes = await fetch(
    `${baseUrl}/api/webhooks/gong/${workspace.webhookToken}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signalfill-secret': workspace.webhookSecret
      },
      body: JSON.stringify({
        externalCallId: 'old_call_1',
        call_started_at: tenDaysAgo,
        transcript: 'Old historical Gong call.'
      })
    }
  );
  assert.equal(backfillRes.status, 409);

  // 2. Deterministic fallback dedupe when externalCallId is omitted
  const noIdPayload = {
    meetingTitle: 'No ID Sync',
    transcript: 'CFO Dana Kim approves $25,000 budget.'
  };
  const firstNoId = await fetch(`${baseUrl}/api/webhooks/generic/${workspace.webhookToken}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-signalfill-secret': workspace.webhookSecret
    },
    body: JSON.stringify(noIdPayload)
  });
  assert.equal(firstNoId.status, 200);
  const secondNoId = await fetch(`${baseUrl}/api/webhooks/generic/${workspace.webhookToken}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-signalfill-secret': workspace.webhookSecret
    },
    body: JSON.stringify(noIdPayload)
  });
  const secondData = (await secondNoId.json()) as { deduplicated: boolean };
  assert.equal(secondData.deduplicated, true);

  // 3. Atomic concurrency: leave 2 remaining slots on Trial (13 used out of 15), fire 6 parallel requests
  getDb()
    .prepare('UPDATE workspaces SET calls_used_this_month = 13 WHERE id = ?')
    .run(workspace.id);

  const burstResults = await Promise.all(
    Array.from({ length: 6 }, (_, idx) =>
      fetch(`${baseUrl}/api/webhooks/fathom/${workspace.webhookToken}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-signalfill-secret': workspace.webhookSecret
        },
        body: JSON.stringify({
          recording_id: `burst_${idx}`,
          meeting_title: `Burst ${idx}`,
          transcript: 'Budget is $20,000.'
        })
      })
    )
  );
  const okCount = burstResults.filter((r) => r.status === 200).length;
  const blockedCount = burstResults.filter((r) => r.status === 429).length;
  assert.equal(okCount, 2);
  assert.equal(blockedCount, 4);

  // 4. Dollar spend circuit breaker blocks even if call count is below limit
  getDb()
    .prepare(
      'UPDATE workspaces SET calls_used_this_month = 1, estimated_ai_cost_usd_this_month = 1.60 WHERE id = ?'
    )
    .run(workspace.id);
  const costBlocked = await fetch(`${baseUrl}/api/webhooks/fathom/${workspace.webhookToken}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-signalfill-secret': workspace.webhookSecret
    },
    body: JSON.stringify({
      recording_id: 'over_dollar_cap',
      meeting_title: 'Over Dollar Cap',
      transcript: 'Should block on $1.50 trial dollar cap.'
    })
  });
  assert.equal(costBlocked.status, 429);
});
