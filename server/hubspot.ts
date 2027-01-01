import { redactSensitiveText } from './security.js';
import type { CrmObjectType, ExtractedFieldResult, HubspotWriteMode } from './types.js';

export interface HubSpotPropertySummary {
  name: string;
  label: string;
  type: string;
  fieldType: string;
}

// Least-privilege safety guardrail: SignalFill will NEVER overwrite core pipeline,
// revenue, ownership, or immutable HubSpot system properties.
export const BLOCKED_HUBSPOT_PROPERTIES = new Set([
  'dealstage',
  'pipeline',
  'amount',
  'closedate',
  'createdate',
  'hubspot_owner_id',
  'hs_object_id',
  'hs_is_closed',
  'hs_is_closed_won',
  'hs_lastmodifieddate',
  'hs_createdate',
  'email',
  'domain',
  'lifecyclestage',
  'hs_lead_status'
]);

const VALID_PROP_REGEX = /^[a-z][a-z0-9_]{1,98}$/;

export function isBlockedHubSpotProperty(propertyName: string): boolean {
  const clean = propertyName.trim().toLowerCase();
  if (!VALID_PROP_REGEX.test(clean)) return true;
  if (BLOCKED_HUBSPOT_PROPERTIES.has(clean)) return true;
  if (clean.startsWith('hs_')) return true;
  return false;
}

export async function testHubSpotToken(token: string): Promise<{
  ok: boolean;
  portalLabel: string;
  propertyCount?: number;
  error?: string;
}> {
  try {
    const res = await fetch('https://api.hubapi.com/crm/v3/properties/deals?archived=false', {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json'
      }
    });

    if (!res.ok) {
      const text = await res.text();
      return {
        ok: false,
        portalLabel: 'Disconnected',
        error: redactSensitiveText(`HubSpot returned HTTP ${res.status}: ${text.slice(0, 180)}`)
      };
    }

    const data = (await res.json()) as { results?: Array<unknown> };
    return {
      ok: true,
      portalLabel: 'HubSpot Private App Connected',
      propertyCount: data.results?.length ?? 0
    };
  } catch (err) {
    return {
      ok: false,
      portalLabel: 'Connection Failed',
      error: redactSensitiveText(err instanceof Error ? err.message : 'Unknown network error')
    };
  }
}

export async function listHubSpotProperties(
  token: string | null,
  crmObject: CrmObjectType
): Promise<HubSpotPropertySummary[]> {
  if (!token) {
    return [
      {
        name: 'meddpicc_economic_buyer',
        label: 'MEDDPICC Economic Buyer',
        type: 'string',
        fieldType: 'text'
      },
      {
        name: 'meddpicc_economic_buyer_reason',
        label: 'MEDDPICC Economic Buyer (Reason)',
        type: 'string',
        fieldType: 'textarea'
      },
      {
        name: 'budget_confirmed_amount',
        label: 'Budget Confirmed Amount',
        type: 'string',
        fieldType: 'text'
      },
      {
        name: 'budget_confirmed_reason',
        label: 'Budget Confirmed (Reason)',
        type: 'string',
        fieldType: 'textarea'
      },
      {
        name: 'primary_competitor',
        label: 'Primary Competitor',
        type: 'string',
        fieldType: 'text'
      },
      {
        name: 'primary_competitor_reason',
        label: 'Primary Competitor (Reason)',
        type: 'string',
        fieldType: 'textarea'
      },
      {
        name: 'next_step_commitment',
        label: 'Next Step Commitment',
        type: 'string',
        fieldType: 'text'
      },
      {
        name: 'next_step_commitment_reason',
        label: 'Next Step Commitment (Reason)',
        type: 'string',
        fieldType: 'textarea'
      }
    ];
  }

  const res = await fetch(`https://api.hubapi.com/crm/v3/properties/${crmObject}?archived=false`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json'
    }
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch HubSpot ${crmObject} properties (${res.status})`);
  }
  const data = (await res.json()) as { results?: HubSpotPropertySummary[] };
  return data.results ?? [];
}

export async function createHubSpotPropertyPair(params: {
  token: string | null;
  crmObject: CrmObjectType;
  label: string;
  valueProperty: string;
  reasonProperty: string;
}): Promise<{ ok: boolean; sandbox: boolean; message: string }> {
  const { token, crmObject, label, valueProperty, reasonProperty } = params;

  if (isBlockedHubSpotProperty(valueProperty) || isBlockedHubSpotProperty(reasonProperty)) {
    return {
      ok: false,
      sandbox: !token,
      message: `Safety block: "${valueProperty}" or "${reasonProperty}" is a protected HubSpot system property or invalid internal name.`
    };
  }

  if (!token) {
    return {
      ok: true,
      sandbox: true,
      message: `Sandbox created HubSpot ${crmObject} properties "${valueProperty}" and "${reasonProperty}".`
    };
  }

  const groupName = crmObject === 'contacts' ? 'contactinformation' : 'dealinformation';
  const defs = [
    {
      name: valueProperty,
      label,
      type: 'string',
      fieldType: 'text',
      groupName,
      description: 'Auto-populated by SignalFill from call transcripts.'
    },
    {
      name: reasonProperty,
      label: `${label} — AI Reason`,
      type: 'string',
      fieldType: 'textarea',
      groupName,
      description: 'Audit reasoning & transcript quote explaining why SignalFill filled this property.'
    }
  ];

  for (const def of defs) {
    const res = await fetch(`https://api.hubapi.com/crm/v3/properties/${crmObject}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify(def)
    });
    if (!res.ok && res.status !== 409) {
      const txt = await res.text();
      return {
        ok: false,
        sandbox: false,
        message: redactSensitiveText(
          `HubSpot property creation failed for "${def.name}": ${txt.slice(0, 180)}`
        )
      };
    }
  }

  return {
    ok: true,
    sandbox: false,
    message: `Created HubSpot ${crmObject} property pair (${valueProperty} + ${reasonProperty}).`
  };
}

