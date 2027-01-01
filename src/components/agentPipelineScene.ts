/**
 * The Three.js half of AgentPipeline3D. Loaded on demand, knows nothing about React.
 *
 * Story: transcript slips scroll through the intake lane while three scouts (mini Signal
 * Foxes) wait on their business-rule pads, tails wagging. When a line matches, that pad's
 * scout leaps up, swoops over, lifts the quote off the transcript with both paws, drops it
 * through its own rule gate, and escorts the value and the proof into their HubSpot slots.
 *
 * Wide stages read left to right. Squarer ones put the intake and HubSpot above the scouts,
 * phones stack all three.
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
}

export interface SceneOptions {
  host: HTMLElement;
  labels: SceneLabels;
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
const QUIET_PAPER = '#f8f1e6';
const EMERALD = '#10b981';
/** Lit vinyl reads lighter than its hex, so the badge starts darker to land on EMERALD. */
const EMERALD_VINYL = '#069468';

const RULE_COUNT = 3;
const FOV = 24;
const PITCH = 0.17;
const SLIP_ASPECT = 2.5;
const TAU = Math.PI * 2;

/** Scout and pad measurements, in pad units. */
const PAD_TOP = 0.36;
const GATE_Z = -0.5;
const GATE_TOP = PAD_TOP + 2.55;
const SCOUT_HEIGHT = 2.2;

