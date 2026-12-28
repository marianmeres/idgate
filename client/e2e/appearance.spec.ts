// Light and dark, the deployment's colours in both, and its font.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
	askForCode,
	codeOf,
	editConfig,
	expect,
	expectNoSideScroll,
	expectReadable,
	expectSignedIn,
	mailAfter,
	test,
	textsOf,
	typeCode,
} from "./helpers.ts";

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

/** The switch in the footer while `name` is on. It is one button, and says so in its name. */
function appearance(page: Page, name: "system" | Scheme) {
	const label = `${en("common.appearance")}: ${en(`common.appearance_${name}`)}`;
	return page.getByRole("button", { name: label, exact: true });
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

test("the switch goes from one scheme to the next, and the choice is kept", async ({
	page,
}) => {
	await page.goto("./");
	await expectScheme(page, "light");
	expect(await stored(page)).toBeNull();

	await appearance(page, "system").click();
	await expect(appearance(page, "light")).toBeVisible();
	await expectScheme(page, "light");
	expect(await stored(page)).toBe("light");
	await page.emulateMedia({ colorScheme: "dark" });
	await expectScheme(page, "light");
	await page.emulateMedia({ colorScheme: "light" });

	await appearance(page, "light").click();
	await expectScheme(page, "dark");
	expect(await stored(page)).toBe("dark");
	await page.reload();
	await expectScheme(page, "dark");

	// The system's again, now and when it changes.
	await appearance(page, "dark").click();
	await expect(appearance(page, "system")).toBeVisible();
	await expectScheme(page, "light");
	expect(await stored(page)).toBeNull();
	await page.emulateMedia({ colorScheme: "dark" });
	await expectScheme(page, "dark");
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

/** The CSS that the documents show for a font, as somebody would copy it. */
function fontExample(): string {
	const file = new URL("../../docs/configuration.md", import.meta.url);
	const blocks = readFileSync(file, "utf8").matchAll(/^```css\n(.*?)\n```$/gms);
	const [css, ...more] = [...blocks]
		.map(([, block = ""]) => block)
		.filter((block) => block.includes("@font-face"));
	if (css === undefined || more.length > 0) throw new Error("There is one example");
	return css;
}

/** Expects every element that can be seen, a button and a field too, to have this font. */
async function expectFont(page: Page, font: string): Promise<void> {
	const fonts = await page.evaluate(() =>
		[...document.body.querySelectorAll("*")]
			.filter((element) => element.checkVisibility({ visibilityProperty: true }))
			.map((element) => ({
				element: `${element.tagName} ${element.textContent?.trim().slice(0, 30)}`,
				font: getComputedStyle(element).fontFamily,
			})),
	);
	expect(fonts.filter(({ element }) => /^(BUTTON|INPUT)/.test(element))).not.toEqual(
		[],
	);
	expect(fonts.filter((found) => !found.font.startsWith(`"${font}"`))).toEqual([]);
}

test("the font of the documents' example is the font of the whole page", async ({
	page,
}) => {
	const jana = { email: "jana@example.com", name: "Jana Nová" };
	editConfig("theme.css", (css) => `${css}\n${fontExample()}\n`);
	// The example names a file that is not there. What the page asks for is all that matters.
	await page.route("**/public/club-sans.woff2", (route) =>
		route.fulfill({ contentType: "font/woff2", body: "" }),
	);

	await page.goto("./");
	await page.getByRole("button", { name: en("password.use") }).click();
	await expect(page.getByLabel(en("password.label"))).toBeVisible();
	await expectFont(page, "Club Sans");
	await page.getByRole("button", { name: en("password.use_code") }).click();
	const mail = await mailAfter(jana.email, () => askForCode(page, jana.email));
	await expectFont(page, "Club Sans");
	await typeCode(page, codeOf(mail));
	await expectSignedIn(page, jana);
	await expectFont(page, "Club Sans");
});
