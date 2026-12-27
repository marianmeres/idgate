/**
 * What an app on demino puts in front of its routes: {@link identify} asks whom a request
 * belongs to, once, and {@link requireIdentity} lets through only those a route is for.
 *
 * ```ts
 * app.use(identify(kit));
 * app.get("/api/hello", (_req, _info, ctx) => `Hello ${identityOf(ctx)?.name ?? "stranger"}`);
 * app.get("/api/me", requireIdentity(), (_req, _info, ctx) => identityOf(ctx));
 * app.post("/api/deploy", requireIdentity({ kind: "agent", groups: ["ops"] }), deploy);
 * ```
 *
 * The `kit` may ask an instance over HTTP or be the one of an instance in the same process.
 *
 * A request that may not pass is answered here, with a `Response`. It does not go through the
 * app's error handler, so it looks the same in every app:
 *
 * | When | Answer |
 * | --- | --- |
 * | idgate cannot tell who is calling | `503 { "error": "identity_unavailable" }` |
 * | it is nobody | `401 { "error": "unauthorized", "loginUrl": "…" }` |
 * | it is somebody of another kind, or in none of the groups | `403 { "error": "forbidden" }` |
 *
 * Nobody is redirected to sign in, because behind a proxy this module cannot know the app's
 * public address. The app's page can go there on a `401`, with `loginAddress` of the kit.
 *
 * This module is the package's `./demino` entry. It imports types only, so an app that loads
 * it loads nothing else.
 *
 * @module
 */

import type { DeminoContext, DeminoHandler } from "@marianmeres/demino";
import type { Identity, IdentityAnswer, IdentityKit } from "./kit.ts";

/** Where the answer is in `ctx.locals`. Private: an app reads it with the functions here. */
const ANSWER = "idgate:answer";

/**
 * Asks the kit once for this request, and leaves the answer for {@link identityOf} and
 * {@link requireIdentity}. A request that is nobody's passes as well: a route that is not for
 * everybody needs {@link requireIdentity}.
 *
 * idgate's cookies go out with whatever the app answers. An answer that depends on who is
 * calling must not be kept by a shared cache, and it is the app that has to say so.
 *
 * Answers 503 when the kit rejects, and logs why with the app's logger.
 */
export function identify(kit: IdentityKit): DeminoHandler {
	return async (req, _info, ctx) => {
		let answer: IdentityAnswer;
		try {
			answer = await kit.ask(req);
		} catch (err) {
			// demino logs an error only when it is thrown on, which this one is not.
			ctx.getLogger()?.error(`The identity kit cannot answer: ${reasonOf(err)}`);
			return refusal(503, { error: "identity_unavailable" });
		}
		for (const cookie of answer.setCookies) ctx.headers.append("set-cookie", cookie);
		ctx.locals[ANSWER] = answer;
	};
}

export interface RequireIdentityOptions {
	/** Only this kind may pass. */
	kind?: Identity["kind"];
	/**
	 * Only an identity in at least one of these groups may pass, so with an empty list none
	 * may. The names are in lower case, as idgate gives them.
	 */
	groups?: string[];
}

/**
 * Lets through a request that {@link identify} found somebody for, when it is somebody
 * `options` allow. Runs after {@link identify}, and fails every request when that has not run.
 */
export function requireIdentity(options: RequireIdentityOptions = {}): DeminoHandler {
	const { kind, groups } = options;
	return (_req, _info, ctx) => {
		const { identity, loginUrl } = identityAnswerOf(ctx);
		if (identity === null) return refusal(401, { error: "unauthorized", loginUrl });
		const isAllowed =
			(kind === undefined || identity.kind === kind) &&
			(groups === undefined ||
				groups.some((name) => identity.groups.includes(name)));
		if (!isAllowed) return refusal(403, { error: "forbidden" });
	};
}

/**
 * Whom the request belongs to, or `null` for nobody.
 *
 * @throws {Error} when {@link identify} has not run: that must not be read as nobody.
 */
export function identityOf(ctx: DeminoContext): Identity | null {
	return identityAnswerOf(ctx).identity;
}

/**
 * The whole answer, for its `loginUrl` and its `logoutUrl`. Its cookies are passed on already.
 *
 * @throws {Error} when {@link identify} has not run.
 */
export function identityAnswerOf(ctx: DeminoContext): IdentityAnswer {
	const answer = ctx.locals[ANSWER] as IdentityAnswer | undefined;
	if (answer === undefined) {
		throw new Error(
			"Nobody has asked whom this request belongs to: run identify first",
		);
	}
	return answer;
}

/** The app's headers, idgate's cookies among them, are added to it by demino. */
function refusal(status: number, body: Record<string, string>): Response {
	return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** The error's message and those of its causes. A failed `fetch` tells why only in a cause. */
function reasonOf(err: unknown): string {
	const messages: string[] = [];
	let at = err;
	while (at instanceof Error && messages.length < 5) {
		messages.push(at.message);
		at = at.cause;
	}
	return messages.join(": ") || String(err);
}
