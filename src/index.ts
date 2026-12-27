/**
 * `@marianmeres/idgate`: sign-in for a closed group of people and agents, shared by every app
 * of one site.
 *
 * {@link createIdgate} makes an instance out of options, and {@link startServer} serves one.
 * Beside them are the parts a host may want on their own: the options and the environment they
 * can come from, the default identity source and its files, the access tokens and the passwords.
 *
 * @module
 */

export type { AccessEntry, AccessHook, AccessRecord } from "./access-log.ts";
export { loadAgents } from "./agents-file.ts";
export type { BootPayload, Idgate } from "./app.ts";
export { createIdgate } from "./app.ts";
export { ENV_VARIABLES, resolveEnvOptions } from "./env.ts";
export { createFileIdentities } from "./file-identities.ts";
export type { IdentitySource } from "./identity.ts";
export { normalizeEmail } from "./identity.ts";
export type {
	Credentials,
	Identity,
	IdentityAnswer,
	IdentityKit,
} from "./kit.ts";
export { CONTRACT_VERSION, IdentityUnavailableError } from "./kit.ts";
export type { IdgateServer, ListenOptions } from "./main.ts";
export { startServer } from "./main.ts";
export type { IdgateLogger, IdgateOptions, ResolvedOptions } from "./options.ts";
export { ConfigError, resolveOptions } from "./options.ts";
export { hashPassword, newPassword } from "./passwords.ts";
export { loadPasswords } from "./passwords-file.ts";
export { loadPeople } from "./people-file.ts";
export { hashToken, newToken } from "./tokens.ts";
export { VERSION } from "./version.ts";
