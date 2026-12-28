// The signed-in screen by itself, as a person has it who did not come from an app.
import type { Page } from "@playwright/test";
import {
	editPeople,
	expect,
	expectNoSideScroll,
	expectReadable,
	expectSignedIn,
	expectSignInScreen,
	signIn,
	test,
	textsOf,
} from "./helpers.ts";
import { MAIN_SITE } from "./instance.ts";

const en = textsOf("en");
const JANA = { email: "jana@example.com", name: "Jana Nová" };

const signOutButton = (page: Page) =>
	page.getByRole("button", { name: en("signed_in.sign_out") });

/** The line that says that the person has signed out. */
const signedOut = (page: Page) =>
	page.getByRole("main").getByText(en("login.signed_out"), { exact: true });

test("it says who is signed in, and after signing out the page says that", async ({
	page,
}) => {
	await page.goto("./");
	await expectSignInScreen(page);
	await expect(signedOut(page)).toHaveCount(0);

	await signIn(page, JANA);
	await expectSignedIn(page, JANA);
	const main = page.getByRole("main");
	await expect(main.getByRole("button")).toHaveText([en("signed_in.sign_out")]);
	// There is nowhere to go on to but the log, which Jana may read, and the main site. One link
	// to that is enough.
	await expect(main.getByRole("link")).toHaveText([en("access_log.heading")]);
	const site = en("common.main_site", { host: MAIN_SITE.host });
	await expect(page.getByRole("link", { name: site })).toHaveCount(1);
	await expectReadable(page);
	await expectNoSideScroll(page);

	await signOutButton(page).click();
	await expectSignInScreen(page);
	await expect(signedOut(page)).toBeVisible();
	await expect(page.getByLabel(en("login.email_label"))).toBeFocused();
	await expectReadable(page);
	await expectNoSideScroll(page);

	await page.reload();
	await expectSignInScreen(page);
	await expect(signedOut(page)).toBeVisible();

	// It is said of this page and this time only.
	await signIn(page, JANA);
	await expectSignedIn(page, JANA);
	await page.context().clearCookies();
	await page.reload();
	await expectSignInScreen(page);
	await expect(signedOut(page)).toHaveCount(0);
});

test("whoever could not be signed out is told so, and still is signed in", async ({
	page,
	pageErrors,
}) => {
	pageErrors.allow(/ERR_FAILED/);
	await page.goto("./");
	await signIn(page, JANA);
	await page.route("**/api/logout", (route) => route.abort());
	await signOutButton(page).click();
	await expect(page.getByRole("alert")).toHaveText(en("error.network"));
	await expectSignedIn(page, JANA);
	await expectReadable(page);
	await expectNoSideScroll(page);

	await page.unroute("**/api/logout");
	await signOutButton(page).click();
	await expect(signedOut(page)).toBeVisible();
	await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a long name fits, markup in it is text, and it can be read in the dark", async ({
	page,
}) => {
	const name = `<b>Jana</b> & ${"Nová".repeat(20)}`;
	editPeople((csv) => csv.replace(JANA.name, name));
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("./");
	await signIn(page, JANA);
	await expectSignedIn(page, { ...JANA, name });
	await expect(page.getByRole("main").locator("b")).toHaveCount(0);
	await expectReadable(page);
	await expectNoSideScroll(page);
});

test("a page that the browser kept asks again who is signed in", async ({ page }) => {
	await page.goto("./");
	await signIn(page, JANA);
	await expectSignedIn(page, JANA);
	// Signed out elsewhere. The browser that runs the tests keeps no page, so it is told that
	// this one was kept.
	await page.context().clearCookies();
	await page.evaluate(() =>
		dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
	);
	await expectSignInScreen(page);
	await expect(signedOut(page)).toHaveCount(0);
});
