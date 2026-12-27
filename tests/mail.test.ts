import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { EmailTransport } from "@marianmeres/send-email";
import { createMockTransport } from "@marianmeres/send-email";
import type { Messages } from "../src/i18n/core.ts";
import type { MailContext, OtpMailInput } from "../src/mail.ts";
import { buildOtpMail, sendMail } from "../src/mail.ts";
import type { IdgateLogger, IdgateOptions, ResolvedOptions } from "../src/options.ts";
import { resolveOptions } from "../src/options.ts";

const FROM = "idgate@example.com";
const PAGE_URL = "https://example.com/id/";
const TITLE = "Acme Club";
/** With a zero in front, which a number would lose. */
const CODE = "042917";

/** Keeps every line it is given, with its level in front. */
function recorder(): IdgateLogger & { lines: string[] } {
	const lines: string[] = [];
	const at =
		(level: string) =>
		(...args: unknown[]): void => {
			lines.push([level, ...args.map(String)].join(" "));
		};
	return {
		lines,
		debug: at("debug"),
		log: at("log"),
		warn: at("warn"),
		error: at("error"),
	};
}

function options(overrides: Partial<IdgateOptions> = {}): ResolvedOptions {
	return resolveOptions({
		publicUrl: "https://example.com/id",
		sessionSecret: "s".repeat(32),
		configDir: "/nonexistent/idgate/config",
		mail: { transport: createMockTransport(), from: FROM },
		logger: recorder(),
		...overrides,
	});
}

function context(
	custom: Record<string, Messages> = {},
	overrides: Partial<IdgateOptions> = {},
): MailContext {
	return { o: options(overrides), custom };
}

/** The deployment's own title, in both languages. */
function titled(title: string): Record<string, Messages> {
	return { en: { "app.title": title }, sk: { "app.title": title } };
}

function input(lang: string, name = "Jana"): OtpMailInput {
	return { to: "jana@example.com", name, code: CODE, lang };
}

/** The mail as three texts. A mail without one of its bodies fails the test. */
function build(
	c: MailContext,
	m: OtpMailInput,
): { subject: string; text: string; html: string } {
	const { subject, text, html } = buildOtpMail(c, m);
	assert.ok(text, "a text body");
	assert.ok(html, "an HTML body");
	return { subject, text, html };
}

describe("the code mail", () => {
	test("goes from the configured sender to the person, and to nobody else", () => {
		const mail = buildOtpMail(context(), input("en"));
		assert.equal(mail.to, "jana@example.com");
		assert.equal(mail.from, FROM);
		assert.deepEqual(
			Object.keys(mail).sort(),
			["from", "html", "subject", "text", "to"],
			"no copy, no reply address",
		);
	});

	test("in English, as a whole", () => {
		const mail = build(context(titled(TITLE)), input("en"));
		assert.equal(mail.subject, `${CODE} is your ${TITLE} login code`);
		assert.equal(
			mail.text,
			[
				"Hello Jana,",
				`Your login code for ${TITLE} is:`,
				CODE,
				"The code is valid for 10 minutes.",
				`Enter it on the login page: ${PAGE_URL}`,
				"If you did not ask for this code, you can ignore this email.\n",
			].join("\n\n"),
		);
		assert.ok(mail.html.startsWith("<!doctype html>\n"));
		assert.ok(mail.html.includes('<html lang="en">'));
		assert.ok(mail.html.includes(`<title>${mail.subject}</title>`));
	});

	test("the two bodies hold the same code, the same address and the same words", () => {
		for (const lang of ["en", "sk"]) {
			const { text, html } = build(context(titled(TITLE)), input(lang));
			assert.ok(html.includes(`>${CODE}</p>`), lang);
			assert.ok(html.includes(`<a href="${PAGE_URL}">${PAGE_URL}</a>`), lang);

			const inHtml = html
				.slice(html.indexOf("<body"), html.indexOf("</body>"))
				.replace(/<[^>]*>/g, "")
				.trim()
				.split("\n");
			assert.deepEqual(inHtml, text.trim().split("\n\n"), lang);
		}
	});

	test("the address is the page's, at the root of a host too", () => {
		const c = context({}, { publicUrl: "https://id.example.com" });
		const { text, html } = build(c, input("en"));
		assert.ok(text.includes("login page: https://id.example.com/\n"));
		assert.ok(html.includes('<a href="https://id.example.com/">'));
	});

	test("in Slovak, with the plural form the minutes need", () => {
		const cases: [number, string][] = [
			[60, "Kód platí 1 minútu."],
			[120, "Kód platí 2 minúty."],
			[240, "Kód platí 4 minúty."],
			[300, "Kód platí 5 minút."],
			[600, "Kód platí 10 minút."],
		];
		for (const [ttlSeconds, validity] of cases) {
			const c = context(titled(TITLE), { otp: { ttlSeconds } });
			const mail = build(c, input("sk"));
			assert.equal(
				mail.subject,
				`${CODE} je váš prihlasovací kód do aplikácie ${TITLE}`,
			);
			assert.ok(mail.text.includes(validity), `${ttlSeconds} s: ${validity}`);
			assert.ok(mail.html.includes(validity), `${ttlSeconds} s: ${validity}`);
			assert.ok(mail.html.includes('<html lang="sk">'));
		}
	});

	test("the minutes are rounded down, and are never fewer than one", () => {
		const cases: [number, string][] = [
			[1, "1 minute."],
			[60, "1 minute."],
			[119, "1 minute."],
			[150, "2 minutes."],
		];
		for (const [ttlSeconds, minutes] of cases) {
			const { text } = build(context({}, { otp: { ttlSeconds } }), input("en"));
			assert.ok(text.includes(`valid for ${minutes}`), `${ttlSeconds} s`);
		}
	});
});

