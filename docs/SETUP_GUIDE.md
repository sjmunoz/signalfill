# SignalFill — AI-Native Setup & Security Guide

SignalFill is designed so non-technical RevOps & Marketing Ops teams can wire it up safely in under 3 minutes — or simply **copy-paste one prompt to Claude** and let Claude guide or configure the entire integration.

## Security Model (Built for CRM Write Access)

1. **Least-Privilege HubSpot Private App Scopes**
   Never grant delete or admin scopes. Only enable:
   - `crm.objects.deals.read` & `crm.objects.deals.write`
   - `crm.objects.contacts.read` & `crm.objects.contacts.write`
   - `crm.schemas.deals.write` & `crm.schemas.contacts.write` (optional, for 1-click property pair creation)
2. **Core System Property Protection**
   SignalFill refuses to overwrite core pipeline/revenue/system properties (`dealstage`, `pipeline`, `amount`, `closedate`, `hubspot_owner_id`, `hs_*`, `email`).
3. **Three HubSpot Write Modes**
   - `fill_empty_only` **(Default & Recommended):** Checks HubSpot first and never overwrites a field a human rep already filled.
   - `dry_run`: Extracts values + quotes and logs the exact staged PATCH without modifying HubSpot.
   - `live_write`: Overwrites target value + reason properties on every call.
4. **Encrypted Secrets at Rest**
   HubSpot tokens and BYOK AI keys are encrypted in SQLite with **AES-256-GCM** and redacted from all error logs.
5. **Authenticated Webhooks + Prompt-Injection Guardrails**
   External webhooks require `x-signalfill-secret` (constant-time comparison) or HMAC-SHA256 `x-signalfill-signature`, and call transcripts are isolated inside `<call_transcript_untrusted>` tags.

## Copy-Paste Setup for Claude

Ask Claude (Desktop, Web, or Claude Code):

> "Help me set up SignalFill to sync my Gong/Fathom/Google Meet calls into HubSpot using two properties per insight (value + reason). Walk me through creating a minimal-scope HubSpot Private App token, connecting my call recorder webhook with `x-signalfill-secret`, and generating my custom dual-property extraction rules JSON."
