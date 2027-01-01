import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { AgentScene, Beat } from './agentPipelineScene';
import { Segmented } from './AuthModal';

/* ---------------------------------- Content --------------------------------- */

type RecorderId = 'gong' | 'fathom' | 'google_meet';

// Prompts and property names follow the MEDDPICC starter pack in server/db.ts.
const RULES = [
  {
    name: 'Economic buyer',
    listensFor: 'Who signs off?',
    valueLabel: 'Economic buyer',
    reasonLabel: 'Economic buyer reason',
    valueProperty: 'meddpicc_economic_buyer',
    reasonProperty: 'meddpicc_economic_buyer_reason'
  },
  {
    name: 'Budget',
    listensFor: 'What can they spend?',
    valueLabel: 'Budget',
    reasonLabel: 'Budget reason',
    valueProperty: 'budget_confirmed_amount',
    reasonProperty: 'budget_confirmed_reason'
  },
  {
    name: 'Competitor',
    listensFor: 'What else is in play?',
    valueLabel: 'Competitor',
    reasonLabel: 'Competitor reason',
    valueProperty: 'primary_competitor',
    reasonProperty: 'primary_competitor_reason'
  }
] as const;

interface SampleLine {
  time: string;
  text: string;
  /** Must be a verbatim substring of `text`: the scene highlights it in place. */
  quote: string;
  value: string;
  reason: string;
}

/** Each call has one line per rule, in the same order as RULES. */
const CALLS: Record<
  RecorderId,
  { recorder: string; company: string; speaker: string; lines: SampleLine[] }
> = {
  gong: {
    recorder: 'Gong',
    company: 'Crestline Robotics',
    speaker: 'Devon',
    lines: [
      {
        time: '04:12',
        text: 'Sarah Chen, our VP Finance, signs off on anything over $50k.',
        quote: 'Sarah Chen, our VP Finance, signs off on anything over $50k.',
        value: 'Sarah Chen (VP Finance)',
        reason: 'Devon named Sarah as the final approver.'
      },
      {
        time: '04:31',
        text: 'We have $72k earmarked if we can consolidate tools this quarter.',
        quote: 'We have $72k earmarked if we can consolidate tools',
        value: '$72,000',
        reason: 'Set aside, as long as it replaces other tools.'
      },
      {
        time: '09:05',
        text: 'The other option is building it in-house, and nobody wants to own that.',
        quote: 'The other option is building it in-house',
        value: 'In-house build',
        reason: 'No vendor named. They would build it themselves.'
      }
    ]
  },
  fathom: {
    recorder: 'Fathom',
    company: 'Harborline Freight',
    speaker: 'Priya',
    lines: [
      {
        time: '02:48',
        text: 'Our CFO, Ben Marcus, approves every new tool we buy.',
        quote: 'Our CFO, Ben Marcus, approves every new tool we buy.',
        value: 'Ben Marcus (CFO)',
        reason: 'Priya said all new tools go through him.'
      },
      {
        time: '03:20',
        text: 'Anything under $25k, he can sign this month.',
        quote: 'Anything under $25k, he can sign this month.',
        value: 'Under $25,000',
        reason: 'Below that amount the CFO can approve it alone.'
      },
      {
        time: '11:36',
        text: 'Today it’s a Zapier setup that only one person understands.',
        quote: 'a Zapier setup that only one person understands',
        value: 'Zapier (in use today)',
        reason: 'It is what they would be replacing.'
      }
    ]
  },
  google_meet: {
    recorder: 'Google Meet',
    company: 'Alder & Finch',
    speaker: 'Tomas',
    lines: [
      {
        time: '06:02',
        text: 'I can recommend it, but Ines Okafor, our COO, has to approve it.',
        quote: 'Ines Okafor, our COO, has to approve it.',
        value: 'Ines Okafor (COO)',
        reason: 'Tomas can recommend, but Ines decides.'
      },
      {
        time: '06:40',
        text: 'We put aside $4k a month for this, starting in March.',
        quote: 'We put aside $4k a month for this, starting in March.',
        value: '$4,000 a month',
        reason: 'Budget exists but is not available until March.'
      },
      {
        time: '13:17',
        text: 'We’re also talking to a consultant who would do it by hand.',
        quote: 'a consultant who would do it by hand',
        value: 'Outside consultant',
        reason: 'They are comparing us with manual work.'
      }
    ]
  }
};

