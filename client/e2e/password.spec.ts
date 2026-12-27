// Signing in with a password, where the deployment has them: beside the code, or in its place.
// The site of the run has both ways. One without mail is what `changeBoot` makes of its answer.
import type { Locator, Page } from "@playwright/test";
import { EXAMPLE_PASSWORD } from "../../example/password.ts";
import {
	changeBoot,
	codeOf,
	editConfig,
	expect,
	expectNoSideScroll,
	expectReadable,
	expectSignedIn,
	mailAfter,
	mails,
	test,
	textsOf,
	typeCode,
} from "./helpers.ts";

const en = textsOf("en");
/** The one person of the example who has a password. */
const JANA = { email: "jana@example.com", name: "Jana Nová" };
/** A person who has none. */
const PETER = "peter@example.com";
/** Nobody's, and too long for one line of a phone. */
const STRANGER = "a.stranger.with.a.rather.long.name.of.their.own@mail.example.com";

/** What the browser itself logs about a password that was refused. */
const REFUSED = /status of 401/;

/** Expects `text` as the page's only alert. */
const expectAlert = (page: Page, text: string) =>
	expect(page.getByRole("alert")).toHaveText(text);

const addressField = (page: Page, t = en): Locator =>
	page.getByLabel(t("login.email_label"));
const passwordField = (page: Page, t = en): Locator =>
	page.getByLabel(t("password.label"), { exact: true });
/** The button that sends the address and the password. */
const submit = (page: Page, t = en): Locator =>
	page.getByRole("button", { name: t("password.submit"), exact: true });
/** The button that asks for a code. */
const codeButton = (page: Page, t = en): Locator =>
	page.getByRole("button", { name: t("login.submit"), exact: true });
/** The two ways from one way to sign in to the other. */
const toPassword = (page: Page, t = en): Locator =>
	page.getByRole("button", { name: t("password.use"), exact: true });
const toCode = (page: Page, t = en): Locator =>
	page.getByRole("button", { name: t("password.use_code"), exact: true });

/** Opens the page and goes over to the password. */
async function openPasswordStep(page: Page, t = en): Promise<void> {
	await page.goto("./");
	await toPassword(page, t).click();
	await expect(passwordField(page, t)).toBeVisible();
}

async function tryPassword(page: Page, email: string, password: string, t = en) {
	await addressField(page, t).fill(email);
	await passwordField(page, t).fill(password);
	await submit(page, t).click();
}

test("the password signs its person in without a mail, and a reload keeps it", async ({
	page,
}) => {
	const before = mails(JANA.email).length;
	await page.goto("./");
	await expect(page.getByRole("heading", { name: en("login.heading") })).toBeVisible();
	// The page starts with the code, and names the other way.
	await expect(codeButton(page)).toBeVisible();
	await expect(passwordField(page)).toHaveCount(0);
	await expectReadable(page);
	await expectNoSideScroll(page);

	await toPassword(page).click();
	await expect(addressField(page)).toBeFocused();
	await expect(codeButton(page)).toHaveCount(0);
	// What a password manager looks for.
	await expect(addressField(page)).toHaveAttribute("autocomplete", "username");
	await expect(passwordField(page)).toHaveAttribute("autocomplete", "current-password");
	await expect(passwordField(page)).toHaveAttribute("type", "password");
	await expectReadable(page);
	await expectNoSideScroll(page);

	await tryPassword(page, JANA.email, EXAMPLE_PASSWORD);
	await expectSignedIn(page, JANA);
	await expectReadable(page);
	await expectNoSideScroll(page);
	await page.reload();
	await expectSignedIn(page, JANA);
	expect(mails(JANA.email)).toHaveLength(before);
});

test("a wrong password, a person without one and a stranger are told the same", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(REFUSED);
	const typed = "not the password of anybody";

	/** All that is on the page once the password was refused. */
	async function whatItSays(email: string): Promise<string> {
		await openPasswordStep(page);
		await tryPassword(page, email, typed);
		await expectAlert(page, en("password.wrong"));
		// It stays, selected, to be typed over or mended.
		await expect(passwordField(page)).toBeFocused();
		await expect(passwordField(page)).toHaveValue(typed);
		await expect(addressField(page)).toHaveValue(email);
		await expect(submit(page)).toBeEnabled();
		await expectReadable(page);
		await expectNoSideScroll(page);
		return await page.locator("body").innerText();
	}

	const none = await whatItSays(PETER);
	const stranger = await whatItSays(STRANGER);
	const wrong = await whatItSays(JANA.email);
	expect(none).toEqual(wrong);
	expect(stranger).toEqual(wrong);
	expect(wrong).toContain(en("password.wrong"));

	// It is selected, so the right one is typed over it.
	await page.keyboard.type(EXAMPLE_PASSWORD);
	await page.keyboard.press("Enter");
	await expectSignedIn(page, JANA);
});

test("the way to the code and back keeps the address, and never the password", async ({
	page,
}) => {
	await page.goto("./");
	await addressField(page).fill(JANA.email);
	await toPassword(page).click();
	// With an address there already, the next thing to type is the password.
	await expect(passwordField(page)).toBeFocused();
	await expect(addressField(page)).toHaveValue(JANA.email);
	await passwordField(page).fill("typed, and then not wanted");
	await expectReadable(page);
	await expectNoSideScroll(page);

	await toCode(page).click();
	await expect(passwordField(page)).toHaveCount(0);
	await expect(addressField(page)).toHaveValue(JANA.email);
	await expect(toPassword(page)).toBeVisible();
	await toPassword(page).click();
	await expect(passwordField(page)).toHaveValue("");

	// The code still works for somebody who has a password.
	await toCode(page).click();
	const mail = await mailAfter(JANA.email, () => codeButton(page).click());
	await typeCode(page, codeOf(mail));
	await expectSignedIn(page, JANA);
});

