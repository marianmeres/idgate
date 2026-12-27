// The helpers find what they are there to find. The other specs only show that they pass.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	codeOf,
	editPeople,
	expect,
	expectNoSideScroll,
	expectReadable,
	mails,
	test,
} from "./helpers.ts";
import { configDir, origin } from "./instance.ts";

test("an error on the page is seen, of any kind", async ({ page, pageErrors }) => {
	pageErrors.allow(/./);
	await page.goto("./");
	await expect(page.locator("footer")).toBeVisible();
	expect(pageErrors.seen).toEqual([]);

	await page.evaluate(() => {
		console.error("logged");
		setTimeout(() => {
			throw new Error("not caught");
		});
		const script = document.createElement("script");
		script.textContent = "document.title = 'it ran'";
		document.body.append(script);
	});
	const seen = () => pageErrors.seen.join("\n");
	await expect.poll(seen).toContain("logged");
	await expect.poll(seen).toContain("not caught");
	await expect.poll(seen).toContain("Content Security Policy");
	expect(pageErrors.seen).toHaveLength(3);
});

test("small text is found, in a field too, and hidden text is not", async ({ page }) => {
	await page.goto("./");
	await expect(page.locator("footer")).toBeVisible();
	await page.evaluate(() => {
		document.body.insertAdjacentHTML(
			"beforeend",
			'<p style="font-size: 13.9px">tiny words</p>' +
				'<input style="font-size: 12px" placeholder="tiny hint">' +
				'<p style="font-size: 1px; display: none">hidden words</p>',
		);
	});
	const message = await expectReadable(page).then(
		() => "nothing was found",
		(error: Error) => error.message,
	);
	expect(message).toContain("tiny words");
	expect(message).toContain("tiny hint");
	expect(message).not.toContain("hidden words");
});

test("a page that is too wide is found", async ({ page }) => {
	await page.goto("./");
	await expect(page.locator("footer")).toBeVisible();
	await page.evaluate(() => {
		const { style } = document.body.appendChild(document.createElement("div"));
		style.width = "calc(100vw + 10px)";
		style.height = "1px";
	});
	await expect(expectNoSideScroll(page)).rejects.toThrow("the width of the page");
});

test("the code in a mail signs in, until the person is taken out", async ({ page }) => {
	const email = "peter@example.com";
	const headers = { origin: origin() };
	const before = mails(email).length;
	const asked = await page.request.post("api/otp/request", {
		headers,
		data: { email },
	});
	expect(asked.status()).toBe(200);
	await expect.poll(() => mails(email).length).toBe(before + 1);

	const code = codeOf(mails(email).at(-1));
	const data = { email, code };
	const verified = await page.request.post("api/otp/verify", { headers, data });
	expect(verified.status()).toBe(200);

	const who = async () =>
		(await (await page.request.get("api/whoami")).json()).identity;
	expect(await who()).toMatchObject({ email, name: "Peter Horák" });
	editPeople((csv) => csv.replace(/^.*;peter@example\.com;.*\n/m, ""));
	expect(await who()).toBeNull();
	expect(() => editPeople((csv) => csv)).toThrow("changes nothing");
});

test("the next test has the example's people again", () => {
	const example = new URL("../../example/config/people.csv", import.meta.url);
	expect(readFileSync(join(configDir(), "people.csv"), "utf8")).toBe(
		readFileSync(example, "utf8"),
	);
});
