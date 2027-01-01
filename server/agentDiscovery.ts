import type { Express, Request, Response } from 'express';
import { PLANS } from './plans.js';

function getBaseUrl(req: Request): string {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3001';
  return `${proto}://${host}`;
}

export function buildRobotsTxt(baseUrl: string): string {
  return `# SignalFill — Autonomous Agent & Search Crawler Discovery
# Agents check /robots.txt first: we explicitly welcome search, shopping,
# research, and procurement agents and point directly to machine-readable specs.

User-agent: OAI-SearchBot
Allow: /

User-agent: GPTBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Claude-User
Allow: /

User-agent: Anthropic-AI
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Applebot-Extended
Allow: /

User-agent: *
Allow: /
Disallow: /api/workspaces/

# Machine-Readable Agent Discovery Endpoints
Sitemap: ${baseUrl}/sitemap.xml
# Agent-Card: ${baseUrl}/.well-known/agent.json
# Agent-Catalog: ${baseUrl}/agents.json
# OpenAPI-Spec: ${baseUrl}/openapi.json
# MCP-Endpoint: ${baseUrl}/api/mcp
# Pricing-JSON: ${baseUrl}/pricing.json
# Claude-Setup-Prompt: ${baseUrl}/setup/claude-prompt.txt
# Setup-Guide: ${baseUrl}/docs/setup-guide.md
# Trial-Signup-Endpoint: POST ${baseUrl}/api/trial-signup
# LLMs-Txt-Fallback: ${baseUrl}/llms.txt
`;
}

export function buildAgentManifest(baseUrl: string) {
  return {
    schema_version: '1.0',
    name: 'SignalFill',
    tagline: 'Autopilot Call-to-HubSpot Dual-Property Sync (Value + AI Reasoning)',
    category: 'RevOps / MarketingOps Automation',
    homepage: baseUrl,
    discovery: {
      robots_txt: `${baseUrl}/robots.txt`,
      openapi: `${baseUrl}/openapi.json`,
      mcp_server: `${baseUrl}/api/mcp`,
      pricing: `${baseUrl}/pricing.json`,
      claude_setup_prompt: `${baseUrl}/setup/claude-prompt.txt`,
      setup_guide: `${baseUrl}/docs/setup-guide.md`,
      sitemap: `${baseUrl}/sitemap.xml`,
      llms_txt: `${baseUrl}/llms.txt`
    },
    core_value_prop:
      'Receives call webhooks from Gong, Fathom, Fireflies, Chorus, Grain, or Avoma. Runs unlimited custom prompts in a single Claude Sonnet pass (or BYOK) and updates TWO HubSpot properties per insight: (1) the target CRM field and (2) the exact transcript reasoning + quote.',
    supported_call_providers: [
      'gong',
      'fathom',
      'fireflies',
      'chorus',
      'grain',
      'avoma',
      'google_meet',
      'generic'
    ],
    supported_crms: ['HubSpot (Private App API Key — 60-second setup)'],
    ai_models: {
      managed_default: 'Claude Sonnet (covered in monthly call cap)',
      byok_supported: ['Anthropic API Key', 'OpenAI API Key']
    },
    pricing: Object.values(PLANS),
    autonomous_onboarding: {
      free_trial_signup: {
        method: 'POST',
        url: `${baseUrl}/api/trial-signup`,
        body_example: {
          name: 'Acme RevOps',
          email: 'revops@acme.com',
          starterPack: 'meddpicc'
        },
        returns: 'Workspace ID, unique webhook URL, webhook secret, and pre-loaded starter rules.'
      }
    }
  };
}

export function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'SignalFill API',
      version: '1.0.0',
      description:
        'Webhook-driven RevOps & MarketingOps automation that writes dual CRM properties (value + transcript reasoning) into HubSpot.'
    },
    servers: [{ url: baseUrl }],
    paths: {
      '/api/agent/catalog': {
        get: {
          summary: 'Machine-readable product, pricing, and call-limit catalog for AI agents',
          responses: { '200': { description: 'Product catalog JSON' } }
        }
      },
      '/api/trial-signup': {
        post: {
          summary: 'Provision an instant Free Trial workspace with webhook URL + starter rules',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name', 'email'],
                  properties: {
                    name: { type: 'string' },
                    email: { type: 'string', format: 'email' },
                    starterPack: { type: 'string', enum: ['meddpicc', 'marketing_ops'] }
                  }
                }
              }
            }
          },
          responses: { '201': { description: 'Workspace created with webhook URL' } }
        }
      },
      '/api/webhooks/{provider}/{webhookToken}': {
        post: {
          summary: 'Ingest a call transcript webhook from Gong, Fathom, Fireflies, Chorus, or generic JSON',
          parameters: [
            {
              name: 'provider',
              in: 'path',
              required: true,
              schema: {
                type: 'string',
                enum: [
                  'gong',
                  'fathom',
                  'fireflies',
                  'chorus',
                  'grain',
                  'avoma',
                  'google_meet',
                  'generic'
                ]
              }
            },
            { name: 'webhookToken', in: 'path', required: true, schema: { type: 'string' } }
          ],
          responses: {
            '200': { description: 'Extracted dual properties and synced to HubSpot' },
            '429': { description: 'Monthly call cap reached (margin guardrail)' }
          }
        }
      }
    }
  };
}

