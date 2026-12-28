// The way from an app to idgate and back, over the whole example site: idgate, an app that asks
// it over HTTP, and one that asks it in the same process.
import type { Page } from "@playwright/test";
import {
	askForCode,
	editPeople,
	expect,
	expectNoSideScroll,
	expectReadable,
	expectSignedIn,
	expectSignInScreen,
	type Member,
	mailAfter,
	mails,
	signIn,
	test,
	textsOf,
	typeCode,
} from "./helpers.ts";
import { MOUNT_PATH, origin } from "./instance.ts";

const en = textsOf("en");
const JANA = { email: "jana@example.com", name: "Jana Nová" };
const EVA = {
	id: "m-9p5h3r7d",
	email: "eva@example.com",
	name: "Eva Malá",
	groups: ["board", "staff"],
};

/** An address of idgate's page, with the address to come back to when there is one. */
const idgate = (returnTo?: string): string => {
	const query =
		returnTo === undefined ? "" : `?${new URLSearchParams({ return: returnTo })}`;
	return `${origin()}${MOUNT_PATH}/${query}`;
};

/**
 * Opens an address that may lead on at once. It waits for the first answer only: a page that is
 * left before it has loaded would fail a wait for that.
 */
const open = (page: Page, address: string) => page.goto(address, { waitUntil: "commit" });

/** Expects the example app at `address`, greeting this member. */
async function expectGreeted(page: Page, address: string, { name }: Member) {
	await expect(page).toHaveURL(address);
	await expect(page.getByRole("heading", { name: `Hello ${name}` })).toBeVisible();
}

const goOn = (page: Page) =>
	page.getByRole("main").getByRole("link", { name: en("signed_in.continue") });

for (const { path, otherPath } of [
	{ path: "/app/", otherPath: "/inside/" },
	{ path: "/inside/", otherPath: "/app/" },
]) {
	test.describe(path, () => {
		const app = () => origin() + path;
		const other = () => origin() + otherPath;

		test("sends to idgate and greets who comes back, and so does the other app", async ({
			page,
		}) => {
			await page.goto(app());
			await expect(page).toHaveURL(idgate(app()));
			await expectSignInScreen(page);
			await expectReadable(page);
			await expectNoSideScroll(page);

			await signIn(page, EVA);
			await expectGreeted(page, app(), EVA);
			await expect(page.getByRole("listitem")).toHaveText(EVA.groups);
			await expectReadable(page);
			await expectNoSideScroll(page);
			const me = await page.request.get(`${app()}api/me`);
			expect(await me.json()).toEqual({ identity: { ...EVA, kind: "person" } });

			await page.goto(other());
			await expectGreeted(page, other(), EVA);

			// Eva may read the log. Whoever may not gets no link to it.
			await page.getByRole("link", { name: "Sign-ins" }).click();
			await expect(page).toHaveURL(`${idgate()}log`);
			await expect(
				page.getByRole("heading", { name: en("access_log.heading") }),
			).toBeVisible();
		});

		test("signs out of the whole site", async ({ page }) => {
			await page.goto(app());
			await signIn(page, EVA);
			await expectGreeted(page, app(), EVA);

			await page.getByRole("button", { name: "Sign out" }).click();
			await expect(page).toHaveURL(idgate(app()));
			await expectSignInScreen(page);
			await page.goto(other());
			await expect(page).toHaveURL(idgate(other()));
			await expectSignInScreen(page);
			await page.goto(idgate());
			await expectSignInScreen(page);
		});

		test("sends away who is no member any more, and they cannot sign in", async ({
			page,
			pageErrors,
		}) => {
			pageErrors.allow(/status of 401/);
			await page.goto(app());
			await signIn(page, EVA);
			await expectGreeted(page, app(), EVA);

			editPeople((csv) => csv.replace(/^.*;eva@example\.com;.*\n?/m, ""));
			await page.reload();
			await expect(page).toHaveURL(idgate(app()));
			const before = mails(EVA.email).length;
			await askForCode(page, EVA.email);
			await typeCode(page, "000000");
			await expect(page.getByRole("alert")).toHaveText(en("otp.wrong_code"));

			// A mail to them would have been sent before this one.
			await page.getByRole("button", { name: en("otp.change_email") }).click();
			await mailAfter(JANA.email, () => askForCode(page, JANA.email));
			expect(mails(EVA.email)).toHaveLength(before);
		});
	});
}

