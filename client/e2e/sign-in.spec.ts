// Signing in, as a person does it: the address is typed, the code is read in the mail, and typed
// too. The limits and the wait between two codes are answered by the specs that need them.
import type { Page } from "@playwright/test";
import type { BootPayload } from "../src/lib/types.ts";
import {
	askForCode,
	codeBox,
	codeOf,
	editConfig,
	expect,
	expectNoSideScroll,
	expectReadable,
	type Mail,
	mails,
	test,
	textsOf,
	typeCode,
} from "./helpers.ts";
import { MAIN_SITE, SUPPORT_EMAIL } from "./instance.ts";

const en = textsOf("en");
const JANA = { email: "jana@example.com", name: "Jana Nová" };
/** Nobody's, and too long for one line of a phone. */
const STRANGER = "a.stranger.with.a.rather.long.name.of.their.own@mail.example.com";

/** What the browser itself logs about a code that was refused. */
const REFUSED = /status of 401/;

/** Expects `text` as the page's only alert. */
const expectAlert = (page: Page, text: string) =>
	expect(page.getByRole("alert")).toHaveText(text);

/** Expects the code step, ready for a code. */
async function expectCodeStep(page: Page, t = en): Promise<void> {
	await expect(page.getByRole("heading", { name: t("otp.heading") })).toBeVisible();
	await expect(codeBox(page, 0, t)).toBeFocused();
	await expect(codeBox(page, 0, t)).toHaveValue("");
}

const expectSignedIn = (page: Page, name: string) =>
	expect(page.getByRole("main")).toHaveText(name);

/** The mail to `email` that comes after those there were before `ask`. */
async function mailAfter(email: string, ask: () => Promise<unknown>): Promise<Mail> {
	const before = mails(email).length;
	await ask();
	await expect.poll(() => mails(email).length).toBe(before + 1);
	return mails(email).at(-1) as Mail;
}

/** A code that is not this one, and as long. */
const wrong = (code: string): string => (code[0] === "1" ? "2" : "1") + code.slice(1);

/** Answers `api/boot` as the server does, with `changes`. */
async function changeBoot(page: Page, changes: Partial<BootPayload>): Promise<void> {
	await page.route("**/api/boot*", async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), ...changes },
		});
	});
}

/** Answers one of the code routes with a limit that is reached, for so many seconds. */
async function limit(page: Page, path: string, seconds: number): Promise<void> {
	await page.route(`**/api/otp/${path}`, (route) =>
		route.fulfill({
			status: 429,
			headers: { "retry-after": String(seconds) },
			json: { error: "Too Many Requests" },
		}),
	);
}

test("the code in the mail signs the person in, and a reload keeps it", async ({
	page,
}) => {
	await page.goto("./");
	await expect(page.getByRole("heading", { name: en("login.heading") })).toBeVisible();
	await expectReadable(page);
	await expectNoSideScroll(page);

	const mail = await mailAfter(JANA.email, () => askForCode(page, JANA.email));
	await expectCodeStep(page);
	const main = page.getByRole("main");
	await expect(main).toContainText(en("otp.subheading", { email: JANA.email }));
	await expectReadable(page);
	await expectNoSideScroll(page);

	await typeCode(page, codeOf(mail));
	await expectSignedIn(page, JANA.name);
	await expectReadable(page);
	await expectNoSideScroll(page);
	await page.reload();
	await expectSignedIn(page, JANA.name);
});

