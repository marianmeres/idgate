/**
 * What an app and idgate share: the identity, the one interface through which an app asks
 * whom a request belongs to, and {@link createIdentityKit}, which asks an instance over HTTP.
 * `docs/contract.md` describes the same for any language.
 *
 * This module is the package's `./kit` entry. An app that only wants to know who is calling
 * loads it and nothing else, so it depends on nothing: no package, and no other part of this
 * one. It uses only what a server and a browser both have, because a page of an app needs
 * {@link loginAddress} and {@link signOut}.
 *
 * @module
 */

/** The version of the answer that `GET api/whoami` gives, which is its `contract`. */
export const CONTRACT_VERSION = 1;

/** Somebody or something an app may be called by. */
export interface Identity {
	/**
	 * Never changes: what an app stores beside what the identity owns or did. 1 to 64
	 * characters of `A-Z a-z 0-9 . _ -`. People and agents share one set of ids.
	 */
	id: string;
	/** A person signed in with a code sent by mail; an agent showed an access token. */
	kind: "person" | "agent";
	/** A person's address, trimmed and in lower case. `null` for an agent. */
	email: string | null;
	/** For display. */
	name: string;
	/** Names in lower case, each once. What a group may do is each app's own decision. */
	groups: string[];
}

/** The two headers an answer depends on, each as the request brought it. */
export interface Credentials {
	cookie?: string | null;
	authorization?: string | null;
}

/** Whom a request belongs to, and what an app needs to act on it. */
export interface IdentityAnswer {
	/** `null` is nobody. */
	identity: Identity | null;
	/** idgate's page, for a browser. It takes the address to come back to as `return`. */
	loginUrl: string;
	/** Where a page sends a `POST`, with the browser's credentials, to sign a person out. */
	logoutUrl: string;
	/**
	 * idgate's screen with the sign-ins of the site, for a browser. It is there only when
	 * `identity` may read them, so an app shows a link to it when there is one.
	 */
	logUrl?: string;
	/** Every `Set-Cookie` of the answer. Pass each on to the browser. */
	setCookies: string[];
}

/**
 * idgate did not answer, or answered something that is not the contract. It is never to be
 * read as nobody. Why it happened is in `cause`.
 */
export class IdentityUnavailableError extends Error {
	override name = "IdentityUnavailableError";
}

/** What an app asks through. It does not know where the instance runs that answers. */
export interface IdentityKit {
	/**
	 * Asks whom a request belongs to. Takes the request, its headers, or the two header
	 * values. Rejects with {@link IdentityUnavailableError}, and with nothing else.
	 */
	ask(
		from: Request | Headers | Credentials | null | undefined,
	): Promise<IdentityAnswer>;
}

export interface IdentityKitOptions {
	/**
	 * How this app's server reaches idgate, with its mount path: `http://127.0.0.1:21499/id`.
	 * It need not be the address that people use.
	 */
	url: string;
	/** How long an answer may take, in milliseconds. 3000 unless given. */
	timeoutMs?: number;
	/** In place of the global one. */
	fetch?: typeof fetch;
}

/**
 * A kit that asks an instance over HTTP. For the same credentials it gives the same answer as
 * the kit of an instance in the same process.
 *
 * It keeps nothing: every `ask` is one request. It sends nothing by itself, and options that
 * cannot work, such as an empty `url`, only show when it is asked.
 */
export function createIdentityKit(options: IdentityKitOptions): IdentityKit {
	return {
		async ask(from) {
			try {
				return await askOverHttp(options, credentialsOf(from));
			} catch (cause) {
				throw new IdentityUnavailableError("idgate cannot tell who is calling", {
					cause,
				});
			}
		},
	};
}

/**
 * Where to send a browser to sign in and come back: `loginUrl` with `returnTo` as its `return`
 * parameter. `returnTo` is the app's public address, and its hash is kept. idgate ignores an
 * address of an origin that is not one of its site's.
 */
export function loginAddress(loginUrl: string, returnTo: string): string {
	const url = new URL(loginUrl);
	url.searchParams.set("return", returnTo);
	return url.href;
}

/**
 * Appends every cookie of `answer` to `headers` as a `Set-Cookie` of its own. The headers are
 * those of the app's own answer, whatever that is. They have to be ones that can be changed,
 * which those of `Response.redirect()` are not.
 */
export function passCookies(
	answer: Pick<IdentityAnswer, "setCookies">,
	headers: Headers,
): void {
	for (const cookie of answer.setCookies) headers.append("set-cookie", cookie);
}

