// The screen with the access log: who gets to it, what it shows, and how it is narrowed.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import type { AccessRecord } from "../../src/access-log.ts";
import { formatAccessLine } from "../../src/access-log.ts";
import type { LogAnswer } from "../src/lib/types.ts";
import {
	askForCode,
	editConfig,
	editPeople,
	expect,
	expectNoSideScroll,
	expectReadable,
	expectSignedIn,
	expectSignInScreen,
	signIn,
	test,
	textsOf,
	typeCode,
} from "./helpers.ts";
import { logDir, MOUNT_PATH, origin } from "./instance.ts";

const en = textsOf("en");
const JANA = { email: "jana@example.com", name: "Jana Nová" };
const MARTIN = { email: "martin@example.com", name: "Martin Kováč" };

/** Two months that are newer than any that the site writes, so that they come first. */
const LATER = ["2098-12", "2099-01"] as const;
const fileOf = (month: string) => join(logDir(), `access-${month}.jsonl`);

const logAddress = () => `${origin()}${MOUNT_PATH}/log`;
/** The rows with a record, and not the one with the names of the columns. */
const entries = (page: Page) =>
	page
		.getByRole("main")
		.getByRole("row")
		.filter({ has: page.getByRole("cell") });
const heading = (page: Page) =>
	page.getByRole("heading", { name: en("access_log.heading") });
const logLink = (page: Page) =>
	page.getByRole("link", { name: en("access_log.heading") });
const older = (page: Page) => page.getByRole("button", { name: en("access_log.older") });
const show = (page: Page, what: "everything" | "attention") =>
	page.getByRole("radio", { name: en(`access_log.show_${what}`) });
const search = (page: Page) => page.getByLabel(en("access_log.search_label"));
const progress = (page: Page) => page.getByRole("main").getByRole("status");

/** Every state of the screen has to be read, also on a phone. */
async function expectFits(page: Page): Promise<void> {
	await expectReadable(page);
	await expectNoSideScroll(page);
}

/** Opens the log as Jana, who may read it. */
async function openLog(page: Page): Promise<void> {
	await page.goto("./log");
	await signIn(page, JANA);
	await expect(heading(page)).toBeVisible();
	await expect(entries(page).first()).toBeVisible();
}

const recordOf = (n: number, more: Partial<AccessRecord> = {}): AccessRecord => ({
	time: "2099-01-31T23:30:00.000Z",
	event: "logout",
	email: `n${n}@later.example`,
	ip: "203.0.113.7",
	...more,
});

function writeLater(month: (typeof LATER)[number], records: AccessRecord[]): void {
	writeFileSync(fileOf(month), records.map(formatAccessLine).join(""));
}

test.afterEach(() => {
	for (const month of LATER) rmSync(fileOf(month), { force: true });
});

test("a reader goes to it from the signed-in screen, and back", async ({ page }) => {
	await page.goto("./");
	await signIn(page, JANA);
	await expectSignedIn(page, JANA);
	await logLink(page).click();
	await expect(page).toHaveURL(logAddress());
	await expect(page).toHaveTitle(`${en("access_log.heading")} – ${en("app.title")}`);

	// The newest is first: how Jana got here.
	const [signedIn, asked] = [entries(page).nth(0), entries(page).nth(1)];
	for (const text of [
		en("access_log.event_login_ok"),
		JANA.name,
		JANA.email,
		en("access_log.method_code"),
		"127.0.0.1",
	]) {
		await expect(signedIn).toContainText(text);
	}
	await expect(asked).toContainText(en("access_log.event_code_requested"));
	await expectFits(page);

	await page.getByRole("link", { name: en("access_log.back"), exact: true }).click();
	await expect(page).toHaveURL(`${origin()}${MOUNT_PATH}/`);
	await expectSignedIn(page, JANA);
	await expect(page).toHaveTitle(en("app.title"));
});

