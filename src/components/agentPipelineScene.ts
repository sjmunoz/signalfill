/**
 * The Three.js half of AgentPipeline3D. Loaded on demand, knows nothing about React.
 *
 * Story: a call plays as a live waveform and its transcript drifts out line by line. Three
 * scouts (mini Signal Foxes) patrol the air beside it, each tethered to the business rule it
 * listens for and sweeping a light over every line. When one matches, that scout locks on,
 * swoops in, lifts the quote off the transcript, and sends it through its rule's hoop, which
 * splits it into two beams: the value and the proof, each landing in its HubSpot slot.
 *
 * Wide stages read left to right. Squarer ones put the intake and HubSpot above the scouts,
 * phones stack everything.
 */
import * as THREE from 'three';

/** A plain union, so the component can name beats without pulling three into its chunk. */
export type Beat = 'seek' | 'lock' | 'match' | 'write' | 'stored';

export interface SceneLine {
  speaker: string;
  time: string;
  text: string;
  /** Verbatim substring of `text`. */
  quote: string;
  value: string;
}

export interface SceneLabels {
  source: HTMLElement;
  rules: HTMLElement[];
  agent: HTMLElement;
  board?: HTMLElement;
}

export interface SceneRule {
  valueLabel: string;
  reasonLabel: string;
}

export interface SceneOptions {
  host: HTMLElement;
  labels: SceneLabels;
  rules?: SceneRule[];
  /** Render composed stills instead of animating. */
  still: boolean;
  onBeat: (beat: Beat) => void;
  onFinish: () => void;
  onPickRule: (index: number) => void;
  onContextLost: () => void;
}

export interface AgentScene {
  /** Lines are in rule order. */
  setCall: (lines: SceneLine[]) => void;
  /** Runs one rule from listening to stored. Both slots start empty. */
  play: (rule: number) => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

/* ---------------------------------- Constants --------------------------------- */

const INK = '#0f172a';
const IVORY = '#fffdf8';
const SIGNAL = '#f97316';
const SIGNAL_SOFT = '#fb923c';
const PROOF_PAPER = '#ffe2c6';
/** Small talk stays in the dark until a scout's light passes over it. */
const QUIET_PAPER = '#22304a';
const QUIET_INK = '#d5deeb';
const STAGE = '#0b1120';
const AMBER = '#ffb066';
const EMERALD = '#10b981';
/** Lit vinyl reads lighter than its hex, so the badge starts darker to land on EMERALD. */
const EMERALD_VINYL = '#069468';

const RULE_COUNT = 3;
const FOV = 24;
const PITCH = 0.17;
const SLIP_ASPECT = 2.5;
const TAU = Math.PI * 2;

/** In scout units. */
const SCOUT_HEIGHT = 2.2;

/** Seconds spent in each part of one rule's run. */
const T = {
  seek: 2.7,
  aim: 0.95,
  swoop: 0.8,
  peel: 0.3,
  carry: 1,
  drop: 0.5,
  flare: 0.35,
  fly: 1.25,
  stagger: 0.24,
  hold: 3
};
const AT = (() => {
  const lock = T.seek;
  const swoop = lock + T.aim;
  const peel = swoop + T.swoop;
  const carry = peel + T.peel;
  const drop = carry + T.carry;
  const flare = drop + T.drop;
  const fly = flare + T.flare;
  const stored = fly + T.fly + T.stagger;
  return { lock, swoop, peel, carry, drop, flare, fly, stored, home: stored + 1.15, end: stored + T.hold };
})();

/** Things people say on calls that no rule is listening for. */
const SMALL_TALK = [
  'Sorry, I was on mute.',
  'Can everyone see my screen?',
  'How was the offsite?',
  'One sec, the dog wants out.',
  'Let me find that slide.',
  'We’re in Lisbon next week.',
  'Could you send the recording?',
  'Is it raining there too?'
];

/* ----------------------------------- Helpers ---------------------------------- */

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const damp = THREE.MathUtils.damp;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeSine = (t: number) => 0.5 - Math.cos(t * Math.PI) / 2;
const easeIn = (t: number) => t * t;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeOutBack = (t: number) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
/** 0 to 1 over [from, from + span]. */
const ramp = (t: number, from: number, span: number) => clamp01((t - from) / span);

/* ------------------------------- Slip textures -------------------------------- */

const FONT = 'Geist, ui-sans-serif, system-ui, sans-serif';
const TEX_W = 800;
const TEX_H = TEX_W / SLIP_ASPECT;

function makeCanvas(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable');
  return { canvas, ctx };
}

interface Word {
  text: string;
  marked: boolean;
}

/** Wraps at the largest size that fits the slip. Returns lines of words. */
function fitWords(
  ctx: CanvasRenderingContext2D,
  words: Word[],
  weight: number,
  maxSize: number,
  width: number,
  height: number
) {
  for (let size = maxSize; ; size -= 2) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    const space = ctx.measureText(' ').width;
    const widths = words.map((word) => ctx.measureText(word.text).width);
    const widest = Math.max(...widths);
    const wrap = (limit: number) => {
      const lines: Word[][] = [[]];
      let x = 0;
      words.forEach((word, i) => {
        if (x > 0 && x + widths[i] > limit) {
          lines.push([]);
          x = 0;
        }
        lines[lines.length - 1].push(word);
        x += widths[i] + space;
      });
      return lines;
    };
    const leading = size * 1.24;
    let lines = wrap(width);
    if (size > 24 && (lines.length * leading > height || widest > width)) continue;
    // Pull the right edge in while the line count holds, so no line ends up with one word.
    for (let limit = width - 16; limit > widest; limit -= 16) {
      const tighter = wrap(limit);
      if (tighter.length > lines.length) break;
      lines = tighter;
    }
    return { lines, size, leading, space };
  }
}

interface SlipArt {
  map: THREE.CanvasTexture;
  /** Green channel marks where the highlighter goes. */
  mark: THREE.CanvasTexture | null;
}

function drawSlip(spec: {
  paper: string;
  ink?: string;
  header?: string;
  text: string;
  quote?: string;
  weight?: number;
  size: number;
  anisotropy: number;
}): SlipArt {
  const { canvas, ctx } = makeCanvas(TEX_W, TEX_H);
  ctx.fillStyle = spec.paper;
  ctx.fillRect(0, 0, TEX_W, TEX_H);

  const padX = 48;
  let top = 34;
  ctx.textBaseline = 'alphabetic';
  if (spec.header) {
    ctx.font = `500 36px ${FONT}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(spec.header, padX, top + 34);
    top += 58;
  }

  const from = spec.quote ? spec.text.indexOf(spec.quote) : -1;
  const to = from + (spec.quote?.length ?? 0);
  let cursor = 0;
  const words = spec.text.split(' ').map((text) => {
    const marked = from >= 0 && cursor >= from && cursor < to;
    cursor += text.length + 1;
    return { text, marked };
  });

  const box = TEX_H - top - 30;
  const fit = fitWords(ctx, words, spec.weight ?? 500, spec.size, TEX_W - padX * 2, box);
  const startY = top + (box - fit.lines.length * fit.leading) / 2;

  const mark = from >= 0 ? makeCanvas(TEX_W / 2, TEX_H / 2) : null;
  if (mark) {
    mark.ctx.fillStyle = '#000';
    mark.ctx.fillRect(0, 0, TEX_W, TEX_H);
    mark.ctx.scale(0.5, 0.5);
    mark.ctx.fillStyle = '#0f0';
  }

  ctx.fillStyle = spec.ink ?? INK;
  fit.lines.forEach((line, row) => {
    let x = padX;
    const baseline = startY + row * fit.leading + fit.size * 0.96;
    let markFrom = -1;
    let markTo = -1;
    for (const word of line) {
      const w = ctx.measureText(word.text).width;
      ctx.fillText(word.text, x, baseline);
      if (word.marked) {
        if (markFrom < 0) markFrom = x;
        markTo = x + w;
      }
      x += w + fit.space;
    }
    if (mark && markFrom >= 0) {
      mark.ctx.fillRect(markFrom - 8, baseline - fit.size * 0.9, markTo - markFrom + 16, fit.size * 1.16);
    }
  });

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = spec.anisotropy;
  return { map, mark: mark ? new THREE.CanvasTexture(mark.canvas) : null };
}

/* ----------------------------------- Shaders ---------------------------------- */

/** Paper is lit only by the scouts' lights, so words keep their contrast wherever a slip flies. */
const SLIP_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;
const SLIP_FRAG = /* glsl */ `
  uniform sampler2D uMap, uMark;
  uniform float uProgress, uOpacity, uEdge, uQuiet;
  uniform vec3 uSignal, uMarker, uPaper, uInk, uQuietPaper, uQuietInk;
  uniform vec4 uPlane;
  uniform vec4 uSpots[3];
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    if (dot(vec4(vWorld, 1.0), uPlane) < 0.0) discard;
    vec2 size = vec2(${SLIP_ASPECT.toFixed(2)}, 1.0);
    vec2 q = abs(vUv - 0.5) * size - (size * 0.5 - 0.11);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.11;
    float aa = fwidth(d);
    float a = (1.0 - smoothstep(-aa, 0.0, d)) * uOpacity;
    if (a < 0.01) discard;
    vec3 c = texture2D(uMap, vUv).rgb;
    float ink = smoothstep(0.35, 0.65, texture2D(uMark, vUv).g) * step(vUv.x, uProgress);
    c = mix(c, c * uMarker, ink);
    float spot = 0.0;
    for (int i = 0; i < 3; i++) {
      spot += uSpots[i].w * (1.0 - smoothstep(0.35, 1.05, distance(vWorld.xy, uSpots[i].xy) / uSpots[i].z));
    }
    spot = min(spot, 1.0);
    // Unmatched lines are light on dark, and only warm up while a light is on them.
    vec3 quiet = mix(uQuietInk, uQuietPaper, smoothstep(uInk.g, uPaper.g, c.g));
    c = mix(c, quiet * (1.0 + spot * 0.5) + spot * vec3(0.2, 0.085, 0.012), uQuiet);
    float rim = smoothstep(-0.034 - aa, -0.034 + aa, d);
    c = mix(c, uSignal, rim * uEdge);
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }
`;
/** A soft drop shadow for a slip, which turns into a coral glow while its edge is lit. */
const SHADE_FRAG = /* glsl */ `
  uniform float uOpacity, uEdge;
  uniform vec3 uSignal;
  uniform vec4 uPlane;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    if (dot(vec4(vWorld, 1.0), uPlane) < 0.0) discard;
    vec2 size = vec2(${SLIP_ASPECT.toFixed(2)}, 1.0);
    vec2 q = abs((vUv - 0.5) * vec2(1.25, 1.6)) * size - (size * 0.5 - 0.16);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float a = pow(1.0 - smoothstep(0.0, 0.42, d), 1.8) * mix(0.42, 0.6, uEdge) * uOpacity * uOpacity;
    // Hollow under the paper, so a fading slip never turns grey.
    vec2 k = abs((vUv - 0.5) * vec2(1.25, 1.6) * size + vec2(0.015, -0.07)) - (size * 0.5 - 0.11);
    a *= smoothstep(-0.03, 0.0, length(max(k, 0.0)) + min(max(k.x, k.y), 0.0) - 0.11);
    gl_FragColor = vec4(mix(vec3(0.004, 0.006, 0.014), uSignal, uEdge), a);
    #include <colorspace_fragment>
  }
`;

const UV_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** The studio: a midnight wall with a pool of light, a floor line and a little grain against banding. */
const STAGE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }
`;
const STAGE_FRAG = /* glsl */ `
  uniform vec3 uDeep, uWall;
  uniform float uAspect;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - vec2(0.5, 0.56)) * vec2(min(uAspect, 1.6), 1.0);
    float pool = exp(-dot(p, p) * 3.2);
    vec3 c = mix(uDeep, uWall, pool);
    float below = smoothstep(0.17, 0.155, vUv.y);
    c = mix(c, uDeep * 0.72 + uWall * 0.3 * exp(-p.x * p.x * 3.0) * smoothstep(0.0, 0.16, vUv.y), below * 0.75);
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
    gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 180.0;
  }
`;

const DUST_VERT = /* glsl */ `
  attribute float aSeed;
  uniform float uTime, uSize;
  varying float vGlow;
  void main() {
    vec3 p = position;
    p.x += sin(uTime * 0.11 + aSeed * 40.0) * 0.35;
    p.y += sin(uTime * 0.16 + aSeed * 71.0) * 0.3;
    vGlow = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (0.5 + aSeed) + aSeed * 90.0), 2.0);
    vec4 view = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = uSize * (0.5 + aSeed * aSeed * 1.6) / -view.z;
    gl_Position = projectionMatrix * view;
  }
`;
const DUST_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vGlow;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    gl_FragColor = vec4(uColor, pow(max(0.0, 1.0 - d), 2.0) * vGlow * 0.5);
    #include <colorspace_fragment>
  }
