/**
 * The English texts, which also stand in for whatever another language lacks.
 *
 * The first part of a key says where its text is shown: `app.*` everywhere, `login.*` and
 * `otp.*` on the two steps of signing in with a code, `password.*` where a password signs in,
 * `signed_in.*` once that is done, `common.*` and `error.*` on any screen, `mail.*` in the
 * mail. A text with a count is one key per plural form (`_one`, `_other`). `sk.ts` has the
 * same keys, and a test holds the two together.
 *
 * The page is built from this same file, so nothing here may import a Node module.
 *
 * @module
 */

import type { Messages } from "./core.ts";

export const en: Messages = {
	// What the deployment is called: the page's title, the logo's text for those who do not
	// see it, and the `{title}` of the mail. A deployment gives its own; this one only holds
	// the place.
	"app.title": "idgate",

	// Under the title on the address step, as plain text with its line breaks. It is empty
	// until a deployment says something here.
	"login.description": "",

	// The address step.
	"login.heading": "Sign in",
	"login.email_label": "Email address",
	"login.email_required": "Enter your email address.",
	"login.email_invalid": "Enter a valid email address.",
	"login.submit": "Send me a login code",
	"login.submitting": "Sending…",
	// The support address comes right after it, as a link.
	"login.support_prompt": "Need help?",
	// What a screen reader calls the language switch.
	"login.language": "Language",
	// On the address step, right after signing out.
	"login.signed_out": "You have been signed out.",

	// The code step. It reads the same for an address that nobody has, so that it does not
	// tell who may sign in. The part after `otp.` is the name the UI library's form has for
	// the text.
	"otp.heading": "Check your email",
	"otp.subheading": "If {email} may sign in, a login code is on its way to it.",
	// What a screen reader calls each box of the code: `number` is which one of `length`.
	"otp.digit_label": "Login code, digit {number} of {length}",
	"otp.submit": "Sign in",
	"otp.submitting": "Signing in…",
	"otp.wrong_code": "That code is not right.",
	"otp.attempts_remaining_one": "{count} attempt left",
	"otp.attempts_remaining_other": "{count} attempts left",
	"otp.no_attempts": "This code can no longer be used. Ask for a new one.",
	"otp.request_new": "Send me a new code",
	"otp.resend_prompt": "No email?",
	"otp.resend": "Send a new code",
	"otp.resend_wait_one": "You can ask for a new code in {count} second.",
	"otp.resend_wait_other": "You can ask for a new code in {count} seconds.",
	"otp.resent": "A new code is on its way.",
	"otp.change_email": "Use a different address",

	// Signing in with a password, where the deployment has them: on the address step, under
	// the address. `password.wrong` never says which of the two is wrong, so that it does not
	// tell who may sign in.
	"password.label": "Password",
	"password.required": "Enter your password.",
	"password.submit": "Sign in",
	"password.submitting": "Signing in…",
	"password.wrong": "The address or the password is not right.",
	// The way from the one to the other, where the deployment has both.
	"password.use": "Sign in with a password",
	"password.use_code": "Sign in with a code by email",

	// Who is signed in, and where to go from here.
	"signed_in.heading": "You are signed in",
	"signed_in.as": "Signed in as {name} ({email}).",
	"signed_in.continue": "Continue",
	// While the browser is on its way back to the app the person came from.
	"signed_in.redirecting": "Taking you back…",
	"signed_in.sign_out": "Sign out",

	// The switch between light and dark: what a screen reader calls it, and its options.
	// `system` does as the device does.
	"common.appearance": "Appearance",
	"common.appearance_system": "System",
	"common.appearance_light": "Light",
	"common.appearance_dark": "Dark",
	// The link to the site this instance is a part of. `host` is the site's host name, less a
	// leading `www.`; a deployment may write the site's name here instead.
	"common.main_site": "Back to {host}",

	// The page is there, but the server did not answer its first question.
	"error.boot": "The app could not start. Check your connection and reload the page.",
	// A limit is reached. `count` is how many seconds to wait, when the server says so.
	"error.rate_limited": "Too many attempts. Wait a moment and try again.",
	"error.rate_limited_wait_one": "Too many attempts. Try again in {count} second.",
	"error.rate_limited_wait_other": "Too many attempts. Try again in {count} seconds.",
	"error.network":
		"The server could not be reached. Check your connection and try again.",
	// The server answers, but cannot sign anybody in at the moment.
	"error.unavailable": "Signing in is not possible right now. Try again in a moment.",
	"error.unexpected": "Something went wrong. Try again.",

	// The mail with the code. `title` is `app.title` in the language of the mail.
	"mail.otp.subject": "{code} is your {title} login code",
	"mail.otp.greeting": "Hello {name},",
	"mail.otp.intro": "Your login code for {title} is:",
	"mail.otp.validity_one": "The code is valid for {count} minute.",
	"mail.otp.validity_other": "The code is valid for {count} minutes.",
	"mail.otp.link": "Enter it on the login page: {url}",
	"mail.otp.ignore": "If you did not ask for this code, you can ignore this email.",
};
