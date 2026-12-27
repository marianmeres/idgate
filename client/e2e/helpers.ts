/**
 * What the specs share. A spec takes `test` and `expect` from here and not from the test
 * runner, so that an error on the page fails it, and the configuration is put back after it.
 *
 * @module
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { messagesFor } from "../../src/i18n/catalogs.ts";
import type { Messages, TranslateFn } from "../../src/i18n/core.ts";
import { createT } from "../../src/i18n/core.ts";
import type { BootPayload } from "../src/lib/types.ts";
import { configDir, mailFile } from "./instance.ts";

export { expect };

/** The smallest text that a person is given to read. */
const MIN_PX = 14;

export interface PageErrors {
	/** Those there were up to now. */
	readonly seen: readonly string[];
	/** Accepts the errors that match, in this test: `pageErrors.allow(/status of 401/)`. */
	allow(pattern: RegExp): void;
}

/** The files a test has changed, by name, each with the text it had before. */
const changedFiles = new Map<string, string>();

/**
 * Fails a test when a page of it logged an error. That is an exception nobody caught, a request
 * that was refused, and whatever the page's content security policy blocked.
 *
 * After the test it undoes what {@link editConfig} did.
 */
export const test = base.extend<{ pageErrors: PageErrors; configBack: undefined }>({
	pageErrors: [
		async ({ context }, use) => {
			const seen: string[] = [];
			const allowed: RegExp[] = [];
			context.on("console", (message) => {
				if (message.type() !== "error") return;
				seen.push(`${message.text()} (${message.location().url})`);
			});
			context.on("weberror", (webError) => {
				const error = webError.error();
				seen.push(error.stack ?? error.message);
			});

			await use({ seen, allow: (pattern) => void allowed.push(pattern) });

			const unexpected = seen.filter(
				(error) => !allowed.some((pattern) => pattern.test(error)),
			);
			expect(unexpected, "the page logged no error").toEqual([]);
		},
		{ auto: true },
	],
	configBack: [
		// The runner reads the names in the first braces, so they have to be there.
		// biome-ignore lint/correctness/noEmptyPattern: this fixture needs no other
		async ({}, use) => {
			await use(undefined);
			for (const [file, text] of changedFiles) writeFileSync(file, text);
			changedFiles.clear();
		},
		{ auto: true },
	],
});

/**
 * Changes a file of the site's configuration, such as `"lang/sk.json"`, until the test is over.
 * The site reads it when it is next asked for something, so nothing has to be restarted.
 */
export function editConfig(name: string, change: (text: string) => string): void {
	const file = join(configDir(), name);
	const text = readFileSync(file, "utf8");
	const changed = change(text);
	// An edit that misses would let a test pass, or fail, for the wrong reason.
	if (changed === text) throw new Error(`The edit of ${name} changes nothing`);
	if (!changedFiles.has(file)) changedFiles.set(file, text);
	writeFileSync(file, changed);
}

/** Changes who there is: the text of `people.csv`. See {@link editConfig}. */
export function editPeople(change: (csv: string) => string): void {
	editConfig("people.csv", change);
}

/**
 * The texts in `lang` as the page has them: the built-in ones, and the deployment's own over
 * them. A spec asks for these and does not repeat them, so it is not about their wording.
 */
export function textsOf(lang: string): TranslateFn {
	const own = readFileSync(join(configDir(), "lang", `${lang}.json`), "utf8");
	return createT(lang, messagesFor(lang, JSON.parse(own) as Messages));
}

/**
 * Answers `api/boot` as the server does, with `changes`, from the next time the page asks. That
 * is for what the one site of a run cannot be at once, such as an instance without mail.
 */
export async function changeBoot(
	page: Page,
	changes: Partial<BootPayload>,
): Promise<void> {
	await page.route("**/api/boot*", async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), ...changes },
		});
	});
}

/** A mail as the site handed it over. */
export interface Mail {
	to: string;
	from: string;
	subject: string;
	text: string;
	html: string;
}

/**
 * Every mail to `address`, the oldest first. The site sends a mail after it has answered, and
 * the run is shared, so a spec counts them before it asks for a code, and then waits for more:
 * `await expect.poll(() => mails(address).length).toBe(before + 1)`.
 */
