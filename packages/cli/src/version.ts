/** Set by the npm bundle (scripts/package.mjs). A build from the repository says it is a development build. */
declare const __VOXIUM_VERSION__: string | undefined;

export const VERSION: string = typeof __VOXIUM_VERSION__ === "string" ? __VOXIUM_VERSION__ : "0.0.0-dev";
