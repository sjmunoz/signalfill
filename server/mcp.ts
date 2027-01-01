import type { Express, Request, Response } from 'express';
import {
  createPromptSuggestion,
  getDefaultWorkspace,
  getWorkspaceByWebhookToken,
  listCallLogs,
  listPromptSuggestions,
  listRules,
  updateRule
} from './db.js';
import { constantTimeEqual } from './security.js';
import type { Workspace } from './types.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: 'list_properties_and_prompts',
    description:
      'List every CRM property rule, its paired reasoning property, current extraction prompt, and any pending prompt improvement suggestions.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'inspect_property_populations',
    description:
      'Investigate how a specific CRM property has been populated across recent calls (value, reasoning, verbatim quote, confidence, and transcript excerpt) so you can diagnose mistakes or missing extractions.',
    inputSchema: {
      type: 'object',
      properties: {
        valueProperty: {
          type: 'string',
          description: 'Internal HubSpot property name, e.g. meddpicc_economic_buyer'
        },
        onlyLowConfidence: {
          type: 'boolean',
          description: 'If true, filter to populations below 0.85 confidence or null values'
        },
        limit: {
          type: 'number',
          description: 'Max calls to inspect (default 15)'
        }
      },
      required: ['valueProperty']
    }
  },
  {
    name: 'suggest_prompt_improvement',
    description:
      'Submit a prompt adjustment suggestion for a CRM property rule after investigating population issues. Appears in the SignalFill UI for 1-click approval.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleId: { type: 'string', description: 'Target rule ID (from list_properties_and_prompts)' },
        valueProperty: {
          type: 'string',
          description: 'Alternative to ruleId: HubSpot valueProperty name'
        },
        suggestedPrompt: {
          type: 'string',
          description: 'Improved extraction prompt text'
        },
        diagnosis: {
          type: 'string',
          description: 'Why previous populations failed or drifted and what this change fixes'
        },
        authorAgent: {
          type: 'string',
          description: 'Optional agent name (defaults to Claude MCP Agent)'
        }
      },
      required: ['suggestedPrompt', 'diagnosis']
    }
  },
  {
    name: 'update_property_prompt',
    description:
      'Directly update the extraction prompt for a rule (only use when the user asked you to apply changes immediately).',
    inputSchema: {
      type: 'object',
      properties: {
        ruleId: { type: 'string' },
        prompt: { type: 'string' }
      },
      required: ['ruleId', 'prompt']
    }
  },
  {
    name: 'export_debug_bundle',
    description:
      'Dump the full diagnostic JSON bundle (properties, prompts, recent call populations, reasoning, quotes, and suggestions).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  }
];

function authenticateMcpWorkspace(req: Request): { workspace: Workspace } | { error: string; status: number } {
  const tokenParam =
    (typeof req.query.token === 'string' && req.query.token.trim()) ||
    (typeof req.headers['x-signalfill-webhook-token'] === 'string' &&
      req.headers['x-signalfill-webhook-token'].trim()) ||
    '';

  const secretHeader =
    (typeof req.headers['x-signalfill-secret'] === 'string' && req.headers['x-signalfill-secret'].trim()) ||
    (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '');

  if (!tokenParam) {
    // Allow read/demo MCP access on the seeded demo workspace when no token query param is passed
    const demo = getDefaultWorkspace();
    if (demo.id === 'ws_demo_autopilot') {
      return { workspace: demo };
    }
    return { status: 401, error: 'Missing ?token=<webhookToken> query parameter.' };
  }

  const ws = getWorkspaceByWebhookToken(tokenParam);
  if (!ws) {
    return { status: 404, error: 'Unknown workspace webhook token.' };
  }

  if (ws.id !== 'ws_demo_autopilot') {
    if (!secretHeader || !constantTimeEqual(secretHeader, ws.webhookSecret)) {
      return {
        status: 401,
        error: 'Unauthorized MCP request. Pass Authorization: Bearer <webhookSecret> or x-signalfill-secret.'
      };
    }
  }

  return { workspace: ws };
}

