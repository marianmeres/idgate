/**
 * Keeps the page from sending a person to an app and getting them back, over and over.
 *
 * Whoever comes signed in, from an app that wants them back, is sent there at once. An app that
 * does not see the session sends them here again, and without an end to it the two would go on
 * by themselves. So the page notes when it sent the browser where, and does not do the same
 * again too soon.
 *
 * The note is in `sessionStorage`: it is this tab's, and the way through the app does not lose
 * it.
 *
 * @module
 */

const STORAGE_KEY = "idgate:returned";

/** How long the page does not send the browser to the same address again. */
const PAUSE_MS = 10_000;

interface Note {
	to: string;
	/** In milliseconds, as `Date.now()` gives it. */
	at: number;
}

/**
 * Whether the page may send the browser to `to` by itself now: not within 10 seconds of the
 * last time. In a browser that keeps nothing for the page, it always may.
 */
export function mayReturnNow(to: string, now: number = Date.now()): boolean {
	const last = lastNote();
	if (last?.to !== to) return true;
	const passed = now - last.at;
	// Less than none has passed when the clock was set back, and then the note says nothing.
	return !(passed >= 0 && passed < PAUSE_MS);
}

/** Notes that the browser was sent to `to`. Only the last note is kept. */
export function noteReturn(to: string, now: number = Date.now()): void {
	const note: Note = { to, at: now };
	try {
		sessionStorage.setItem(STORAGE_KEY, JSON.stringify(note));
	} catch {
		// The browser keeps nothing for this page.
	}
}

function lastNote(): Note | null {
	try {
		return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
	} catch {
		return null;
	}
}