test("whoever is not signed in signs in and has the log, and is not sent on", async ({
	page,
}) => {
	await page.goto("./log?return=/app/");
	await expectSignInScreen(page);
	await expectFits(page);
	await signIn(page, JANA);
	await expect(heading(page)).toBeVisible();
	await expect(entries(page).first()).toContainText(JANA.email);
	// Nor when they come signed in, as from a bookmark.
	await page.reload();
	await expect(entries(page).first()).toContainText(JANA.email);
	await expect(page).toHaveURL(`${logAddress()}?return=/app/`);
});

test("a person who is no reader has no link, and is told so at its address", async ({
	page,
}) => {
	await page.goto("./");
	await signIn(page, MARTIN);
	await expectSignedIn(page, MARTIN);
	await expect(logLink(page)).toHaveCount(0);

	const asked: string[] = [];
	page.on("request", (request) => asked.push(request.url()));
	await page.goto("./log");
	await expect(page.getByRole("alert")).toHaveText(en("access_log.forbidden", MARTIN));
	await expect(entries(page)).toHaveCount(0);
	expect(asked.filter((url) => url.includes("/api/log"))).toEqual([]);
	expect((await page.request.get(`${logAddress()}/../api/log`)).status()).toBe(403);
	await expectFits(page);

	await page.getByRole("link", { name: en("access_log.back"), exact: true }).click();
	await expectSignedIn(page, MARTIN);
});

test("an unknown address and a failed sign-in stand out, and one tap shows only those", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(/status of 401/);
	// The same address in each project of a run would be found twice.
	const mark = `x${Date.now()}`;
	const stranger = `${mark}@example.org`;
	await page.goto("./");
	await askForCode(page, stranger);
	await typeCode(page, "000000");
	await expect(page.getByRole("alert")).toBeVisible();
	await openLog(page);

	const failed = entries(page).filter({ hasText: stranger }).nth(0);
	const unknown = entries(page).filter({ hasText: stranger }).nth(1);
	await expect(failed).toContainText(en("access_log.event_login_failed"));
	await expect(failed).toContainText(en("access_log.reason_wrong_code"));
	await expect(unknown).toContainText(en("access_log.event_code_unknown"));
	for (const entry of [failed, unknown]) {
		await expect(entry.getByText("!", { exact: true })).toBeVisible();
	}
	await expect(entries(page).first().getByText("!", { exact: true })).toHaveCount(0);

	await show(page, "attention").click();
	await expect(entries(page).first()).toContainText(stranger);
	const signedIn = entries(page).filter({ hasText: en("access_log.event_login_ok") });
	await expect(signedIn).toHaveCount(0);
	const all = await entries(page).count();
	await expect(entries(page).getByText("!", { exact: true })).toHaveCount(all);
	await expectFits(page);

	// Both at once: the two of this address, whatever its letters are typed as.
	await search(page).fill(mark.toUpperCase());
	await expect(entries(page)).toHaveCount(2);
	await expect(progress(page)).toHaveText(en("access_log.end"));
	await show(page, "everything").click();
	await expect(entries(page)).toHaveCount(2);

	await search(page).fill(`${mark}-and-nobody`);
	await expect(progress(page)).toHaveText(en("access_log.empty"));
	await expect(entries(page)).toHaveCount(0);
	await expectFits(page);

	// Once the operator has put the address into the people file, it has a name.
	editPeople((csv) => `${csv.trimEnd()}\nm-new;${stranger};Nora Nová;\n`);
	await search(page).fill(mark);
	await expect(entries(page)).toHaveCount(2);
	await expect(entries(page).nth(1)).toContainText("Nora Nová");
	await expect(entries(page).nth(1)).toContainText(en("access_log.event_code_unknown"));
});