/**
 * For a page: asks idgate to sign the person out of this browser. Resolves to whether it did.
 * Never rejects.
 *
 * A server cannot do this for the page. idgate takes it only from a page of the site, and it is
 * the browser that has to drop the cookie.
 */
export async function signOut(
	logoutUrl: string,
	fetchFn: typeof fetch = fetch,
): Promise<boolean> {
	try {
		const { status } = await fetchFn(logoutUrl, {
			method: "POST",
			credentials: "include",
		});
		return status === 200;
	} catch {
		return false;
	}
}

/** The `cookie` and `authorization` of whatever `ask` was given. `{}` for nothing. */
export function credentialsOf(
	from: Request | Headers | Credentials | null | undefined,
): Credentials {
	if (!from) return {};
	const { headers } = from as Partial<Request>;
	const source = isHeaders(headers) ? headers : from;
	const { cookie, authorization } = isHeaders(source)
		? { cookie: source.get("cookie"), authorization: source.get("authorization") }
		: (source as Credentials);
	return { cookie, authorization };
}

/**
 * Told by what it can do and not by its class. A `Request` that is not the global one's would
 * otherwise pass for an object without credentials, which is nobody.
 */
function isHeaders(value: unknown): value is Headers {
	return typeof (value as Partial<Headers> | null | undefined)?.get === "function";
}

/** Makes one request, and gives up when the time limit has passed. */
async function askOverHttp(
	options: IdentityKitOptions,
	credentials: Credentials,
): Promise<IdentityAnswer> {
	// Taken out of the options, because a browser's own `fetch` cannot be called as a method.
	const { url, timeoutMs = 3000, fetch: fetchFn = fetch } = options;
	const abort = new AbortController();

	async function request(): Promise<IdentityAnswer> {
		const response = await fetchFn(`${url.replace(/\/+$/, "")}/api/whoami`, {
			headers: requestHeaders(credentials),
			// On the way to another origin `fetch` drops both credentials, and the answer to
			// what is left is nobody.
			redirect: "manual",
			signal: abort.signal,
		});
		if (response.status !== 200) {
			throw new Error(`The answer has the status ${response.status}, and not 200`);
		}
		return readAnswer(await response.json(), response.headers.getSetCookie());
	}

	let timer: ReturnType<typeof setTimeout> | undefined;
	// A `fetch` that does not listen to the signal must not hold the app up either.
	const limit = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(
			() => reject(new Error(`No answer within ${timeoutMs} ms`)),
			timeoutMs,
		);
	});
	try {
		return await Promise.race([request(), limit]);
	} finally {
		clearTimeout(timer);
		// Lets go of the connection when the answer is late, or was not read to its end.
		abort.abort();
	}
}

/** The two credentials, each when there is one, and nothing else of the app's request. */
function requestHeaders({ cookie, authorization }: Credentials): Headers {
	const headers = new Headers({ accept: "application/json" });
	try {
		if (cookie) headers.set("cookie", cookie);
		if (authorization) headers.set("authorization", authorization);
	} catch {
		// The error that was thrown quotes the value, which must not end up in an app's log.
		throw new Error("A credential holds a character that no header can");
	}
	return headers;
}

/**
 * What the body of a 200 says, when it is the contract's, and only the parts the contract has.
 * Anything else throws: it must be read neither as nobody nor as somebody.
 */
function readAnswer(body: unknown, setCookies: string[]): IdentityAnswer {
	const { contract, identity, loginUrl, logoutUrl, logUrl } = fieldsOf(body);
	if (contract !== CONTRACT_VERSION) {
		throw new Error(
			`The answer's contract is ${JSON.stringify(contract)}, and not ${CONTRACT_VERSION}`,
		);
	}
	if (typeof loginUrl !== "string" || typeof logoutUrl !== "string") {
		throw new Error("The answer does not say where to sign in and out");
	}
	return {
		identity: identity === null ? null : readIdentity(identity),
		loginUrl,
		logoutUrl,
		// Without it, or with something else in its place, there is no link. Who is calling
		// does not depend on it.
		...(typeof logUrl === "string" && { logUrl }),
		setCookies,
	};
}

function readIdentity(value: unknown): Identity {
	const { id, kind, email, name, groups } = fieldsOf(value);
	if (
		typeof id !== "string" ||
		(kind !== "person" && kind !== "agent") ||
		(email !== null && typeof email !== "string") ||
		typeof name !== "string" ||
		!isStringArray(groups)
	) {
		throw new Error("The answer's identity is not one of the contract");
	}
	return { id, kind, email, name, groups };
}

/** The fields of a JSON object. Anything else has none. */
function fieldsOf(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: {};
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}
