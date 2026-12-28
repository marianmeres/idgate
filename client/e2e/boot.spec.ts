// The page starts under a mount path, as the deployment it is: with its logo, its title, its
// languages and its texts. All of that comes from the server, none of it is in the build.
import type { Locator, Page } from "@playwright/test";
import { BUILTIN_CATALOGS } from "../../src/i18n/catalogs.ts";
import {
	editConfig,
	expect,
	expectNoSideScroll,
	expectReadable,
	test,
	textsOf,
} from "./helpers.ts";
import { MOUNT_PATH, origin } from "./instance.ts";

const en = textsOf("en");

/** The example's logo, whose name is the title of the deployment. */
const logo = (page: Page): Locator => page.getByRole("heading").getByRole("img");

/** The switch's button for a language, by what the language calls itself. */
const language = (page: Page, name: string): Locator =>
	page.getByRole("radio", { name, exact: true });

test("the page shows the example's logo and title, and stays under its path", async ({
	page,
}) => {
	const asked: string[] = [];
	page.on("request", (request) => asked.push(request.url()));

	await page.goto("./");
	await expect(page).toHaveTitle("Example club");
	await expect(logo(page)).toHaveAccessibleName("Example club");
	await expect(logo(page)).toHaveJSProperty("complete", true);
	// A picture that could not be loaded is complete too, but it has no size.
	await expect(logo(page)).not.toHaveJSProperty("naturalWidth", 0);
	await expectReadable(page);
	await expectNoSideScroll(page);

	const home = `${origin()}${MOUNT_PATH}/`;
	for (const name of ["api/boot", "theme.css", "scheme.js", "public/logo.svg"]) {
		expect(asked).toContain(home + name);
	}
	expect(asked.filter((url) => !url.startsWith(home))).toEqual([]);
});

test("the language switch changes the texts, and the choice is kept", async ({
	page,
}) => {
	const sk = textsOf("sk");
	await page.goto("./");
	const html = page.locator("html");
	await expect(html).toHaveAttribute("lang", "en");
	await expect(language(page, "English")).toBeChecked();
	const appearance = (name: string) => page.getByRole("button", { name: `${name}: ` });
	await expect(appearance(en("common.appearance"))).toBeVisible();

	await language(page, "slovenčina").click();
	const expectSlovak = async () => {
		await expect(html).toHaveAttribute("lang", "sk");
		await expect(language(page, "slovenčina")).toBeChecked();
		await expect(page).toHaveTitle("Ukážkový klub");
		await expect(logo(page)).toHaveAccessibleName("Ukážkový klub");
		await expect(appearance(sk("common.appearance"))).toBeVisible();
		await expect(appearance(en("common.appearance"))).toHaveCount(0);
	};
	await expectSlovak();
	await expectReadable(page);
	await expectNoSideScroll(page);

	await page.reload();
	await expectSlovak();
});

test("a language of two letters is in a circle, in the middle of the group's end", async ({
	page,
}) => {
	await page.goto("./");
	const group = page.getByRole("radiogroup", { name: en("login.language") });
	const boxOf = async (locator: Locator) => {
		const box = await locator.boundingBox();
		if (!box) throw new Error("It is not on the page");
		return box;
	};
	const outer = await boxOf(group);
	const first = await boxOf(language(page, "English"));
	const last = await boxOf(language(page, "slovenčina"));
	for (const { width, height } of [first, last]) expect(width).toBeCloseTo(height, 1);

	const above = first.y - outer.y;
	expect(first.x - outer.x).toBeCloseTo(above, 1);
	expect(outer.x + outer.width - (last.x + last.width)).toBeCloseTo(above, 1);
});

test("the deployment's own title wins, and without one it is the built-in one", async ({
	page,
}) => {
	const builtIn = BUILTIN_CATALOGS.en?.["app.title"] ?? "";
	expect(builtIn).not.toBe("Example club");

	await page.goto("./");
	await expect(page).toHaveTitle("Example club");

	editConfig("lang/en.json", () => "{}");
	await page.reload();
	await expect(page).toHaveTitle(builtIn);
	await expect(logo(page)).toHaveAccessibleName(builtIn);
});

test("a text that is changed on the server shows after a reload", async ({ page }) => {
	await page.goto("./");
	await language(page, "slovenčina").click();
	await expect(page).toHaveTitle("Ukážkový klub");

	editConfig("lang/sk.json", (text) =>
		text.replace("Ukážkový klub", "Premenovaný klub"),
	);
	await page.reload();
	await expect(page).toHaveTitle("Premenovaný klub");
	await expect(logo(page)).toHaveAccessibleName("Premenovaný klub");
});