test("the way back has the hash of the address", async ({ page }) => {
	await page.goto(idgate("/app/#/deep/link"));
	await signIn(page, EVA);
	await expectGreeted(page, `${origin()}/app/#/deep/link`, EVA);
});

test("an address of another site is not gone to, nor offered", async ({ page }) => {
	const asked: string[] = [];
	page.context().on("request", (request) => asked.push(request.url()));

	await page.goto(idgate("https://evil.example/"));
	await signIn(page, EVA);
	await expectSignedIn(page, EVA);
	// The same for one who comes signed in.
	await page.reload();
	await expectSignedIn(page, EVA);
	await expect(goOn(page)).toHaveCount(0);
	await expect(page.locator('a[href*="evil"]')).toHaveCount(0);
	await expectReadable(page);
	await expectNoSideScroll(page);

	expect(asked).not.toEqual([]);
	expect(asked.filter((url) => new URL(url).origin !== origin())).toEqual([]);
});

test("an app that does not see the session gets the person back once, not for ever", async ({
	page,
}) => {
	const app = `${origin()}/app/`;
	const start = new Date("2026-05-04T10:00:00Z").getTime();
	await page.clock.setFixedTime(start);
	await page.goto(idgate());
	await signIn(page, EVA);
	await expectSignedIn(page, EVA);

	let visits = 0;
	await page.route(app, async (route) => {
		visits += 1;
		await route.fulfill({ status: 302, headers: { location: idgate(app) } });
	});

	// Sent there at once, and back from there. The second time the page stays.
	await open(page, idgate(app));
	await expectSignedIn(page, EVA);
	await expect(goOn(page)).toHaveAttribute("href", app);
	expect(visits).toBe(1);
	await expectReadable(page);
	await expectNoSideScroll(page);

	await page.clock.setFixedTime(start + 9999);
	await open(page, idgate(app));
	await expect(goOn(page)).toBeVisible();
	expect(visits).toBe(1);
	// Another address is another matter.
	await open(page, idgate("/inside/"));
	await expectGreeted(page, `${origin()}/inside/`, EVA);

	await page.unroute(app);
	await open(page, idgate(app));
	await expectGreeted(page, app, EVA);
	await open(page, idgate(app));
	await expect(goOn(page)).toBeVisible();
	await goOn(page).click();
	await expectGreeted(page, app, EVA);

	await page.clock.setFixedTime(start + 20_000);
	await open(page, idgate(app));
	await expectGreeted(page, app, EVA);
});

test("going back leads to the page after a sign-in, and past it for who came signed in", async ({
	page,
}) => {
	const app = `${origin()}/app/`;
	await page.clock.setFixedTime(new Date("2026-05-04T10:00:00Z"));
	await page.goto(app);
	await signIn(page, EVA);
	await expectGreeted(page, app, EVA);
	await page.goBack();
	await expect(page).toHaveURL(idgate(app));
	await expectSignedIn(page, EVA);
	await expect(goOn(page)).toBeVisible();

	await page.goto(idgate());
	await expectSignedIn(page, EVA);
	await open(page, idgate("/inside/"));
	await expectGreeted(page, `${origin()}/inside/`, EVA);
	await page.goBack();
	await expect(page).toHaveURL(idgate());
	await expectSignedIn(page, EVA);
});

test("the page says that it takes the person back, and not for ever", async ({
	page,
}) => {
	const app = `${origin()}/app/`;
	const main = page.getByRole("main");
	const start = new Date("2026-05-04T10:00:00Z").getTime();
	const expectOnTheWay = async () => {
		await expect(main).toHaveText(en("signed_in.redirecting"));
		await expectReadable(page);
		await expectNoSideScroll(page);
	};
	// An answer with nothing to show: the browser stays where it is, as if it still waited.
	await page.route(app, (route) => route.fulfill({ status: 204 }));

	await page.clock.setFixedTime(start);
	await page.goto(idgate(app));
	await signIn(page, EVA);
	await expectOnTheWay();

	// What a browser says that kept the page, when the person comes back to it.
	await page.evaluate(() =>
		dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
	);
	await expectSignedIn(page, EVA);
	await expect(goOn(page)).toBeVisible();

	await page.clock.setFixedTime(start + 10_000);
	await page.reload();
	await expectOnTheWay();
});