test("an address that nobody has gets the same step, word for word, and no mail", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(REFUSED);

	/** All that is on the page once a code was asked for, and once a wrong one was tried. */
	async function whatItSays(email: string): Promise<string[]> {
		await page.goto("./");
		await askForCode(page, email);
		await expectCodeStep(page);
		await expectReadable(page);
		await expectNoSideScroll(page);
		const texts = [await page.locator("body").innerText()];
		await typeCode(page, "000000");
		await expectAlert(page, en("otp.wrong_code"));
		texts.push(await page.locator("body").innerText());
		return texts.map((text) => text.replaceAll(email, "(the address)"));
	}

	const stranger = await whatItSays(STRANGER);
	// The stranger's would have been sent before this one.
	let member: string[] = [];
	await mailAfter(JANA.email, async () => {
		member = await whatItSays(JANA.email);
	});
	expect(stranger).toEqual(member);
	expect(stranger[0]).toContain(en("otp.subheading", { email: "(the address)" }));
	expect(mails(STRANGER)).toEqual([]);
});

test("a wrong code says how many attempts are left, and the fifth leaves only a new code", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(REFUSED);
	await page.goto("./");
	const first = codeOf(await mailAfter(JANA.email, () => askForCode(page, JANA.email)));

	for (const count of [4, 3, 2, 1]) {
		await typeCode(page, wrong(first));
		await expect(
			page.getByText(en("otp.attempts_remaining", { count }), { exact: true }),
		).toBeVisible();
		await expectAlert(page, en("otp.wrong_code"));
		await expectCodeStep(page);
	}
	await expectReadable(page);
	await expectNoSideScroll(page);

	await typeCode(page, wrong(first));
	await expectAlert(page, en("otp.no_attempts"));
	const main = page.getByRole("main");
	await expect(main.getByRole("textbox")).toHaveCount(0);
	await expect(main.getByRole("button")).toHaveText([en("otp.request_new")]);
	await expectReadable(page);
	await expectNoSideScroll(page);

	const again = page.getByRole("button", { name: en("otp.request_new") });
	const second = codeOf(await mailAfter(JANA.email, () => again.click()));
	await expectCodeStep(page);
	await expect(page.getByRole("alert")).toHaveCount(0);
	await typeCode(page, second);
	await expectSignedIn(page, JANA.name);
});

test("a new code comes in a second mail, and the first is of no use any more", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(REFUSED);
	await page.goto("./");
	const first = codeOf(await mailAfter(JANA.email, () => askForCode(page, JANA.email)));
	await expectCodeStep(page);
	await expect(page.getByRole("status")).toBeEmpty();

	const again = page.getByRole("button", { name: en("otp.resend"), exact: true });
	const second = codeOf(await mailAfter(JANA.email, () => again.click()));
	await expect(page.getByRole("status")).toHaveText(en("otp.resent"));
	await expectReadable(page);
	await expectNoSideScroll(page);

	await typeCode(page, first);
	await expectAlert(page, en("otp.wrong_code"));
	await typeCode(page, second);
	await expectSignedIn(page, JANA.name);
});

test("a second code has to wait, and the page counts the seconds", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(REFUSED);
	const start = new Date("2026-05-04T10:00:00Z").getTime();
	await page.clock.install({ time: start });
	await changeBoot(page, { otp: { codeLength: 6, resendCooldownSeconds: 30 } });
	const waits = (count: number) => page.getByText(en("otp.resend_wait", { count }));
	const again = page.getByRole("button", { name: en("otp.resend"), exact: true });

	await page.goto("./");
	// From here on no time passes but what is said below, however slow the machine is.
	await page.clock.pauseAt(start + 3_600_000);
	const code = codeOf(await mailAfter(JANA.email, () => askForCode(page, JANA.email)));
	await expect(waits(30)).toBeVisible();
	await expect(again).toHaveCount(0);
	await expectReadable(page);
	await expectNoSideScroll(page);

	for (const _ of [1, 2, 3, 4, 5]) {
		const answered = page.waitForResponse("**/api/otp/verify");
		await typeCode(page, wrong(code));
		await answered;
	}
	const renew = page.getByRole("button", { name: en("otp.request_new") });
	await expect(renew).toBeDisabled();
	await expectReadable(page);
	await expectNoSideScroll(page);
	// The page was stopped for a while, as it is on a phone that shows something else.
	await page.clock.fastForward(20_000);
	await expect(waits(10)).toBeVisible();
	await page.clock.fastForward(10_000);
	await expect(renew).toBeEnabled();

	await renew.click();
	await expect(page.getByRole("status")).toHaveText(en("otp.resent"));
	await page.clock.runFor(5000);
	await expect(page.getByRole("status")).toBeEmpty();
	await expect(waits(25)).toBeVisible();
	await page.clock.fastForward(25_000);
	await expect(again).toBeVisible();
});