test.describe("in Bratislava", () => {
	test.use({ timezoneId: "Europe/Bratislava" });

	test("older ones go on across the end of a month, in the reader's time", async ({
		page,
	}) => {
		const numbers = (from: number, to: number) =>
			Array.from({ length: to - from + 1 }, (_, i) => recordOf(from + i));
		writeLater("2098-12", numbers(1, 40));
		writeLater("2099-01", numbers(41, 80));
		await openLog(page);
		await expect(entries(page)).toHaveCount(50);
		await expect(entries(page).nth(0)).toContainText("n80@later.example");
		await expect(entries(page).nth(49)).toContainText("n31@later.example");
		// Half past midnight in Bratislava, and a day later than it was written.
		await expect(entries(page).nth(0)).toContainText(/Feb 1, 2099, 12:30:00\sAM/);
		await expectFits(page);

		await older(page).click();
		await expect(entries(page).nth(79)).toContainText("n1@later.example");
		await expect(entries(page).nth(0)).toContainText("n80@later.example");

		// Older ones are asked for with the filter of those that are there.
		await search(page).fill("@later.example");
		await expect(entries(page)).toHaveCount(50);
		await older(page).click();
		await expect(entries(page)).toHaveCount(80);
		await expect(progress(page)).toHaveText(en("access_log.end"));
		await expect(older(page)).toHaveCount(0);
		await expectFits(page);
	});
});

test("what a stranger typed is text, and a very long one is cut", async ({ page }) => {
	const markup = '<img src="x" onerror="alert(1)"><b>bold</b>';
	writeLater("2099-01", [
		recordOf(1, { event: "login_failed", email: "", method: "code" }),
		recordOf(2, { event: "login_failed", email: "W".repeat(254), reason: "no_code" }),
		recordOf(3, { event: "login_failed", email: markup, reason: "<i>new</i>" }),
	]);
	writeFileSync(fileOf("2099-01"), '{"time":"2099-0', { flag: "a" });
	await page.emulateMedia({ colorScheme: "dark" });
	await openLog(page);
	await expect(entries(page).nth(0)).toContainText(markup);
	// A reason that this version has no text for is shown as it is.
	await expect(entries(page).nth(0)).toContainText("<i>new</i>");
	await expect(page.locator("[role=cell] :is(img, b, i)")).toHaveCount(0);
	await expect(entries(page).nth(1)).toContainText(en("access_log.reason_no_code"));
	await expect(entries(page).nth(2)).toContainText(en("access_log.no_address"));
	const heights = await entries(page).evaluateAll((all) =>
		all.slice(0, 3).map((entry) => entry.getBoundingClientRect().height),
	);
	expect(Math.max(...heights)).toBeLessThan(260);
	await expectFits(page);
});

test("it is a table on a wide screen, and a block for each record on a narrow one", async ({
	page,
}) => {
	writeLater("2099-01", [
		recordOf(1, { event: "login_ok", method: "code" }),
		recordOf(2, { event: "login_failed", email: "W".repeat(254), reason: "no_code" }),
		recordOf(3, { event: "otp_requested", known: false, ip: "1.0.0.1" }),
	]);
	const height = 844;
	/** The left edge of each cell of a record, or of each name of a column. */
	const edges = (row: Locator, role: "cell" | "columnheader") =>
		row
			.getByRole(role)
			.evaluateAll((all) => all.map((cell) => cell.getBoundingClientRect().left));
	const names = page.getByRole("row").filter({ hasNot: page.getByRole("cell") });
	const last = entries(page).nth(2);
	const time = last.getByRole("time");
	const top = async (part: Locator) => (await part.boundingBox())?.y ?? Number.NaN;

	await page.setViewportSize({ width: 1024, height });
	await openLog(page);
	await expect(names.getByRole("columnheader")).toHaveText(
		["time", "event", "person", "ip"].map((name) => en(`access_log.column_${name}`)),
	);
	const columns = await edges(names, "columnheader");
	expect(columns).toEqual([...new Set(columns)].sort((a, b) => a - b));
	for (const n of [0, 1, 2]) {
		expect(await edges(entries(page).nth(n), "cell")).toEqual(columns);
	}
	await expectFits(page);

	// It takes the width that a larger screen has, up to a limit.
	await page.setViewportSize({ width: 1600, height });
	expect((await last.boundingBox())?.width).toBeGreaterThan(1000);
	await expectFits(page);

	await page.setViewportSize({ width: 1023, height });
	expect((await last.boundingBox())?.width).toBeLessThan(450);
	// How somebody signed in comes after who it was, and the time is at the end.
	const parts = [
		last.getByText(en("access_log.event_login_ok")),
		last.getByText("n1@later.example"),
		last.getByText(en("access_log.method_code")),
		time,
	];
	const tops = await Promise.all(parts.map(top));
	expect(tops).toEqual([...new Set(tops)].sort((a, b) => a - b));
	await expectFits(page);
});