/** Seconds spent in each part of one rule's run. */
const T = {
  seek: 2.7,
  crouch: 0.95,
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
  const swoop = lock + T.crouch;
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

/** Paper is unlit, so words keep the same contrast wherever a slip flies. */
const SLIP_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vZ;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vZ = world.z;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;
const SLIP_FRAG = /* glsl */ `
  uniform sampler2D uMap, uMark;
  uniform float uProgress, uOpacity, uEdge, uClip;
  uniform vec3 uSignal, uMarker;
  varying vec2 vUv;
  varying float vZ;
  void main() {
    if (vZ < uClip) discard;
    vec2 size = vec2(${SLIP_ASPECT.toFixed(2)}, 1.0);
    vec2 q = abs(vUv - 0.5) * size - (size * 0.5 - 0.11);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.11;
    float aa = fwidth(d);
    float a = (1.0 - smoothstep(-aa, 0.0, d)) * uOpacity;
    if (a < 0.01) discard;
    vec3 c = texture2D(uMap, vUv).rgb;
    float ink = smoothstep(0.35, 0.65, texture2D(uMark, vUv).g) * step(vUv.x, uProgress);
    c = mix(c, c * uMarker, ink);
    float rim = smoothstep(-0.034 - aa, -0.034 + aa, d);
    c = mix(c, uSignal, rim * uEdge);
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }
`;
/** A soft drop shadow for a slip, on a plane 1.5 times its size. */
const SHADE_FRAG = /* glsl */ `
  uniform float uOpacity, uClip;
  varying vec2 vUv;
  varying float vZ;
  void main() {
    if (vZ < uClip) discard;
    vec2 size = vec2(${SLIP_ASPECT.toFixed(2)}, 1.0);
    vec2 q = abs((vUv - 0.5) * vec2(1.25, 1.6)) * size - (size * 0.5 - 0.16);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float a = pow(1.0 - smoothstep(0.0, 0.42, d), 1.8) * 0.2 * uOpacity * uOpacity;
    // Hollow under the paper, so a fading slip never turns grey.
    vec2 k = abs((vUv - 0.5) * vec2(1.25, 1.6) * size + vec2(0.015, -0.07)) - (size * 0.5 - 0.11);
    a *= smoothstep(-0.03, 0.0, length(max(k, 0.0)) + min(max(k.x, k.y), 0.0) - 0.11);
    gl_FragColor = vec4(0.1, 0.055, 0.02, a);
  }
`;

/* ------------------------------------ Layout ---------------------------------- */

interface Layout {
  kind: 'wide' | 'grid' | 'tall';
  height: number;
  /** Where the line being read sits. */
  read: THREE.Vector3;
  readWidth: number;
  /** Distance between slips in the lane. Stacked lanes only let the next ones peek out. */
  gap: number;
  sourceY: number;
  pads: THREE.Vector3[];
  scale: number;
  /** Size of a scout in the air, relative to on its pad. */
  flyScale: number;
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
  const row = (spacing: number, x: number, y: number) =>
    [-1, 0, 1].map((n) => v(x + n * spacing, y, n === 0 ? 0 : 0.12));

  if (kind === 'tall') {
    const width = 6.2;
    const height = width / aspect;
    const top = height / 2;
    const readWidth = 5;
    const readH = readWidth / SLIP_ASPECT;
    const slotWidth = 2.5;
    const boardSize = new THREE.Vector2(slotWidth * 2 + 0.56, slotWidth / SLIP_ASPECT + 0.76);
    const read = v(0, top - 1.05 - readH / 2, 0.2);
    const scale = 0.86;
    const board = v(0, -top + 0.16 + boardSize.y / 2, 0);
    return {
      kind,
      height,
      read,
      readWidth,
      gap: 0.25,
      sourceY: read.y + readH / 2 + 0.5,
      pads: row(1.97, 0, board.y + boardSize.y / 2 + 1.12),
      scale,
      flyScale: 0.84,
      grab: v(1.45, read.y - readH / 2 - 0.62, 1.1),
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
    const readWidth = 4.7;
    const readH = readWidth / SLIP_ASPECT;
    const slotWidth = 2.3;
    const boardSize = new THREE.Vector2(slotWidth * 2 + 0.56, slotWidth / SLIP_ASPECT + 0.8);
    const read = v(-width / 2 + 0.42 + readWidth / 2, top - 1.15 - readH / 2, 0.1);
    return {
      kind,
      height,
      read,
      readWidth,
      gap: 0.25,
      sourceY: read.y + readH / 2 + 0.48,
      pads: row(3, 0, -top + 1.2),
      scale: 1.22,
      flyScale: 0.72,
      grab: v(read.x + readWidth / 2 - 0.7, read.y - readH / 2 - 0.95, 1.1),
      board: v(width / 2 - 0.42 - boardSize.x / 2, read.y, 0),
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
  const slotWidth = 3.15;
  const boardSize = new THREE.Vector2(slotWidth + 0.5, (slotWidth / SLIP_ASPECT) * 2 + 1.34);
  const laneX = -half + 0.55 + readWidth / 2;
  const boardX = half - 0.55 - boardSize.x / 2;
  const left = laneX + readWidth / 2;
  const right = boardX - boardSize.x / 2;
  const scale = Math.min(1.06, (right - left - 0.4) / 6.55);
  const floor = -2.08;
  const read = v(laneX, -0.28, 0.2);
  return {
    kind,
    height,
    read,
    readWidth,
    gap: readH + 0.2,
    sourceY: read.y + readH * 1.5 + 0.5,
    pads: row(2.25 * scale, (left + right) / 2, floor),
    scale,
    flyScale: 0.84,
    grab: v(laneX + readWidth / 2 - 0.85, read.y + readH / 2 - 0.02, 0.5),
    board: v(boardX, -0.18, 0),
    boardSize,
    boardYaw: -0.09,
    slots: [v(0, boardSize.y / 2 - 0.6 - slotWidth / SLIP_ASPECT / 2, 0), v(0, -boardSize.y / 2 + 0.24 + slotWidth / SLIP_ASPECT / 2, 0)],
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
  air: number;
  perk: number;
}

interface Pad {
  group: THREE.Group;
  inlay: THREE.MeshStandardMaterial;
  niche: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  rings: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
  heat: number;
  flare: number;
  hit: THREE.Mesh;
}

/** Throws if a WebGL context cannot be created; the caller shows its fallback. */
export function createAgentScene(options: SceneOptions): AgentScene {
  const { host, labels, still } = options;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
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

  /* Studio: soft boxes baked into an environment, a warm key with shadows, a rim. -- */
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
    scene.environmentIntensity = 0.66;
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
  const rim = new THREE.DirectionalLight('#ffc79c', 1.7);
  rim.position.set(5, 5, -6);
  scene.add(key, key.target, rim);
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

  /* Floor: only its shadows are visible, so the page colour shows through. ------- */
  const floor = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(60, 30)),
    keep(new THREE.ShadowMaterial({ color: '#4a2a10', opacity: 0.12, depthWrite: false }))
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.renderOrder = -5;
  scene.add(floor);

  /* Slips ------------------------------------------------------------------- */
  const slipGeometry = keep(new THREE.PlaneGeometry(1, 1 / SLIP_ASPECT));
  const shadeGeometry = keep(new THREE.PlaneGeometry(1.25, 1.6 / SLIP_ASPECT));
  const noMark = keep(new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1));
  noMark.needsUpdate = true;
  const signalColor = new THREE.Color(SIGNAL);
  const markerColor = new THREE.Color('#ffc48d');

  function makeSlip(order: number, art: SlipArt | null = null): Slip {
    const u: Record<string, THREE.IUniform> = {
      uMap: { value: art?.map ?? null },
      uMark: { value: noMark },
      uProgress: { value: 0 },
      uOpacity: { value: 1 },
      /** Strength of the coral outline. */
      uEdge: { value: 0 },
      /** Anything further back than this world z has gone through a gate. */
      uClip: { value: -100 },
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
    const art = drawSlip({ paper: QUIET_PAPER, ink: '#64748b', text, size: 58, anisotropy });
    keep(art.map);
    return makeSlip(1, art);
  });
  /** The transcript lines rules listen for. They stay in the transcript... */
  const lines = Array.from({ length: RULE_COUNT }, () => ({ ...makeSlip(2), seat: -99 }));
  /** ...and this is the quote a scout lifts off one of them. */
  const carried = makeSlip(5);
  const payloads = Array.from({ length: RULE_COUNT }, () => [makeSlip(4), makeSlip(4)]);

  /* Rule pads, each with its gate. ------------------------------------------- */
  const disc = (radius: number, height: number, bevel: number) => {
    const points = [new THREE.Vector2(0.0001, 0), new THREE.Vector2(radius, 0)];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      points.push(new THREE.Vector2(radius - bevel + Math.cos(a) * bevel, height - bevel + Math.sin(a) * bevel));
    }
    points.push(new THREE.Vector2(0.0001, height));
    return keep(new THREE.LatheGeometry(points, 80));
  };
  const archPath = <S extends THREE.Path>(path: S, r: number, bottom: number): S => {
    const spring = 1.5;
    path.moveTo(-r, bottom);
    path.lineTo(r, bottom);
    path.lineTo(r, spring);
    path.absarc(0, spring, r, 0, Math.PI, false);
    path.lineTo(-r, bottom);
    return path;
  };
  const arch = (outer: number, inner: number, depth: number, bevel: number) => {
    const shape = archPath(new THREE.Shape(), outer, 0);
    shape.holes.push(archPath(new THREE.Path(), inner, 0.001));
    return keep(
      new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelSize: bevel,
        bevelThickness: bevel,
        bevelSegments: 5,
        curveSegments: 40
      })
    );
  };
  const baseGeometry = disc(1.05, 0.16, 0.05);
  const topGeometry = disc(0.9, 0.2, 0.06);
  const inlayGeometry = keep(new THREE.TorusGeometry(0.915, 0.022, 10, 96).rotateX(Math.PI / 2));
  const archGeometry = arch(0.98, 0.86, 0.24, 0.03);
  const trimGeometry = arch(0.845, 0.815, 0.06, 0.008);
  const nicheGeometry = keep(new THREE.ShapeGeometry(archPath(new THREE.Shape(), 0.88, 0), 40));
  const ringGeometry = keep(new THREE.RingGeometry(0.965, 1, 72).rotateX(-Math.PI / 2));
  const hitGeometry = keep(new THREE.BoxGeometry(2, 2.9, 1.6).translate(0, 1.45, 0));
  const hitMaterial = keep(new THREE.MeshBasicMaterial());
  const plaster = solid('#fffdfa', { roughness: 0.7 });
  const NICHE = new THREE.Color('#f1dfc8');
  const NICHE_ON = new THREE.Color('#ffc79a');
  const NICHE_HOT = new THREE.Color('#ec6500');
  const QUIET_RING = new THREE.Color('#c9b69e');

  const pads: Pad[] = Array.from({ length: RULE_COUNT }, () => {
    const group = new THREE.Group();
    const top = mesh(topGeometry, plaster);
    top.position.y = 0.16;
    const inlay = solid('#e6d5bf', { roughness: 0.45, emissive: new THREE.Color(SIGNAL), emissiveIntensity: 0 });
    const inlayMesh = mesh(inlayGeometry, inlay, false);
    inlayMesh.position.y = 0.2;
    const niche = solid('#f1dfc8', { roughness: 0.9, emissive: new THREE.Color(SIGNAL), emissiveIntensity: 0 });
    const nicheMesh = mesh(nicheGeometry, niche, false);
    nicheMesh.position.set(0, 0.16, GATE_Z - 0.16);
    const frame = mesh(archGeometry, plaster, false);
    frame.position.set(0, 0.16, GATE_Z - 0.17);
    const trim = solid('#e6d5bf', { roughness: 0.45, emissive: new THREE.Color(SIGNAL), emissiveIntensity: 0 });
    const trimMesh = mesh(trimGeometry, trim, false);
    trimMesh.position.set(0, 0.16, GATE_Z + 0.03);
    group.add(mesh(baseGeometry, plaster), top, inlayMesh, nicheMesh, frame, trimMesh);
    const rings = [0, 1, 2].map(() => {
      const ring = new THREE.Mesh(
        ringGeometry,
        keep(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false }))
      );
      ring.position.y = PAD_TOP + 0.004;
      group.add(ring);
      return ring;
    });
    const hit = new THREE.Mesh(hitGeometry, hitMaterial);
    hit.visible = false; // the raycaster ignores visibility
    group.add(hit);
    scene.add(group);
    return { group, inlay, niche, trim, rings, heat: 0, flare: 0, hit };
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
  const slab = mesh(slipGeometry, solid('#ffffff', { roughness: 0.75, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.1 }));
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
  const slotFloor = solid('#f3e6d4', { roughness: 0.9 });
  const badgeGeometry = keep(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 48).rotateX(Math.PI / 2));
  const tickShort = keep(new THREE.CapsuleGeometry(0.022, 0.07, 4, 10));
  const tickLong = keep(new THREE.CapsuleGeometry(0.022, 0.15, 4, 10));
  const emerald = vinyl(EMERALD_VINYL, { roughness: 0.5, clearcoat: 0.15 });
  const white = keep(new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }));
  /** Slot names are printed on the board, so anything flying past covers them. */
  const printName = (name: string) => {
    const { canvas: c, ctx } = makeCanvas(512, 64);
    ctx.textBaseline = 'middle';
    ctx.font = `400 44px ${FONT}`;
    ctx.fillStyle = '#475569';
    ctx.fillText('HubSpot', 2, 34);
    const x = ctx.measureText('HubSpot ').width + 2;
    ctx.font = `600 44px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(name, x, 34);
    const map = keep(new THREE.CanvasTexture(c));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = anisotropy;
    return new THREE.Mesh(
      nameGeometry,
      keep(new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }))
    );
  };
  const nameGeometry = keep(new THREE.PlaneGeometry(1, 1 / 8).translate(0.5, 0, 0));
  const slots = ['Value', 'Reason'].map((text) => {
    const group = new THREE.Group();
    const plate = mesh(slotGeometry, slotFloor, false);
    const lipMaterial = keep(new THREE.MeshBasicMaterial({ color: '#dcc8ae', toneMapped: false }));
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
    const name = printName(text);
    board.add(group, badge, name);
    return { group, badge, name, lip: lipMaterial, flash: 0, done: 0 };
  });

  /* The Scout Squad. ---------------------------------------------------------- */
  const v0 = new THREE.Vector3();
  /** Lit vinyl drifts towards pink, so the fur starts yellower to land on SIGNAL. */
  const FUR = '#ee6e00';
  const FLUFF = '#fff3e2';
  const fur = vinyl(FUR, { roughness: 0.5, clearcoat: 0.22 });
  const cream = vinyl(FLUFF, { roughness: 0.55, clearcoat: 0.15 });
  const slate = vinyl('#1b2740', { roughness: 0.5 });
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
    { body: [1.07, 0.95, 1.06], head: 1.04, ear: 0.9, tail: 1 },
    { body: [0.98, 0.98, 0.98], head: 0.99, ear: 1.14, tail: 1 }
  ];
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
    const knot = mesh(parts.knot, fur);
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
    scene.add(root);
    return {
      root,
      body,
      head,
      feet,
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
      air: 0,
      perk: 0
    };
  }
  const scouts = BUILDS.map(buildScout);

  /* Beads: the dotted arc a scout leaves behind, and a small pop on landings. --- */
  const BEADS = 72;
  const beads = new THREE.InstancedMesh(
    keep(new THREE.SphereGeometry(1, 14, 10)),
    keep(new THREE.MeshStandardMaterial({ roughness: 0.5 })),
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
  const m1 = new THREE.Matrix4();
  const e1 = new THREE.Euler();
  const q1 = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  /** Square-on to the resting camera, so type is never skewed. */
  const facing = new THREE.Quaternion().setFromEuler(new THREE.Euler(-PITCH, 0, 0));

  const perch = new THREE.Vector3();
  const hover = new THREE.Vector3();
  const gate = new THREE.Vector3();
  const escort = new THREE.Vector3();
  const swoopPath = new THREE.CubicBezierCurve3();
  const carryPath = new THREE.CubicBezierCurve3();
  const escortPath = new THREE.CubicBezierCurve3();
  const homePath = new THREE.CubicBezierCurve3();
  const flights = [new THREE.CubicBezierCurve3(), new THREE.CubicBezierCurve3()];
  /** Smaller on phones, so the card clears the other scouts' faces on its way past. */
  const heldWidth = () => layout.readWidth * { wide: 0.5, grid: 0.44, tall: 0.33 }[layout.kind];

  function setBeat(next: Beat) {
    if (next === beat) return;
    beat = next;
    options.onBeat(next);
  }

  const perchOf = (i: number, out: THREE.Vector3) =>
    out.copy(layout.pads[i]).add(v3.set(0, PAD_TOP, 0.2).multiplyScalar(layout.scale));

  let boardGeometry: THREE.BufferGeometry | null = null;
  function applyLayout() {
    const l = layout;
    floor.position.y = l.pads[0].y;
    pads.forEach((pad, i) => {
      pad.group.position.copy(l.pads[i]);
      pad.group.scale.setScalar(l.scale);
      pad.group.rotation.y = (1 - i) * (l.kind === 'wide' ? 0.05 : 0.07);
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
    slab.castShadow = l.kind === 'wide'; // elsewhere it hangs in the air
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
    aimFlights();
    scouts.forEach((scout, i) => {
      if (!(i === active && airborne())) perchOf(i, scout.root.position);
    });
  }

  const airborne = () => !still && !finished && clock >= AT.swoop && clock < AT.home;

  /** Keeps a flying scout's ears inside the frame, which narrows as it nears the camera. */
  function underCeiling(p: THREE.Vector3) {
    const far = layout.height / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const top = (layout.height / 2) * (1 - p.z / far) + p.z * Math.sin(PITCH);
    p.y = Math.min(p.y, top - SCOUT_HEIGHT * layout.scale * layout.flyScale - 0.3);
    return p;
  }

  /** Every path for the active rule, from its pad to the lane, its gate, HubSpot and home. */
  function aimFlights() {
    const l = layout;
    perchOf(active, perch);
    const pad = l.pads[active];
    gate.copy(pad).add(v1.set(0, 0.16 + 1.15, GATE_Z - 0.1).multiplyScalar(l.scale));
    hover.copy(pad).add(v1.set(0, GATE_TOP + { wide: 0.25, grid: -0.12, tall: 0.1 }[l.kind], 0.55).multiplyScalar(l.scale));
    if (l.kind === 'tall') hover.x = clamp(hover.x, -1.7, 1.7); // room for the ears and the card
    underCeiling(hover);

    swoopPath.v0.copy(perch);
    swoopPath.v1.copy(perch).add(v1.set(0.1, 1.7, 1.4));
    swoopPath.v2.copy(l.grab).add(v1.set(1.5, l.kind === 'wide' ? 1.3 : 0.1, 1));
    swoopPath.v3.copy(l.grab);

    carryPath.v0.copy(l.grab);
    carryPath.v1.copy(l.grab).add(v1.set(l.kind === 'wide' ? 0.6 : 0.2, l.kind === 'wide' ? 1.1 : 0.2, 1));
    carryPath.v2.copy(hover).add(v1.set(l.kind === 'wide' ? -1 : 0, 0.7, 0.8));
    carryPath.v3.copy(hover);

    // Waits between the gates and the board, clear of both slots.
    if (l.kind === 'wide') escort.set(l.board.x - l.boardSize.x / 2 - 1.05, 1.1, 1);
    else if (l.kind === 'grid') escort.set(l.board.x, l.board.y - l.boardSize.y / 2 - 1.62, 1);
    else escort.set(pad.x * 0.45, hover.y, 0.9);
    underCeiling(escort);
    escortPath.v0.copy(hover);
    escortPath.v1.copy(hover).add(v1.set(0.5, 0.7, 0.8));
    escortPath.v2.copy(escort).add(v1.set(-1, l.kind === 'wide' ? 1.4 : 0.6, 0.6));
    escortPath.v3.copy(escort);

    homePath.v0.copy(escort);
    // High over the neighbours, then straight down onto its own pad.
    homePath.v1.copy(escort).add(l.kind === 'tall' ? v1.set(0, 0.2, 0.3) : v1.set(-0.6, 1.9, 0.9));
    homePath.v2.copy(perch).add(l.kind === 'tall' ? v1.set(0, 2.4, 1) : v1.set(0, 4.2, 1.6));
    homePath.v3.copy(perch);

    flights.forEach((curve, i) => {
      slotAt(i, 0.03, curve.v3);
      curve.v0.copy(gate);
      if (l.kind === 'tall') {
        // Down past its own pad first, then across below everyone's feet.
        curve.v1.copy(gate).add(v1.set(0, -1.9, 3));
        curve.v2.copy(curve.v3).add(v1.set((gate.x - curve.v3.x) * 0.45, 0.5, 2));
      } else {
        // Up and over the other gates, so no card ever crosses a face.
        curve.v1.copy(gate).add(v1.set(0, active === RULE_COUNT - 1 ? 1.4 : l.kind === 'wide' ? 4.3 : 3, 2.6));
        curve.v2.copy(curve.v3).add(l.kind === 'wide' ? v1.set(-1.9, i ? 2.6 : 1, 1.8) : v1.set(-0.4, -1.4, 1.6));
      }
    });
  }

  function slotAt(side: number, lift: number, out: THREE.Vector3) {
    return board.localToWorld(out.copy(layout.slots[side]).setZ(lift));
  }

  /* Frame update ------------------------------------------------------------- */

  /** Where a slip sits in the lane, `s` seats after the one being read. */
  function seatSlip(slip: Slip, s: number, hushed: number) {
    const l = layout;
    const { mesh: m, u } = slip;
    const stacked = l.kind !== 'wide';
    const visible = stacked ? s > -0.98 && s < 2.9 : Math.abs(s) < 1.6;
    m.visible = visible;
    if (!visible) return;
    const near = clamp01(1 - Math.abs(s));
    m.quaternion.copy(facing);
    m.position.copy(l.read);
    if (stacked) {
      const back = Math.max(0, s);
      const gone = Math.max(0, -s);
      // Read slips are dealt off to the left, solid, so two lines never show through each other.
      m.position.x -= gone * (l.readWidth + 1);
      m.position.y += back * l.gap + gone * 0.2;
      m.position.z += -back * 0.35 + Math.min(1, gone * 4) * 0.3;
      m.rotateZ(gone * 0.1);
      m.scale.setScalar(l.readWidth * (1 - back * 0.07));
      u.uOpacity.value = clamp01((2.9 - s) * 1.1);
    } else {
      m.position.y -= s * l.gap;
      m.position.z += near * 0.25;
      m.scale.setScalar(l.readWidth * (0.92 + near * 0.08));
      m.position.x -= ((1 - near) * 0.08 * l.readWidth) / 2; // keep left edges in line
      const out = clamp01((1.6 - Math.abs(s)) / 0.6);
      // While a scout works, the line above clears its airspace and the next one waits.
      u.uOpacity.value = out * (1 - (1 - near) * (s < 0 ? Math.max(clearAir, hushed * 0.5) : hushed * 0.5));
    }
  }

  let hush = 0;
  let clearAir = 0;
  function updateLane(dt: number) {
    if (!still && clock >= 0 && clock < AT.lock) {
      // Two lines go by before the match, each with a beat to read it.
      const steps = laneTo - laneFrom;
      const p = ramp(clock, 0, T.seek) * steps;
      const whole = Math.min(steps - 1, Math.floor(p));
      lane = laneFrom + whole + easeInOut(clamp01((p - whole) / 0.62));
    }
    hush = damp(hush, still || (clock >= AT.lock - 0.3 && !finished) ? 1 : 0, 5, dt);
    clearAir = damp(clearAir, !still && !finished && clock >= AT.lock - 0.3 && clock < AT.drop - 0.3 ? 1 : 0, 5, dt);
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
      seatSlip(line, line.seat - lane, hush);
      if (i === active) {
        line.u.uProgress.value = still || finished ? 1 : easeInOut(ramp(clock, AT.lock + 0.05, T.crouch - 0.1));
      }
      line.u.uEdge.value = damp(line.u.uEdge.value, on ? 1 : 0, 10, dt);
    });
  }

  /** The scout's own target for this frame. Returns how airborne it should look. */
  function flightPoint(out: THREE.Vector3) {
    const bob = Math.sin(time * 5) * 0.05;
    if (clock < AT.peel) swoopPath.getPoint(easeSine(ramp(clock, AT.swoop, T.swoop)), out);
    else if (clock < AT.carry) out.copy(layout.grab);
    else if (clock < AT.drop) carryPath.getPoint(easeSine(ramp(clock, AT.carry, T.carry)), out);
    else if (clock < AT.fly - 0.2) out.copy(hover);
    else if (clock < AT.stored) escortPath.getPoint(easeSine(ramp(clock, AT.fly - 0.2, T.fly + 0.2)), out);
    else homePath.getPoint(easeSine(ramp(clock, AT.stored, AT.home - AT.stored)), out);
    const settled = clock > AT.stored ? 1 - ramp(clock, AT.home - 0.4, 0.4) : ramp(clock, AT.swoop, 0.3);
    out.y += bob * settled;
    return underCeiling(out);
  }

  function updateScouts(dt: number) {
    const l = layout;
    const flying = airborne();
    scouts.forEach((scout, i) => {
      const on = i === active;
      const fly = on && flying;
      const waiting = !still && clock < AT.lock;
      const crouch = on && !still && clock >= AT.lock && clock < AT.swoop;
      const proud = on && (still || finished || clock >= AT.home);

      // Position.
      v2.copy(scout.root.position);
      if (fly) flightPoint(v1);
      else perchOf(i, v1);
      const grip = fly ? 26 : 12;
      scout.root.position.set(
        damp(v2.x, v1.x, grip, dt),
        damp(v2.y, v1.y, grip, dt),
        damp(v2.z, v1.z, grip, dt)
      );
      if (dt > 0) {
        v2.subVectors(scout.root.position, v2).divideScalar(dt);
        scout.velocity.lerp(v2, 1 - Math.exp(-10 * dt));
      }
      const landing = on && !still ? ramp(clock, AT.home, 0.5) : 1;
      scout.air = damp(scout.air, fly && clock < AT.home - 0.25 ? 1 : 0, 9, dt);
      scout.root.scale.setScalar(l.scale * lerp(1, l.flyScale, scout.air));

      // Attention: the lane while waiting, the working scout once one takes off.
      if (on && (still || (proud && landing > 0.4))) look.set(scout.root.position.x - 0.5, scout.root.position.y + 1.3, 20);
      else if (fly && clock >= AT.flare) slotAt(0, 0, look);
      else if (fly && clock >= AT.carry) look.copy(hover).setZ(7);
      else if (!on && (flying || still)) look.copy(still ? l.read : scouts[active].root.position).add(v3.set(0, 0.8, 0));
      else {
        look.copy(l.read);
        // Every few seconds, a quick glance at whoever is watching.
        if (waiting && Math.sin(time * 0.9 + i * 2.3) > 0.86) look.set(scout.root.position.x, scout.root.position.y + 1, 20);
      }
      const dx = look.x - scout.root.position.x;
      const dy = look.y - (scout.root.position.y + 1.3 * l.scale);
      const ahead = Math.max(2.4, look.z - scout.root.position.z + 3.4);
      const yaw = clamp(Math.atan2(dx, ahead), -0.66, 0.66);
      const pitch = clamp(Math.atan2(dy, Math.hypot(dx, ahead)), -0.34, 0.42);
      const scan = waiting ? Math.sin(time * 1.5 + i * 2.1) * 0.1 : 0;
      scout.yaw = damp(scout.yaw, yaw * (fly ? 0.55 : 0.34), 7, dt);
      scout.headYaw = damp(scout.headYaw, yaw * 0.38 + scan, 8, dt);
      scout.headPitch = damp(scout.headPitch, -pitch * 0.8, 8, dt);
      const tilt = waiting ? Math.sin(time * 0.8 + i * 1.9) * 0.16 : proud ? 0.13 : 0;
      scout.headRoll = damp(scout.headRoll, tilt, 5, dt);

      // Body language.
      const eager = waiting || (!on && !still) ? 1 : 0;
      const bounce = eager * Math.abs(Math.sin(time * (on ? 4.4 : 3.1) + i * 1.3));
      const landSquash = on && !still && landing < 1 ? Math.sin(landing * Math.PI) * 0.2 * (1 - landing) * 2 : 0;
      const ready = crouch ? 1 : 0;
      scout.perk = damp(scout.perk, hovered === i && !fly ? 1 : 0, 10, dt);
      scout.squash = damp(scout.squash, ready * 0.2 + eager * (on ? 0.08 : 0.05) - scout.perk * 0.06, 9, dt);
      scout.lean = damp(scout.lean, fly ? clamp(scout.velocity.length() * 0.05, 0, 0.4) : ready * 0.3 + eager * (on ? 0.17 : 0.09), 8, dt);
      const squash = scout.squash + landSquash - bounce * (on ? 0.055 : 0.03);
      scout.body.scale.set(1 + squash * 0.45, 1 - squash, 1 + squash * 0.45);
      scout.root.rotation.set(scout.lean * scout.air, scout.yaw, clamp(-scout.velocity.x * 0.045, -0.32, 0.32) * scout.air);
      scout.body.rotation.x = scout.lean * (1 - scout.air);
      scout.head.rotation.set(scout.headPitch - scout.lean * 0.8, scout.headYaw, scout.headRoll);
      scout.feet.position.set(0, 0.05 * scout.air, -0.2 * scout.air);
      scout.feet.rotation.x = scout.air * 0.45;

      // Arms: loose at the sides, both paws out for the card, up in the air to celebrate.
      const holding = fly && clock >= AT.peel - 0.25 && clock < AT.drop + 0.12;
      const cheer = on && !still && clock >= AT.stored && clock < AT.stored + 2.2 ? 1 : 0;
      const wave = scout.perk * (1 - scout.air);
      scout.reach = damp(scout.reach, holding ? 1 : fly ? 0.45 : ready * 0.35, 12, dt);
      scout.lift = damp(scout.lift, cheer, 9, dt);
      scout.arms.forEach((arm, n) => {
        arm.position.z = scout.reach * 0.15; // clear of the tummy
        const up = n ? Math.max(scout.lift, wave) : scout.lift;
        const idle = Math.sin(time * 2.2 + i + n * 2) * 0.05 * eager;
        arm.rotation.set(
          lerp(lerp(-0.28, -1.2, scout.reach), -0.35, up) + idle,
          0,
          lerp(lerp(0.3, 0.02, scout.reach), 2.3, up) + Math.sin(time * 11) * 0.2 * up
        );
      });

      // Ears: perked and turning towards whatever is being said, laid back in the wind.
      const wind = scout.air * clamp01(scout.velocity.length() * 0.12);
      scout.earBack = damp(scout.earBack, wind, 9, dt);
      scout.ears.forEach((ear, n) => {
        const side = n ? 1 : -1;
        const swivel = waiting ? Math.sin(time * 1.9 + i * 1.7 + n * 1.3) * 0.2 - 0.08 : 0;
        const twitch = still ? 0 : Math.max(0, Math.sin(time * 1.3 + i * 2.6 + n * 1.9)) ** 24 * Math.sin(time * 38) * 0.12;
        ear.rotation.set(
          0.08 * ready - 0.08 - scout.earBack * 0.6,
          side * 0.2 + swivel,
          -side * (0.3 + scout.earBack * 0.4 - ready * 0.1 - scout.perk * 0.08) + twitch
        );
      });

      // Tail: curled up beside the body and wagging; in the air it streams out behind.
      const speed = scout.velocity.length();
      const stream = clamp01(scout.air * (0.45 + speed * 0.1));
      const away = clamp(-scout.velocity.x * 0.35, -1, 1);
      scout.sweep = damp(scout.sweep, fly && Math.abs(away) > 0.25 ? away : scout.tailSide, 5, dt);
      scout.wag = damp(scout.wag, still ? 0 : cheer ? 1.25 : fly ? 0.35 : crouch ? 0.3 : on ? 1 : 0.6, 6, dt);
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

    if (flying && !paused && clock < AT.home - 0.25) {
      trail += dt;
      if (trail > 0.055) {
        trail = 0;
        addBead(v1.copy(scouts[active].root.position).add(v2.set(0, 0.35, -0.5)), 0.045, 1.1, nextBead % 2);
      }
    }
  }

  /** The quote: peeled off the transcript, held out in both paws, dropped into its gate. */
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
    left.updateWorldMatrix(true, false);
    right.updateWorldMatrix(true, false);
    left.getWorldPosition(v1);
    right.getWorldPosition(v2);
    const tilt = Math.atan2(v2.y - v1.y, v2.x - v1.x);
    const hang = w / SLIP_ASPECT / 2 - 0.05 * l.scale;
    const depth = Math.min(v1.z, v2.z) + 0.02;
    const held = v1
      .lerp(v2, 0.5)
      .add(v3.set(Math.sin(tilt) * hang, -Math.cos(tilt) * hang, 0))
      .setZ(depth + Math.sin(PITCH) * hang);
    const line = lines[active].mesh;
    const peel = easeSine(ramp(clock, AT.peel, T.peel + 0.25));
    const fall = ramp(clock, AT.drop, T.drop);
    m.position.copy(line.position).lerp(held, peel);
    m.position.z += Math.sin(peel * Math.PI) * 0.4;
    m.scale.setScalar(lerp(l.readWidth, w, peel));
    const swing = tilt * peel * (1 - fall);
    m.quaternion.copy(facing).multiply(q1.setFromEuler(e1.set(0, 0, swing)));
    if (fall > 0) {
      // Out in front of the arch first, then straight back through it.
      const k = easeSine(fall);
      v2.copy(gate).setZ(gate.z + 1.4);
      v3.copy(m.position).lerp(v2, easeOut(clamp01(fall / 0.6)));
      m.position.copy(v3);
      m.position.z = lerp(m.position.z, gate.z - 0.3, easeIn(ramp(fall, 0.35, 0.65)));
      m.scale.setScalar(lerp(w, 1.3 * l.scale, k));
    }
    u.uEdge.value = 1;
    u.uProgress.value = 1;
    u.uClip.value = l.pads[active].z + (GATE_Z - 0.14) * l.scale;
  }

  function updatePayloads(dt: number) {
    const l = layout;
    payloads.forEach((pair, rule) => {
      pair.forEach((slip, side) => {
        const { mesh: m, u } = slip;
        // Stacked slots fill from the bottom, so no card passes over one already filed.
        const start = AT.fly + (l.kind === 'wide' ? 1 - side : side) * T.stagger;
        const flying = !still && rule === active && !finished && clock >= start && !landed[side];
        if (flying) {
          const p = ramp(clock, start, T.fly);
          flights[side].getPoint(easeInOut(p), m.position);
          m.visible = true;
          const w = lerp(1.1 * l.scale, l.slotWidth, easeInOut(ramp(p, 0.3, 0.7)));
          m.scale.setScalar(w);
          q2.copy(board.quaternion);
          m.quaternion
            .copy(facing)
            .slerp(q2, p)
            .multiply(q1.setFromEuler(e1.set(Math.sin(p * Math.PI) * 0.14, 0, Math.sin(p * Math.PI) * -0.07)));
          u.uOpacity.value = 1;
          u.uEdge.value = 1 - ramp(p, 0.6, 0.4);
          u.uClip.value = p < 0.5 ? l.pads[active].z + (GATE_Z - 0.14) * l.scale : -100;
          if (p >= 1) {
            landed[side] = true;
            seated[side] = rule;
            slots[side].flash = 1;
            slots[side].badge.getWorldPosition(v1);
            for (let n = 0; n < 9; n++) addBead(v1, 0.05, 0.6, n % 3 ? 2 : 0, 2);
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
        u.uClip.value = -100;
      });
    });
  }

  function updatePads(dt: number) {
    pads.forEach((pad, i) => {
      const on = i === active;
      const matched = on && (still || clock >= AT.lock);
      pad.heat = damp(pad.heat, matched ? 1 : on ? 0.45 : 0, 6, dt);
      const open = on && !still && clock >= AT.drop && clock < AT.fly + T.stagger + 0.35;
      pad.flare = damp(pad.flare, open ? 1 : 0, open ? 9 : 4, dt);
      pad.niche.color.copy(NICHE).lerp(NICHE_ON, pad.heat).lerp(NICHE_HOT, pad.flare);
      pad.niche.emissiveIntensity = pad.heat * 0.04 + pad.flare * 0.16;
      for (const line of [pad.inlay, pad.trim]) {
        line.color.copy(NICHE).lerp(NICHE_HOT, pad.heat);
        line.emissiveIntensity = pad.heat * 0.1 + pad.flare * 0.15;
      }
      pad.group.scale.setScalar(layout.scale * (1 + pad.flare * 0.02));
      // Listening: thin rings, flat on the pad and never past its edge.
      pad.rings.forEach((ring, n) => {
        const p = (time * (on ? 0.42 : 0.24) + n / pad.rings.length + i * 0.13) % 1;
        ring.scale.setScalar(lerp(0.42, 0.84, p));
        ring.material.opacity = Math.sin(p * Math.PI) * (on ? 0.75 : 0.5);
        ring.material.color.copy(QUIET_RING).lerp(signalColor, clamp01(pad.heat * 1.6));
      });
    });
  }

  function updateSlots(dt: number) {
    slots.forEach((slot, side) => {
      slot.flash = damp(slot.flash, 0, 4, dt);
      slot.done = damp(slot.done, seated[side] >= 0 ? 1 : 0, seated[side] >= 0 ? 10 : 16, dt);
      slot.badge.scale.setScalar(slot.done < 0.02 ? 0.0001 : slot.done * (1 + slot.flash * 0.35));
      slot.lip.color.set('#dcc8ae').lerp(beadColors[2], slot.done);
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

  function place(label: HTMLElement, world: THREE.Vector3, dx = 0, dy = 0, edge = 0) {
    v3.copy(world).project(camera);
    let x = (v3.x * 0.5 + 0.5) * view.w + dx;
    let y = (-v3.y * 0.5 + 0.5) * view.h + dy;
    if (edge) {
      x = clamp(x, edge, view.w - edge);
      y = Math.max(y, 34);
    }
    label.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  function updateOverlay() {
    const l = layout;
    place(labels.source, v1.set(l.read.x - l.readWidth / 2, l.sourceY, l.read.z));
    // One shared depth, so the three names sit on one line.
    l.pads.forEach((pad, i) => place(labels.rules[i], v1.set(pad.x, pad.y, 0.12 + 1.05 * l.scale), 0, 6));
    const perched = scouts[active].air < 0.4;
    if (perched) v1.copy(l.pads[active]).add(v2.set(0, GATE_TOP * l.scale, GATE_Z * l.scale));
    else v1.copy(scouts[active].root.position).add(v2.set(0, SCOUT_HEIGHT * l.scale * l.flyScale, 0));
    place(labels.agent, v1, 0, -10, 64);
    labels.agent.style.opacity = perched || clock >= AT.home ? '1' : '0';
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
    if (crossed(AT.flare)) {
      setBeat('match');
      v2.copy(gate).setZ(gate.z + 0.5);
      for (let n = 0; n < 14; n++) addBead(v2, 0.06, 0.8, n % 2, 3.4);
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
    updatePads(simDt);
    updateScouts(simDt);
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

  function pickPad(event: PointerEvent) {
    const rect = host.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointer, camera);
    const [first] = raycaster.intersectObjects(
      pads.map((p) => p.hit),
      false
    );
    return first ? pads.findIndex((p) => p.hit === first.object) : -1;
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
      hovered = pickPad(event);
      host.style.cursor = hovered >= 0 ? 'pointer' : '';
    }
  }
  function endDrag(event: PointerEvent) {
    if (event.pointerId !== dragging.id) return;
    dragging.id = -1;
    if (!dragging.moved && event.type === 'pointerup') {
      const rule = pickPad(event);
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
      // Two slots for the rule being worked on, so they start empty every time.
      seated = [-1, -1];
      landed = [false, false];
      laneFrom = Math.round(lane);
      laneTo = laneFrom + 2;
      lines[rule].seat = laneTo;
      lines[rule].u.uProgress.value = 0;
      carried.u.uMap.value = quoteArt[rule].map;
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
