/**
 * The page's first question, `GET api/boot`, and what the page knows from its answer.
 *
 * @module
 */

import { api } from "./api.ts";
import { i18n } from "./i18n.svelte.ts";
import type { BootPayload, Identity } from "./types.ts";

/** What the page's entry in the browser's history has once the person signed out on it. */
const SIGNED_OUT = "idgate:signed-out";

class Boot {
	/** The answer, or `null` until it is here. The language is set by then. */
	payload: BootPayload | null = $state.raw(null);
	/** Who is signed in. The answer says it first, and signing in and out change it. */
	identity: Identity | null = $state.raw(null);
	/** Whether that person may read the log. Every answer that says who it is says this too. */
	mayReadLog: boolean = $state(false);
	/** Whether the person signed out on this page, and nobody has signed in on it since. */
	signedOut: boolean = $state(history.state?.[SIGNED_OUT] === true);
	/** Whether the page cannot start. */
	failed: boolean = $state(false);

	/**
	 * Takes over who has signed in, or with `null` that the person signed out. The history
	 * keeps the latter, so that a reload still says it and a page that is opened anew does not.
	 */
	changeIdentity(identity: Identity | null, mayReadLog = false): void {
		this.identity = identity;
		this.mayReadLog = mayReadLog;
		this.signedOut = identity === null;
		history.replaceState({ [SIGNED_OUT]: this.signedOut }, "");
	}
}

export const boot = new Boot();

/**
 * Asks, and fills {@link boot}. The `return` parameter of the page's own address goes along as
 * it is: whether that is an address to go to is the server's to say.
 *
 * It never rejects. Without an answer that makes sense, `boot.failed` is set.
 */
export async function start(): Promise<void> {
	try {
		const payload = await api.get<BootPayload>("api/boot", {
			query: { return: new URLSearchParams(location.search).get("return") },
		});
		// A proxy that is set up wrongly answers with a page of its own, and with a 200.
		if (!Array.isArray(payload?.languages))
			throw new Error("This is not idgate's answer");
		i18n.start(payload);
		boot.identity = payload.identity;
		boot.mayReadLog = payload.logUrl !== undefined;
		boot.payload = payload;
	} catch (err) {
		console.error("idgate could not start", err);
		boot.failed = true;
	}
}