describe("the title and the other texts", () => {
	test("without a title of the deployment's own, the built-in one is used", () => {
		const { subject } = build(context(), input("en"));
		assert.equal(subject, `${CODE} is your idgate login code`);
	});

	test("the title is the one of the mail's language", () => {
		const c = context({
			en: { "app.title": "Acme Club" },
			sk: { "app.title": "Klub Acme" },
		});
		const en = build(c, input("en"));
		assert.equal(en.subject, `${CODE} is your Acme Club login code`);
		assert.ok(en.text.includes("Your login code for Acme Club is:"));

		const sk = build(c, input("sk"));
		assert.equal(
			sk.subject,
			`${CODE} je váš prihlasovací kód do aplikácie Klub Acme`,
		);
		assert.ok(sk.html.includes("Klub Acme"));
		assert.ok(!sk.html.includes("Acme Club"));
	});

	test("a text of the deployment's own replaces that one text", () => {
		const c = context({ sk: { "mail.otp.ignore": "Inak nič nerobte." } });
		const { text, html } = build(c, input("sk"));
		assert.ok(text.endsWith("\n\nInak nič nerobte.\n"));
		assert.ok(html.includes("<p>Inak nič nerobte.</p>"));
		assert.ok(text.includes("Kód platí 10 minút."), "the rest stays built in");
	});

	test("a language of the deployment's own has English under it", () => {
		const c = context(
			{ de: { "mail.otp.greeting": "Hallo {name}," } },
			{ languages: ["en", "de"] },
		);
		const { text, html } = build(c, input("de"));
		assert.ok(text.startsWith("Hallo Jana,\n"));
		assert.ok(text.includes("The code is valid for 10 minutes."));
		assert.ok(html.includes('<html lang="de">'));
	});

	test("the address may stand anywhere in its text, and more than once", () => {
		const c = context({ en: { "mail.otp.link": "{url} <- here, at {url}" } });
		const { text, html } = build(c, input("en"));
		assert.ok(text.includes(`\n${PAGE_URL} <- here, at ${PAGE_URL}\n`));
		const link = `<a href="${PAGE_URL}">${PAGE_URL}</a>`;
		assert.ok(html.includes(`<p>${link} &lt;- here, at ${link}</p>`));
	});
});

describe("a language the deployment does not offer", () => {
	test("gives the mail of the default language", () => {
		const sk = context(titled(TITLE), { defaultLanguage: "sk" });
		assert.deepEqual(buildOtpMail(sk, input("de")), buildOtpMail(sk, input("sk")));

		const en = context(titled(TITLE));
		for (const lang of ["de", "", "EN", "toString", "__proto__"]) {
			assert.deepEqual(
				buildOtpMail(en, input(lang)),
				buildOtpMail(en, input("en")),
				JSON.stringify(lang),
			);
		}
	});

	test("so does a built-in one that is not among the deployment's", () => {
		const c = context(titled(TITLE), { languages: ["en"] });
		assert.deepEqual(buildOtpMail(c, input("sk")), buildOtpMail(c, input("en")));
	});
});

