import type { AiMode, PlanDefinition, PlanId } from './types.js';

export const PLANS: Record<PlanId, PlanDefinition> = {
  trial: {
    id: 'trial',
    name: 'Sandbox',
    priceMonthlyUsd: 0,
    priceMonthlyBillingUsd: 0,
    trialDays: 0,
    includedManagedCalls: 15,
    byokCallsLimit: 50,
    maxRules: 5,
    maxTranscriptChars: 80_000,
    maxMonthlyAiCostUsd: 1.5,
    overagePerCallUsd: 0,
    tagline: 'Test rules on sample calls before connecting HubSpot.',
    features: [
      '15 sample calls included',
      'Up to 5 property pairs',
      'Sample Gong, Fathom, and Meet calls',
      'Preview results before connecting HubSpot'
    ]
  },
  autopilot: {
    id: 'autopilot',
    name: 'Autopilot',
    priceMonthlyUsd: 99,
    priceMonthlyBillingUsd: 149,
    trialDays: 7,
    includedManagedCalls: 200,
    byokCallsLimit: 500,
    maxRules: 20,
    maxTranscriptChars: 140_000,
    maxMonthlyAiCostUsd: 22.0,
    overagePerCallUsd: 0.25,
    tagline: 'For founders and small teams keeping HubSpot current.',
    features: [
      '200 calls a month',
      'Up to 20 property pairs',
      'Live HubSpot sync with quote proof',
      'Hard monthly limit, no surprise overages'
    ]
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    priceMonthlyUsd: 199,
    priceMonthlyBillingUsd: 299,
    trialDays: 7,
    includedManagedCalls: 600,
    byokCallsLimit: 1500,
    maxRules: 30,
    maxTranscriptChars: 160_000,
    maxMonthlyAiCostUsd: 60.0,
    overagePerCallUsd: 0.2,
    tagline: 'For 3 to 10 rep teams running daily discovery calls.',
    features: [
      '600 calls a month',
      'Up to 30 property pairs',
      'One-click rule rewrite suggestions',
      'Hard monthly limit, no surprise overages'
    ]
  },
  scale: {
    id: 'scale',
    name: 'Scale',
    priceMonthlyUsd: 299,
    priceMonthlyBillingUsd: 449,
    trialDays: 7,
    includedManagedCalls: 1500,
    byokCallsLimit: 5000,
    maxRules: 50,
    maxTranscriptChars: 200_000,
    maxMonthlyAiCostUsd: 135.0,
    overagePerCallUsd: 0.15,
    tagline: 'For larger teams, multiple pipelines, and agencies.',
    features: [
      '1,500 calls a month',
      'Up to 50 property pairs',
      'Backfill guard and priority webhook retries',
      'Hard monthly limit, no surprise overages'
    ]
  }
};

// Claude Sonnet pricing baseline ($3 / 1M input tokens, $15 / 1M output tokens)
export const SONNET_INPUT_COST_PER_M = 3.0;
export const SONNET_OUTPUT_COST_PER_M = 15.0;

// Gemini 4 Hydrogen pricing baseline ($1.50 / 1M input tokens, $7.50 / 1M output tokens)
export const HYDROGEN_INPUT_COST_PER_M = 1.5;
export const HYDROGEN_OUTPUT_COST_PER_M = 7.5;

export function estimateSonnetCostUsd(inputTokens: number, outputTokens: number): number {
  const inputCost = (inputTokens / 1_000_000) * SONNET_INPUT_COST_PER_M;
  const outputCost = (outputTokens / 1_000_000) * SONNET_OUTPUT_COST_PER_M;
  return Number((inputCost + outputCost).toFixed(5));
}

export function estimateHydrogenCostUsd(inputTokens: number, outputTokens: number): number {
  const inputCost = (inputTokens / 1_000_000) * HYDROGEN_INPUT_COST_PER_M;
  const outputCost = (outputTokens / 1_000_000) * HYDROGEN_OUTPUT_COST_PER_M;
  return Number((inputCost + outputCost).toFixed(5));
}

export function isByokMode(aiMode: AiMode): boolean {
  return aiMode === 'byok_gemini' || aiMode === 'byok_anthropic' || aiMode === 'byok_openai';
}

export function getCallLimitForWorkspace(planId: PlanId, isByok: boolean): number | null {
  const plan = PLANS[planId] ?? PLANS.trial;
  return isByok ? plan.byokCallsLimit : plan.includedManagedCalls;
}
