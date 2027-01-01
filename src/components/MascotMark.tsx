/**
 * Pip, the Signal Fox, and the Scout Squad.
 *
 * Drawn on a 64 unit grid. The favicon in index.html uses the same shapes, so change both.
 */

const INK = '#0F172A';
const CREAM = '#FFFBF5';
const SIGNAL = '#F97316';
/** Shaded fur: the far side of a tail, behind a leg. */
const EMBER = '#EA580C';
const BLUSH = '#FDBA8C';
/** Warmer than CREAM, so a tail tip still shows on a cream page. */
const TIP = '#FFE3C7';

/** Ears, cheek fluff and chin in one silhouette. */
const HEAD =
  'M10.6 6.2C11.4 3.6 14.4 2.9 16.4 4.7L26.6 13.9C30.1 13.1 33.9 13.1 37.4 13.9L47.6 4.7C49.6 2.9 52.6 3.6 53.4 6.2C55.1 11.8 55.8 17.6 55.4 23.2C57.5 26.5 59.4 30.3 60.5 34.2C61.1 36.3 60 38 58.1 38.4C56.2 50.2 45 59.5 32 59.5C19 59.5 7.8 50.2 5.9 38.4C4 38 2.9 36.3 3.5 34.2C4.6 30.3 6.5 26.5 8.6 23.2C8.2 17.6 8.9 11.8 10.6 6.2Z';
const INNER_EARS =
  'M14.6 10.6C14.9 9.3 16.3 8.9 17.3 9.8L23 15C19.2 16.6 16 18.8 13.6 21.6C13.3 17.8 13.7 14 14.6 10.6ZM49.4 10.6C49.1 9.3 47.7 8.9 46.7 9.8L41 15C44.8 16.6 48 18.8 50.4 21.6C50.7 17.8 50.3 14 49.4 10.6Z';
/** Both cheeks and the muzzle, dipping under the nose bridge. */
const CHEEKS =
  'M8.9 40.6C8.7 39.3 9.3 38.4 10.5 38C16.4 36.1 22.4 37.2 26 40.6C28.2 42.7 30 43.4 32 43.4C34 43.4 35.8 42.7 38 40.6C41.6 37.2 47.6 36.1 53.5 38C54.7 38.4 55.3 39.3 55.1 40.6C52.8 49.8 43.2 56.6 32 56.6C20.8 56.6 11.2 49.8 8.9 40.6Z';
const NOSE = 'M32 39.6C34.6 39.6 36.5 40.7 36.5 42.5C36.5 44.5 34 46.5 32 46.5C30 46.5 27.5 44.5 27.5 42.5C27.5 40.7 29.4 39.6 32 39.6Z';
const SMILE = 'M32 46V48.4C31.2 51.2 27.6 51.3 26.6 48.8M32 48.4C32.8 51.2 36.4 51.3 37.4 48.8';

interface MarkProps {
  className?: string;
  /** Leave out when the name is already written next to the mark. */
  title?: string;
}

/** Shared by the logo and the scouts. `dx` slides the face to look sideways. */
function FoxHead({ dx = 0 }: { dx?: number }) {
  return (
    <>
      <path d={HEAD} fill={SIGNAL} />
      <path d={INNER_EARS} fill={CREAM} />
      <path d={CHEEKS} fill={CREAM} />
      <g transform={dx ? `translate(${dx} 0)` : undefined}>
        <ellipse cx="15.6" cy="44" rx="3.4" ry="2.5" fill={BLUSH} />
        <ellipse cx="48.4" cy="44" rx="3.4" ry="2.5" fill={BLUSH} />
        <ellipse cx="20.6" cy="31.4" rx="3" ry="3.6" fill={INK} />
        <ellipse cx="43.4" cy="31.4" rx="3" ry="3.6" fill={INK} />
        <circle cx="21.7" cy="30" r="1.15" fill={CREAM} />
        <circle cx="44.5" cy="30" r="1.15" fill={CREAM} />
        <path d={NOSE} fill={INK} />
        <path d={SMILE} fill="none" stroke={INK} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </>
  );
}

/** Pip's head: the SignalFill logo. */
export function MascotMark({ className = 'w-8 h-8', title }: MarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <FoxHead />
    </svg>
  );
}

const WAG = `
@media (prefers-reduced-motion: no-preference) {
  .sf-fox-tail { animation: sf-fox-wag 1.5s ease-in-out infinite alternate; }
  @keyframes sf-fox-wag { from { transform: rotate(-5deg); } to { transform: rotate(9deg); } }
}`;

interface ScoutProps extends MarkProps {
  /** Which way the scout is looking. */
  look?: 'left' | 'ahead' | 'right';
  /** Which side the tail is on. */
  tail?: 'left' | 'right';
  /** Seconds into the wag, so neighbours are out of step. */
  offset?: number;
}

/** One of the Scout Squad: a whole mini fox with its neckerchief on. */
export function ScoutMark({ className = 'w-14', title, look = 'ahead', tail = 'right', offset = 0 }: ScoutProps) {
  const dx = look === 'left' ? -1.4 : look === 'right' ? 1.4 : 0;
  return (
    <svg
      viewBox="0 0 84 84"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <style href="sf-fox-wag" precedence="default">
        {WAG}
      </style>
      <g transform={tail === 'left' ? 'translate(84 0) scale(-1 1)' : undefined}>
        <g className="sf-fox-tail" style={{ transformOrigin: '50px 75px', animationDelay: `${-offset}s` }}>
          <path d="M48 78C60 80.5 73.5 76 77.4 65C80.2 57 78.2 48.6 73 43.4C71.6 42 69.6 42.6 69.2 44.6C68 51 63.5 52.6 61.8 58.6C60.2 64.4 55.5 68 48 68.6Z" fill={EMBER} />
          <path d="M79 57.4C78.3 51.8 76.2 46.6 73 43.4C71.6 42 69.6 42.6 69.2 44.6C68.3 49.4 65.5 51.5 63.5 54.8L67.3 54.2L69.9 57.8L73.6 55.2Z" fill={TIP} stroke={TIP} strokeWidth="0.7" />
        </g>
      </g>
      <path d="M26 62C26 48 58 48 58 62C58 74 52.6 80.5 42 80.5C31.4 80.5 26 74 26 62Z" fill={SIGNAL} />
      <path d="M33.4 65C33.4 56 50.6 56 50.6 65C50.6 73 47.4 78 42 78C36.6 78 33.4 73 33.4 65Z" fill={CREAM} />
      <ellipse cx="34.4" cy="79.4" rx="5.4" ry="3.4" fill={INK} />
      <ellipse cx="49.6" cy="79.4" rx="5.4" ry="3.4" fill={INK} />
      <path d="M27 53C35 59.4 49 59.4 57 53L56 59.4C52 61.8 47.6 62.9 44.6 63.1L42 68.6L39.4 63.1C36.4 62.9 32 61.8 28 59.4Z" fill={INK} />
      <circle cx="42" cy="61.4" r="2.5" fill={SIGNAL} />
      <g transform="translate(13.2 1) scale(0.9)">
        <FoxHead dx={dx} />
      </g>
    </svg>
  );
}

/** Three scouts side by side, tails going, all ears. */
export function MascotSquad({ className = 'flex items-end gap-1' }: { className?: string }) {
  return (
    <div aria-hidden="true" className={className}>
      <ScoutMark look="right" tail="left" className="w-17" />
      <ScoutMark offset={0.9} className="w-20" />
      <ScoutMark look="left" offset={0.4} className="w-17" />
    </div>
  );
}