export async function resolveHubSpotRecordByEmail(
  token: string,
  email: string,
  preferredObject: CrmObjectType
): Promise<{ crmObject: CrmObjectType; recordId: string } | null> {
  try {
    const searchRes = await fetch('https://api.hubapi.com/crm/v3/objects/contacts/search', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        filterGroups: [
          {
            filters: [{ propertyName: 'email', operator: 'EQ', value: email.trim().toLowerCase() }]
          }
        ],
        limit: 1
      })
    });
    if (!searchRes.ok) return null;
    const searchData = (await searchRes.json()) as { results?: Array<{ id: string }> };
    const contactId = searchData.results?.[0]?.id;
    if (!contactId) return null;

    if (preferredObject === 'contacts') {
      return { crmObject: 'contacts', recordId: contactId };
    }

    if (preferredObject === 'deals') {
      const assocRes = await fetch(
        `https://api.hubapi.com/crm/v4/objects/contacts/${encodeURIComponent(contactId)}/associations/deals`,
        {
          headers: { authorization: `Bearer ${token}`, accept: 'application/json' }
        }
      );
      if (assocRes.ok) {
        const assocData = (await assocRes.json()) as {
          results?: Array<{ toObjectId?: string | number }>;
        };
        const dealId = assocData.results?.[0]?.toObjectId;
        if (dealId) {
          return { crmObject: 'deals', recordId: String(dealId) };
        }
      }
    }

    return { crmObject: 'contacts', recordId: contactId };
  } catch {
    return null;
  }
}

async function fetchExistingProperties(
  token: string,
  crmObject: CrmObjectType,
  recordId: string,
  propertyNames: string[]
): Promise<Record<string, string | null>> {
  try {
    const qs = propertyNames.map((p) => `properties=${encodeURIComponent(p)}`).join('&');
    const res = await fetch(
      `https://api.hubapi.com/crm/v3/objects/${crmObject}/${encodeURIComponent(recordId)}?${qs}`,
      {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' }
      }
    );
    if (!res.ok) return {};
    const data = (await res.json()) as { properties?: Record<string, string | null> };
    return data.properties ?? {};
  } catch {
    return {};
  }
}

