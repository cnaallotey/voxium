/** Layers on top of each other, the one at the top set apart: the rules point down. */
export function Mark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="18" height="5" rx="1.5" fill="currentColor" />
      <rect x="3" y="10" width="18" height="5" rx="1.5" fill="currentColor" opacity="0.6" />
      <rect x="3" y="17" width="18" height="4" rx="1.5" fill="currentColor" opacity="0.35" />
    </svg>
  );
}
