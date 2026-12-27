/**
 * What the server answers, in the server's own types, so that the two cannot drift apart.
 * Only types come from there, so no code of the server gets into the build.
 *
 * @module
 */

export type { SignInMethod } from "../../../src/access-log.ts";
export type { BootPayload } from "../../../src/app.ts";
export type { Identity } from "../../../src/kit.ts";