describe("values that are not plain words", () => {
	test("a name with markup is text in the HTML body", () => {
		const { text, html } = build(context(), input("en", "<b>x</b>"));
		assert.ok(html.includes("<p>Hello &lt;b&gt;x&lt;/b&gt;,</p>"));
		assert.ok(!html.includes("<b>"));
		assert.ok(text.includes("Hello <b>x</b>,"), "the text body has it as it is");
	});

	test("a name that looks like a placeholder is not filled in", () => {
		const { text } = build(context(), input("en", "{name} {url}"));
		assert.ok(text.startsWith("Hello {name} {url},\n"));
	});

	test("a title or a text with markup is text in the HTML body", () => {
		const c = context({
			en: { "app.title": "<i>Acme</i> & Co", "mail.otp.ignore": "<img src=x>" },
		});
		const { subject, html } = build(c, input("en"));
		assert.equal(subject, `${CODE} is your <i>Acme</i> & Co login code`);
		assert.ok(html.includes("for &lt;i&gt;Acme&lt;/i&gt; &amp; Co is:"));
		assert.ok(html.includes("<p>&lt;img src=x&gt;</p>"));
		assert.ok(!html.includes("<i>"));
		assert.ok(!html.includes("<img"));
	});

	test("a title with line breaks gives a one-line subject", () => {
		const titles = [
			"Acme\nClub",
			"Acme\r\n\r\nClub\n",
			"Acme\u0085Club",
			"Acme Club ",
			"\u0000Acme\u000b\tClub",
		];
		for (const title of titles) {
			const { subject } = build(context(titled(title)), input("en"));
			assert.equal(
				subject,
				`${CODE} is your Acme Club login code`,
				JSON.stringify(title),
			);
		}

		const header = titled("Acme\r\nBcc: x@example.com");
		assert.equal(
			build(context(header), input("en")).subject,
			`${CODE} is your Acme Bcc: x@example.com login code`,
		);
	});

	test("so does a subject text with line breaks", () => {
		const c = context({ en: { "mail.otp.subject": "Code:\n{code}\r\n" } });
		assert.equal(build(c, input("en")).subject, `Code: ${CODE}`);
	});
});

describe("sendMail", () => {
	test("hands the message to the transport, and logs that without its content", async () => {
		const logger = recorder();
		const transport = createMockTransport();
		const o = options({ mail: { transport, from: FROM }, logger });
		const mail = buildOtpMail({ o, custom: {} }, input("en"));
		await sendMail(o, mail);

		assert.equal(transport.sentEmails.length, 1);
		const { sentAt: _, ...sent } = transport.sentEmails[0] ?? {};
		assert.deepEqual(sent, mail);

		assert.equal(logger.lines.length, 1);
		assert.match(logger.lines[0] ?? "", /^debug Mail sent through mock/);
		assert.ok(!logger.lines[0]?.includes(CODE));
	});

	test("rejects when the transport does, and logs the reason without the code", async () => {
		const logger = recorder();
		const transport = createMockTransport({
			failOnSend: true,
			errorMessage: "SMTP is down",
		});
		const o = options({ mail: { transport, from: FROM }, logger });
		const mail = buildOtpMail({ o, custom: {} }, input("en"));
		await assert.rejects(sendMail(o, mail), /SMTP is down/);

		assert.equal(logger.lines.length, 1);
		assert.match(logger.lines[0] ?? "", /^error Mail not sent .*SMTP is down/);
		assert.ok(!logger.lines[0]?.includes(CODE));
	});

	test("rejects with what was thrown, even when that is not an Error", async () => {
		const logger = recorder();
		const transport: EmailTransport = {
			name: "broken",
			send: () => Promise.reject("nope"),
		};
		const o = options({ mail: { transport, from: FROM }, logger });
		await assert.rejects(
			sendMail(o, { to: "a@example.com", from: FROM, subject: "s", text: "t" }),
			(err) => err === "nope",
		);
		assert.deepEqual(logger.lines, ["error Mail not sent through broken: nope"]);
	});
});
