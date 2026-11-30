import { hmacSha256Hex } from "./crypto";

/** The header the scheduled handler of worker.ts signs its call to /api/cron with. Nothing else knows SESSION_SECRET. */
export const CRON_HEADER = "x-voxium-cron";
export const cronToken = (secret: string) => hmacSha256Hex(secret, "voxium-cron");