/** What the scout on duty says, in its speech bubble. */
const SCOUT_SAYS: Record<Beat, string> = {
  seek: 'Listening',
  lock: 'That’s mine',
  match: 'Matched',
  write: 'Delivering',
  stored: 'Filed, with proof'
};

const BEATS: Beat[] = ['seek', 'lock', 'match', 'write', 'stored'];
/** Only used without WebGL. With it, the scene's own clock drives the beats. */
const FALLBACK_MS: Record<Beat, number> = {
  seek: 2000,
  lock: 1700,
  match: 900,
  write: 1300,
  stored: 2800
};

/** Lets long snake_case property names wrap at underscores instead of mid-word. */
export function PropertyName({ name }: { name: string }) {
  return (
    <span className="font-mono text-xs leading-4">
      {name.split('_').map((part, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <>
              _<wbr />
            </>
          )}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

function useReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const sync = () => setReduced(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return reduced;
}

/* --------------------------------- Component -------------------------------- */

/**
 * What happens when a rule finishes: `tour` loops over the call until someone
 * interacts, `call` runs all three rules once, `rule` stops after the one picked.
 */
type Run = 'tour' | 'call' | 'rule';

export function AgentPipeline3D() {
  const reduced = useReducedMotion();
  const [recorder, setRecorder] = useState<RecorderId>('gong');
  const [ruleIndex, setRuleIndex] = useState(0);
  const [beat, setBeat] = useState<Beat>('seek');
  const [stored, setStored] = useState<number[]>([]);
  const [paused, setPaused] = useState(false);
  const [stage, setStage] = useState<'loading' | '3d' | 'flat'>('loading');
  const [announce, setAnnounce] = useState(false);

  const hostRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const agentRef = useRef<HTMLDivElement>(null);
  const ruleRefs = useRef<(HTMLDivElement | null)[]>([]);
  const sceneRef = useRef<AgentScene | null>(null);
  /** Mirrors what is playing, for callbacks that outlive a render. */
  const now = useRef({ run: 'tour' as Run, rule: 0, recorder: 'gong' as RecorderId, paused: false });

  const call = CALLS[recorder];
  const rule = RULES[ruleIndex];
  const line = call.lines[ruleIndex];
  const heard = beat !== 'seek';
  const done = beat === 'stored';
  const flat = stage === 'flat';

  const start = useCallback((next: number, clear: boolean) => {
    now.current.rule = next;
    setRuleIndex(next);
    setBeat('seek');
    setStored((s) => (clear ? [] : s.filter((r) => r !== next)));
    sceneRef.current?.play(next);
  }, []);

  const arrive = useCallback((next: Beat) => {
    setBeat(next);
    if (next === 'stored') {
      const { rule: finished } = now.current;
      setStored((s) => (s.includes(finished) ? s : [...s, finished]));
    }
  }, []);

  const finish = useCallback(() => {
    const { run, rule: last } = now.current;
    const next = (last + 1) % RULES.length;
    if (run === 'tour' || (run === 'call' && next !== 0)) start(next, next === 0);
  }, [start]);

  const pickRule = useCallback(
    (next: number) => {
      now.current.run = 'rule';
      now.current.paused = false;
      sceneRef.current?.setPaused(false);
      setPaused(false);
      setAnnounce(true);
      start(next, false);
    },
    [start]
  );

  function runCall(next: RecorderId) {
    now.current.run = 'call';
    now.current.paused = false;
    setPaused(false);
    setAnnounce(true);
    sceneRef.current?.setPaused(false);
    if (next !== now.current.recorder) {
      now.current.recorder = next;
      setRecorder(next);
      sceneRef.current?.setCall(CALLS[next].lines.map((l) => ({ ...l, speaker: CALLS[next].speaker })));
    }
    start(0, true);
  }

  function togglePause() {
    now.current.paused = !paused;
    setPaused(!paused);
    sceneRef.current?.setPaused(!paused);
  }

  // Three.js is a separate chunk, so the hero and signup form never wait for it.
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const fonts = Promise.all([
        document.fonts.load('500 48px Geist'),
        document.fonts.load('600 48px Geist')
      ]).catch(() => undefined);
      const [{ createAgentScene }] = await Promise.all([
        import('./agentPipelineScene'),
        // Slip text is drawn once, so give the webfont a moment, but not forever.
        Promise.race([fonts, new Promise((resolve) => setTimeout(resolve, 1200))])
      ]);
      const host = hostRef.current;
      if (cancelled || !host || !sourceRef.current || !agentRef.current) return;

      const scene = createAgentScene({
        host,
        labels: {
          source: sourceRef.current,
          board: boardRef.current ?? undefined,
          agent: agentRef.current,
          rules: ruleRefs.current.filter((el) => el !== null)
        },
        rules: RULES.map((r) => ({ valueLabel: r.valueLabel, reasonLabel: r.reasonLabel })),
        still: reduced,
        onBeat: arrive,
        onFinish: finish,
        onPickRule: pickRule,
        onContextLost: () => {
          sceneRef.current?.dispose();
          sceneRef.current = null;
          setStage('flat');
        }
      });
      const current = CALLS[now.current.recorder];
      scene.setCall(current.lines.map((l) => ({ ...l, speaker: current.speaker })));
      scene.setPaused(now.current.paused);
      sceneRef.current = scene;
      setStage('3d');
      start(now.current.rule, true);
    }

    boot().catch((error: unknown) => {
      if (cancelled) return;
      console.warn('3D stage unavailable, showing the flat version.', error);
      setStage('flat');
    });
    return () => {
      cancelled = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [reduced, arrive, finish, pickRule, start]);

  useEffect(() => {
    if (!flat || paused) return;
    if (reduced) {
      if (beat !== 'stored') arrive('stored');
      return;
    }
    const timer = window.setTimeout(() => {
      if (beat === 'stored') finish();
      else arrive(BEATS[BEATS.indexOf(beat) + 1]);
    }, FALLBACK_MS[beat]);
    return () => window.clearTimeout(timer);
  }, [flat, paused, reduced, beat, ruleIndex, arrive, finish]);

  const status: Record<Beat, string> = {
    seek: `Listening for “${rule.listensFor}”`,
    lock: `${call.speaker} said it at ${line.time}`,
    match: `Matched your rule: ${rule.name}`,
    write: 'Writing 2 HubSpot properties',
    stored:
      stored.length === RULES.length
        ? 'All 6 HubSpot properties stored'
        : `Stored ${stored.length * 2} of 6 properties`
  };

  return (
    <section aria-label="Live example" className="sf-stage sf-ap">
      <div className="sf-ap-source">
        <Segmented
          label="Call recorder"
          value={recorder}
          onChange={runCall}
          options={[
            { value: 'gong', label: 'Gong' },
            { value: 'fathom', label: 'Fathom' },
            { value: 'google_meet', label: 'Google Meet' }
          ]}
          className="w-full sm:w-76"
        />
      </div>

      <p className="sf-ap-status" data-hot={heard}>
        <span aria-hidden="true" className="sf-ap-dot" />
        <span>{status[beat]}</span>
      </p>

      <button
        type="button"
        onClick={() => runCall(recorder)}
        className="sf-btn sf-btn-primary sf-ap-trigger"
      >
        Trigger call
      </button>

      {!reduced && (
        <button
          type="button"
          onClick={togglePause}
          aria-label={paused ? 'Play animation' : 'Pause animation'}
          className="sf-ap-pause text-slate-300 hover:text-white focus-visible:outline-orange-400"
        >
          {paused ? (
            <Play className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Pause className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      )}

      <div ref={hostRef} className="sf-ap-view bg-[#0b1120] bg-none" data-stage={stage} data-beat={beat}>
        {/* The scene positions these over the 3D objects they name. */}
        <div ref={sourceRef} className="sf-ap-tag sf-ap-tag-source text-slate-200">
          <span>
            <b className="text-white">{call.recorder} call</b> {call.company}
          </span>
        </div>
        <div ref={boardRef} className="sf-ap-tag sf-ap-tag-board text-slate-300">
          <span>
            <b className="text-white">HubSpot deal</b> {call.company}
          </span>
        </div>
        <div role="group" aria-label="Business rules" className="sf-ap-rules">
          {RULES.map((r, i) => (
            <div
              key={r.name}
              ref={(el) => {
                ruleRefs.current[i] = el;
              }}
              className="sf-ap-tag sf-ap-tag-rule"
            >
              <button
                type="button"
                aria-pressed={i === ruleIndex}
                onClick={() => pickRule(i)}
                className="group focus-visible:outline-orange-400 [text-shadow:0_0_6px_#0b1120,0_0_2px_#0b1120]"
              >
                <b
                  className={
                    i === ruleIndex && heard ? 'text-orange-300' : 'text-slate-100 group-hover:text-white'
                  }
                >
                  {r.name}
                </b>
                <span className="text-slate-300">{r.listensFor}</span>
              </button>
            </div>
          ))}
        </div>
        <div ref={agentRef} aria-hidden="true" className="sf-ap-tag sf-ap-tag-agent">
          <span className={`text-ink ${heard ? 'bg-signal-soft' : 'bg-ivory'}`}>{SCOUT_SAYS[beat]}</span>
        </div>

        {flat && (
          <div aria-hidden="true" className="sf-ap-flat">
            <p className="sf-ap-paper">
              <small>
                {call.speaker}, {line.time}
              </small>
              <span className={`sf-mark ${heard ? 'is-on' : ''}`}>{line.quote}</span>
            </p>
            <p key={`${recorder}-${ruleIndex}-v-${done}`} className="sf-ap-paper sf-fill" data-empty={!done}>
              <small className={done ? undefined : 'text-slate-300'}>{rule.valueLabel}</small>
              <b>{done ? line.value : ''}</b>
            </p>
            <p
              key={`${recorder}-${ruleIndex}-r-${done}`}
              className="sf-ap-paper is-proof sf-fill"
              data-empty={!done}
            >
              <small className={done ? undefined : 'text-slate-300'}>{rule.reasonLabel}</small>
              {done ? `“${line.quote}”` : ''}
            </p>
          </div>
        )}
      </div>

      <dl className="sf-ap-readout">
        <div>
          <dt>
            {call.speaker}, {line.time}
          </dt>
          <dd className={heard ? 'text-slate-100' : 'text-slate-500'}>
            {heard ? (
              <>
                &ldquo;<span className="sf-quote is-on">{line.quote}</span>&rdquo;
              </>
            ) : (
              'Listening to transcript…'
            )}
          </dd>
        </div>
        <div>
          <dt>
            <span
              aria-hidden="true"
              className={`inline-block w-1.5 h-1.5 rounded-full mr-2 align-middle transition-colors ${
                done ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
            />
            {rule.valueLabel}
          </dt>
          <dd key={`v${done}`} className={done ? 'sf-wipe font-semibold text-white' : 'text-slate-500'}>
            {done ? line.value : 'Waiting'}
          </dd>
        </div>
        <div>
          <dt>
            <span
              aria-hidden="true"
              className={`inline-block w-1.5 h-1.5 rounded-full mr-2 align-middle transition-colors ${
                done ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
            />
            {rule.reasonLabel}
          </dt>
          <dd key={`r${done}`} className={done ? 'sf-wipe text-slate-300' : 'text-slate-500'}>
            {done ? line.reason : 'Waiting'}
          </dd>
        </div>
      </dl>

      <p role="status" className="sr-only">
        {announce && done ? `${rule.valueLabel} set to ${line.value}. ${status.stored}.` : ''}
      </p>
    </section>
  );
}