test("it follows the language, and a label of the deployment is text", async ({
	page,
}) => {
	const sk = textsOf("sk");
	const label = "<b>All</b> & more";
	editConfig("lang/en.json", (json) =>
		JSON.stringify({ ...JSON.parse(json), "access_log.show_everything": label }),
	);
	writeLater("2099-01", [recordOf(1, { event: "login_ok", method: "password" })]);
	await openLog(page);
	await expect(page.getByRole("radio", { name: label })).toBeVisible();

	await page.getByRole("radio", { name: "slovenčina" }).click();
	const heading = page.getByRole("heading", { name: sk("access_log.heading") });
	await expect(heading).toBeVisible();
	await expect(entries(page).nth(0)).toContainText(sk("access_log.method_password"));
	await expect(entries(page).nth(0)).toContainText(/\. 2099/);
	await expectFits(page);
});

test("a public IP address has its country, with the credit that the data asks for", async ({
	page,
}) => {
	writeLater(
		"2099-01",
		["unknown", "192.168.1.1", "1.0.16.1", "1.0.0.1"].map((ip, n) =>
			recordOf(n, { ip }),
		),
	);
	const credit = (t: typeof en) => `${t("access_log.ip_credit")} IPinfo`;
	await openLog(page);
	await expect(entries(page).nth(0)).toContainText(/ 1\.0\.0\.1 · Australia$/);
	await expect(entries(page).nth(1)).toContainText(/ 1\.0\.16\.1 · Japan$/);
	await expect(entries(page).nth(2)).toContainText(/ 192\.168\.1\.1\s*$/);
	await expect(entries(page).nth(3)).toContainText(/ unknown\s*$/);
	await expect(page.getByText(credit(en))).toBeVisible();
	const link = page.getByRole("link", { name: "IPinfo", exact: true });
	await expect(link).toHaveAttribute("href", "https://ipinfo.io");
	await expectFits(page);

	await page.getByRole("radio", { name: "slovenčina" }).click();
	await expect(entries(page).nth(0)).toContainText(/ 1\.0\.0\.1 · Austrália$/);
	await expect(page.getByText(credit(textsOf("sk")))).toBeVisible();
	await expectFits(page);

	// None on the screen has a country, so there is nothing to give credit for.
	await page.getByRole("radio", { name: "English" }).click();
	await search(page).fill("192.168.1.1");
	await expect(entries(page)).toHaveCount(1);
	await expect(link).toHaveCount(0);
});

test("a part of a long log with nothing in it says that there is more", async ({
	page,
}) => {
	const answers: LogAnswer[] = [
		{ records: [], next: "2099-01:2000" },
		{ records: [], next: "2099-01:1000" },
		{ records: [recordOf(1)], next: null },
	];
	const asked: (string | null)[] = [];
	await page.route("**/api/log?*", async (route) => {
		asked.push(new URL(route.request().url()).searchParams.get("before"));
		await route.fulfill({ json: answers[asked.length - 1] });
	});
	await page.goto("./log");
	await signIn(page, JANA);
	await expect(progress(page)).toHaveText(en("access_log.nothing_yet"));
	await expectFits(page);
	await older(page).click();
	await expect.poll(() => asked.length).toBe(2);
	await expect(progress(page)).toHaveText(en("access_log.nothing_yet"));
	await older(page).click();
	await expect(entries(page)).toHaveCount(1);
	await expect(progress(page)).toHaveText(en("access_log.end"));
	expect(asked.map((before) => before || null)).toEqual([
		null,
		"2099-01:2000",
		"2099-01:1000",
	]);
});