`;

/** Light with volume: brightest through the middle of the cone, fading along its length. */
const CONE_VERT = /* glsl */ `
  varying vec3 vNormal, vView;
  varying float vAlong;
  void main() {
    vAlong = 1.0 - uv.y;
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`;
const CONE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPower, uEnd;
  varying vec3 vNormal, vView;
  varying float vAlong;
  void main() {
    float body = pow(abs(dot(normalize(vNormal), normalize(vView))), 1.7);
    float a = body * mix(0.62, uEnd, pow(vAlong, 0.6)) * smoothstep(0.0, 0.05, vAlong) * (1.0 - smoothstep(0.5, 0.95, vAlong));
    gl_FragColor = vec4(uColor, a * uPower);
    #include <colorspace_fragment>
  }
`;

/** A ribbon of light with pulses running along it. */
const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity, uHead, uFlow, uPulses;
  varying vec2 vUv;
  void main() {
    if (vUv.x > uHead) discard;
    float side = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float pulse = pow(0.5 + 0.5 * cos((vUv.x * uPulses - uFlow) * 6.28318), 10.0);
    float core = smoothstep(0.7, 0.95, side);
    float glow = side * side;
    float a = core * (0.5 + pulse * 0.5) + glow * (0.24 + pulse * 0.45);
    vec3 c = mix(uColor, vec3(1.0, 0.86, 0.66), core * (0.12 + pulse * 0.6));
    gl_FragColor = vec4(c, a * uOpacity * smoothstep(0.0, 0.06, vUv.x));
    #include <colorspace_fragment>
  }
`;

/** What a rule hoop holds: sonar rings that never leave it, and a flare when a quote goes through. */
const SONAR_EDGE = 1.35;
const SONAR_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime, uHeat, uFlare;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0 * ${SONAR_EDGE.toFixed(2)};
    float aa = fwidth(r);
    float inside = 1.0 - smoothstep(0.94, 0.96, r);
    float rings = 0.0;
    for (int i = 0; i < 3; i++) {
      float p = fract(uTime + float(i) / 3.0);
      float at = mix(0.14, 0.92, p);
      rings += (1.0 - smoothstep(0.008, 0.014 + aa, abs(r - at))) * sin(p * 3.14159);
    }
    float dotAt = 1.0 - smoothstep(0.05, 0.05 + aa * 1.5, r);
    float a = inside * (rings * mix(0.5, 0.95, uHeat) + dotAt + 0.05 + uHeat * 0.13 * (1.0 - r * 0.6));
    a += inside * uFlare * 0.85 * (1.0 - r * 0.45);
    a += (1.0 - inside) * exp(-max(0.0, r - 1.0) * 11.0) * (0.1 + uHeat * 0.3 + uFlare * 0.6) * (1.0 - smoothstep(1.2, 1.34, r));
    gl_FragColor = vec4(mix(uColor, vec3(1.0, 0.72, 0.36), uFlare * (1.0 - r)), a);
    #include <colorspace_fragment>
  }
`;

/* ------------------------------------ Layout ---------------------------------- */

interface Layout {
  kind: 'wide' | 'grid' | 'tall';
  height: number;
  /** Where the line being read sits. */
  read: THREE.Vector3;
  readWidth: number;
  /** How far a line sinks once it has been read. Zero deals it off to the side instead. */
  sink: number;
  sourceY: number;
  /** The live waveform: its centre, and its size. */
  wave: THREE.Vector3;
  waveSize: THREE.Vector2;
  hoops: THREE.Vector3[];
  hoopR: number;
  hoopYaw: number;
  /** The middle of each scout's patrol, at its feet. */
  posts: THREE.Vector3[];
  roam: THREE.Vector3;
  scale: number;
  grab: THREE.Vector3;
  board: THREE.Vector3;
  boardSize: THREE.Vector2;
  boardYaw: number;
  /** Relative to the board. */
  slots: THREE.Vector3[];
  slotWidth: number;
}

function computeLayout(aspect: number): Layout {
  const v = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
  const kind = aspect < 0.95 ? 'tall' : aspect < 1.95 ? 'grid' : 'wide';
  const row = (spacing: number, y: number, z: number, lift = 0) =>
    [-1, 0, 1].map((n) => v(n * spacing, y + (n ? 0 : lift), z));

  if (kind === 'tall') {
    const width = 6.2;
    const height = width / aspect;
    const top = height / 2;
    const readWidth = 4.35;
    const readH = readWidth / SLIP_ASPECT;
    const slotWidth = 2.4;
    const boardSize = new THREE.Vector2(slotWidth * 2 + 0.52, slotWidth / SLIP_ASPECT + 0.74);
    const board = v(0, -top + 0.16 + boardSize.y / 2, 0);
    const read = v(0, top - 0.72 - readH / 2, 0.1);
    const wave = v(0, read.y - readH / 2 - 0.55, -0.2);
    const waveSize = new THREE.Vector2(5.0, 0.82);
    const hoopR = 0.49;
    const hoopY = board.y + boardSize.y / 2 + 0.9 + hoopR;
    const scale = 0.64;
    // The scouts share whatever is left between the waveform and the hoops.
    const air = (wave.y - waveSize.y / 2 + hoopY + hoopR) / 2;
    return {
      kind,
      height,
      read,
      readWidth,
      sink: 0,
      sourceY: top - 0.56,
      wave,
      waveSize,
      hoops: row(1.98, hoopY, 0),
      hoopR,
      hoopYaw: 0,
      posts: row(1.86, air - 0.62, 0.7, 0.12),
      roam: v(0.24, 0.13, 0.3),
      scale,
      grab: v(0.9, read.y - readH / 2 - 0.62, 1.1),
      board,
      boardSize,
      boardYaw: 0,
      slots: [-1, 1].map((n) => v(n * (slotWidth / 2 + 0.1), -0.2, 0)),
      slotWidth
    };
  }

  if (kind === 'grid') {
    const width = 11;
    const height = width / aspect;
    const top = height / 2;
    const readWidth = 4.6;
    const readH = readWidth / SLIP_ASPECT;
    const slotWidth = 2.25;
    const boardSize = new THREE.Vector2(slotWidth * 2 + 0.56, slotWidth / SLIP_ASPECT + 0.8);
    const read = v(-width / 2 + 0.5 + readWidth / 2, top - 0.85 - readH / 2, 0.1);
    const wave = v(read.x, read.y - readH / 2 - 0.72, -0.2);
    const hoopR = 0.78;
    const hoopY = -top + 0.82 + hoopR;
    return {
      kind,
      height,
      read,
      readWidth,
      sink: 0,
      sourceY: top - 0.62,
      wave,
      waveSize: new THREE.Vector2(readWidth, 1.15),
      hoops: row(3.1, hoopY, 0),
      hoopR,
      hoopYaw: 0,
      posts: row(3.1, hoopY + hoopR + 0.58, 0.6, 0.15),
      roam: v(0.42, 0.18, 0.4),
      scale: 0.9,
      grab: v(read.x + readWidth / 2 - 0.5, read.y - readH / 2 - 0.7, 1.1),
      board: v(width / 2 - 0.55 - boardSize.x / 2, read.y - 0.25, 0),
      boardSize,
      boardYaw: 0,
      slots: [-1, 1].map((n) => v(n * (slotWidth / 2 + 0.1), -0.2, 0)),
      slotWidth
    };
  }

  const width = Math.max(14.6, 6.6 * aspect);
  const height = width / aspect;
  const half = Math.min(width, 17.2) / 2;
  const readWidth = 3.85;
  const readH = readWidth / SLIP_ASPECT;
  const slotWidth = 3.1;
  const boardSize = new THREE.Vector2(slotWidth + 0.5, (slotWidth / SLIP_ASPECT) * 2 + 1.34);
  const laneX = -half + 0.55 + readWidth / 2;
  const boardX = half - 0.8 - boardSize.x / 2;
  const left = laneX + readWidth / 2;
  const right = boardX - boardSize.x / 2;
  const hoopX = right - 1.95;
  const hoopR = 0.66;
  const air = hoopX - hoopR - left;
  const wave = v(laneX, -2.32, -0.2);
  const read = v(laneX, -0.5, 0.2);
  return {
    kind,
    height,
    read,
    readWidth,
    sink: readH + 0.04,
    sourceY: 2.72,
    wave,
    waveSize: new THREE.Vector2(readWidth, 1.35),
    hoops: [2.3, 0.18, -1.94].map((y) => v(hoopX, y, 0)),
    hoopR,
    hoopYaw: -0.5,
    posts: [v(left + air * 0.25, 1.14, 0.5), v(left + air * 0.7, -0.66, 0.7), v(left + air * 0.25, -2.46, 0.5)],
    roam: v(0.44, 0.17, 0.5),
    scale: 0.77,
    grab: v(left - 0.75, read.y + readH / 2 - 0.1, 0.7),
    board: v(boardX, 0, 0),
    boardSize,
    boardYaw: -0.09,
    slots: [1, -1].map((n) =>
      v(0, n > 0 ? boardSize.y / 2 - 0.6 - slotWidth / SLIP_ASPECT / 2 : -boardSize.y / 2 + 0.24 + slotWidth / SLIP_ASPECT / 2)
    ),
    slotWidth
  };
}

/* -------------------------------- Fox geometry -------------------------------- */

const HEAD_R = new THREE.Vector3(0.64, 0.52, 0.54);
const BODY_R = new THREE.Vector3(0.5, 0.58, 0.46);

/** Narrows the body towards the shoulders, so it reads as a pear. */
function taper(p: THREE.Vector3) {
  const k = 1 - 0.2 * THREE.MathUtils.smoothstep(p.y, -0.15, 0.6);
  p.x *= k;
  p.z *= k;
  return p;
}

/** Fluffs the cheeks out to the sides and brings the chin in. */
function cheeky(p: THREE.Vector3) {
  const y = p.y / HEAD_R.y;
  const side = clamp01(Math.abs(p.x) / HEAD_R.x);
  p.x *= 1 + 0.17 * Math.exp(-(((y + 0.3) / 0.3) ** 2)) * side ** 3 - 0.1 * THREE.MathUtils.smoothstep(-y, 0.45, 1);
  return p;
}

/** A point on an ellipsoid, `lift` above it. `u` turns right, `v` tips up, both in radians. */
function onShell(r: THREE.Vector3, u: number, v: number, lift: number, out: THREE.Vector3) {
  const [x, y, z] = [Math.sin(u) * Math.cos(v), Math.sin(v), Math.cos(u) * Math.cos(v)];
  const n = Math.hypot(x / r.x, y / r.y, z / r.z);
  return out.set(
    r.x * x + (lift * x) / r.x / n,
    r.y * y + (lift * y) / r.y / n,
    r.z * z + (lift * z) / r.z / n
  );
}

/**
 * A soft pillow moulded onto an ellipsoid. `edge` is a signed distance in (u, v), so any
 * outline works as long as it is star-shaped around (0, v0).
 */
function pillow(
  r: THREE.Vector3,
  edge: (u: number, v: number) => number,
  v0: number,
  height: number,
  shape: (p: THREE.Vector3) => THREE.Vector3 = (p) => p
) {
  const rings = 14;
  const around = 96;
  const p = new THREE.Vector3();
  const positions: number[] = [];
  const index: number[] = [];
  const push = (u: number, v: number, lift: number) => positions.push(...shape(onShell(r, u, v, lift, p)).toArray());
  push(0, v0, height);
  for (let j = 0; j < around; j++) {
    const a = (j / around) * TAU;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    let reach = 0;
    while (edge(c * reach, v0 + s * reach) < 0 && reach < 1.6) reach += 0.004;
    for (let i = 1; i <= rings; i++) {
      const k = 1 - (1 - i / rings) ** 2;
      push(c * reach * k, v0 + s * reach * k, height * (1 - k ** 7) ** 0.5 - (i === rings ? 0.03 : 0));
    }
  }
  const at = (j: number, i: number) => 1 + (j % around) * rings + i;
  for (let j = 0; j < around; j++) {
    index.push(0, at(j, 0), at(j + 1, 0));
    for (let i = 0; i < rings - 1; i++) {
      index.push(at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j, i), at(j + 1, i + 1), at(j + 1, i));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Cheeks and muzzle: high under each eye, dipping where the nose bridge comes down. */
const cheeks = (u: number, v: number) => {
  const brow = -0.1 - 0.27 * Math.exp(-((u / 0.2) ** 2)) - 0.34 * Math.max(0, Math.abs(u) - 0.62) ** 1.5;
  return Math.max(v - brow, Math.hypot(u / 1.02, (v + 0.42) / 0.5) - 1);
};
const oval = (u: number, v: number) => Math.hypot(u / 0.66, (v + 0.14) / 0.8) - 1;

/** A plump rounded triangle standing on the origin: ears and neckerchief ends. */
function petal(radius: number, height: number, flat: number) {
  const points = Array.from({ length: 28 }, (_, i) => {
    const t = Math.sin(((i / 27) * Math.PI) / 2); // closer together at the tip, where it curves
    return new THREE.Vector2(Math.max(0.0001, radius * Math.min(1, 0.7 + t * 1.8) * (0.5 * (1 - t) + 0.5 * Math.sqrt(1 - t * t))), height * t);
  });
  return new THREE.LatheGeometry(points, 36).scale(1, 1, flat);
}

const TAIL_BONES = 6;
const TAIL_LENGTH = 1.22;

/** A bushy tail along +y, skinned to a chain of bones so it can wag. */
function brush() {
  const points = Array.from({ length: 49 }, (_, i) => {
    const t = i / 48;
    const plump = lerp(0.36, 1, THREE.MathUtils.smoothstep(t, 0, 0.58));
    const tip = t < 0.6 ? 1 : Math.max(0, 1 - ((t - 0.6) / 0.4) ** 2) ** 0.62;
    return new THREE.Vector2(Math.max(0.0001, 0.215 * plump * tip), t * TAIL_LENGTH);
  });
  const geometry = new THREE.LatheGeometry(points, 32);
  const position = geometry.getAttribute('position');
  const index: number[] = [];
  const weight: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const at = clamp((position.getY(i) / TAIL_LENGTH) * TAIL_BONES - 0.5, 0, TAIL_BONES - 1);
    const bone = Math.min(TAIL_BONES - 2, Math.floor(at));
    index.push(bone, bone + 1, 0, 0);
    weight.push(1 - (at - bone), at - bone, 0, 0);
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  return geometry;
}

/** Coral fur with a cream tip and a soft zigzag where they meet. */
function drawBrush(fur: string, tip: string) {
  const { canvas, ctx } = makeCanvas(512, 512);
  ctx.fillStyle = fur;
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = tip;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (let x = 0; x <= 512; x += 4) ctx.lineTo(x, 172 + Math.abs(((x / 512) * 7) % 1 - 0.5) * 84);
  ctx.lineTo(512, 0);
  ctx.fill();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  return map;
}

/* ------------------------------------- Scene ---------------------------------- */

interface Slip {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  u: Record<string, THREE.IUniform>;
}

interface Scout {
  root: THREE.Group;
  /** Squashes and leans; the feet stay put. */
  body: THREE.Group;
  head: THREE.Group;
  feet: THREE.Group;
  /** Where its light comes from. */
  lamp: THREE.Object3D;
  /** Rings of light falling away under its feet. */
  wash: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
  hit: THREE.Mesh;
  eyes: THREE.Group[];
  /** Closed, smiling eyes, swapped in once both properties are stored. */
  grins: THREE.Object3D[];
  ears: THREE.Group[];
  arms: THREE.Group[];
  tail: THREE.Bone[];
  /** Which side the tail rests on: -1 or 1. */
  tailSide: number;
  /** A carried card hangs from these. */
  paws: THREE.Object3D[];
  velocity: THREE.Vector3;
  /** Smoothed pose. */
  yaw: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  lean: number;
  squash: number;
  reach: number;
  lift: number;
  sweep: number;
  wag: number;
  wagPhase: number;
  earBack: number;
  perk: number;
}

interface Hoop {
  group: THREE.Group;
  frame: THREE.MeshStandardMaterial;
  sonar: Record<string, THREE.IUniform>;
  heat: number;
  flare: number;
  hit: THREE.Mesh;
}

/** Throws if a WebGL context cannot be created; the caller shows its fallback. */
export function createAgentScene(options: SceneOptions): AgentScene {
  const { host, labels, still } = options;

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(STAGE);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'sf-ap-canvas';
  host.prepend(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 80);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  /* Every GPU resource registers here, so teardown cannot miss one. */
  const trash = new Set<{ dispose: () => void }>();
  const keep = <D extends { dispose: () => void }>(resource: D): D => {
    trash.add(resource);
    return resource;
  };
  const drop = (resource: { dispose: () => void }) => {
    resource.dispose();
    trash.delete(resource);
  };

  /* Studio: soft boxes baked into an environment, a warm key with shadows, two rims. */
  {
    const studio = new THREE.Scene();
    const box = new THREE.BoxGeometry();
    const panels: [string, number, [number, number, number], [number, number, number]][] = [
      ['#fffaf3', 1.25, [0, 0, 0], [-24, 24, 24]],
      ['#ffffff', 7, [-3, 8, 4], [7, 0.2, 5]],
      ['#ffe9d2', 4, [9, 3, 3], [0.2, 6, 5]],
      ['#dfe8ff', 3.5, [-9, 2, 2], [0.2, 6, 4]]
    ];
    const mats = panels.map(([color, power, at, size]) => {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) });
      const panel = new THREE.Mesh(box, mat);
      panel.position.set(...at);
      panel.scale.set(...size);
      if (size[0] < 0) mat.side = THREE.DoubleSide;
      studio.add(panel);
      return mat;
    });
    const pmrem = new THREE.PMREMGenerator(renderer);
    const baked = keep(pmrem.fromScene(studio, 0.04));
    scene.environment = baked.texture;
    scene.environmentIntensity = 0.58;
    pmrem.dispose();
    box.dispose();
    mats.forEach((m) => m.dispose());
  }
  const key = new THREE.DirectionalLight('#fff6ea', 2.1);
  key.position.set(-3.2, 9, 8.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  Object.assign(key.shadow.camera, { left: -9, right: 9, top: 7, bottom: -7, near: 1, far: 30 });
  // On a dark stage the rims do the work of cutting the scouts out of the background.
  const rim = new THREE.DirectionalLight('#ffa35c', 3.6);
  rim.position.set(6, 5, -5);
  const cool = new THREE.DirectionalLight('#a9c1ff', 2.4);
  cool.position.set(-7, 4, -4.5);
  scene.add(key, key.target, rim, cool);
  trash.add(key);

  const solid = (color: string, more: THREE.MeshStandardMaterialParameters = {}) =>
    keep(new THREE.MeshStandardMaterial({ color, roughness: 0.62, ...more }));
  const vinyl = (color: string, more: THREE.MeshPhysicalMaterialParameters = {}) =>
    keep(
      new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.42,
        clearcoat: 0.35,
        clearcoatRoughness: 0.38,
        ...more
      })
    );
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, cast = true, receive = true) => {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    return m;
  };

  /* Backdrop and dust. ------------------------------------------------------- */
  const light = <M extends THREE.Material>(material: M) => {
    material.transparent = true;
    material.depthWrite = false;
    material.blending = THREE.AdditiveBlending;
    return keep(material);
  };
  const glowing = (color: string) => keep(new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  const backdrop = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(2, 2)),
    keep(
      new THREE.ShaderMaterial({
        vertexShader: STAGE_VERT,
        fragmentShader: STAGE_FRAG,
        uniforms: {
          uDeep: { value: new THREE.Color(STAGE) },
          uWall: { value: new THREE.Color('#152039') },
          uAspect: { value: 1 }
        },
        depthTest: false,
        depthWrite: false
      })
    )
  );
  backdrop.renderOrder = -100;
  backdrop.frustumCulled = false;
  scene.add(backdrop);

  const DUST = 190;
  const dustGeometry = keep(new THREE.BufferGeometry());
  const dustAt = Array.from({ length: DUST }, () => [
    (Math.random() - 0.5) * 24,
    (Math.random() - 0.5) * 14,
    -7 + Math.random() * 7.5
  ]);
  dustGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dustAt.flat(), 3));
  dustGeometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(dustAt.map(() => Math.random()), 1));
  const dustMaterial = light(
    new THREE.ShaderMaterial({
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      uniforms: { uTime: { value: 0 }, uSize: { value: 60 }, uColor: { value: new THREE.Color('#c3d1ee') } }
    })
  );
  const dust = new THREE.Points(dustGeometry, dustMaterial);
  dust.frustumCulled = false;
  dust.renderOrder = -10;
  scene.add(dust);

  /* Light with volume: scan cones and thruster plumes point along +z from their tip. */
  const coneGeometry = keep(new THREE.ConeGeometry(1, 1, 56, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2));
  const coneMaterial = (color: string, power: number, end: number) =>
    light(
      new THREE.ShaderMaterial({
        vertexShader: CONE_VERT,
        fragmentShader: CONE_FRAG,
        uniforms: { uColor: { value: new THREE.Color(color) }, uPower: { value: power }, uEnd: { value: end } }
      })
    );
  const thrustGeometry = keep(new THREE.TorusGeometry(0.36, 0.032, 12, 56).rotateX(Math.PI / 2));
  const hitGeometry = keep(new THREE.BoxGeometry());
  const hitMaterial = keep(new THREE.MeshBasicMaterial());

  const cones = Array.from({ length: RULE_COUNT }, () => {
    const cone = new THREE.Mesh(coneGeometry, coneMaterial('#ffbe7d', 0, 0.16));
    cone.renderOrder = 3;
    cone.frustumCulled = false;
    scene.add(cone);
    return cone;
  });

  /** A ribbon along a curve that always turns its flat side to the camera. */
  const BEAM_STEPS = 56;
  function makeBeam(color: string, width: number, pulses: number) {
    const geometry = keep(new THREE.BufferGeometry());
    const at = new THREE.Float32BufferAttribute(new Float32Array((BEAM_STEPS + 1) * 6), 3);
    at.setUsage(THREE.DynamicDrawUsage);
    const uv: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= BEAM_STEPS; i++) {
      uv.push(i / BEAM_STEPS, 0, i / BEAM_STEPS, 1);
      const n = i * 2;
      if (i < BEAM_STEPS) index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
    }
    geometry.setAttribute('position', at);
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(index);
    const u: Record<string, THREE.IUniform> = {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 0 },
      /** How much of the curve is drawn. */
      uHead: { value: 1 },
      uFlow: { value: 0 },
      uPulses: { value: pulses }
    };
    const ribbon = new THREE.Mesh(
      geometry,
      light(new THREE.ShaderMaterial({ vertexShader: UV_VERT, fragmentShader: BEAM_FRAG, uniforms: u, side: THREE.DoubleSide }))
    );
    ribbon.frustumCulled = false;
    ribbon.renderOrder = 2.6;
    scene.add(ribbon);
    const p = new THREE.Vector3();
    const along = new THREE.Vector3();
    const side = new THREE.Vector3();
    return {
      u,
      trace(curve: THREE.CubicBezierCurve3) {
        for (let i = 0; i <= BEAM_STEPS; i++) {
          const t = i / BEAM_STEPS;
          curve.getPoint(Math.min(1, t + 0.01), along).sub(curve.getPoint(Math.max(0, t - 0.01), side));
          curve.getPoint(t, p);
          side.subVectors(camera.position, p).cross(along).normalize().multiplyScalar(width / 2);
          at.setXYZ(i * 2, p.x - side.x, p.y - side.y, p.z - side.z);
          at.setXYZ(i * 2 + 1, p.x + side.x, p.y + side.y, p.z + side.z);
        }
        at.needsUpdate = true;
      }
    };
  }
  /** Scout to rule, so it is plain what each one is listening for. */
  const tethers = Array.from({ length: RULE_COUNT }, () => makeBeam(SIGNAL_SOFT, 0.24, 2));
  /** Rule to HubSpot: one beam for the value, one for the proof. */
  const beams = [makeBeam('#ffc488', 0.42, 2.5), makeBeam(SIGNAL, 0.42, 2.5)];

  /* The call itself: a live waveform, two bars deep. ------------------------- */
  const BARS = 46;
  const bars = new THREE.InstancedMesh(
    keep(new THREE.CapsuleGeometry(0.5, 1, 6, 12).scale(1, 0.5, 1)),
    keep(new THREE.MeshStandardMaterial({ roughness: 0.5, envMapIntensity: 0.6, toneMapped: false })),
    BARS * 2
  );
  bars.frustumCulled = false;
  scene.add(bars);
  trash.add(bars);
  const BAR_QUIET = new THREE.Color('#8fa3c8');
  const BAR_LOUD = new THREE.Color(SIGNAL);

  /* Slips ------------------------------------------------------------------- */
  const slipGeometry = keep(new THREE.PlaneGeometry(1, 1 / SLIP_ASPECT));
  const shadeGeometry = keep(new THREE.PlaneGeometry(1.25, 1.6 / SLIP_ASPECT));
  const noMark = keep(new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1));
  noMark.needsUpdate = true;
  const signalColor = new THREE.Color(SIGNAL);
  const markerColor = new THREE.Color('#ffc48d');
  /** Where each scout's light lands: x, y, radius, strength. Every slip reads the same three. */
  const spots = Array.from({ length: RULE_COUNT }, () => new THREE.Vector4(0, 0, 1, 0));
  const everywhere = new THREE.Vector4(0, 0, 0, 1);

  function makeSlip(order: number, art: SlipArt | null = null): Slip {
    const u: Record<string, THREE.IUniform> = {
      uMap: { value: art?.map ?? null },
      uMark: { value: noMark },
      uProgress: { value: 0 },
      uOpacity: { value: 1 },
      /** Strength of the coral outline. */
      uEdge: { value: 0 },
      /** 1 for lines nobody has claimed: pale ink on dark paper. */
      uQuiet: { value: 0 },
      uPaper: { value: new THREE.Color(IVORY) },
      uInk: { value: new THREE.Color(INK) },
      uQuietPaper: { value: new THREE.Color(QUIET_PAPER) },
      uQuietInk: { value: new THREE.Color(QUIET_INK) },
      uSpots: { value: spots },
      /** Anything behind this plane has gone through a hoop. */
      uPlane: { value: everywhere },
      uSignal: { value: signalColor },
      uMarker: { value: markerColor }
    };
    const paper = new THREE.Mesh(
      slipGeometry,
      keep(
        new THREE.ShaderMaterial({ vertexShader: SLIP_VERT, fragmentShader: SLIP_FRAG, uniforms: u, transparent: true })
      )
    );
    const shade = new THREE.Mesh(
      shadeGeometry,
      keep(
        new THREE.ShaderMaterial({
          vertexShader: SLIP_VERT,
          fragmentShader: SHADE_FRAG,
          uniforms: u,
          transparent: true,
          depthWrite: false
        })
      )
    );
    shade.position.set(0.006, -0.028, -0.006);
    paper.renderOrder = order;
    shade.renderOrder = order - 0.5;
    paper.add(shade);
    paper.visible = false;
    scene.add(paper);
    return { mesh: paper, u };
  }

  const chatter = SMALL_TALK.map((text) => {
    const art = drawSlip({ paper: IVORY, text, size: 58, anisotropy });
    keep(art.map);
    const slip = makeSlip(1, art);
    slip.u.uQuiet.value = 1;
    return slip;
  });
  /** The transcript lines rules listen for. They stay in the transcript... */
  const lines = Array.from({ length: RULE_COUNT }, () => ({ ...makeSlip(2), seat: -99 }));
  /** ...and this is the quote a scout lifts off one of them. */
  const carried = makeSlip(5);
  const payloads = Array.from({ length: RULE_COUNT }, () => [makeSlip(4), makeSlip(4)]);

  /* Lock-on brackets, sized to a slip one unit wide. -------------------------- */
  const reticle = (() => {
    const [w, h, arm, t] = [0.535, 0.5 / SLIP_ASPECT + 0.035, 0.07, 0.011];
    const corners = [-1, 1].flatMap((x) =>
      [-1, 1].map((y) => {
        const p = (a: number, b: number) => new THREE.Vector2(x * (w - a), y * (h - b));
        const outline = [p(0, 0), p(arm, 0), p(arm, t), p(t, t), p(t, arm), p(0, arm)];
        return new THREE.Shape(outline);
      })
    );
    const brackets = new THREE.Mesh(
      keep(new THREE.ShapeGeometry(corners)),
      keep(
        new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
      )
    );
    brackets.renderOrder = 2.8;
    brackets.visible = false;
    scene.add(brackets);
    return brackets;
  })();

  /* Business rules: a hoop each, pinging quietly until its quote arrives. ------ */
  const hoopGeometry = keep(new THREE.TorusGeometry(1, 0.062, 20, 96));
  const sonarGeometry = keep(new THREE.PlaneGeometry(SONAR_EDGE * 2, SONAR_EDGE * 2));
  const HOOP_QUIET = new THREE.Color('#e9a06a');
  const HOOP_HOT = new THREE.Color(SIGNAL);
  const hoops: Hoop[] = Array.from({ length: RULE_COUNT }, () => {
    const group = new THREE.Group();
    const frame = solid('#e9a06a', { roughness: 0.3, emissive: new THREE.Color(SIGNAL), emissiveIntensity: 0 });
    const sonar: Record<string, THREE.IUniform> = {
      uColor: { value: new THREE.Color(SIGNAL_SOFT) },
      uTime: { value: 0 },
      uHeat: { value: 0 },
      uFlare: { value: 0 }
    };
    const face = new THREE.Mesh(
      sonarGeometry,
      light(new THREE.ShaderMaterial({ vertexShader: UV_VERT, fragmentShader: SONAR_FRAG, uniforms: sonar, side: THREE.DoubleSide }))
    );
    const hit = new THREE.Mesh(hitGeometry, hitMaterial);
    hit.visible = false;
    hit.scale.set(2.3, 2.3, 0.4);
    group.add(mesh(hoopGeometry, frame, false), face, hit);
    scene.add(group);
    return { group, frame, sonar, heat: 0, flare: 0, hit };
  });

  /* HubSpot: one board, two slots, a badge for each and a pip per rule. -------- */
  const roundedRect = <S extends THREE.Path>(path: S, w: number, h: number, r: number): S => {
    const [x, y] = [-w / 2, -h / 2];
    path.moveTo(x + r, y);
    path.lineTo(x + w - r, y);
    path.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
    path.lineTo(x + w, y + h - r);
    path.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
    path.lineTo(x + r, y + h);
    path.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
    path.lineTo(x, y + r);
    path.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
    return path;
  };
  const board = new THREE.Group();
  scene.add(board);
  const slab = mesh(slipGeometry, solid('#202c47', { roughness: 0.6, emissive: new THREE.Color('#1e293b'), emissiveIntensity: 0.35 }));
  board.add(slab);
  const slotGeometry = (() => {
    const shape = roundedRect(new THREE.Shape(), 1, 1 / SLIP_ASPECT, 0.045);
    return keep(new THREE.ShapeGeometry(shape, 12));
  })();
  const lipGeometry = (() => {
    const shape = roundedRect(new THREE.Shape(), 1.012, 1 / SLIP_ASPECT + 0.012, 0.05);
    shape.holes.push(roundedRect(new THREE.Path(), 1, 1 / SLIP_ASPECT, 0.045));
    return keep(new THREE.ShapeGeometry(shape, 12));
  })();
  const slotFloor = keep(new THREE.MeshBasicMaterial({ color: '#0d1526', toneMapped: false }));
  const badgeGeometry = keep(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 48).rotateX(Math.PI / 2));
  const tickShort = keep(new THREE.CapsuleGeometry(0.022, 0.07, 4, 10));
  const tickLong = keep(new THREE.CapsuleGeometry(0.022, 0.15, 4, 10));
  const emerald = vinyl(EMERALD_VINYL, { roughness: 0.5, clearcoat: 0.15 });
  const white = keep(new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }));
  /** Slot names are printed on the board, so anything flying past covers them. */
  const nameGeometry = keep(new THREE.PlaneGeometry(1.5, 1 / 8).translate(0.75, 0, 0));
  const LIP = new THREE.Color('#4b5d7c');
  const ruleNames: SceneRule[] = options.rules?.length
    ? options.rules
    : [
        { valueLabel: 'Economic buyer', reasonLabel: 'Economic buyer reason' },
        { valueLabel: 'Budget', reasonLabel: 'Budget reason' },
        { valueLabel: 'Competitor', reasonLabel: 'Competitor reason' }
      ];
  const slots = [0, 1].map(() => {
    const group = new THREE.Group();
    const plate = mesh(slotGeometry, slotFloor, false);
    const lipMaterial = keep(new THREE.MeshBasicMaterial({ color: LIP, toneMapped: false }));
    const lip = new THREE.Mesh(lipGeometry, lipMaterial);
    lip.position.z = 0.004;
    group.add(plate, lip);
    const badge = new THREE.Group();
    const short = new THREE.Mesh(tickShort, white);
    short.position.set(-0.062, -0.018, 0.05);
    short.rotation.z = 0.78;
    const long = new THREE.Mesh(tickLong, white);
    long.position.set(0.032, 0.008, 0.05);
    long.rotation.z = -0.62;
    badge.add(mesh(badgeGeometry, emerald, false, false), short, long);
    badge.scale.setScalar(0);
    const { canvas: nameCanvas, ctx: nameCtx } = makeCanvas(768, 64);
    const nameMap = keep(new THREE.CanvasTexture(nameCanvas));
    nameMap.colorSpace = THREE.SRGBColorSpace;
    nameMap.anisotropy = anisotropy;
    const name = new THREE.Mesh(
      nameGeometry,
      keep(new THREE.MeshBasicMaterial({ map: nameMap, transparent: true, depthWrite: false, toneMapped: false }))
    );
    board.add(group, badge, name);
    return { group, badge, name, nameCtx, nameMap, lip: lipMaterial, flash: 0, done: 0 };
  });

  function drawSlotLabels(ruleIndex: number) {
    const rule = ruleNames[ruleIndex] ?? ruleNames[0];
    const entries = [rule.valueLabel, rule.reasonLabel];
    entries.forEach((label, side) => {
      const slot = slots[side];
      const ctx = slot.nameCtx;
      ctx.clearRect(0, 0, 768, 64);
      ctx.textBaseline = 'middle';
      const suffix = side === 1 && label.endsWith(' reason') ? ' reason' : '';
      const main = suffix ? label.slice(0, -suffix.length) : label;
      let size = 40;
      const measure = (pxSize: number) => {
        ctx.font = `600 ${pxSize}px ${FONT}`;
        const mainW = ctx.measureText(main).width;
        ctx.font = `400 ${pxSize}px ${FONT}`;
        const sufW = suffix ? ctx.measureText(suffix).width : 0;
        return { mainW, total: mainW + sufW };
      };
      let metrics = measure(size);
      // Keep every label inside even the narrowest stacked mobile slot width.
      while (metrics.total > 470 && size > 28) {
        size -= 2;
        metrics = measure(size);
      }
      ctx.font = `600 ${size}px ${FONT}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(main, 2, 34);
      if (suffix) {
        ctx.font = `400 ${size}px ${FONT}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(suffix, 2 + metrics.mainW, 34);
      }
      slot.nameMap.needsUpdate = true;
    });
  }
  drawSlotLabels(0);

  /* The Scout Squad. ---------------------------------------------------------- */
  const v0 = new THREE.Vector3();
  /** Lit vinyl drifts towards pink, so the fur starts yellower to land on SIGNAL. */
  const FUR = '#ee6e00';
  const FLUFF = '#fff3e2';
  const fur = vinyl(FUR, { roughness: 0.5, clearcoat: 0.22 });
  const cream = vinyl(FLUFF, { roughness: 0.55, clearcoat: 0.15 });
  /** Lifted from the logo's slate, which would vanish into this stage. */
  const slate = vinyl('#3a4d78', { roughness: 0.45 });
  const gloss = vinyl('#131a2b', { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 });
  const blush = vinyl('#ff9f7d', { roughness: 0.7, clearcoat: 0 });
  const brushFur = vinyl('#ffffff', {
    roughness: 0.55,
    clearcoat: 0.15,
    map: keep(drawBrush(FUR, FLUFF))
  });
  const moulded = (geometry: THREE.BufferGeometry, shape: (p: THREE.Vector3) => THREE.Vector3) => {
    const position = geometry.getAttribute('position');
    const p = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      shape(p.fromBufferAttribute(position, i));
      position.setXYZ(i, p.x, p.y, p.z);
    }
    geometry.computeVertexNormals();
    return keep(geometry);
  };
  const ball = (x: number, y: number, z: number) => new THREE.SphereGeometry(1, 40, 30).scale(x, y, z);
  const ARM = 0.4;
  const parts = {
    body: moulded(ball(BODY_R.x, BODY_R.y, BODY_R.z), taper),
    belly: keep(pillow(BODY_R, oval, -0.14, 0.03, taper)),
    head: moulded(new THREE.SphereGeometry(1, 64, 48).scale(HEAD_R.x, HEAD_R.y, HEAD_R.z), cheeky),
    cheeks: keep(pillow(HEAD_R, cheeks, -0.46, 0.035, cheeky)),
    muzzle: keep(ball(0.205, 0.145, 0.2)),
    nose: keep(ball(0.078, 0.056, 0.05)),
    // Two little arcs side by side make the smile.
    smile: keep(new THREE.TorusGeometry(0.042, 0.0115, 10, 24, Math.PI * 0.86).rotateZ(Math.PI * 1.07)),
    ear: keep(petal(0.25, 0.46, 0.5)),
    earInner: keep(petal(0.15, 0.3, 0.3)),
    eye: keep(ball(0.07, 0.088, 0.04)),
    grin: keep(new THREE.TorusGeometry(0.07, 0.018, 12, 28, Math.PI * 0.84).rotateZ(Math.PI * 0.08)),
    glint: keep(ball(0.024, 0.024, 0.012)),
    glintSmall: keep(ball(0.011, 0.011, 0.008)),
    blush: keep(ball(0.088, 0.058, 0.016)),
    arm: keep(new THREE.CapsuleGeometry(0.1, ARM - 0.1, 8, 20).translate(0, -ARM / 2 + 0.04, 0)),
    paw: keep(ball(0.118, 0.11, 0.118)),
    foot: keep(ball(0.15, 0.1, 0.21)),
    tail: keep(brush()),
    scarf: keep(new THREE.TorusGeometry(0.385, 0.085, 18, 64).rotateX(Math.PI / 2).scale(1, 0.9, 0.96)),
    knot: keep(ball(0.08, 0.072, 0.07)),
    scarfEnd: keep(petal(0.1, 0.25, 0.4).rotateX(Math.PI))
  };

  /** Same character, three builds: tall, round and big-eared. */
  const BUILDS = [
    { body: [0.95, 1.05, 0.96], head: 0.98, ear: 1, tail: -1 },
    { body: [1.07, 0.95, 1.06], head: 1.04, ear: 0.9, tail: -1 },
    { body: [0.98, 0.98, 0.98], head: 0.99, ear: 1.14, tail: 1 }
  ];
  const lampGlow = glowing('#ffd9ab');
  function buildScout(build: (typeof BUILDS)[number]): Scout {
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    const body = new THREE.Group();
    root.add(body);

    const torso = new THREE.Group();
    torso.position.y = 0.62 * build.body[1];
    torso.scale.set(build.body[0], build.body[1], build.body[2]);
    torso.add(mesh(parts.body, fur), mesh(parts.belly, cream, false));
    body.add(torso);

    const tail = Array.from({ length: TAIL_BONES }, (_, n) => {
      const bone = new THREE.Bone();
      bone.position.y = n ? TAIL_LENGTH / TAIL_BONES : 0;
      return bone;
    });
    tail.forEach((bone, n) => n && tail[n - 1].add(bone));
    const brushMesh = new THREE.SkinnedMesh(parts.tail, brushFur);
    brushMesh.castShadow = true;
    brushMesh.receiveShadow = true;
    brushMesh.frustumCulled = false; // its bounds are those of the unbent tail
    brushMesh.add(tail[0]);
    brushMesh.updateMatrixWorld(true);
    brushMesh.bind(keep(new THREE.Skeleton(tail)));
    brushMesh.position.set(0, 0.26, -0.34);
    body.add(brushMesh);

    const neck = 0.62 * build.body[1] + 0.34;
    const scarf = new THREE.Group();
    scarf.position.y = neck;
    scarf.add(mesh(parts.scarf, slate));
    const knot = mesh(parts.knot, lampGlow, false, false);
    knot.position.set(0, -0.06, 0.44);
    scarf.add(knot);
    for (const side of [-1, 1]) {
      const end = mesh(parts.scarfEnd, slate);
      end.position.set(side * 0.035, -0.07, 0.445);
      end.rotation.set(-0.2, 0, side * 0.36);
      scarf.add(end);
    }
    body.add(scarf);

    const head = new THREE.Group();
    head.position.y = neck + 0.35;
    head.scale.setScalar(build.head);
    head.rotation.order = 'YXZ';
    head.add(mesh(parts.head, fur), mesh(parts.cheeks, cream, false));
    const ears = [-1, 1].map((side) => {
      const ear = new THREE.Group();
      ear.position.set(side * 0.34, 0.27, 0);
      ear.scale.setScalar(build.ear);
      ear.rotation.order = 'ZYX';
      const inner = mesh(parts.earInner, cream, false);
      inner.position.set(0, 0.06, 0.097);
      inner.rotation.x = -0.17;
      ear.add(mesh(parts.ear, fur), inner);
      head.add(ear);
      return ear;
    });

    const muzzle = new THREE.Group();
    muzzle.position.set(0, -0.15, 0.49);
    const nose = mesh(parts.nose, gloss, false, false);
    nose.position.set(0, 0.075, 0.175);
    nose.rotation.x = -0.35;
    muzzle.add(mesh(parts.muzzle, cream, false), nose);
    for (const side of [-1, 1]) {
      const smile = mesh(parts.smile, gloss, false, false);
      smile.position.set(side * 0.04, -0.008, 0.19);
      smile.rotation.set(0.16, side * 0.24, 0);
      muzzle.add(smile);
    }
    head.add(muzzle);

    const eyes: THREE.Group[] = [];
    const grins: THREE.Object3D[] = [];
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      cheeky(onShell(HEAD_R, side * 0.43, 0.06, 0.008, eye.position));
      eye.rotation.set(-0.06, side * 0.42, 0);
      const glint = new THREE.Mesh(parts.glint, white);
      glint.position.set(0.02, 0.032, 0.036);
      const small = new THREE.Mesh(parts.glintSmall, white);
      small.position.set(-0.022, -0.034, 0.036);
      eye.add(mesh(parts.eye, gloss, false, false), glint, small);
      const grin = mesh(parts.grin, gloss, false, false);
      grin.position.copy(eye.position).add(v0.set(0, -0.03, 0.012));
      grin.rotation.copy(eye.rotation);
      grin.visible = false;
      const cheek = mesh(parts.blush, blush, false);
      cheeky(onShell(HEAD_R, side * 0.72, -0.27, 0.034, cheek.position));
      cheek.rotation.set(0.24, side * 0.8, 0, 'YXZ');
      head.add(eye, grin, cheek);
      eyes.push(eye);
      grins.push(grin);
    }
    body.add(head);

    const paws: THREE.Object3D[] = [];
    const arms = [-1, 1].map((side) => {
      // The left arm is the right one mirrored, so both share every angle below.
      const mirror = new THREE.Group();
      mirror.position.set(side * 0.36 * build.body[0], neck - 0.13, 0.12);
      mirror.scale.x = side;
      const arm = new THREE.Group();
      const paw = mesh(parts.paw, slate);
      paw.position.y = -ARM;
      paws.push(paw);
      arm.add(mesh(parts.arm, fur), paw);
      mirror.add(arm);
      body.add(mirror);
      return arm;
    });

    const feet = new THREE.Group();
    for (const side of [-1, 1]) {
      const foot = mesh(parts.foot, slate);
      foot.position.set(side * 0.24, 0.085, 0.3);
      foot.rotation.y = side * 0.22;
      feet.add(foot);
    }
    root.add(feet);

    // Hover ring, its downwash, and the light it throws.
    const ring = new THREE.Mesh(thrustGeometry, glowing(AMBER));
    ring.position.y = -0.1;
    const plume = new THREE.Mesh(coneGeometry, coneMaterial(SIGNAL_SOFT, 0.8, 0));
    plume.rotation.x = Math.PI / 2;
    plume.position.y = 0.02;
    plume.scale.set(0.5, 0.5, 0.62);
    plume.renderOrder = 3;
    const wash = [0, 1].map(() => {
      const fall = new THREE.Mesh(
        thrustGeometry,
        keep(new THREE.MeshBasicMaterial({ color: SIGNAL_SOFT, transparent: true, depthWrite: false, toneMapped: false }))
      );
      fall.renderOrder = 3;
      root.add(fall);
      return fall;
    });
    const hit = new THREE.Mesh(hitGeometry, hitMaterial);
    hit.visible = false; // the raycaster ignores visibility
    hit.scale.set(1.5, SCOUT_HEIGHT, 1.2);
    hit.position.y = SCOUT_HEIGHT / 2;
    root.add(ring, plume, hit);
    scene.add(root);
    return {
      root,
      body,
      head,
      feet,
      lamp: knot,
      wash,
      hit,
      eyes,
      grins,
      ears,
      arms,
      tail,
      tailSide: build.tail,
      paws,
      velocity: new THREE.Vector3(),
      yaw: 0,
      headYaw: 0,
      headPitch: 0,
      headRoll: 0,
      lean: 0,
      squash: 0,
      reach: 0,
      lift: 0,
      sweep: build.tail,
      wag: 0,
      wagPhase: build.head * 20,
      earBack: 0,
      perk: 0
    };
  }
  const scouts = BUILDS.map(buildScout);

  /* Beads: trails behind scouts and beams, and a small pop on landings. --------- */
  const BEADS = 200;
  const beads = new THREE.InstancedMesh(
    keep(new THREE.SphereGeometry(1, 14, 10)),
    keep(new THREE.MeshBasicMaterial({ toneMapped: false })),
    BEADS
  );
  beads.frustumCulled = false;
  scene.add(beads);
  trash.add(beads);
  const bead = Array.from({ length: BEADS }, () => ({
    at: new THREE.Vector3(),
    v: new THREE.Vector3(),
    size: 0,
    age: 9,
    span: 1
  }));
  let nextBead = 0;
  const beadColors = [new THREE.Color(SIGNAL_SOFT), new THREE.Color('#ffd0a3'), new THREE.Color(EMERALD)];
  function addBead(at: THREE.Vector3, size: number, span: number, tone: number, speed = 0) {
    const b = bead[nextBead];
    b.at.copy(at);
    const a = Math.random() * TAU;
    b.v.set(Math.cos(a) * speed, Math.sin(a) * speed, speed * 0.4).multiplyScalar(0.5 + Math.random() * 0.5);
    b.size = size;
    b.age = 0;
    b.span = span;
    beads.setColorAt(nextBead, beadColors[tone]);
    if (beads.instanceColor) beads.instanceColor.needsUpdate = true;
    nextBead = (nextBead + 1) % BEADS;
  }
  function updateBeads(dt: number) {
    bead.forEach((b, i) => {
      b.age += dt;
      b.at.addScaledVector(b.v, dt);
      b.v.multiplyScalar(Math.exp(-4 * dt));
      const p = clamp01(b.age / b.span);
      const s = p >= 1 ? 0 : b.size * Math.min(1, p * 8) * (1 - p) ** 0.7;
      m1.makeScale(s, s, s).setPosition(b.at);
      beads.setMatrixAt(i, m1);
    });
    beads.instanceMatrix.needsUpdate = true;
  }

  /* State ------------------------------------------------------------------- */
  const view = { w: 1, h: 1 };
  const rig = { hoverX: 0, hoverY: 0, dragX: 0, dragY: 0, yaw: 0, pitch: PITCH };
  let layout = computeLayout(2.4);
  let time = 0;
  let paused = false;
  let active = 0;
  let clock = -1;
  let finished = true;
  let beat: Beat = 'seek';
  let landed = [false, false];
  /** The rule whose card each slot is showing. */
  let seated = [-1, -1];
  let hovered = -1;
  let trail = 0;
  let spark = 0;
  /** Lane position: the seat number currently in the reading spot. */
  let lane = 0;
  let laneFrom = 0;
  let laneTo = 0;
  let callArt: SlipArt[] = [];
  let quoteArt: SlipArt[] = [];
  let lineArt: SlipArt[] = [];

  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const look = new THREE.Vector3();
  const tint = new THREE.Color();
  const tetherFlow = [0, 0.3, 0.6];
  let simStep = 0;
  const m1 = new THREE.Matrix4();
  const e1 = new THREE.Euler();
  const q1 = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  /** Square-on to the resting camera, so type is never skewed. */
  const facing = new THREE.Quaternion().setFromEuler(new THREE.Euler(-PITCH, 0, 0));

  const perch = new THREE.Vector3();
  const hover = new THREE.Vector3();
  const gate = new THREE.Vector3();
  /** The way a hoop faces, which is the side quotes come in from. */
  const through = new THREE.Vector3(0, 0, 1);
  const portal = new THREE.Vector4();
  const swoopPath = new THREE.CubicBezierCurve3();
  const carryPath = new THREE.CubicBezierCurve3();
  const tetherPath = new THREE.CubicBezierCurve3();
  const flights = [new THREE.CubicBezierCurve3(), new THREE.CubicBezierCurve3()];
  /** Smaller on phones, so the card clears the other scouts' faces on its way past. */
  const heldWidth = () => layout.readWidth * { wide: 0.5, grid: 0.42, tall: 0.36 }[layout.kind];

  function setBeat(next: Beat) {
    if (next === beat) return;
    beat = next;
    options.onBeat(next);
  }

  /** Every scout is always on the move: a lazy, tilted figure of eight around its post. */
  function patrolOf(i: number, out: THREE.Vector3) {
    const { posts, roam } = layout;
    const a = time * (0.95 + i * 0.07) + i * 2.2;
    return underCeiling(
      out.set(
        posts[i].x + Math.sin(a) * roam.x,
        posts[i].y + Math.sin(a * 2 + 0.6) * roam.y + Math.sin(time * 3.4 + i) * 0.025,
        posts[i].z + Math.cos(a) * roam.z
      )
    );
  }

  let boardGeometry: THREE.BufferGeometry | null = null;
  function applyLayout() {
    const l = layout;
    (backdrop.material.uniforms.uAspect as THREE.IUniform).value = view.w / view.h;
    dustMaterial.uniforms.uSize.value = (view.h * renderer.getPixelRatio()) / 11;
    hoops.forEach((hoop, i) => {
      hoop.group.position.copy(l.hoops[i]);
      hoop.group.rotation.y = l.hoopYaw;
    });
    if (boardGeometry) drop(boardGeometry);
    boardGeometry = keep(
      new THREE.ExtrudeGeometry(roundedRect(new THREE.Shape(), l.boardSize.x - 0.08, l.boardSize.y - 0.08, 0.2), {
        depth: 0.14,
        bevelEnabled: true,
        bevelSize: 0.04,
        bevelThickness: 0.04,
        bevelSegments: 6,
        curveSegments: 16
      }).translate(0, 0, -0.18)
    );
    slab.geometry = boardGeometry as typeof slab.geometry;
    board.position.copy(l.board);
    board.quaternion.copy(facing).multiply(q1.setFromEuler(e1.set(0, l.boardYaw, 0)));
    slots.forEach((slot, i) => {
      slot.group.position.copy(l.slots[i]).setZ(0.008);
      slot.group.scale.setScalar(l.slotWidth);
      // Sized in screen pixels, to match the labels around it.
      const px = l.height / view.h;
      slot.name.scale.setScalar(px * (l.kind === 'tall' ? 138 : 151));
      slot.name.position
        .copy(l.slots[i])
        .add(v1.set(-l.slotWidth / 2 + 0.02, l.slotWidth / SLIP_ASPECT / 2 + px * 15, 0.012));
      slot.badge.position
        .copy(l.slots[i])
        .add(v1.set(l.slotWidth / 2 - 0.14, l.slotWidth / SLIP_ASPECT / 2 - 0.06, 0.12));
    });
    board.updateMatrixWorld(true);
    scouts.forEach((scout, i) => {
      if (!(i === active && airborne())) patrolOf(i, scout.root.position);
    });
    if (!airborne()) perch.copy(scouts[active].root.position);
    aimFlights();
  }

  /** Off its patrol and working a quote. */
  const airborne = () => !still && !finished && clock >= AT.swoop && clock < AT.home;

  /** Keeps a flying scout's ears inside the frame, which narrows as it nears the camera. */
  function underCeiling(p: THREE.Vector3) {
    const far = layout.height / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const top = (layout.height / 2) * (1 - p.z / far) + p.z * Math.sin(PITCH);
    p.y = Math.min(p.y, top - SCOUT_HEIGHT * layout.scale - 0.3);
    return p;
  }

  /** Every path for the active rule: into the transcript, out to its hoop, and on to HubSpot. */
  function aimFlights() {
    const l = layout;
    const wide = l.kind === 'wide';
    gate.copy(l.hoops[active]);
    through.set(Math.sin(l.hoopYaw), 0, Math.cos(l.hoopYaw));
    portal.set(through.x, 0, through.z, -through.dot(gate) + 0.02);

    // Beside the hoop on wide stages, just above it elsewhere.
    if (wide) hover.set(gate.x - l.hoopR - 1.05, Math.max(gate.y - 0.75, l.posts[2].y), 1);
    else hover.copy(gate).add(v1.set(0, l.hoopR + 0.45, 1));
    if (l.kind === 'tall') hover.x = clamp(hover.x, -1.75, 1.75);
    underCeiling(hover);

    swoopPath.v0.copy(perch);
    swoopPath.v1.copy(perch).add(wide ? v1.set(0.9, 0.9, 1.2) : v1.set(0.2, 0.5, 1.2));
    swoopPath.v2.copy(l.grab).add(wide ? v1.set(1.5, 1, 1) : v1.set(0.9, 0.2, 0.8));
    swoopPath.v3.copy(l.grab);

    carryPath.v0.copy(l.grab);
    carryPath.v1.copy(l.grab).add(wide ? v1.set(0.6, 0.9, 1) : v1.set(0.1, -0.1, 0.8));
    carryPath.v2.copy(hover).add(wide ? v1.set(-1.2, 0.5, 0.8) : v1.set(0, 0.5, 0.6));
    carryPath.v3.copy(hover);

    flights.forEach((curve, i) => {
      slotAt(i, 0.03, curve.v3);
      curve.v0.copy(gate);
      if (wide) {
        // Level out of the hoop, so neither beam runs through a rule's name.
        curve.v1.copy(gate).add(v1.set(1.7, i ? -0.1 : 0.1, 0.5));
        curve.v2.copy(curve.v3).add(v1.set(-2.4, 0, 1));
      } else if (l.kind === 'tall') {
        curve.v1.copy(gate).add(v1.set((i ? 1 : -1) * 0.3, -0.5, 1.5));
        curve.v2.copy(curve.v3).add(v1.set((gate.x - curve.v3.x) * 0.3, 0.9, 1.2));
      } else {
        // Out through the gaps between scouts, then up under the board.
        const gap = (active ? 0.5 : -0.5) * (l.hoops[1].x - l.hoops[0].x);
        curve.v1.copy(gate).setX(gap).add(v1.set(0, 1.4, 1.4));
        curve.v2.copy(curve.v3).add(v1.set((gap - curve.v3.x) * 0.7, -1.3, 1.2));
      }
    });
  }

  function slotAt(side: number, lift: number, out: THREE.Vector3) {
    return board.localToWorld(out.copy(layout.slots[side]).setZ(lift));
  }

  /* Frame update ------------------------------------------------------------- */

  /** Where a slip sits, `s` lines after the one being read: 1 is still inside the waveform. */
  function seatSlip(slip: Slip, s: number, hushed: number) {
    const l = layout;
    const { mesh: m, u } = slip;
    m.visible = s > -1.75 && s < 0.98;
    if (!m.visible) return;
    const drift = Math.sin(time * 1.1 + slip.mesh.id) * 0.03;
    m.quaternion.copy(facing);
    m.position.copy(l.read);
    m.position.y += drift;
    if (s >= 0) {
      // Grows up out of the waveform below, fading in cleanly once past the bars.
      m.position.lerp(l.wave, s);
      m.position.z += Math.sin(s * Math.PI) * 0.8 + 0.08 * s;
      m.scale.setScalar(l.readWidth * lerp(1, 0.34, s));
      m.rotateZ(Math.sin(s * Math.PI) * 0.06);
      u.uOpacity.value = clamp01((0.76 - s) * 3.0);
    } else if (l.sink) {
      const gone = Math.min(1, -s);
      // Already-read slips scroll upward as newer lines rise from below.
      m.position.y -= s * l.sink;
      m.position.z -= gone * 0.4;
      m.scale.setScalar(l.readWidth * (1 - gone * 0.14));
      m.rotateZ(gone * 0.02 * Math.sin(time * 0.7 + slip.mesh.id));
      u.uOpacity.value = clamp01((1.75 + s) / 0.75) * (1 - gone * lerp(0.15, 0.5, hushed));
    } else {
      // No room above on squarer stages, so read lines are dealt off to the left.
      m.position.x += s * (l.readWidth + 1);
      m.position.z -= 0.3;
      m.rotateZ(-s * 0.12);
      u.uOpacity.value = clamp01(1 + s * 1.5);
    }
  }

  let hush = 0;
  function updateLane(dt: number) {
    if (!still && clock >= 0 && clock < AT.lock) {
      // Two lines go by before the match, each with a beat to read it.
      const steps = laneTo - laneFrom;
      const p = ramp(clock, 0, T.seek) * steps;
      const whole = Math.min(steps - 1, Math.floor(p));
      lane = laneFrom + whole + easeInOut(clamp01((p - whole) / 0.62));
    }
    hush = damp(hush, still || (clock >= AT.lock - 0.3 && !finished) ? 1 : 0, 5, dt);
    const taken = lines.map((line) => line.seat);
    chatter.forEach((slip, i) => {
      const n = chatter.length;
      // The closest seat to the reader that belongs to this slip.
      const seat = Math.round((lane + 0.6 - i) / n) * n + i;
      if (taken.includes(seat)) slip.mesh.visible = false;
      else seatSlip(slip, seat - lane, hush);
    });
    lines.forEach((line, i) => {
      const on = i === active && (still || clock >= AT.lock);
      // Drawn over the cones once matched, so no light ever washes out its ink.
      line.mesh.renderOrder = on ? 3.5 : 2;
      seatSlip(line, line.seat - lane, hush);
      if (i === active) {
        line.u.uProgress.value = still || finished ? 1 : easeInOut(ramp(clock, AT.lock + 0.05, T.aim - 0.1));
      }
      line.u.uEdge.value = damp(line.u.uEdge.value, on ? 1 : 0, 10, dt);
      line.u.uQuiet.value = damp(line.u.uQuiet.value, on ? 0 : 1, 9, dt);
    });

    // Lock-on: brackets that snap shut around the line.
    const held = still || finished ? 1 : ramp(clock, AT.lock - 0.05, 0.45);
    const shown = clock >= AT.lock - 0.05 || still ? held * (still ? 1 : 1 - ramp(clock, AT.fly, 0.5)) : 0;
    const target = lines[active].mesh;
    reticle.visible = shown > 0.01 && target.visible;
    reticle.material.opacity = shown;
    reticle.position.copy(target.position).add(v1.set(0, 0, 0.06));
    reticle.quaternion.copy(target.quaternion);
    reticle.scale.setScalar(target.scale.x * lerp(1.3, 1, easeOutBack(held)) * (1 + Math.sin(time * 6) * 0.004));
  }

  /** Waveform, dust: whatever moves for as long as the call does. */
  function updateStage() {
    const l = layout;
    dustMaterial.uniforms.uTime.value = time;
    const speaking = still || finished ? 0.4 : clock < AT.lock ? 0.45 + 0.55 * (1 - hush) : 0.3;
    // The line that matters comes through in coral.
    const hot = still || clock < 0 ? 0.5 : clamp01(ramp(clock, AT.lock - 1.3, 0.5) - ramp(clock, AT.swoop, 0.9));
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < BARS; i++) {
        const f = (i + 0.5) / BARS;
        const t = time * 1.5 + row * 5;
        const words = 0.5 + 0.5 * Math.sin(f * 15 - t * 2.1) * Math.sin(f * 6.3 + t * 0.9);
        const voice = Math.abs(Math.sin(f * 61 + t * 7.3) * 0.55 + Math.sin(f * 37 - t * 5.1) * 0.45);
        const tall = (0.08 + words * (0.3 + voice * 0.7) * (0.4 + speaking * 0.6)) * Math.sin(f * Math.PI) ** 0.55;
        const w = (l.waveSize.x / BARS) * 0.56;
        m1.makeScale(w, Math.max(w, tall * l.waveSize.y * (row ? 0.75 : 1)), w);
        m1.setPosition(l.wave.x + (f - 0.5) * l.waveSize.x, l.wave.y, l.wave.z - row * 0.75);
        const n = row * BARS + i;
        bars.setMatrixAt(n, m1);
        tint.copy(BAR_QUIET).lerp(BAR_LOUD, hot * clamp01(0.35 + tall));
        bars.setColorAt(n, row ? tint.multiplyScalar(0.28) : tint);
      }
    }
    bars.instanceMatrix.needsUpdate = true;
    if (bars.instanceColor) bars.instanceColor.needsUpdate = true;
  }

  /** The active scout's own path while it is off patrol. */
  function flightPoint(out: THREE.Vector3) {
    if (clock < AT.peel) swoopPath.getPoint(easeSine(ramp(clock, AT.swoop, T.swoop)), out);
    else if (clock < AT.carry) out.copy(layout.grab);
    else if (clock < AT.drop) carryPath.getPoint(easeSine(ramp(clock, AT.carry, T.carry)), out);
    else if (clock < AT.stored) out.copy(hover);
    else {
      const p = easeSine(ramp(clock, AT.stored, AT.home - AT.stored));
      patrolOf(active, v3);
      out.copy(hover).lerp(v3, p);
      out.z += Math.sin(p * Math.PI) * 0.5;
    }
    out.y += Math.sin(time * 5) * 0.05 * ramp(clock, AT.swoop, 0.3) * (1 - ramp(clock, AT.home - 0.4, 0.4));
    return underCeiling(out);
  }

  /** Where each light points. Patrolling scouts sweep the transcript; a match pins it in place. */
  const aims = Array.from({ length: RULE_COUNT }, () => ({ at: new THREE.Vector3(), power: 0, radius: 1 }));
  function aimLights(dt: number) {
    const l = layout;
    const readH = l.readWidth / SLIP_ASPECT;
    const waiting = !still && clock < AT.lock;
    aims.forEach((aim, i) => {
      const on = i === active;
      const locked = on && !waiting && !finished && clock < AT.carry;
      v1.copy(l.read);
      if (!locked && !(still && on)) {
        v1.x += Math.sin(time * 1.5 + i * 2.1) * l.readWidth * 0.36;
        v1.y += Math.sin(time * 2.3 + i * 1.7) * readH * 0.2;
        // On wide stages one scout double-checks the lines already read.
        if (l.sink && i === RULE_COUNT - 1) v1.y -= l.sink;
      }
      // First frame: no sweep in from the origin.
      if (aim.power === 0) aim.at.copy(v1);
      const grip = locked ? 11 : 7;
      aim.at.set(damp(aim.at.x, v1.x, grip, dt), damp(aim.at.y, v1.y, grip, dt), damp(aim.at.z, v1.z, grip, dt));
      const busy = on && airborne() && clock >= AT.peel;
      const power = busy ? 0.001 : waiting ? (on ? 1 : 0.7) : on ? 1 : 0.4;
      aim.power = damp(aim.power, power, busy ? 12 : 5, dt);
      aim.radius = damp(aim.radius, readH * (locked || (still && on) ? 0.62 : 0.4), 8, dt);
      spots[i].set(aim.at.x, aim.at.y, aim.radius, aim.power);
    });
  }

  function updateLights() {
    const l = layout;
    scouts.forEach((scout, i) => {
      scout.root.updateWorldMatrix(true, true);
      const cone = cones[i];
      // Stacked stages shine it up from between the ears, so it never crosses a face.
      if (l.kind === 'wide') scout.lamp.getWorldPosition(cone.position);
      else scout.head.localToWorld(cone.position.set(0, 0.45, -0.1));
      const aim = aims[i];
      cone.lookAt(aim.at);
      cone.scale.set(aim.radius, aim.radius, cone.position.distanceTo(aim.at));
      const u = (cone.material as THREE.ShaderMaterial).uniforms;
      u.uPower.value = aim.power * 1.25;
      cone.visible = aim.power > 0.01;

      // The tether leaves from behind the scout and arrives in the middle of its hoop.
      const t = tetherPath;
      const sway = Math.sin(time * 1.7 + i * 2) * 0.16;
      t.v0.set(0, 0.75, -0.25).applyMatrix4(scout.root.matrixWorld);
      t.v3.copy(l.hoops[i]);
      if (l.kind === 'wide') {
        const reach = Math.max(0.8, (t.v3.x - t.v0.x) * 0.45);
        t.v1.copy(t.v0).add(v1.set(reach, 0.55 + sway, -0.5));
        t.v2.copy(t.v3).add(v1.set(-reach, -0.25 + sway, 0.4));
      } else {
        const bow = (i === RULE_COUNT - 1 ? -1 : 1) * l.scale;
        t.v1.copy(t.v0).add(v1.set(bow * (1.15 + sway), 0, 0));
        t.v2.copy(t.v3).add(v1.set(bow * 0.75, 0.55, 0.4));
      }
      tethers[i].trace(t);
      const tu = tethers[i].u;
      const on = i === active;
      // Instructions flow out to a listening scout; a find flows back.
      const back = on && airborne() && clock >= AT.peel && clock < AT.stored;
      tetherFlow[i] += (back ? 1 : -1) * simStep * (on ? 1.1 : 0.6);
      tu.uFlow.value = tetherFlow[i];
      tu.uOpacity.value = 0.5 + hoops[i].heat * 0.5;
    });
  }

  function updateScouts(dt: number) {
    const l = layout;
    simStep = still ? 0 : dt;
    const flying = airborne();
    scouts.forEach((scout, i) => {
      const on = i === active;
      const fly = on && flying;
      const waiting = !still && clock < AT.lock;
      const aiming = on && !still && clock >= AT.lock && clock < AT.swoop;

      // Position.
      v2.copy(scout.root.position);
      if (fly) flightPoint(v1);
      else patrolOf(i, v1);
      const grip = fly ? 26 : 14;
      scout.root.position.set(
        damp(v2.x, v1.x, grip, dt),
        damp(v2.y, v1.y, grip, dt),
        damp(v2.z, v1.z, grip, dt)
      );
      if (dt > 0) {
        v2.subVectors(scout.root.position, v2).divideScalar(dt);
        scout.velocity.lerp(v2, 1 - Math.exp(-10 * dt));
      }
      scout.root.scale.setScalar(l.scale);

      // Attention: its own patch of transcript, then the hoop, then HubSpot.
      const proud = on && (still || (clock >= AT.stored && !waiting));
      if (proud) look.set(scout.root.position.x - 0.3, scout.root.position.y + 1.2, 20);
      else if (fly && clock >= AT.flare) slotAt(0, 0, look);
      else if (fly && clock >= AT.carry) look.copy(gate).setZ(3);
      else {
        look.copy(aims[i].at);
        // Every few seconds, a quick glance at whoever is watching.
        if (waiting && Math.sin(time * 0.9 + i * 2.3) > 0.86) look.set(scout.root.position.x, scout.root.position.y + 1, 20);
      }
      const dx = look.x - scout.root.position.x;
      const dy = look.y - (scout.root.position.y + 1.3 * l.scale);
      const ahead = Math.max(1.9, look.z - scout.root.position.z + 2.6);
      const yaw = clamp(Math.atan2(dx, ahead), -0.85, 0.85);
      const pitch = clamp(Math.atan2(dy, Math.hypot(dx, ahead)), -0.4, 0.45);
      scout.yaw = damp(scout.yaw, yaw * 0.62, 7, dt);
      scout.headYaw = damp(scout.headYaw, yaw * 0.3, 8, dt);
      scout.headPitch = damp(scout.headPitch, -pitch * 0.8, 8, dt);
      const tilt = waiting ? Math.sin(time * 0.8 + i * 1.9) * 0.14 : proud ? 0.13 : 0;
      scout.headRoll = damp(scout.headRoll, tilt, 5, dt);

      // Flight: nose down into speed, banked into turns, one full twirl when the hoop flares.
      const speed = scout.velocity.length();
      const ready = aiming ? 1 : 0;
      scout.perk = damp(scout.perk, hovered === i && !fly ? 1 : 0, 10, dt);
      scout.squash = damp(scout.squash, ready * 0.12 - scout.perk * 0.06, 9, dt);
      scout.lean = damp(scout.lean, clamp(0.06 + speed * 0.07, 0, 0.42) + ready * 0.16, 8, dt);
      const squash = scout.squash + Math.sin(time * 3.4 + i * 1.3) * 0.018;
      scout.body.scale.set(1 + squash * 0.45, 1 - squash, 1 + squash * 0.45);
      const bank = clamp(-scout.velocity.x * (fly ? 0.07 : 0.3), -0.36, 0.36);
      const twirl = fly ? easeInOut(ramp(clock, AT.flare, 0.85)) * TAU : 0;
      scout.root.rotation.set(scout.lean, scout.yaw + twirl, still ? [0.1, -0.08, -0.12][i] : bank);
      scout.head.rotation.set(scout.headPitch - scout.lean * 0.7, scout.headYaw, scout.headRoll - bank * 0.4);
      scout.feet.position.set(0, 0.05, -0.16);
      scout.feet.rotation.x = 0.4 + Math.sin(time * 2.6 + i * 2) * 0.1;
      scout.wash.forEach((ring, n) => {
        const p = (time * 1.1 + n / 2 + i * 0.2) % 1;
        ring.position.y = -0.1 - p * 0.42;
        ring.scale.setScalar(1 - p * 0.45);
        ring.material.opacity = (1 - p) * 0.55;
      });

      // Arms: swaying on patrol, both paws out for the card, up in the air to celebrate.
      const holding = fly && clock >= AT.peel - 0.25 && clock < AT.drop + 0.12;
      const cheer = on && !still && !finished && clock >= AT.stored && clock < AT.stored + 2.2 ? 1 : 0;
      scout.reach = damp(scout.reach, holding ? 1 : fly ? 0.45 : 0.14 + ready * 0.4, 12, dt);
      scout.lift = damp(scout.lift, cheer, 9, dt);
      scout.arms.forEach((arm, n) => {
        arm.position.z = scout.reach * 0.15; // clear of the tummy
        const up = n ? Math.max(scout.lift, scout.perk) : scout.lift;
        const idle = holding ? 0 : Math.sin(time * 2.2 + i + n * 2) * 0.1;
        arm.rotation.set(
          lerp(lerp(-0.28, -1.2, scout.reach), -0.35, up) + idle,
          0,
          lerp(lerp(0.45, 0.02, scout.reach), 2.3, up) + Math.sin(time * 11) * 0.2 * up
        );
      });

      // Ears: swivelling towards whatever is being said, laid back in the wind.
      scout.earBack = damp(scout.earBack, clamp01((speed - 1) * 0.13), 9, dt);
      scout.ears.forEach((ear, n) => {
        const side = n ? 1 : -1;
        const swivel = waiting ? Math.sin(time * 1.9 + i * 1.7 + n * 1.3) * 0.26 - 0.08 : 0;
        const twitch = still ? 0 : Math.max(0, Math.sin(time * 1.3 + i * 2.6 + n * 1.9)) ** 24 * Math.sin(time * 38) * 0.12;
        ear.rotation.set(
          0.08 * ready - 0.08 - scout.earBack * 0.6,
          side * 0.2 + swivel,
          -side * (0.3 + scout.earBack * 0.4 - ready * 0.1 - scout.perk * 0.08) + twitch
        );
      });

      // Tail: always wagging, and streaming out behind at speed.
      const stream = clamp01(0.25 + speed * 0.1);
      const away = clamp(-scout.velocity.x * 0.35, -1, 1);
      scout.sweep = damp(scout.sweep, fly && Math.abs(away) > 0.25 ? away : scout.tailSide, 5, dt);
      scout.wag = damp(scout.wag, still ? 0 : cheer ? 1.25 : fly ? 0.45 : on ? 1 : 0.8, 6, dt);
      scout.wagPhase += dt * (still ? 0 : lerp(5.5, 12, clamp01(scout.wag)));
      scout.tail.forEach((bone, n) => {
        const swish = Math.sin(scout.wagPhase - n * 0.55) * scout.wag * (n ? 0.1 : 0.17);
        const curl = n ? lerp(0.2, 0.03, stream) : -lerp(1.5, 1.62, stream);
        bone.rotation.set(n ? 0 : lerp(-0.22, -0.5, stream), 0, curl * scout.sweep + swish);
      });

      const blink = still ? 1 : clamp01(Math.abs(((time * 0.29 + i * 0.37) % 1) - 0.5) * 42 - 0.15);
      // A blink squeezes shut into the same happy arcs.
      const grinning = scout.lift > 0.5 || blink < 0.6;
      scout.eyes.forEach((eye, n) => {
        eye.visible = !grinning;
        eye.scale.set(1 + (1 - blink) * 0.1, blink, 1);
        scout.grins[n].visible = grinning;
      });
    });

    if (dt > 0 && !still) {
      trail += dt;
      if (trail > 0.05) {
        trail = 0;
        const quick = flying && scouts[active].velocity.length() > 1;
        const from = quick ? active : nextBead % RULE_COUNT;
        v1.copy(scouts[from].root.position).add(v2.set((Math.random() - 0.5) * 0.3, -0.25, -0.1));
        addBead(v1, quick ? 0.05 : 0.026, quick ? 1.1 : 0.8, nextBead % 2, quick ? 0.25 : 0.4);
      }
    }
  }

  /** The quote: peeled off the transcript, held out in both paws, sent through its hoop. */
  function updateCarried() {
    const l = layout;
    const { mesh: m, u } = carried;
    const on = !still && !finished && clock >= AT.peel && clock < AT.flare;
    m.visible = on;
    if (!on) return;
    const scout = scouts[active];
    const w = heldWidth();
    // Hangs from both paws, so its top edge follows the line between them.
    const [left, right] = scout.paws;
    left.getWorldPosition(v1);
    right.getWorldPosition(v2);
    const tilt = clamp(Math.atan2(v2.y - v1.y, v2.x - v1.x), -0.2, 0.2);
    const hang = w / SLIP_ASPECT / 2 - 0.05 * l.scale;
    // Clear of the nearer paw and of the tummy, however far the scout has turned.
    const depth = Math.max(v1.z, v2.z) + 0.06;
    const held = v1
      .lerp(v2, 0.5)
      .add(v3.set(Math.sin(tilt) * hang, -Math.cos(tilt) * hang, 0))
      .setZ(depth + Math.sin(PITCH) * hang);
    const line = lines[active].mesh;
    const peel = easeSine(ramp(clock, AT.peel, T.peel + 0.25));
    const fall = ramp(clock, AT.drop, T.drop);
    m.position.copy(line.position).lerp(held, peel);
    // Out in front of the scout straight away, or it would slice through those paws.
    m.position.z = lerp(line.position.z, held.z, easeOut(clamp01(peel * 3)));
    m.scale.setScalar(lerp(l.readWidth, w, peel));
    const swing = tilt * peel * (1 - fall);
    m.quaternion.copy(facing).multiply(q1.setFromEuler(e1.set(0, 0, swing)));
    u.uPlane.value = everywhere;
    if (fall > 0) {
      // Square up in front of the hoop, shrink to fit, then straight through it.
      const k = easeSine(clamp01(fall / 0.6));
      v2.copy(gate).addScaledVector(through, lerp(1.1, -0.4, easeIn(ramp(fall, 0.35, 0.65))));
      m.position.lerp(v2, k);
      m.scale.setScalar(lerp(w, l.hoopR * 1.66, k));
      m.quaternion.slerp(hoops[active].group.quaternion, k);
      if (fall > 0.5) u.uPlane.value = portal;
    }
    u.uEdge.value = 1;
    u.uProgress.value = 1;
  }

  function updatePayloads(dt: number) {
    const l = layout;
    spark += dt;
    const sparking = spark > 0.022;
    if (sparking) spark = 0;
    payloads.forEach((pair, rule) => {
      pair.forEach((slip, side) => {
        const { mesh: m, u } = slip;
        // Stacked slots fill from the bottom, so no card passes over one already filed.
        const start = AT.fly + (l.kind === 'wide' ? 1 - side : side) * T.stagger;
        const flying = !still && rule === active && !finished && clock >= start && !landed[side];
        if (flying) {
          const p = ramp(clock, start, T.fly);
          const k = easeInOut(p);
          flights[side].getPoint(k, m.position);
          m.visible = true;
          m.scale.setScalar(lerp(l.hoopR * 0.7, l.slotWidth, easeInOut(ramp(p, 0.25, 0.75))));
          q2.copy(board.quaternion);
          m.quaternion
            .copy(facing)
            .slerp(q2, p)
            .multiply(q1.setFromEuler(e1.set(Math.sin(p * Math.PI) * 0.14, 0, Math.sin(p * Math.PI) * -0.07)));
          u.uOpacity.value = clamp01(p * 9);
          u.uEdge.value = 1 - ramp(p, 0.6, 0.4);
          const beam = beams[side];
          beam.trace(flights[side]);
          beam.u.uHead.value = Math.max(0.001, k);
          beam.u.uOpacity.value = 1;
          if (sparking && p < 0.97) {
            // Shed along the beam, mostly just behind the card.
            flights[side].getPoint(k * (0.85 - Math.random() ** 2 * 0.5), v1);
            v1.z -= 0.2;
            addBead(v1, 0.03 + Math.random() * 0.025, 0.9, side ? 0 : 1, 0.7);
          }
          if (p >= 1) {
            landed[side] = true;
            seated[side] = rule;
            slots[side].flash = 1;
            slots[side].badge.getWorldPosition(v1);
            for (let n = 0; n < 12; n++) addBead(v1, 0.045, 0.6, n % 3 ? 2 : 0, 1.6);
          }
          return;
        }
        const docked = seated[side] === rule;
        if (!docked) {
          u.uOpacity.value = damp(u.uOpacity.value, 0, 12, dt);
          m.visible = m.visible && u.uOpacity.value > 0.02;
          return;
        }
        m.visible = true;
        slotAt(side, 0.03, m.position);
        m.quaternion.copy(board.quaternion);
        m.scale.setScalar(l.slotWidth * (1 + slots[side].flash * 0.03));
        u.uOpacity.value = 1;
        u.uEdge.value = 0;
      });
    });
    beams.forEach((beam, side) => {
      beam.u.uFlow.value += still ? 0 : dt * 1.8;
      // Once filed, a quiet line still shows where each half went.
      if (seated[side] === active) {
        beam.trace(flights[side]);
        beam.u.uHead.value = 1;
        beam.u.uOpacity.value = damp(beam.u.uOpacity.value, 0.42, still ? 9 : 1.6, dt);
      }
    });
  }

  function updateHoops(dt: number) {
    hoops.forEach((hoop, i) => {
      const on = i === active;
      const matched = on && (still || clock >= AT.lock);
      hoop.heat = damp(hoop.heat, matched ? 1 : on ? 0.55 : hovered === i ? 0.4 : 0.12, 6, dt);
      const open = on && !still && clock >= AT.drop + T.drop * 0.6 && clock < AT.fly + T.stagger + 0.3;
      hoop.flare = damp(hoop.flare, open ? 1 : 0, open ? 16 : 3.5, dt);
      hoop.frame.color.copy(HOOP_QUIET).lerp(HOOP_HOT, hoop.heat);
      hoop.frame.emissiveIntensity = 0.05 + hoop.heat * 0.2 + hoop.flare * 0.5;
      hoop.group.scale.setScalar(layout.hoopR * (1 + hoop.flare * 0.08));
      hoop.sonar.uTime.value = time * 0.26 + i * 0.21;
      hoop.sonar.uHeat.value = hoop.heat;
      hoop.sonar.uFlare.value = hoop.flare;
    });
  }

  function updateSlots(dt: number) {
    slots.forEach((slot, side) => {
      slot.flash = damp(slot.flash, 0, 4, dt);
      slot.done = damp(slot.done, seated[side] >= 0 ? 1 : 0, seated[side] >= 0 ? 10 : 16, dt);
      slot.badge.scale.setScalar(slot.done < 0.02 ? 0.0001 : slot.done * (1 + slot.flash * 0.35));
      slot.lip.color.copy(LIP).lerp(beadColors[2], slot.done);
    });
  }

  function updateCamera(dt: number) {
    rig.yaw = damp(rig.yaw, rig.hoverX * 0.035 + rig.dragX, 5, dt);
    rig.pitch = damp(rig.pitch, PITCH + rig.hoverY * 0.02 + rig.dragY, 5, dt);
    const distance = layout.height / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2)) + 0.3;
    camera.position
      .set(Math.sin(rig.yaw) * Math.cos(rig.pitch), Math.sin(rig.pitch), Math.cos(rig.yaw) * Math.cos(rig.pitch))
      .multiplyScalar(distance);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
  }

  function place(label: HTMLElement, world: THREE.Vector3, dx = 0, dy = 0, edge = 0, top = 34) {
    v3.copy(world).project(camera);
    let x = (v3.x * 0.5 + 0.5) * view.w + dx;
    let y = (-v3.y * 0.5 + 0.5) * view.h + dy;
    if (edge) {
      x = clamp(x, edge, view.w - edge);
      y = Math.max(y, top);
    }
    label.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  function updateOverlay() {
    const l = layout;
    place(labels.source, v1.set(l.read.x - l.readWidth / 2, l.sourceY, l.read.z));
    if (labels.board) {
      if (l.kind !== 'tall') {
        v1.set(-l.boardSize.x / 2, l.boardSize.y / 2 + 0.14, 0).applyMatrix4(board.matrixWorld);
        place(labels.board, v1);
      }
      labels.board.style.opacity = l.kind !== 'tall' ? '1' : '0';
    }
    l.hoops.forEach((at, i) => place(labels.rules[i], v1.copy(at).setY(at.y - l.hoopR * 1.06), 0, l.kind === 'tall' ? -7 : 0));
    // The speech bubble stays off the canvas top edge and away from the transcript.
    let top = 42;
    if (l.kind !== 'wide') {
      v3.copy(l.wave).setY(l.wave.y - l.waveSize.y / 2).project(camera);
      top = Math.max(42, (0.5 - v3.y * 0.5) * view.h + 34);
    }
    v1.copy(scouts[active].root.position).add(v2.set(0, 2.05 * l.scale, 0));
    place(labels.agent, v1, 0, -8, 64, top);
    // Stacked stages have no room beside the quote while it is being picked up.
    const busy = l.kind !== 'wide' && !finished && clock >= AT.swoop && clock < AT.drop;
    labels.agent.style.opacity = busy ? '0' : '1';
  }

  function advance(dt: number) {
    if (finished || clock < 0) return;
    const before = clock;
    clock += dt;
    const crossed = (at: number) => before < at && clock >= at;
    if (crossed(AT.lock)) {
      lane = laneTo;
      setBeat('lock');
    }
    if (crossed(AT.swoop)) {
      perch.copy(scouts[active].root.position);
      aimFlights();
    }
    if (crossed(AT.flare)) {
      setBeat('match');
      v2.copy(gate).addScaledVector(through, 0.15);
      for (let n = 0; n < 26; n++) addBead(v2, 0.05, 0.9, n % 2, 3.2);
    }
    if (crossed(AT.fly)) setBeat('write');
    if (landed[0] && landed[1]) setBeat('stored');
    if (crossed(AT.end)) {
      finished = true;
      options.onFinish();
    }
  }

  function update(dt: number, simDt: number) {
    time += simDt;
    advance(simDt);
    updateLane(simDt);
    updateStage();
    updateHoops(simDt);
    aimLights(simDt);
    updateScouts(simDt);
    updateLights();
    updateCarried();
    updatePayloads(simDt);
    updateSlots(simDt);
    updateBeads(simDt);
    updateCamera(dt);
    updateOverlay();
  }

  /* Loop: only runs while the stage is on screen and the tab is visible. ------ */
  const timer = new THREE.Timer();
  timer.connect(document);
  let onScreen = false;
  let running = false;
  let disposed = false;

  function frame(now: number) {
    timer.update(now);
    const dt = Math.min(timer.getDelta(), 1 / 20);
    update(dt, paused ? 0 : dt);
    renderer.render(scene, camera);
  }
  function syncLoop() {
    const shouldRun = !still && onScreen && !disposed;
    if (shouldRun === running) return;
    running = shouldRun;
    renderer.setAnimationLoop(shouldRun ? frame : null);
  }
  /** Reduced motion: settle every spring at once, then draw a single frame. */
  function renderStill() {
    if (!still || disposed || view.w < 2) return;
    for (let n = 0; n < 3; n++) {
      time = 2;
      update(50, 50 * Number(n > 0));
    }
    renderer.render(scene, camera);
  }

  const resizer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (width < 2 || height < 2) return;
    view.w = width;
    view.h = height;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    layout = computeLayout(camera.aspect);
    host.dataset.layout = layout.kind;
    applyLayout();
    if (still) renderStill();
    else {
      // Resizing clears the canvas; redraw now so it does not flash.
      update(0, 0);
      renderer.render(scene, camera);
    }
  });
  const watcher = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    syncLoop();
  });

  /* Pointer: hover parallax, drag to tilt, tap a scout to pick its rule. ------- */
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const dragging = { id: -1, x: 0, y: 0, moved: false };

  const targets = [...hoops.map((h) => h.hit), ...scouts.map((s) => s.hit)];
  function pickRule(event: PointerEvent) {
    const rect = host.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointer, camera);
    const [first] = raycaster.intersectObjects(targets, false);
    return first ? targets.indexOf(first.object as THREE.Mesh) % RULE_COUNT : -1;
  }
  function onDown(event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    Object.assign(dragging, { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false });
  }
  function onMove(event: PointerEvent) {
    if (event.pointerId === dragging.id) {
      const dx = event.clientX - dragging.x;
      const dy = event.clientY - dragging.y;
      if (!dragging.moved && Math.hypot(dx, dy) > 6) {
        dragging.moved = true;
        host.setPointerCapture(event.pointerId);
      }
      if (dragging.moved) {
        // Small enough that nothing at the sides can leave the frame.
        rig.dragX = clamp(-dx * 0.0012, -0.13, 0.13);
        rig.dragY = clamp(dy * 0.0012, -0.08, 0.12);
        renderStill();
      }
    } else if (event.pointerType === 'mouse' && !still) {
      const rect = host.getBoundingClientRect();
      rig.hoverX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      rig.hoverY = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      hovered = pickRule(event);
      host.style.cursor = hovered >= 0 ? 'pointer' : '';
    }
  }
  function endDrag(event: PointerEvent) {
    if (event.pointerId !== dragging.id) return;
    dragging.id = -1;
    if (!dragging.moved && event.type === 'pointerup') {
      const rule = pickRule(event);
      if (rule >= 0) options.onPickRule(rule);
    }
    // Spring back to the composed view.
    rig.dragX = 0;
    rig.dragY = 0;
    renderStill();
  }
  function onLeave() {
    rig.hoverX = 0;
    rig.hoverY = 0;
    hovered = -1;
  }
  function onLost(event: Event) {
    event.preventDefault();
    options.onContextLost();
  }

  const events = new AbortController();
  const listen = { signal: events.signal };
  host.addEventListener('pointerdown', onDown, listen);
  host.addEventListener('pointermove', onMove, listen);
  host.addEventListener('pointerup', endDrag, listen);
  host.addEventListener('pointercancel', endDrag, listen);
  host.addEventListener('pointerleave', onLeave, listen);
  canvas.addEventListener('webglcontextlost', onLost, listen);

  applyLayout();
  resizer.observe(host);
  watcher.observe(host);

  return {
    setCall(next) {
      callArt.forEach((art) => {
        drop(art.map);
        if (art.mark) drop(art.mark);
      });
      lineArt = next.map((line) =>
        drawSlip({
          paper: IVORY,
          header: `${line.speaker}, ${line.time}`,
          text: line.text,
          quote: line.quote,
          size: 52,
          anisotropy
        })
      );
      quoteArt = next.map((line) => drawSlip({ paper: PROOF_PAPER, text: `“${line.quote}”`, size: 60, anisotropy }));
      const valueArt = next.map((line) => drawSlip({ paper: IVORY, text: line.value, weight: 600, size: 88, anisotropy }));
      lines.forEach((line, i) => {
        line.u.uMap.value = lineArt[i].map;
        line.u.uMark.value = lineArt[i].mark ?? noMark;
        line.seat = -99;
      });
      payloads.forEach((pair, i) => {
        pair[0].u.uMap.value = valueArt[i].map;
        pair[1].u.uMap.value = quoteArt[i].map;
      });
      callArt = [...lineArt, ...quoteArt, ...valueArt];
      callArt.forEach((art) => {
        keep(art.map);
        if (art.mark) keep(art.mark);
      });
      seated = [-1, -1];
    },
    play(rule) {
      active = rule;
      drawSlotLabels(rule);
      // Two slots for the rule being worked on, so they start empty every time.
      seated = [-1, -1];
      landed = [false, false];
      laneFrom = Math.round(lane);
      laneTo = laneFrom + 2;
      lines[rule].seat = laneTo;
      lines[rule].u.uProgress.value = 0;
      lines[rule].u.uQuiet.value = 1;
      beams.forEach((beam) => (beam.u.uOpacity.value = 0));
      carried.u.uMap.value = quoteArt[rule].map;
      perch.copy(scouts[rule].root.position);
      aimFlights();
      if (still) {
        lane = laneTo;
        seated = [rule, rule];
        finished = true;
        beat = 'seek';
        setBeat('stored');
        renderStill();
        return;
      }
      clock = 0;
      finished = false;
      beat = 'seek';
      options.onBeat('seek');
    },
    setPaused(next) {
      paused = next;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      syncLoop();
      renderer.setAnimationLoop(null);
      events.abort();
      resizer.disconnect();
      watcher.disconnect();
      timer.dispose();
      trash.forEach((resource) => resource.dispose());
      trash.clear();
      scene.clear();
      renderer.dispose();
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
      canvas.remove();
      host.style.cursor = '';
    }
  };
}
