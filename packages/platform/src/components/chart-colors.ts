/**
 * The two chart colours by role: blue for what is fine or accepted, orange for what needs attention (checked together
 * for colour blindness on the dark surface). A plain module, so server pages read the real values: imported from the
 * charts' client module they would arrive as references, and every mark would draw with no colour.
 */
export const SERIES = { calm: "#338ced", alert: "#e76624" } as const;
