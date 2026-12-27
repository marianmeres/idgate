/**
 * What an app and idgate share: the identity, and the one interface through which an app
 * asks whom a request belongs to.
 *
 * An app that only wants to know who is calling loads this module and nothing else, so it
 * depends on nothing: no package, and no other part of this one.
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