test("what is missing is said on the page, and is not sent", async ({
	page,
	pageErrors,
}) => {
	const sent: string[] = [];
	page.on("request", (request) => {
		if (request.method() === "POST") sent.push(request.url());
	});
	await openPasswordStep(page);

	for (const { address, text } of [
		{ address: "", text: "login.email_required" },
		{ address: "jana", text: "login.email_invalid" },
	]) {
		await tryPassword(page, address, EXAMPLE_PASSWORD);
		await expectAlert(page, en(text));
		await expect(addressField(page)).toBeFocused();
		await expectReadable(page);
		await expectNoSideScroll(page);
	}
	await tryPassword(page, JANA.email, "");
	await expectAlert(page, en("password.required"));
	await expect(passwordField(page)).toBeFocused();
	await expectReadable(page);
	await expectNoSideScroll(page);
	expect(sent).toEqual([]);

	// This one only the server refuses.
	pageErrors.allow(/status of 400/);
	await tryPassword(page, "jana@example", EXAMPLE_PASSWORD);
	await expect.poll(() => sent).toHaveLength(1);
	await expectAlert(page, en("login.email_invalid"));
});

test("without mail the page starts with the password, and offers no code", async ({
	page,
}) => {
	await changeBoot(page, { signInWith: ["password"] });
	await page.goto("./");
	await expect(passwordField(page)).toBeVisible();
	const main = page.getByRole("main");
	await expect(main.getByRole("button")).toHaveText([en("password.submit")]);
	await expect(page.getByText(en("password.use_code"))).toHaveCount(0);
	await expectReadable(page);
	await expectNoSideScroll(page);

	await tryPassword(page, JANA.email, EXAMPLE_PASSWORD);
	await expectSignedIn(page, JANA);
});

// The example's own description names a password, so the page is asked for what it offers
// and not for the word.
test("without passwords the page offers none", async ({ page }) => {
	await changeBoot(page, { signInWith: ["code"] });
	await page.goto("./");
	await expect(codeButton(page)).toBeVisible();
	const main = page.getByRole("main");
	await expect(main.getByRole("button")).toHaveText([en("login.submit")]);
	await expect(main.getByRole("textbox")).toHaveCount(1);
	await expect(toPassword(page)).toHaveCount(0);
	await expect(page.locator('input[type="password"]')).toHaveCount(0);
});

test("a limit that is reached, or a server that is busy, keeps the password to send again", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(/status of (429|503)/);
	const route = "**/api/password/verify";
	await page.route(route, (found) =>
		found.fulfill({
			status: 429,
			headers: { "retry-after": "42" },
			json: { error: "Too Many Requests" },
		}),
	);
	await openPasswordStep(page);
	await tryPassword(page, JANA.email, EXAMPLE_PASSWORD);
	await expectAlert(page, en("error.rate_limited_wait", { count: 42 }));
	await expect(passwordField(page)).toHaveValue(EXAMPLE_PASSWORD);
	await expectReadable(page);
	await expectNoSideScroll(page);

	await page.unroute(route);
	await page.route(route, (found) =>
		found.fulfill({ status: 503, json: { error: "passwords_busy" } }),
	);
	await submit(page).click();
	await expectAlert(page, en("error.unavailable"));
	await expectReadable(page);
	await expectNoSideScroll(page);

	await page.unroute(route);
	await submit(page).click();
	await expectSignedIn(page, JANA);
});

test("the step is in the language of the page", async ({ page, pageErrors }) => {
	pageErrors.allow(REFUSED);
	const sk = textsOf("sk");
	await page.goto("./");
	await page.getByRole("radio", { name: "slovenčina", exact: true }).click();
	await toPassword(page, sk).click();
	await expect(passwordField(page, sk)).toBeVisible();
	await expect(toCode(page, sk)).toBeVisible();
	await expectReadable(page);
	await expectNoSideScroll(page);

	await tryPassword(page, JANA.email, "nie je to ono", sk);
	await expectAlert(page, sk("password.wrong"));
	await expectReadable(page);
	await expectNoSideScroll(page);

	// What it says follows the language, and what was typed stays.
	await page.getByRole("radio", { name: "English", exact: true }).click();
	await expectAlert(page, en("password.wrong"));
	await expect(passwordField(page)).toHaveValue("nie je to ono");
	await passwordField(page).fill(EXAMPLE_PASSWORD);
	await submit(page).click();
	await expectSignedIn(page, JANA);
});

test("no text of the deployment is markup on the password step", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(REFUSED);
	const own = {
		"password.label": "Your <u>password</u> & more",
		"password.use": "With a <u>password</u> & an address",
		"password.submit": "Go <u>in</u> & on",
		"password.wrong": 'No, <u title="x">wrong</u> & over',
	};
	editConfig("lang/en.json", () => JSON.stringify(own));
	const t = textsOf("en");
	const main = page.getByRole("main");

	await page.goto("./");
	await toPassword(page, t).click();
	await expect(main.getByText(own["password.label"], { exact: true })).toBeVisible();
	await tryPassword(page, JANA.email, "not the password", t);
	await expectAlert(page, own["password.wrong"]);
	await expect(main.locator("u")).toHaveCount(0);
});

test("the password step can be read in the dark", async ({ page, pageErrors }) => {
	pageErrors.allow(REFUSED);
	await page.emulateMedia({ colorScheme: "dark" });
	await openPasswordStep(page);
	await expect(page.locator("html")).toContainClass("dark");
	await expectReadable(page);
	await tryPassword(page, JANA.email, "not the password");
	await expectAlert(page, en("password.wrong"));
	await expectReadable(page);
	await expectNoSideScroll(page);
});