function executeMcpTool(
  workspace: Workspace,
  toolName: string,
  args: Record<string, unknown>
): { isError?: boolean; content: Array<{ type: 'text'; text: string }> } {
  const rules = listRules(workspace.id);
  const calls = listCallLogs(workspace.id, 30);
  const suggestions = listPromptSuggestions(workspace.id);

  if (toolName === 'list_properties_and_prompts') {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              workspace: { id: workspace.id, name: workspace.name },
              properties: rules.map((r) => ({
                ruleId: r.id,
                name: r.name,
                crmObject: r.crmObject,
                valueProperty: r.valueProperty,
                reasonProperty: r.reasonProperty,
                valueType: r.valueType,
                enumOptions: r.enumOptions,
                prompt: r.prompt,
                enabled: r.enabled
              })),
              pendingSuggestions: suggestions.filter((s) => s.status === 'pending')
            },
            null,
            2
          )
        }
      ]
    };
  }

  if (toolName === 'inspect_property_populations') {
    const valueProperty = String(args.valueProperty || '').trim();
    const onlyLow = Boolean(args.onlyLowConfidence);
    const limit = Math.min(30, Math.max(1, Number(args.limit || 15)));

    const rule = rules.find((r) => r.valueProperty === valueProperty);
    const populations = calls
      .flatMap((call) =>
        call.results
          .filter((res) => res.valueProperty === valueProperty)
          .map((res) => ({
            callId: call.id,
            provider: call.provider,
            meetingTitle: call.meetingTitle,
            createdAt: call.createdAt,
            status: call.status,
            value: res.value,
            reason: res.reason,
            quote: res.quote,
            confidence: res.confidence,
            transcriptExcerpt: call.transcriptExcerpt
          }))
      )
      .filter((p) => (!onlyLow ? true : p.confidence < 0.85 || p.value === null || p.value === ''))
      .slice(0, limit);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              valueProperty,
              rule: rule ?? null,
              populationCount: populations.length,
              populations
            },
            null,
            2
          )
        }
      ]
    };
  }

  if (toolName === 'suggest_prompt_improvement') {
    const ruleIdArg = String(args.ruleId || '').trim();
    const propArg = String(args.valueProperty || '').trim();
    const suggestedPrompt = String(args.suggestedPrompt || '').trim();
    const diagnosis = String(args.diagnosis || '').trim();
    const authorAgent = args.authorAgent ? String(args.authorAgent) : 'Claude MCP Agent';

    const rule =
      rules.find((r) => r.id === ruleIdArg) ||
      rules.find((r) => r.valueProperty === propArg);

    if (!rule) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Rule not found for ruleId or valueProperty.' }]
      };
    }
    if (!suggestedPrompt || !diagnosis) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Both suggestedPrompt and diagnosis are required.' }]
      };
    }

    const saved = createPromptSuggestion({
      workspaceId: workspace.id,
      ruleId: rule.id,
      valueProperty: rule.valueProperty,
      currentPrompt: rule.prompt,
      suggestedPrompt,
      diagnosis,
      authorAgent
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              message: `Suggestion queued for "${rule.valueProperty}" and visible in SignalFill UI for 1-click approval.`,
              suggestion: saved
            },
            null,
            2
          )
        }
      ]
    };
  }

  if (toolName === 'update_property_prompt') {
    const ruleId = String(args.ruleId || '').trim();
    const prompt = String(args.prompt || '').trim();
    if (!ruleId || !prompt) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'ruleId and prompt are required.' }]
      };
    }
    const updated = updateRule(workspace.id, ruleId, { prompt });
    if (!updated) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Rule not found.' }]
      };
    }
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: true, rule: updated }, null, 2) }]
    };
  }

  if (toolName === 'export_debug_bundle') {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              exportedAt: new Date().toISOString(),
              workspace: {
                id: workspace.id,
                name: workspace.name,
                planId: workspace.planId,
                hubspotWriteMode: workspace.hubspotWriteMode
              },
              rules,
              calls,
              suggestions
            },
            null,
            2
          )
        }
      ]
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown MCP tool: ${toolName}` }]
  };
}

export function registerMcpRoutes(app: Express): void {
  // Discovery metadata for MCP clients
  app.get('/api/mcp', (_req: Request, res: Response) => {
    res.json({
      protocol: 'mcp',
      protocolVersion: '2024-11-05',
      transport: 'streamable-http',
      name: 'signalfill-mcp',
      description:
        'Investigate SignalFill HubSpot property populations, inspect agent reasoning & quotes, export debug bundles, and submit prompt improvement suggestions.',
      tools: MCP_TOOLS
    });
  });

  // JSON-RPC 2.0 MCP endpoint
  app.post('/api/mcp', (req: Request, res: Response) => {
    const authResult = authenticateMcpWorkspace(req);
    if ('error' in authResult) {
      res.status(authResult.status).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32001, message: authResult.error }
      });
      return;
    }

    const rpc = (req.body || {}) as JsonRpcRequest;
    const id = rpc.id ?? null;

    if (rpc.method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'signalfill-mcp', version: '1.0.0' }
        }
      });
      return;
    }

    if (rpc.method === 'notifications/initialized' || rpc.method === 'ping') {
      res.json({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (rpc.method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS }
      });
      return;
    }

    if (rpc.method === 'tools/call') {
      const params = rpc.params ?? {};
      const toolName = String(params.name || '');
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      const result = executeMcpTool(authResult.workspace, toolName, args);
      res.json({
        jsonrpc: '2.0',
        id,
        result
      });
      return;
    }

    res.status(400).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${rpc.method}` }
    });
  });
}
