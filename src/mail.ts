/**
 * The one mail idgate sends: the code a person signs in with.
 *
 * {@link buildOtpMail} writes it and {@link sendMail} hands it over. The first is pure: the
 * caller reads the deployment's own texts, so that an edit of them shows in the next mail.
 * Both are for an instance that has `mail`, and throw for one that has none.
 * The HTML body comes out of `@marianmeres/safe-html` templates, which escape every value
 * put in them, whether it comes from the identity source or from a deployment's text.
 *
 * @module
 */

import type { SafeHtml } from "@marianmeres/safe-html";
import { html, join } from "@marianmeres/safe-html";
import type { SendOptions } from "@marianmeres/send-email";
import { messagesFor } from "./i18n/catalogs.ts";
import type { Messages } from "./i18n/core.ts";
import { createT } from "./i18n/core.ts";
import type { MailOptions, ResolvedOptions } from "./options.ts";

/** What a mail is written with, whoever it goes to. */
export interface MailContext {
	o: ResolvedOptions;
	/** The deployment's own texts by language, as `loadAllCustomMessages` returns them. */
	custom: Record<string, Messages>;
}

export interface OtpMailInput {
	/** The person's address. */
	to: string;
	/** The person's name, for the greeting. */
	name: string;
	code: string;
	/** The language the person is using. One that is not offered gives the default one. */
	lang: string;
}

/** Where the text of the link has the address. Each body fills it in its own way. */
const URL_PLACEHOLDER = "{url}";

/** Whatever could end a line of a header, and white space of any other kind with it. */
const BREAKS_AND_SPACES = /[\p{Cc}\s]+/gu;

/**
 * The mail with a code: the code, how long it is valid, where to enter it, and that whoever
 * did not ask for it can ignore it. The text body and the HTML body say the same. The title
 * is the text `app.title` in the mail's language.
 */
export function buildOtpMail(c: MailContext, m: OtpMailInput): SendOptions {
	const { o } = c;
	const lang = o.languages.includes(m.lang) ? m.lang : o.defaultLanguage;
	const t = createT(lang, messagesFor(lang, c.custom[lang]));
	const title = oneLine(t("app.title"));

	const subject = oneLine(t("mail.otp.subject", { code: m.code, title }));
	const greeting = t("mail.otp.greeting", { name: m.name });
	const intro = t("mail.otp.intro", { title });
	// Rounded down, so that the mail never promises more time than there is.
	const minutes = Math.max(1, Math.floor(o.otp.ttlSeconds / 60));
	const validity = t("mail.otp.validity", { count: minutes });
	// Asked for without a value, the placeholder stays, and the text is cut in two there.
	const aroundUrl = t("mail.otp.link").split(URL_PLACEHOLDER);
	const ignore = t("mail.otp.ignore");

	const text = [
		greeting,
		intro,
		m.code,
		validity,
		aroundUrl.join(o.pageUrl),
		ignore,
	].join("\n\n");

	const link = html`<a href="${o.pageUrl}">${o.pageUrl}</a>`;
	const body = html`<p>${greeting}</p>
<p>${intro}</p>
<p style="font-size: 24px; font-weight: bold; letter-spacing: 4px; font-family: monospace">${m.code}</p>
<p>${validity}</p>
<p>${join(aroundUrl, link)}</p>
<p>${ignore}</p>`;

	return {
		to: m.to,
		from: mailOf(o).from,
		subject,
		text: `${text}\n`,
		html: htmlDocument(lang, subject, body),
	};
}

/**
 * Hands `message` to the transport of the options, and logs how that went.
 *
 * Nothing of the message is logged, because it may hold a code. When it was not sent, this
 * rejects with what the transport threw.
 */
export async function sendMail(o: ResolvedOptions, message: SendOptions): Promise<void> {
	const { transport } = mailOf(o);
	try {
		const { externalId } = await transport.send(message);
		o.logger.debug(`Mail sent through ${transport.name} (${externalId})`);
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		o.logger.error(`Mail not sent through ${transport.name}: ${reason}`);
		throw err;
	}
}

/** The option `mail`. No route that sends anything is there without it. */
function mailOf(o: ResolvedOptions): MailOptions {
	if (o.mail === null) throw new Error("This instance has no mail to send with");
	return o.mail;
}

/** A subject is a header, and a line break in one would start the next header. */
function oneLine(value: string): string {
	return value.replace(BREAKS_AND_SPACES, " ").trim();
}

function htmlDocument(lang: string, title: string, body: SafeHtml): string {
	return String(html`<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
</head>
<body style="font-family: sans-serif; font-size: 16px; line-height: 1.5">
${body}
</body>
</html>
`);
}
