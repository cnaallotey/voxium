/**
 * The facts the legal pages need that only the operator of Voxium can give. Until they are filled in, the pages show
 * them as marked placeholders and say that they are drafts. Have a lawyer review the pages before going live.
 */
export const LEGAL = {
  /** True presents the pages as final. While false, every legal page says it is a draft pending legal review. */
  reviewed: true,
  company: "clientraTech",
  /** The company's own website; the legal pages link the company name to it. */
  website: "https://clientra.tech",
  address: "Afutu Avenue, Accra, Ghana",
  jurisdiction: "the laws of the Republic of Ghana, and any dispute about them will be decided by the courts of Accra",
  contactEmail: "charlesallotey@clientra.tech",
  privacyEmail: "charlesallotey@clientra.tech",
  securityEmail: "charlesallotey@clientra.tech",
  salesEmail: "charlesallotey@clientra.tech",
  effectiveDate: "15 December 2026",
  /** How long the operator keeps account and audit data after an account or organization is removed. */
  retention: "30 days",
} as const;

/** Whether a value is still a placeholder, shown as "[...]". */
export const isPlaceholder = (value: string) => /^\[.*\]$/.test(value);