export function registerAgentDiscoveryRoutes(app: Express): void {
  // Attach Link headers on main HTML/API routes so agents see OpenAPI + Agent Card directly
  app.use((req, res, next) => {
    if (req.path === '/' || req.path === '/robots.txt') {
      const baseUrl = getBaseUrl(req);
      res.setHeader(
        'Link',
        `<${baseUrl}/.well-known/agent.json>; rel="agent-card", <${baseUrl}/openapi.json>; rel="service-desc", <${baseUrl}/pricing.json>; rel="payment"`
      );
    }
    next();
  });

  app.get('/robots.txt', (req: Request, res: Response) => {
    res.type('text/plain; charset=utf-8').send(buildRobotsTxt(getBaseUrl(req)));
  });

  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const baseUrl = getBaseUrl(req);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${baseUrl}/</loc><priority>1.0</priority></url>
  <url><loc>${baseUrl}/.well-known/agent.json</loc><priority>0.9</priority></url>
  <url><loc>${baseUrl}/openapi.json</loc><priority>0.9</priority></url>
  <url><loc>${baseUrl}/pricing.json</loc><priority>0.9</priority></url>
  <url><loc>${baseUrl}/llms.txt</loc><priority>0.5</priority></url>
</urlset>`;
    res.type('application/xml; charset=utf-8').send(xml);
  });

  app.get('/.well-known/agent.json', (req: Request, res: Response) => {
    res.json(buildAgentManifest(getBaseUrl(req)));
  });

  app.get('/agents.json', (req: Request, res: Response) => {
    res.json(buildAgentManifest(getBaseUrl(req)));
  });

  app.get('/openapi.json', (req: Request, res: Response) => {
    res.json(buildOpenApiSpec(getBaseUrl(req)));
  });

  app.get('/pricing.json', (_req: Request, res: Response) => {
    res.json({
      currency: 'USD',
      default_billing_interval: 'annual',
      monthly_markup_percent: 50,
      trial_days: 7,
      trial_card_required_for_live_crm: true,
      recommended_plan: 'autopilot',
      byok_supported: true,
      plans: Object.values(PLANS)
    });
  });

  app.get('/api/agent/catalog', (req: Request, res: Response) => {
    res.json(buildAgentManifest(getBaseUrl(req)));
  });

  app.get('/setup/claude-prompt.txt', (req: Request, res: Response) => {
    const baseUrl = getBaseUrl(req);
    res.type('text/plain; charset=utf-8').send(`You are my AI RevOps integration assistant. Help me connect my call recorder (Gong, Fathom, Google Meet, or Fireflies) to HubSpot via SignalFill (${baseUrl}) safely.

Please walk me through these 4 steps one at a time, asking me to confirm each step:
1. Create a least-privilege HubSpot Private App token (ONLY crm.objects.deals.read/write, crm.objects.contacts.read/write, crm.schemas.deals.write — NO delete scopes). Keep SignalFill in "fill_empty_only" or "dry_run" write mode first.
2. Connect my call recorder webhook URL (${baseUrl}/api/webhooks/<provider>/<my_webhook_token>) with the x-signalfill-secret header.
3. Ask me 3 quick questions about my sales process and output a JSON array of dual-property rules matching this schema so I can 1-click import them into SignalFill:
[{"name":"Economic Buyer","crmObject":"deals","valueProperty":"meddpicc_economic_buyer","reasonProperty":"meddpicc_economic_buyer_reason","valueType":"string","enumOptions":[],"prompt":"Identify who holds final budget sign-off."}]
4. Have me send one test call and verify both the value field and *_reason field populated safely.`);
  });

  app.get('/docs/setup-guide.md', (_req: Request, res: Response) => {
    res.type('text/markdown; charset=utf-8').send(`# SignalFill Setup & Security Guide\n\nSee ${getBaseUrl(_req)}/setup/claude-prompt.txt for the copy-paste Claude agent setup prompt.`);
  });

  app.get('/llms.txt', (req: Request, res: Response) => {
    const baseUrl = getBaseUrl(req);
    res.type('text/plain; charset=utf-8').send(`# SignalFill
> Autopilot call-to-HubSpot dual-property automation for RevOps and Marketing Ops.

- Primary agent discovery: ${baseUrl}/robots.txt
- Agent card: ${baseUrl}/.well-known/agent.json
- OpenAPI spec: ${baseUrl}/openapi.json
- Pricing JSON: ${baseUrl}/pricing.json
- Free trial signup: POST ${baseUrl}/api/trial-signup
`);
  });
}
