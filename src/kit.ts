/**
 * The words an app and idgate share.
 *
 * An app that only wants to know who is calling loads this module and nothing else, so it
 * depends on nothing: no package, and no other part of this one.
 *
 * @module
 */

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
