import { useId } from 'react';
import { pictureAvatar } from '../avatars.ts';
// The Nighttime Ninja mascot: a cute, soft-shaded kawaii masked raccoon chef in plain SVG.

export const AVATARS = ['classic', 'chef', 'bandana', 'glasses', 'baker', 'ninja', 'grill', 'sushi'] as const;
export type Avatar = (typeof AVATARS)[number];

export const AVATAR_LABELS: Record<Avatar, string> = {
  classic: 'Classic', chef: 'Head Chef', bandana: 'Bandit', glasses: 'Professor',
  baker: 'Baker', ninja: 'Ninja', grill: 'Grill Master', sushi: 'Sushi Chef',
};

function Head({ variant, uid }: { variant: Avatar; uid: string }) {
  const furGrad = `nn-fur-${uid}`;
  const earGrad = `nn-ear-${uid}`;
  const maskGrad = `nn-mask-${uid}`;
  const muzzleGrad = `nn-muzzle-${uid}`;
  const blushGrad = `nn-blush-${uid}`;

  return (
    <g>
      <defs>
        <radialGradient id={furGrad} cx="50%" cy="38%" r="60%">
          <stop offset="0%" stopColor="#a4acd8" />
          <stop offset="65%" stopColor="#828ab8" />
          <stop offset="100%" stopColor="#6b72a0" />
        </radialGradient>
        <radialGradient id={earGrad} cx="50%" cy="45%" r="55%">
          <stop offset="0%" stopColor="#9aa2cf" />
          <stop offset="100%" stopColor="#6c73a1" />
        </radialGradient>
        <linearGradient id={maskGrad} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#2a2f40" />
          <stop offset="100%" stopColor="#1b1f2b" />
        </linearGradient>
        <radialGradient id={muzzleGrad} cx="50%" cy="40%" r="60%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#e4ecf3" />
        </radialGradient>
        <radialGradient id={blushGrad} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f48fa4" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#f48fa4" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* round kawaii ears */}
      <circle cx="30" cy="39" r="14" fill={`url(#${earGrad})`} />
      <circle cx="90" cy="39" r="14" fill={`url(#${earGrad})`} />
      <circle cx="30" cy="40" r="8" fill="#f0cdd6" />
      <circle cx="90" cy="40" r="8" fill="#f0cdd6" />

      {/* soft rounded head */}
      <ellipse cx="60" cy="66" rx="40" ry="33" fill={`url(#${furGrad})`} />

      {/* forehead stripe */}
      <path d="M60 35 q-4.2 10 0 21 q4.2 -11 0 -21z" fill="#59608c" opacity="0.85" />

      {/* soft eyebrows */}
      <path d="M35 49 q8 -3.5 15 -0.5" stroke="#eef2fa" strokeWidth="2.3" strokeLinecap="round" fill="none" opacity="0.9" />
      <path d="M70 48.5 q7 -3 15 0.5" stroke="#eef2fa" strokeWidth="2.3" strokeLinecap="round" fill="none" opacity="0.9" />

      {/* bandit mask */}
      <path
        d="M22 61 c0 -11 14 -17 26 -14 c5 1.3 8.5 4.2 12 4.2 c3.5 0 7 -2.9 12 -4.2 c12 -3 26 3 26 14 c0 12 -11 16 -22 14.5 c-6.5 -0.9 -11 -4.5 -16 -4.5 c-5 0 -9.5 3.6 -16 4.5 c-11 1.5 -22 -2.5 -22 -14.5z"
        fill={`url(#${maskGrad})`}
      />

      {/* headbands */}
      {variant === 'ninja' && (
        <g>
          <path d="M21 43 q39 -6 78 0 v8 q-39 -6 -78 0z" fill="#1d2d50" />
          <path d="M98 45 l17 -7 l-4 8 l6 6 l-19 -2z" fill="#1d2d50" />
          <circle cx="60" cy="44" r="3.2" fill="#46ead8" />
        </g>
      )}
      {variant === 'sushi' && (
        <g>
          <path d="M21 42 q39 -5 78 0 v8 q-39 -5 -78 0z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="0.8" />
          <circle cx="60" cy="43.5" r="3.6" fill="#e63946" />
        </g>
      )}
      {variant === 'grill' && (
        <path d="M21 42 q39 -5 78 0 v8 q-39 -5 -78 0z" fill="#f97316" />
      )}

      {/* muzzle & cheeks */}
      <ellipse cx="60" cy="79.5" rx="26.5" ry="18.5" fill={`url(#${muzzleGrad})`} />
      <circle cx="38" cy="77" r="7.5" fill={`url(#${blushGrad})`} />
      <circle cx="82" cy="77" r="7.5" fill={`url(#${blushGrad})`} />

      {/* glossy kawaii eyes */}
      <g>
        <circle cx="43.5" cy="61.5" r="7.2" fill="#ffffff" />
        <circle cx="76.5" cy="61.5" r="7.2" fill="#ffffff" />
        <circle cx="44.2" cy="62" r="5" fill="#2c315c" />
        <circle cx="75.8" cy="62" r="5" fill="#2c315c" />
        <circle cx="44.2" cy="62.2" r="3.1" fill="#15182e" />
        <circle cx="75.8" cy="62.2" r="3.1" fill="#15182e" />
        <circle cx="42.4" cy="59.6" r="2.1" fill="#ffffff" />
        <circle cx="74" cy="59.6" r="2.1" fill="#ffffff" />
        <circle cx="46.2" cy="64" r="1" fill="#ffffff" opacity="0.85" />
        <circle cx="77.8" cy="64" r="1" fill="#ffffff" opacity="0.85" />
      </g>

      {/* professor glasses */}
      {variant === 'glasses' && (
        <g fill="none" stroke="#eab308" strokeWidth="2.4">
          <circle cx="43.5" cy="61.5" r="10.5" fill="rgba(255,255,255,0.08)" />
          <circle cx="76.5" cy="61.5" r="10.5" fill="rgba(255,255,255,0.08)" />
          <path d="M54 60.5 q6 -3.5 12 0" strokeLinecap="round" />
        </g>
      )}

      {/* button nose & cute :3 smile */}
      <ellipse cx="60" cy="74.5" rx="5.5" ry="3.8" fill="#1e222e" />
      <ellipse cx="58.4" cy="73.3" rx="1.8" ry="0.9" fill="#ffffff" opacity="0.65" />
      <path d="M60 78.2 v3" stroke="#2c2424" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M52 82 q4 4.2 8 0 q4 4.2 8 0"
        stroke="#2c2424"
        strokeWidth="2.1"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* baker flour dust */}
      {variant === 'baker' && (
        <g fill="#ffffff" opacity="0.85">
          <circle cx="35" cy="82" r="2.5" />
          <circle cx="85" cy="80" r="2.1" />
          <circle cx="81" cy="86" r="1.4" />
        </g>
      )}

      {/* chef toque */}
      {(variant === 'chef' || variant === 'grill') && (
        <g>
          <path d="M35 20 h50 v17 a6 6 0 0 1 -6 4 h-38 a6 6 0 0 1 -6 -4z" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
          <circle cx="41" cy="17" r="11" fill="#ffffff" />
          <circle cx="60" cy="11" r="13.5" fill="#ffffff" />
          <circle cx="79" cy="17" r="11" fill="#ffffff" />
          <path d="M35 34 h50" stroke="#e2e8f0" strokeWidth="2" />
        </g>
      )}

      {/* baker beret */}
      {variant === 'baker' && (
        <g>
          <path d="M29 38 q31 -25 62 0 z" fill="#f9cbd6" />
          <rect x="27" y="34" width="66" height="7" rx="3.5" fill="#ec8fa5" />
        </g>
      )}

      {/* bandit neckerchief */}
      {variant === 'bandana' && (
        <path d="M36 96 q24 14 48 0 l-24 17z" fill="#e63946" />
      )}

      {/* classic cyan collar gem */}
      {variant === 'classic' && (
        <g>
          <path d="M46 97 q14 6 28 0" stroke="#5b64c9" strokeWidth="3.2" fill="none" strokeLinecap="round" />
          <circle cx="60" cy="100.5" r="4.2" fill="#46ead8" />
          <circle cx="58.7" cy="99.2" r="1.3" fill="#ffffff" opacity="0.8" />
        </g>
      )}
    </g>
  );
}

