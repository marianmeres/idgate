// Light and dark, and the deployment's colours in both.
import type { Page } from "@playwright/test";
import { expect, expectNoSideScroll, expectReadable, test, textsOf } from "./helpers.ts";

/** Where the browser keeps the choice. */
const KEY = "idgate:color-scheme";

/** `--stuic-color-primary` of `example/config/theme.css`, which no bundled theme has. */
const PRIMARY = { light: "#1d4ed8", dark: "#93c5fd" };

type Scheme = keyof typeof PRIMARY;

const en = textsOf("en");

/** Expects the scheme on the page: the class, the picture, and the deployment's colour. */
async function expectScheme(page: Page, scheme: Scheme): Promise<void> {
	const html = page.locator("html");
	if (scheme === "dark") await expect(html).toContainClass("dark");
	else await expect(html).not.toContainClass("dark");
	await expect(html).toHaveCSS("--stuic-color-primary", PRIMARY[scheme]);
	await expect(html).toHaveCSS("color-scheme", scheme);
	await expect(page.getByRole("heading").getByRole("img")).toHaveAttribute(
		"src",
		scheme === "dark" ? "public/logo-dark.svg" : "public/logo.svg",
	);
}

/** The choices of the switch in the footer. */
function choice(page: Page, name: "system" | Scheme) {
	return page
		.getByRole("radiogroup", { name: en("common.appearance") })
		.getByRole("radio", { name: en(`common.appearance_${name}`), exact: true });
}

const stored = (page: Page): Promise<string | null> =>
	page.evaluate((key) => localStorage.getItem(key), KEY);

for (const { chosen, system } of [
	{ chosen: "dark", system: "light" },
	{ chosen: "light", system: "dark" },
] as const) {
	test(`a ${chosen} page is never painted ${system} first`, async ({ page }) => {
		await page.emulateMedia({ colorScheme: system });
		await page.addInitScript(
			([key, value]) => {
				localStorage.setItem(key, value);
				// Runs before each time the browser paints, from the first time on.
				const painted: boolean[] = [];
				Object.assign(window, { paintedDark: painted });
				const look = () => {
					if (document.body) {
						const { classList } = document.documentElement;
						painted.push(classList.contains("dark"));
					}
					requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			},
			[KEY, chosen] as const,
		);

		await page.goto("./");
		await expectScheme(page, chosen);
		const painted = await page.evaluate(
			() => (window as unknown as { paintedDark: boolean[] }).paintedDark,
		);
		expect(painted.length).toBeGreaterThan(0);
		expect(new Set(painted)).toEqual(new Set([chosen === "dark"]));
	});
}

test("the scheme is set without the app, by the script in the head", async ({ page }) => {
	await page.addInitScript((key) => localStorage.setItem(key, "dark"), KEY);
	// The app never starts, so what is there was there before it.
	await page.route("**/assets/*.js", (route) =>
		route.fulfill({ contentType: "text/javascript", body: "" }),
	);
	await page.goto("./");
	await expect(page.locator("html")).toContainClass("dark");
	await expect(page.locator("#app")).toBeEmpty();
});

test("the switch changes the scheme, and the choice is kept", async ({ page }) => {
	await page.goto("./");
	await expectScheme(page, "light");
	await expect(choice(page, "system")).toBeChecked();
	expect(await stored(page)).toBeNull();

	await choice(page, "dark").click();
	await expectScheme(page, "dark");
	expect(await stored(page)).toBe("dark");
	await page.reload();
	await expectScheme(page, "dark");
	await expect(choice(page, "dark")).toBeChecked();

	await choice(page, "light").click();
	await expectScheme(page, "light");
	await page.emulateMedia({ colorScheme: "dark" });
	await expectScheme(page, "light");

	// The system's again, now and when it changes.
	await choice(page, "system").click();
	await expectScheme(page, "dark");
	expect(await stored(page)).toBeNull();
	await page.emulateMedia({ colorScheme: "light" });
	await expectScheme(page, "light");
});

test("every text can be read in both schemes", async ({ page }) => {
	for (const scheme of ["light", "dark"] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.goto("./");
		await expectScheme(page, scheme);
		await expectReadable(page);
		await expectNoSideScroll(page);
	}
});
