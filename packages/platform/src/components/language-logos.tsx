/*
 * The marks on the language tiles of the home page (language-strip.tsx), drawn here as small SVGs on a 100 x 100 face so
 * no icon package is needed. Each is a plain, flat rendering of the language's well known mark.
 */

import type { ReactNode } from "react";

const word = { fontFamily: "inherit", fontWeight: 800 } as const;

/* The Rust gear: a ring with sixteen teeth. */
const TEETH = Array.from({ length: 16 }, (_, i) => i * 22.5);

export const LOGOS: Record<string, ReactNode> = {
  TypeScript: (
    <>
      <rect x="4" y="4" width="92" height="92" rx="10" fill="#3178c6" />
      <text x="91" y="88" textAnchor="end" fontSize="42" letterSpacing="-2" fill="#ffffff" style={word}>
        TS
      </text>
    </>
  ),
  JavaScript: (
    <>
      <rect x="4" y="4" width="92" height="92" rx="10" fill="#f7df1e" />
      <text x="91" y="88" textAnchor="end" fontSize="42" letterSpacing="-2" fill="#111111" style={word}>
        JS
      </text>
    </>
  ),
  React: (
    <g fill="none" stroke="#61dafb" strokeWidth="4.5">
      <ellipse cx="50" cy="50" rx="40" ry="15.5" />
      <ellipse cx="50" cy="50" rx="40" ry="15.5" transform="rotate(60 50 50)" />
      <ellipse cx="50" cy="50" rx="40" ry="15.5" transform="rotate(120 50 50)" />
      <circle cx="50" cy="50" r="8" fill="#61dafb" stroke="none" />
    </g>
  ),
  Vue: (
    <g transform="translate(18 23) scale(0.25)">
      <path d="M0 0 L128 220.8 L256 0 H204.8 L128 132.5 L51.2 0 Z" fill="#41b883" />
      <path d="M51.2 0 L128 132.5 L204.8 0 H158.7 L128 51.2 L97.9 0 Z" fill="#34495e" />
    </g>
  ),
  Python: (
    <g transform="translate(14 14) scale(0.72)">
      <path d="M50 4C36 4 30 8 30 16V26H51V30H18C9 30 4 37 4 50S9 70 17 70H24V59C24 51 30 45 38 45H60C67 45 72 40 72 33V16C72 9 65 4 50 4Z" fill="#3776ab" />
      <path
        d="M50 4C36 4 30 8 30 16V26H51V30H18C9 30 4 37 4 50S9 70 17 70H24V59C24 51 30 45 38 45H60C67 45 72 40 72 33V16C72 9 65 4 50 4Z"
        fill="#ffd43b"
        transform="rotate(180 50 50)"
      />
      <circle cx="39" cy="14" r="3.6" fill="#ffffff" />
      <circle cx="61" cy="86" r="3.6" fill="#ffffff" />
    </g>
  ),
  Go: (
    <g fill="#00add8">
      <rect x="6" y="39" width="18" height="4.5" rx="2.25" />
      <rect x="10" y="48" width="14" height="4.5" rx="2.25" />
      <rect x="4" y="57" width="20" height="4.5" rx="2.25" />
      <text x="60" y="65" textAnchor="middle" fontSize="40" fontStyle="italic" letterSpacing="-1" style={{ ...word, fontWeight: 900 }}>
        GO
      </text>
    </g>
  ),
  Java: (
    <g strokeLinecap="round">
      <path d="M44 44C38 38 50 33 44 26C40 20 46 16 48 12" fill="none" stroke="#e76f00" strokeWidth="4.5" />
      <path d="M55 44C51 39 59 35 55 29" fill="none" stroke="#e76f00" strokeWidth="4.5" />
      <path d="M28 50H66V62C66 74 58 80 47 80S28 74 28 62Z" fill="#5382a1" />
      <path d="M66 54C79 54 79 69 63 71" fill="none" stroke="#5382a1" strokeWidth="5" />
      <ellipse cx="47" cy="87" rx="27" ry="4.2" fill="#5382a1" />
    </g>
  ),
  Kotlin: (
    <>
      <defs>
        <linearGradient id="mk-kt" x1="82" y1="18" x2="18" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#e44857" />
          <stop offset="0.47" stopColor="#c711e1" />
          <stop offset="1" stopColor="#7f52ff" />
        </linearGradient>
      </defs>
      <path d="M18 18H82L50 50L82 82H18Z" fill="url(#mk-kt)" />
    </>
  ),
  "C#": (
    <g>
      <path d="M50 13L50 87L18 68.5V31.5Z" fill="#9b4f96" />
      <path d="M50 13L82 31.5V68.5L50 87Z" fill="#68217a" />
      <path d="M50 50L82 68.5L50 87L18 68.5Z" fill="#561d68" />
      <text x="50" y="59" textAnchor="middle" fontSize="27" fill="#ffffff" style={word}>
        C#
      </text>
    </g>
  ),
  PHP: (
    <g>
      <ellipse cx="50" cy="50" rx="42" ry="23" fill="#8892bf" />
      <text x="50" y="60" textAnchor="middle" fontSize="29" fontStyle="italic" letterSpacing="-1" fill="#232531" style={word}>
        php
      </text>
    </g>
  ),
  Rust: (
    <g fill="#f46623">
      {TEETH.map((a) => (
        <rect key={a} x="46.5" y="11" width="7" height="10" rx="1.5" transform={`rotate(${a} 50 50)`} />
      ))}
      <circle cx="50" cy="50" r="30" fill="none" stroke="#f46623" strokeWidth="8" />
      <text x="50" y="62" textAnchor="middle" fontSize="34" style={word}>
        R
      </text>
    </g>
  ),
};