export function mails(address: string): Mail[] {
	if (!existsSync(mailFile())) return [];
	const lines = readFileSync(mailFile(), "utf8").split("\n");
	// The last line is empty, or it is still being written.
	const all = lines.slice(0, -1).map((line) => JSON.parse(line) as Mail);
	return all.filter(({ to }) => to === address);
}

/** The code to sign in with: the one line of the mail that is digits and nothing else. */
export function codeOf(mail: Mail | undefined): string {
	const code = /^\d+$/m.exec(mail?.text ?? "")?.[0];
	if (code === undefined) throw new Error("There is no mail with a code");
	return code;
}

/** The mail to `email` that comes after those there were before `ask`. */
export async function mailAfter(
	email: string,
	ask: () => Promise<unknown>,
): Promise<Mail> {
	const before = mails(email).length;
	await ask();
	await expect.poll(() => mails(email).length).toBe(before + 1);
	return mails(email).at(-1) as Mail;
}

/** Types an address on the address step, and asks for a code. */
export async function askForCode(page: Page, email: string, t = textsOf("en")) {
	await page.getByLabel(t("login.email_label")).fill(email);
	await page.getByRole("button", { name: t("login.submit") }).click();
}

/** The box of the code step for the digit at `index`, from 0. */
export function codeBox(page: Page, index: number, t = textsOf("en")): Locator {
	const values = { number: index + 1, length: 6 };
	return page.getByLabel(t("otp.digit_label", values), { exact: true });
}

/** Types a code where the step has put the focus. The last digit sends it. */
export async function typeCode(page: Page, code: string, t = textsOf("en")) {
	await expect(codeBox(page, 0, t)).toBeFocused();
	await page.keyboard.type(code);
}

/** A person of the example's people file, as far as the page shows them. */
export interface Member {
	email: string;
	name: string;
}

/** Signs a member in on the sign-in screen, with the code of the mail. */
export async function signIn(page: Page, { email }: Member): Promise<void> {
	const mail = await mailAfter(email, () => askForCode(page, email));
	await typeCode(page, codeOf(mail));
}

/** Expects idgate's own screen for a member who is signed in. */
export async function expectSignedIn(page: Page, { email, name }: Member) {
	const t = textsOf("en");
	await expect(
		page.getByRole("heading", { name: t("signed_in.heading") }),
	).toBeVisible();
	await expect(page.getByRole("main")).toContainText(
		t("signed_in.as", { name, email }),
	);
}

/** Expects the first step of signing in, and nothing of the signed-in screen. */
export async function expectSignInScreen(page: Page): Promise<void> {
	const t = textsOf("en");
	await expect(page.getByLabel(t("login.email_label"))).toBeVisible();
	await expect(page.getByRole("button", { name: t("signed_in.sign_out") })).toHaveCount(
		0,
	);
}

/** Fails when any text that can be seen, also in a field, is below 14 px. */
export async function expectReadable(page: Page): Promise<void> {
	const texts = await page.evaluate(() => {
		const found: { text: string; px: number }[] = [];
		const add = (text: string, element: Element | null) => {
			if (!text.trim() || !element?.checkVisibility({ visibilityProperty: true })) {
				return;
			}
			const px = Number.parseFloat(getComputedStyle(element).fontSize);
			found.push({ text: text.trim(), px });
		};
		const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		while (nodes.nextNode()) {
			add(nodes.currentNode.textContent ?? "", nodes.currentNode.parentElement);
		}
		const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
			"textarea, input:not([type=checkbox], [type=radio], [type=range])",
		);
		for (const field of fields) add(field.value || field.placeholder, field);
		return found;
	});
	// A page that is still blank would pass every time.
	expect(texts, "the page has text").not.toEqual([]);
	const small = texts.filter(({ px }) => px < MIN_PX);
	expect(small, `no text is below ${MIN_PX} px`).toEqual([]);
}

/** Fails when the page is wider than the screen, which no screenshot shows. */
export async function expectNoSideScroll(page: Page): Promise<void> {
	// Not `innerWidth`: a phone zooms out to show a page that is too wide, and it grows along.
	const width = page.viewportSize()?.width ?? 0;
	const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(pageWidth, "the width of the page").toBeLessThanOrEqual(width);
}
