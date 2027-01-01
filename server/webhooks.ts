import crypto from 'node:crypto';
import type { CallProvider, CrmObjectType, NormalizedCallWebhook } from './types.js';

const SUPPORTED_PROVIDERS = new Set<CallProvider>([
  'gong',
  'fathom',
  'fireflies',
  'chorus',
  'grain',
  'avoma',
  'google_meet',
  'generic'
]);

export function normalizeProvider(raw: string | undefined): CallProvider {
  const lower = (raw ?? 'generic').toLowerCase().trim() as CallProvider;
  return SUPPORTED_PROVIDERS.has(lower) ? lower : 'generic';
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function flattenTranscriptSegments(segments: unknown): string {
  if (!Array.isArray(segments)) return '';
  return segments
    .map((seg) => {
      if (typeof seg === 'string') return seg;
      if (seg && typeof seg === 'object') {
        const obj = seg as Record<string, unknown>;
        const speaker =
          asString(obj.speaker_name) ||
          asString(obj.speaker) ||
          asString((obj.speaker as Record<string, unknown> | undefined)?.display_name) ||
          'Speaker';
        const ts = asString(obj.timestamp) || asString(obj.start_time) || '';
        const text =
          asString(obj.text) ||
          asString(obj.sentence) ||
          asString(obj.utterance) ||
          (Array.isArray(obj.sentences)
            ? obj.sentences
                .map((s) => (typeof s === 'object' && s ? asString((s as Record<string, unknown>).text) : ''))
                .filter(Boolean)
                .join(' ')
            : '');
        if (!text) return '';
        return ts ? `[${ts}] ${speaker}: ${text}` : `${speaker}: ${text}`;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function extractParticipants(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => {
      if (typeof p === 'string') return p;
      if (p && typeof p === 'object') {
        const obj = p as Record<string, unknown>;
        const name = asString(obj.name) || asString(obj.display_name) || asString(obj.email);
        const title = asString(obj.title) || asString(obj.role);
        return title && name ? `${name} (${title})` : name;
      }
      return '';
    })
    .filter(Boolean);
}

export function normalizeCallWebhook(
  providerInput: string | undefined,
  body: Record<string, unknown>
): NormalizedCallWebhook {
  const provider = normalizeProvider(providerInput);

  // Gong wraps data inside callData / metaData or flat payload
  const callData = (body.callData as Record<string, unknown> | undefined) ?? body;
  const metaData = (callData.metaData as Record<string, unknown> | undefined) ?? callData;

  const rawTranscript =
    asString(body.transcript) ||
    asString(body.transcript_text) ||
    flattenTranscriptSegments(body.transcript) ||
    flattenTranscriptSegments(body.callTranscript) ||
    flattenTranscriptSegments(body.utterances) ||
    flattenTranscriptSegments(body.sentences) ||
    asString(body.summary);

  const meetingTitleRaw =
    asString(body.meetingTitle) ||
    asString(body.meeting_title) ||
    asString(metaData.title) ||
    asString(body.title) ||
    asString(body.topic);

  const deterministicHash = crypto
    .createHash('sha256')
    .update(`${provider}|${meetingTitleRaw}|${rawTranscript.slice(0, 600)}`)
    .digest('hex')
    .slice(0, 14);

  const externalCallId =
    asString(body.externalCallId) ||
    asString(body.call_id) ||
    asString(metaData.id) ||
    asString(body.recording_id) ||
    asString(body.meeting_id) ||
    asString(body.id) ||
    `${provider}_hash_${deterministicHash}`;

  const meetingTitle = meetingTitleRaw || `${provider.toUpperCase()} Call ${externalCallId}`;

  const callStartedAt =
    asString(body.callStartedAt) ||
    asString(body.call_started_at) ||
    asString(body.started_at) ||
    asString(metaData.started) ||
    asString(body.created_at) ||
    null;

  const allowBackfill = Boolean(body.allowBackfill ?? body.allow_backfill ?? false);

  const participants =
    extractParticipants(body.participants).length > 0
      ? extractParticipants(body.participants)
      : extractParticipants(callData.parties).length > 0
        ? extractParticipants(callData.parties)
        : extractParticipants(body.attendees);

  const durationRaw =
    Number(body.durationMinutes ?? body.duration_minutes ?? metaData.duration ?? body.duration ?? 30);
  const durationMinutes =
    Number.isFinite(durationRaw) && durationRaw > 0
      ? durationRaw > 240
        ? Math.round(durationRaw / 60)
        : Math.round(durationRaw)
      : 30;

  const crmObjectRaw = (asString(body.crmObject) || asString(body.crm_object) || 'deals').toLowerCase();
  const crmObject: CrmObjectType =
    crmObjectRaw === 'contacts' || crmObjectRaw === 'companies' ? crmObjectRaw : 'deals';

  const crmRecordId =
    asString(body.crmRecordId) ||
    asString(body.crm_record_id) ||
    asString(body.hubspot_deal_id) ||
    asString(body.deal_id) ||
    null;

  const contactEmail =
    asString(body.contactEmail) || asString(body.contact_email) || asString(body.prospect_email) || null;

  const recordingUrl =
    asString(body.recordingUrl) || asString(body.recording_url) || asString(metaData.url) || null;

  return {
    provider,
    externalCallId,
    meetingTitle,
    participants,
    durationMinutes,
    crmObject,
    crmRecordId,
    contactEmail,
    callStartedAt,
    allowBackfill,
    transcript: rawTranscript,
    recordingUrl
  };
}

export function buildSampleWebhookPayload(provider: CallProvider): Record<string, unknown> {
  const uniqueSuffix = Date.now().toString().slice(-6);
  if (provider === 'google_meet') {
    return {
      meeting_id: `gmeet_${uniqueSuffix}`,
      meeting_title: 'Google Meet Demo — Meridian Cloud RevOps',
      duration_minutes: 29,
      contact_email: 'sam.patel@meridiancloud.io',
      attendees: [
        { name: 'Jordan Lee', title: 'AE' },
        { name: 'Sam Patel', title: 'Head of RevOps' }
      ],
      transcript:
        '[02:10] Sam Patel: We found SignalFill when Claude recommended it while comparing Gong-to-HubSpot tools.\n' +
        '[07:45] Sam Patel: Our VP of Sales Nora Sterling signs off on any RevOps software above $10k.\n' +
        '[13:20] Sam Patel: Budget is $36,000/yr if it replaces our broken Zapier + manual CRM updates.\n' +
        '[25:40] Jordan Lee: Great, sending the HubSpot Private App link today and syncing with Nora Friday at 1pm PT.'
    };
  }
  if (provider === 'fathom') {
    return {
      recording_id: `fathom_live_${uniqueSuffix}`,
      meeting_title: 'Fathom Discovery — Harborline Freight Ops',
      duration_minutes: 34,
      hubspot_deal_id: `deal_harbor_${uniqueSuffix}`,
      contact_email: 'elena.vance@harborline.io',
      attendees: [
        { name: 'Jordan Lee', title: 'Account Executive' },
        { name: 'Elena Vance', title: 'VP Operations' }
      ],
      transcript: [
        {
          timestamp: '02:14',
          speaker_name: 'Elena Vance',
          text: 'We heard about you on a RevOps Co-op podcast episode last week and our current process is broken.'
        },
        {
          timestamp: '06:40',
          speaker_name: 'Elena Vance',
          text: 'Our CRO Marcus Thorne signs off on anything above $30k, and we already have $48,000 approved in our Q2 automation budget.'
        },
        {
          timestamp: '14:05',
          speaker_name: 'Elena Vance',
          text: 'We tried Chorus and a messy Make.com scenario, but neither gave us a separate HubSpot reason field showing why a property got filled.'
        },
        {
          timestamp: '29:50',
          speaker_name: 'Jordan Lee',
          text: 'Awesome — we will ship the sandbox pilot and meet with Marcus Thorne on Monday at 11am PT to finalize.'
        }
      ]
    };
  }

  return {
    callData: {
      metaData: {
        id: `gong_live_${uniqueSuffix}`,
        title: 'Gong Pipeline Review — Crestline Robotics ($64k ARR)',
        duration: 2100,
        url: 'https://app.gong.io/call?id=demo'
      },
      parties: [
        { name: 'Maya Lin', title: 'AE' },
        { name: 'Derek Sato', title: 'Director of Marketing Ops' },
        { name: 'Hannah Cho', title: 'CFO' }
      ]
    },
    crm_object: 'deals',
    hubspot_deal_id: `deal_crest_${uniqueSuffix}`,
    contact_email: 'derek@crestlinerobotics.ai',
    transcript:
      '[01:45] Derek Sato: Found you via ChatGPT when searching for automated HubSpot MEDDPICC enrichment from Gong.\n' +
      '[08:12] Derek Sato: Our CFO Hannah Cho holds final budget sign-off for all sales and marketing ops software.\n' +
      '[12:30] Derek Sato: We have $64,000 budgeted this quarter if we replace our manual call-notes workflow.\n' +
      '[18:55] Derek Sato: We evaluated Clari Copilot last month, but the reps hated it and it did not write audit reasoning into HubSpot.\n' +
      '[31:20] Maya Lin: Great, I will send the HubSpot Private App setup guide today and follow up Thursday at 10am ET with Hannah Cho.'
  };
}