test("only the answer to the last question is shown", async ({ page }) => {
	const slow = Promise.withResolvers<void>();
	writeLater("2099-01", [recordOf(1), recordOf(2)]);
	await openLog(page);
	await page.route("**/api/log?q=n1*", async (route) => {
		const response = await route.fetch();
		await slow.promise;
		await route.fulfill({ response });
	});
	const isAsked = page.waitForRequest("**/api/log?q=n1*");
	await search(page).fill("n1@");
	await isAsked;
	await expect(progress(page)).toHaveText(en("access_log.loading"));
	await search(page).fill("n2@");
	await expect(entries(page)).toHaveCount(1);
	const isAnswered = page.waitForResponse("**/api/log?q=n1*");
	slow.resolve();
	await isAnswered;
	await expect(entries(page)).toHaveCount(1);
	await expect(entries(page).nth(0)).toContainText("n2@later.example");
});

test("what goes wrong is said, and can be tried again", async ({ page, pageErrors }) => {
	pageErrors.allow(/ERR_FAILED|status of 50[03]/);
	writeLater("2099-01", [recordOf(1), recordOf(2)]);
	await openLog(page);
	const alert = page.getByRole("alert");
	const again = page.getByRole("button", { name: en("access_log.retry") });

	await page.route("**/api/log?*", (route) => route.abort());
	await search(page).fill("n1@");
	await expect(alert).toHaveText(en("error.network"));
	// Those that were there are not what is asked for now.
	await expect(entries(page)).toHaveCount(0);
	await expectFits(page);

	await page.unroute("**/api/log?*");
	await page.route("**/api/log?*", (route) =>
		route.fulfill({ status: 503, json: { error: "identities_unavailable" } }),
	);
	await again.click();
	await expect(alert).toHaveText(en("access_log.failed"));

	await page.unroute("**/api/log?*");
	await again.click();
	await expect(entries(page)).toHaveCount(1);
	await expect(alert).toHaveCount(0);
	await expect(again).toHaveCount(0);
});

test("when older ones cannot be had, those that are there stay", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(/status of 500/);
	writeLater(
		"2099-01",
		Array.from({ length: 60 }, (_, i) => recordOf(i + 1)),
	);
	await openLog(page);
	await page.route("**/api/log?*", (route) => route.fulfill({ status: 500 }));
	await older(page).click();
	await expect(page.getByRole("alert")).toHaveText(en("access_log.failed"));
	await expect(entries(page)).toHaveCount(50);
	await expectFits(page);
	await page.unroute("**/api/log?*");
	await older(page).click();
	await expect(entries(page).nth(59)).toContainText("n1@later.example");
	await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a session that is over leads to signing in, and back to the log", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(/status of 401/);
	await openLog(page);
	await page.context().clearCookies();
	await show(page, "attention").click();
	await expectSignInScreen(page);
	await expect(entries(page)).toHaveCount(0);
	await signIn(page, JANA);
	await expect(entries(page).first()).toContainText(JANA.email);
	await expect(page).toHaveURL(logAddress());
});

test("a reader who is one no more is told so", async ({ page, pageErrors }) => {
	pageErrors.allow(/status of 403/);
	await openLog(page);
	editPeople((csv) => csv.replace("Jana Nová;board", "Jana Nová;"));
	await show(page, "attention").click();
	await expect(page.getByRole("alert")).toHaveText(en("access_log.forbidden", JANA));
	await expect(entries(page)).toHaveCount(0);
});
