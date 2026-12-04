import type { ReactNode } from "react";
import { Stat } from "./ui";

/** A number with a plain label and a short hint under it, for the organization and GitLab pages: the same card as Stat. */
export function HintStat(props: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "bad" }) {
  return <Stat {...props} />;
}
