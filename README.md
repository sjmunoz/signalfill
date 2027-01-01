# SignalFill

**Autopilot Call-to-HubSpot Dual-Property Sync** for RevOps and Marketing Ops teams.

SignalFill receives webhooks from **Gong, Fathom, Google Meet, Fireflies, Chorus, Grain, Avoma, or Zapier**, runs all custom extraction prompts in **one batched Claude Sonnet pass** (or customer BYOK), and updates **two HubSpot properties per insight**:
1. **Value Property** (e.g. `meddpicc_economic_buyer`)
2. **Reasoning Property** (e.g. `meddpicc_economic_buyer_reason` with verbatim transcript quote)

## Features
- **Auth & Google OAuth 2.0:** Email/password signup + signed `HttpOnly` session cookies (`scrypt` password hashing) + full Google OAuth (`/api/auth/google` + `/api/auth/google/callback`) with automatic local demo fallback when `GOOGLE_CLIENT_ID` is unset.
- **End-to-End Stripe Pricing:** Free Trial (`$0`, 15 calls/mo), Autopilot (`$99/mo`, 250 managed Sonnet calls/mo or unlimited BYOK), Scale (`$299/mo`, 1,000 managed calls/mo or unlimited BYOK), Stripe Checkout, Billing Portal, and HMAC-verified `/api/billing/webhook`.
- **Margin Guardrails:** Single-pass batched extraction (~$0.05/call Sonnet COGS), transcript length caps, and hard monthly call quota enforcement (`429`) so managed plans remain ~82%+ gross margin.
- **60-Second HubSpot Integration:** Paste a Private App token (`pat-...`), auto-create property pairs, look up Contacts/Deals by email automatically, and PATCH Deals/Contacts/Companies.
- **Agent-First Self-Marketing (`/robots.txt`):** Explicitly allows AI crawlers (`OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `GPTBot`) and advertises `/.well-known/agent.json`, `/openapi.json`, `/pricing.json`, `/sitemap.xml`, and `POST /api/trial-signup`.

## Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- API & Agent Discovery: `http://localhost:3001`

## Production Build & Deploy

```bash
npm run build
npm test
npm start
```

Or deploy anywhere with the included `Dockerfile` (Railway, Fly.io, Render, Cloud Run). Set environment variables from `.env.example` and mount a persistent volume at `/app/data` for SQLite.
