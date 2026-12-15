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
  Svelte: (
    <g transform="translate(22 8)">
      <path
        d="M50.5 12.2C44.4 3.4 32.3.8 23.5 6.4L8.1 16.2C3.9 18.9 1 23.2.2 28.1c-.7 4.1 0 8.3 1.9 12-1.3 2-2.2 4.2-2.6 6.6-.8 5 .4 10.1 3.3 14.2 6.1 8.8 18.2 11.4 27 5.8L45.2 57c4.2-2.7 7.1-7 7.9-11.9.7-4.1 0-8.3-1.9-12 1.3-2 2.2-4.2 2.6-6.6.8-5-.4-10.1-3.3-14.3z"
        fill="#ff3e00"
        transform="scale(1.05 1.2)"
      />
      <path
        d="M21.9 66.6c-5 1.3-10.2-.7-13.1-4.9-1.8-2.5-2.5-5.6-2-8.6.1-.5.2-1 .4-1.4l.3-.9.8.6c1.9 1.4 4 2.4 6.2 3.1l.6.2-.1.6c-.1.9.2 1.8.7 2.5.9 1.3 2.5 1.9 4 1.5.3-.1.7-.2 1-.4l15.4-9.8c.8-.5 1.3-1.3 1.5-2.2.2-.9 0-1.9-.6-2.6-.9-1.3-2.5-1.9-4-1.5-.3.1-.7.2-1 .4l-5.9 3.8c-1 .6-2 1.1-3.1 1.4-5 1.3-10.2-.7-13.1-4.9-1.8-2.5-2.5-5.6-2-8.6.5-3 2.3-5.6 4.8-7.2L32.1 14.5c1-.6 2-1.1 3.1-1.4 5-1.3 10.2.7 13.1 4.9 1.8 2.5 2.5 5.6 2 8.6-.1.5-.2 1-.4 1.4l-.3.9-.8-.6c-1.9-1.4-4-2.4-6.2-3.1l-.6-.2.1-.6c.1-.9-.2-1.8-.7-2.5-.9-1.3-2.5-1.9-4-1.5-.3.1-.7.2-1 .4L20.9 29.6c-.8.5-1.3 1.3-1.5 2.2-.2.9 0 1.9.6 2.6.9 1.3 2.5 1.9 4 1.5.3-.1.7-.2 1-.4l5.9-3.8c1-.6 2-1.1 3.1-1.4 5-1.3 10.2.7 13.1 4.9 1.8 2.5 2.5 5.6 2 8.6-.5 3-2.3 5.6-4.8 7.2L28.9 60.8c-1 .6-2 1.1-3.1 1.4"
        fill="#ffffff"
        transform="scale(1.05 1.2)"
      />
    </g>
  ),
  Astro: (
    <g>
      <path d="M36 12h28l22 64c-7-4-15-6-22-6l-14-40-14 40c-7 0-15 2-22 6z" fill="#17191e" />
      <path d="M33 76c3 8 9 12 17 12s14-4 17-12c-5-2-11-3-17-3s-12 1-17 3z" fill="#ff5d01" />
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
  Ruby: (
    <g strokeLinejoin="round">
      <path d="M28 20H72L92 43L50 86L8 43Z" fill="#cc342d" />
      <path d="M28 20L34 43L50 20L66 43L72 20M8 43H92M34 43L50 86L66 43" fill="none" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="2.6" />
    </g>
  ),
  Swift: (
    <>
      <rect x="4" y="4" width="92" height="92" rx="21" fill="#f05138" />
      <path
        d="M58 20C76 32 83 50 78.5 65C85 72 85.5 80 83 83C78 76 71 77 67 79C51 87 28 82 15 62C29 71 44 73 55 67C41 56 31 44 23 32C33 41 45 50 51 53.5C43 45 35 35 31 28C43 40 57 50 65.5 55.5C68.5 43 65 30 58 20Z"
        fill="#ffffff"
      />
    </>
  ),
  Dart: (
    <g strokeLinejoin="round">
      <path d="M27 27L50 8C55 5 60 6 64 10L92 38V78H78Z" fill="#0175c2" />
      <path d="M27 27L8 50C5 55 6 60 10 64L38 92H78V78Z" fill="#13b9fd" />
      <path d="M27 27H66C70 27 72 28 75 31L92 48V78H78Z" fill="#02569b" fillOpacity="0.75" />
    </g>
  ),
};