export function RaccoonAvatar({ variant = 'classic', size = 48, title }: { variant?: string; size?: number; title?: string }) {
  const uid = useId().replace(/:/g, '');
  const pic = pictureAvatar(variant);
  if (pic) {
    return (
      <img
        src={pic.url}
        alt={title ?? pic.label}
        width={size}
        height={size}
        style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', display: 'block', background: 'var(--surface-2)' }}
      />
    );
  }
  const v = (AVATARS as readonly string[]).includes(variant) ? (variant as Avatar) : 'classic';
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={title ?? `${AVATAR_LABELS[v]} raccoon`}>
      <Head variant={v} uid={uid} />
    </svg>
  );
}

/** The raccoon at the stove, for the dashboard. Steam is animated in CSS. */
export function KitchenScene({ variant = 'chef' }: { variant?: string }) {
  const uid = useId().replace(/:/g, '');
  const v = (AVATARS as readonly string[]).includes(variant) ? (variant as Avatar) : 'chef';
  return (
    <svg viewBox="0 0 360 220" className="kitchen-scene" role="img" aria-label="A raccoon chef cooking at the stove">
      <defs>
        <pattern id={`tiles-${uid}`} width="30" height="30" patternUnits="userSpaceOnUse">
          <rect width="30" height="30" fill="var(--scene-wall)" />
          <path d="M30 0 V30 H0" fill="none" stroke="var(--scene-grout)" strokeWidth="2" />
        </pattern>
        <radialGradient id={`body-${uid}`} cx="50%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#9da5d2" />
          <stop offset="65%" stopColor="#7e86b4" />
          <stop offset="100%" stopColor="#656d9b" />
        </radialGradient>
        <clipPath id={`tail-clip-${uid}`}>
          <path d="M84 188 c-24 2 -46 -12 -52 -36 c-5 -20 4 -42 18 -46 c13 -4 24 8 22 26 c-1 14 6 28 20 34 z" />
        </clipPath>
      </defs>
      <rect width="360" height="220" fill={`url(#tiles-${uid})`} />
      {/* window with crescent moon & stars */}
      <rect x="248" y="18" width="90" height="68" rx="8" fill="#172036" stroke="var(--scene-counter)" strokeWidth="5" />
      <circle cx="310" cy="40" r="12" fill="#fde68a" />
      <circle cx="304" cy="37" r="11" fill="#172036" />
      <circle cx="268" cy="34" r="1.6" fill="#e0f2fe" />
      <circle cx="285" cy="62" r="1.3" fill="#e0f2fe" />
      <circle cx="324" cy="70" r="1.5" fill="#46ead8" />
      {/* counter and stove */}
      <rect x="0" y="168" width="360" height="52" fill="var(--scene-counter)" />
      <rect x="150" y="150" width="140" height="20" rx="5" fill="#2b3040" />
      <ellipse cx="220" cy="150" rx="34" ry="5" fill="#fb923c" opacity="0.85" />
      {/* pan */}
      <rect x="282" y="132" width="58" height="7" rx="3.5" fill="#222633" />
      <ellipse cx="230" cy="138" rx="52" ry="12" fill="#222633" />
      <ellipse cx="230" cy="134" rx="46" ry="8" fill="#3b4254" />
      <circle cx="214" cy="133" r="6" fill="#fbbf24" />
      <circle cx="236" cy="131" r="5" fill="#fb7185" />
      <circle cx="250" cy="135" r="5" fill="#4ade80" />
      {/* steam */}
      <g className="steam" stroke="var(--scene-steam)" strokeWidth="4" fill="none" strokeLinecap="round">
        <path d="M212 118 q-8 -12 0 -24 q8 -12 0 -24" />
        <path d="M232 116 q-8 -12 0 -24 q8 -12 0 -24" />
        <path d="M252 118 q-8 -12 0 -24 q8 -12 0 -24" />
      </g>
      {/* fluffy curved striped raccoon tail */}
      <g clipPath={`url(#tail-clip-${uid})`}>
        <path d="M84 188 c-24 2 -46 -12 -52 -36 c-5 -20 4 -42 18 -46 c13 -4 24 8 22 26 c-1 14 6 28 20 34 z" fill="#828ab8" />
        <path d="M22 100 h58 v24 h-58 z" fill="#252a38" />
        <path d="M22 132 l56 -10 v10 l-56 10 z" fill="#252a38" />
        <path d="M26 154 l54 -10 v10 l-54 10 z" fill="#252a38" />
        <path d="M36 174 l50 -8 v10 l-50 8 z" fill="#252a38" />
      </g>
      {/* tapered raccoon feet */}
      <ellipse cx="94" cy="202" rx="12" ry="7" fill="#252a38" />
      <ellipse cx="126" cy="202" rx="12" ry="7" fill="#252a38" />
      {/* pear-shaped raccoon torso (narrow shoulders, soft hips) */}
      <path d="M86 116 c-9 18 -14 42 -11 64 c3 16 14 23 35 23 c21 0 32 -7 35 -23 c3 -22 -2 -46 -11 -64 z" fill={`url(#body-${uid})`} />
      <ellipse cx="110" cy="144" rx="20" ry="22" fill="#eef4f8" />
      {/* left arm & paw */}
      <path d="M85 128 q-14 18 -9 34" stroke="#7c84b2" strokeWidth="12" strokeLinecap="round" fill="none" />
      <circle cx="76" cy="163" r="7" fill="#252a38" />
      {/* fitted chef apron with straps & pocket */}
      <path d="M90 120 q20 8 40 0" stroke="var(--primary)" strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M89 132 h42 l6 54 q-27 10 -54 0 z" fill="var(--primary)" />
      <path d="M77 156 q10 4 14 0 M129 156 q10 4 14 0" stroke="var(--primary)" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      <rect x="97" y="154" width="26" height="16" rx="4" fill="rgba(255,255,255,.35)" />
      {/* right arm & paw holding spatula toward pan */}
      <path d="M134 128 q24 14 48 -4" stroke="#7c84b2" strokeWidth="12" strokeLinecap="round" fill="none" />
      <rect x="184" y="102" width="6" height="32" rx="3" fill="#7a4e2d" transform="rotate(35 187 118)" />
      <rect x="193" y="109" width="18" height="12" rx="2.5" fill="#cbd5e1" transform="rotate(35 202 115)" />
      <circle cx="182" cy="124" r="7.5" fill="#252a38" />
      <g transform="translate(50 18) scale(1)">
        <Head variant={v} uid={uid} />
      </g>
    </svg>
  );
}
