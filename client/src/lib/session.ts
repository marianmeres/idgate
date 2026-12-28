/**
 * Signing in and out.
 *
 * The session is a cookie that the page cannot see. What the page knows of it is
 * `boot.identity`, and what is on the screen follows that.
 *
 * @module
 */

import { api } from "./api.ts";
import { boot } from "./boot.svelte.ts";
import { httpBody, httpStatus } from "./errors.ts";
import type { SignInAnswer } from "./types.ts";

/** What comes of trying a code. With no attempts left, the code cannot be used any more. */
export type VerifyResult = { ok: true } | { ok: false; attemptsRemaining: number };

/**
 * Asks for a code for `email`, in a mail that is written in `lang`. That it resolves does not
 * say that there is a mail: the server answers the same for an address that nobody has.
 *
 * @throws what `errors.ts` reads, such as a 400 for what is no address, or a 429.
 */
export async function requestCode(email: string, lang: string): Promise<void> {
	await api.post("api/otp/request", { email, lang });
}

/**
 * Tries `code` for `email`. When it is right the person is signed in: `boot.identity` is set.
 *
 * @throws what `errors.ts` reads, for any failure but a code that was refused.
 */
export async function verifyCode(email: string, code: string): Promise<VerifyResult> {
	try {
		signedInAs(await api.post<SignInAnswer>("api/otp/verify", { email, code }));
		return { ok: true };
	} catch (err) {
		if (httpStatus(err) !== 401) throw err;
		const body = httpBody(err) as { attemptsRemaining?: unknown } | null | undefined;
		return { ok: false, attemptsRemaining: Number(body?.attemptsRemaining) || 0 };
	}
}

/**
 * Tries `password` for `email`. When the two go together the person is signed in:
 * `boot.identity` is set. `false` says that they do not, and never which of them is wrong.
 *
 * @throws what `errors.ts` reads, for any failure but a password that was refused.
 */
export async function signInWithPassword(
	email: string,
	password: string,
): Promise<boolean> {
	try {
		const body = { email, password };
		signedInAs(await api.post<SignInAnswer>("api/password/verify", body));
		return true;
	} catch (err) {
		if (httpStatus(err) !== 401) throw err;
		return false;
	}
}

function signedInAs({ identity, logUrl }: SignInAnswer): void {
	boot.changeIdentity(identity, logUrl !== undefined);
}

/**
 * Signs out, in this browser. When it fails nothing changes: the session may still be there,
 * and the page must not say that it is not.
 *
 * @throws what `errors.ts` reads.
 */
export async function signOut(): Promise<void> {
	await api.post("api/logout");
	boot.changeIdentity(null);
}