test("the mail is in the language of the page", async ({ page }) => {
	const sk = textsOf("sk");
	await page.goto("./");
	await page.getByRole("radio", { name: "slovenčina", exact: true }).click();
	await expect(page.getByRole("heading", { name: sk("login.heading") })).toBeVisible();

	const mail = await mailAfter(JANA.email, () => askForCode(page, JANA.email, sk));
	await expectCodeStep(page, sk);
	await expectReadable(page);
	await expectNoSideScroll(page);
	const code = codeOf(mail);
	expect(mail.subject).toBe(sk("mail.otp.subject", { code, title: sk("app.title") }));
	expect(mail.text).toContain(sk("mail.otp.greeting", { name: JANA.name }));

	// The step follows the language too, down to the names of its boxes.
	await page.getByRole("radio", { name: "English", exact: true }).click();
	await expectReadable(page);
	await codeBox(page, 0).click();
	await typeCode(page, code);
	await expectSignedIn(page, JANA.name);
});

test("a limit that is reached says how long to wait", async ({ page, pageErrors }) => {
	pageErrors.allow(/status of 429/);
	await limit(page, "request", 42);
	await limit(page, "verify", 1);
	await page.goto("./");
	await askForCode(page, JANA.email);
	await expectAlert(page, en("error.rate_limited_wait", { count: 42 }));
	await expect(page.getByLabel(en("login.email_label"))).toHaveValue(JANA.email);
	await expectReadable(page);
	await expectNoSideScroll(page);

	await page.unroute("**/api/otp/request");
	const submit = page.getByRole("button", { name: en("login.submit") });
	const code = codeOf(await mailAfter(JANA.email, () => submit.click()));
	await expectCodeStep(page);
	await expect(page.getByRole("alert")).toHaveCount(0);
	await typeCode(page, code);
	await expectAlert(page, en("error.rate_limited_wait", { count: 1 }));
	await expectReadable(page);
	await expectNoSideScroll(page);

	// The code was not tried, so it is still there to be sent again.
	await page.unroute("**/api/otp/verify");
	await page.getByRole("button", { name: en("otp.submit"), exact: true }).click();
	await expectSignedIn(page, JANA.name);
});

test("what is no address is said on the page, and is not sent", async ({
	page,
	pageErrors,
}) => {
	const sent: string[] = [];
	page.on("request", (request) => {
		if (request.method() === "POST") sent.push(request.url());
	});
	await page.goto("./");
	const field = page.getByLabel(en("login.email_label"));

	for (const { typed, text } of [
		{ typed: "", text: "login.email_required" },
		{ typed: "jana", text: "login.email_invalid" },
	]) {
		await askForCode(page, typed);
		await expectAlert(page, en(text));
		await expect(field).toBeFocused();
		await expectReadable(page);
		await expectNoSideScroll(page);
	}
	expect(sent).toEqual([]);

	// This one only the server refuses.
	pageErrors.allow(/status of 400/);
	await askForCode(page, "jana@example");
	await expect.poll(() => sent).toHaveLength(1);
	await expectAlert(page, en("login.email_invalid"));
});

test("another address can be used, and the focus goes to its field", async ({ page }) => {
	await page.goto("./");
	await askForCode(page, STRANGER);
	await expectCodeStep(page);
	await page.getByRole("button", { name: en("otp.change_email") }).click();
	const field = page.getByLabel(en("login.email_label"));
	await expect(field).toBeFocused();
	await expect(field).toHaveValue(STRANGER);
	await expectReadable(page);
	await expectNoSideScroll(page);

	const mail = await mailAfter(JANA.email, () => askForCode(page, JANA.email));
	await typeCode(page, codeOf(mail));
	await expectSignedIn(page, JANA.name);
});