export async function syncResultsToHubSpot(params: {
  token: string | null;
  sandboxMode: boolean;
  writeMode: HubspotWriteMode;
  defaultObject: CrmObjectType;
  recordId: string | null;
  contactEmail?: string | null;
  results: ExtractedFieldResult[];
}): Promise<{
  status: 'synced' | 'sandbox_synced' | 'dry_run' | 'failed';
  summary: string;
  errorMessage: string | null;
}> {
  const { token, sandboxMode, writeMode, defaultObject, recordId, contactEmail, results } = params;
  let resolvedObject = defaultObject;
  let targetId = recordId;

  if (!sandboxMode && token && !targetId && contactEmail) {
    const resolved = await resolveHubSpotRecordByEmail(token, contactEmail, defaultObject);
    if (resolved) {
      resolvedObject = resolved.crmObject;
      targetId = resolved.recordId;
    }
  }

  const finalTargetId = targetId || `demo_${resolvedObject.slice(0, -1)}_001`;

  // Group dual-property updates while enforcing protected property allow/deny checks
  const grouped = new Map<CrmObjectType, Record<string, string | number | boolean>>();
  const pairsByObject = new Map<
    CrmObjectType,
    Array<{ valueProperty: string; reasonProperty: string }>
  >();
  let candidatePropsCount = 0;

  for (const item of results) {
    if (isBlockedHubSpotProperty(item.valueProperty) || isBlockedHubSpotProperty(item.reasonProperty)) {
      continue;
    }
    const obj = item.crmObject || defaultObject;
    const bag = grouped.get(obj) ?? {};
    const pairs = pairsByObject.get(obj) ?? [];
    pairs.push({ valueProperty: item.valueProperty, reasonProperty: item.reasonProperty });
    pairsByObject.set(obj, pairs);

    if (item.value !== null && item.value !== undefined && item.value !== '') {
      bag[item.valueProperty] =
        typeof item.value === 'string' ? item.value.slice(0, 500) : item.value;
      candidatePropsCount += 1;
    }
    const reasonWithQuote = item.quote
      ? `${item.reason} Quote: "${item.quote}"`
      : item.reason;
    bag[item.reasonProperty] = reasonWithQuote.slice(0, 2000);
    candidatePropsCount += 1;
    grouped.set(obj, bag);
  }

  if (writeMode === 'dry_run') {
    return {
      status: 'dry_run',
      summary: `Dry-Run (no CRM write): staged ${candidatePropsCount} properties for ${resolvedObject}/${finalTargetId}`,
      errorMessage: null
    };
  }

  if (sandboxMode || !token) {
    return {
      status: 'sandbox_synced',
      summary: `Sandbox PATCH /crm/v3/objects/${resolvedObject}/${finalTargetId} (${candidatePropsCount} properties updated: ${results.length} values + ${results.length} reasons)`,
      errorMessage: null
    };
  }

  try {
    let writtenCount = 0;
    let skippedExistingCount = 0;

    for (const [objType, properties] of grouped.entries()) {
      const patchObject = recordId ? objType : resolvedObject;
      let payloadProps = { ...properties };

      if (writeMode === 'fill_empty_only') {
        const pairs = pairsByObject.get(objType) ?? [];
        const allKeys = Array.from(
          new Set([
            ...Object.keys(payloadProps),
            ...pairs.flatMap((p) => [p.valueProperty, p.reasonProperty])
          ])
        );
        const existing = await fetchExistingProperties(token, patchObject, finalTargetId, allKeys);
        const blockedByPair = new Set<string>();
        for (const p of pairs) {
          const valSet =
            existing[p.valueProperty] !== undefined &&
            existing[p.valueProperty] !== null &&
            String(existing[p.valueProperty]).trim() !== '';
          const reasonSet =
            existing[p.reasonProperty] !== undefined &&
            existing[p.reasonProperty] !== null &&
            String(existing[p.reasonProperty]).trim() !== '';
          // Skip both fields as a unit if the value is already filled by a human
          if (valSet) {
            blockedByPair.add(p.valueProperty);
            blockedByPair.add(p.reasonProperty);
          } else if (reasonSet) {
            blockedByPair.add(p.reasonProperty);
          }
        }

        const filtered: Record<string, string | number | boolean> = {};
        for (const [propKey, propVal] of Object.entries(payloadProps)) {
          if (blockedByPair.has(propKey)) {
            skippedExistingCount += 1;
            continue;
          }
          filtered[propKey] = propVal;
        }
        payloadProps = filtered;
      }

      const keysToWrite = Object.keys(payloadProps);
      if (keysToWrite.length === 0) continue;

      const res = await fetch(
        `https://api.hubapi.com/crm/v3/objects/${patchObject}/${encodeURIComponent(finalTargetId)}`,
        {
          method: 'PATCH',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ properties: payloadProps })
        }
      );

      if (!res.ok) {
        const err = await res.text();
        return {
          status: 'failed',
          summary: `HubSpot PATCH /crm/v3/objects/${patchObject}/${finalTargetId} failed (${res.status})`,
          errorMessage: redactSensitiveText(err.slice(0, 240))
        };
      }
      writtenCount += keysToWrite.length;
    }

    const skipNote =
      skippedExistingCount > 0 ? `, preserved ${skippedExistingCount} human-filled fields` : '';
    return {
      status: 'synced',
      summary: `Live HubSpot PATCH /crm/v3/objects/${resolvedObject}/${finalTargetId} (${writtenCount} properties updated${skipNote})`,
      errorMessage: null
    };
  } catch (err) {
    return {
      status: 'failed',
      summary: `HubSpot network error on ${finalTargetId}`,
      errorMessage: redactSensitiveText(
        err instanceof Error ? err.message : 'Unknown HubSpot error'
      )
    };
  }
}