test("the description keeps its line break, and markup in it is text", async ({
	page,
}) => {
	const description = page.getByTestId("description");
	await page.goto("./");
	expect(en("login.description")).toContain("\n");
	// As it is drawn: here a line break is there only when it can be seen.
	expect(await description.innerText()).toBe(en("login.description"));

	editConfig("lang/en.json", () =>
		JSON.stringify({ "login.description": "Members <b>only</b>.\nWelcome & enter." }),
	);
	await page.reload();
	expect(await description.innerText()).toBe("Members <b>only</b>.\nWelcome & enter.");
	await expect(description.locator("b")).toHaveCount(0);

	editConfig("lang/en.json", () => "{}");
	await page.reload();
	await expect(page.getByRole("heading", { name: en("login.heading") })).toBeVisible();
	await expect(description).toHaveCount(0);
});

test("no text of the deployment is markup, where the library would take it for that", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(REFUSED);
	const own = {
		"login.email_label": "Your <u>address</u> & name",
		"otp.subheading": "<u>Look</u> at {email} & {email}",
		"otp.wrong_code": 'No, <u title="x">wrong</u> & over',
	};
	editConfig("lang/en.json", () => JSON.stringify(own));
	const t = textsOf("en");
	const main = page.getByRole("main");

	await page.goto("./");
	await expect(main.getByText(own["login.email_label"], { exact: true })).toBeVisible();
	const mail = await mailAfter(JANA.email, () => askForCode(page, JANA.email, t));
	const line = t("otp.subheading", { email: JANA.email });
	await expect(main.getByText(line, { exact: true })).toBeVisible();
	await expect(main.locator("strong")).toHaveText([JANA.email, JANA.email]);
	await typeCode(page, wrong(codeOf(mail)));
	await expectAlert(page, own["otp.wrong_code"]);
	await expect(main.locator("u")).toHaveCount(0);
});

test("the support address and the main site are there when the settings name them", async ({
	page,
}) => {
	const support = page.getByRole("link", { name: SUPPORT_EMAIL });
	const site = page.getByRole("link", {
		name: en("common.main_site", { host: MAIN_SITE.host }),
	});
	const expectBoth = async () => {
		await expect(support).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`);
		await expect(site).toHaveAttribute("href", MAIN_SITE.url);
	};
	await page.goto("./");
	await expectBoth();
	await askForCode(page, JANA.email);
	await expectCodeStep(page);
	await expectBoth();

	await changeBoot(page, { supportEmail: null, mainSiteUrl: null });
	await page.reload();
	await expect(page.getByRole("heading", { name: en("login.heading") })).toBeVisible();
	await expect(page.getByRole("link")).toHaveCount(0);
	await expect(page.getByText(en("login.support_prompt"))).toHaveCount(0);
});

test("a longer code fits on a phone too", async ({ page }) => {
	await changeBoot(page, { otp: { codeLength: 10, resendCooldownSeconds: 0 } });
	await page.goto("./");
	await askForCode(page, JANA.email);
	await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(10);
	await expectReadable(page);
	await expectNoSideScroll(page);
	for (const box of await page.getByRole("main").getByRole("textbox").all()) {
		await expect(box).toBeInViewport({ ratio: 1 });
	}
});

test("every step can be read in the dark", async ({ page, pageErrors }) => {
	pageErrors.allow(REFUSED);
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("./");
	await expect(page.locator("html")).toContainClass("dark");
	await expectReadable(page);
	await askForCode(page, JANA.email);
	await expectCodeStep(page);
	await expectReadable(page);
	await typeCode(page, "000000");
	await expectAlert(page, en("otp.wrong_code"));
	await expectReadable(page);
	await expectNoSideScroll(page);
});
