/**
 * The Slovak texts, over the English ones. `en.ts` says where each is shown.
 *
 * A count has four forms in Slovak: `_one` for 1, `_few` for 2 to 4, `_many` for a fraction
 * and `_other` for every other number. The keys are those of `en.ts` otherwise, and a test
 * holds the two together.
 *
 * The page is built from this same file, so nothing here may import a Node module.
 *
 * @module
 */

import type { Messages } from "./core.ts";

export const sk: Messages = {
	"app.title": "idgate",

	"login.description": "",

	"login.heading": "Prihlásenie",
	"login.email_label": "E-mailová adresa",
	"login.email_required": "Zadajte e-mailovú adresu.",
	"login.email_invalid": "Zadajte platnú e-mailovú adresu.",
	"login.submit": "Poslať prihlasovací kód",
	"login.submitting": "Odosiela sa…",
	"login.support_prompt": "Potrebujete pomoc?",
	"login.language": "Jazyk",
	"login.signed_out": "Odhlásenie prebehlo úspešne.",

	"otp.heading": "Skontrolujte si e-mail",
	"otp.subheading": "Ak má adresa {email} prístup, posielame na ňu prihlasovací kód.",
	"otp.digit_label": "Prihlasovací kód, číslica {number} z {length}",
	"otp.submit": "Prihlásiť sa",
	"otp.submitting": "Prihlasuje sa…",
	"otp.wrong_code": "Tento kód nie je správny.",
	"otp.attempts_remaining_one": "Zostáva {count} pokus",
	"otp.attempts_remaining_few": "Zostávajú {count} pokusy",
	"otp.attempts_remaining_many": "Zostáva {count} pokusu",
	"otp.attempts_remaining_other": "Zostáva {count} pokusov",
	"otp.no_attempts": "Tento kód už nemožno použiť. Požiadajte o nový.",
	"otp.request_new": "Poslať nový kód",
	"otp.resend_prompt": "Neprišiel e-mail?",
	"otp.resend": "Poslať nový kód",
	"otp.resend_wait_one": "O nový kód môžete požiadať o {count} sekundu.",
	"otp.resend_wait_few": "O nový kód môžete požiadať o {count} sekundy.",
	"otp.resend_wait_many": "O nový kód môžete požiadať o {count} sekundy.",
	"otp.resend_wait_other": "O nový kód môžete požiadať o {count} sekúnd.",
	"otp.resent": "Nový kód je na ceste.",
	"otp.change_email": "Použiť inú adresu",

	"password.label": "Heslo",
	"password.required": "Zadajte heslo.",
	"password.submit": "Prihlásiť sa",
	"password.submitting": "Prihlasuje sa…",
	"password.wrong": "Adresa alebo heslo nie je správne.",
	"password.use": "Prihlásiť sa heslom",
	"password.use_code": "Prihlásiť sa kódom z e-mailu",

	"signed_in.heading": "Prihlásenie je aktívne",
	"signed_in.as": "Prihlásený účet: {name} ({email}).",
	"signed_in.continue": "Pokračovať",
	"signed_in.redirecting": "Presmerúvame vás späť…",
	"signed_in.sign_out": "Odhlásiť sa",

	"access_log.heading": "Záznam prihlásení",
	"access_log.back": "Späť",
	"access_log.forbidden": "{name} ({email}) nemá prístup k záznamu prihlásení.",
	"access_log.note":
		"Najnovšie je hore. Časy sú vo vašom časovom pásme a mená sú dnešné. Nové záznamy uvidíte po opätovnom načítaní stránky.",
	"access_log.show": "Čo zobraziť",
	"access_log.show_everything": "Všetko",
	"access_log.show_attention": "Na kontrolu",
	"access_log.search_label": "Hľadať adresu, id alebo IP adresu",
	"access_log.column_time": "Čas",
	"access_log.column_event": "Udalosť",
	"access_log.column_person": "Osoba",
	"access_log.column_ip": "IP adresa",
	"access_log.event_code_requested": "Žiadosť o kód",
	"access_log.event_code_unknown": "Žiadosť o kód s neznámou adresou",
	"access_log.event_login_ok": "Prihlásenie",
	"access_log.event_login_failed": "Neúspešné prihlásenie",
	"access_log.event_logout": "Odhlásenie",
	"access_log.method_code": "Kódom z e-mailu",
	"access_log.method_password": "Heslom",
	"access_log.reason_wrong_code": "Kód nebol správny.",
	"access_log.reason_wrong_password": "Heslo nebolo správne.",
	"access_log.reason_no_code": "Tento prehliadač nemal kód pre túto adresu.",
	"access_log.reason_expired": "Platnosť kódu vypršala.",
	"access_log.reason_exhausted": "Priveľa nesprávnych pokusov o kód.",
	"access_log.reason_no_password": "Táto osoba nemá heslo.",
	"access_log.reason_unknown": "Adresa nikomu nepatrí.",
	"access_log.no_address": "Bez adresy",
	"access_log.ip_credit": "Údaje o IP adresách poskytuje",
	"access_log.older": "Staršie",
	"access_log.loading": "Načítava sa…",
	"access_log.empty": "Nie je čo zobraziť.",
	"access_log.end": "Staršie záznamy už nie sú.",
	"access_log.nothing_yet":
		"V tejto časti záznamu sa nič nenašlo. Staršie časti ešte možno prehľadať.",
	"access_log.failed": "Záznam sa nepodarilo načítať. Skúste to o chvíľu znova.",
	"access_log.retry": "Skúsiť znova",

	"common.appearance": "Vzhľad",
	"common.appearance_system": "Podľa systému",
	"common.appearance_light": "Svetlý",
	"common.appearance_dark": "Tmavý",
	"common.main_site": "Späť na {host}",

	"error.boot":
		"Aplikáciu sa nepodarilo spustiť. Skontrolujte pripojenie a načítajte stránku znova.",
	"error.rate_limited": "Príliš veľa pokusov. Chvíľu počkajte a skúste to znova.",
	"error.rate_limited_wait_one":
		"Príliš veľa pokusov. Skúste to znova o {count} sekundu.",
	"error.rate_limited_wait_few":
		"Príliš veľa pokusov. Skúste to znova o {count} sekundy.",
	"error.rate_limited_wait_many":
		"Príliš veľa pokusov. Skúste to znova o {count} sekundy.",
	"error.rate_limited_wait_other":
		"Príliš veľa pokusov. Skúste to znova o {count} sekúnd.",
	"error.network": "Server je nedostupný. Skontrolujte pripojenie a skúste to znova.",
	"error.unavailable": "Prihlásenie teraz nie je možné. Skúste to o chvíľu znova.",
	"error.unexpected": "Niečo sa pokazilo. Skúste to znova.",

	"mail.otp.subject": "{code} je váš prihlasovací kód do aplikácie {title}",
	"mail.otp.greeting": "Dobrý deň, {name},",
	"mail.otp.intro": "váš prihlasovací kód do aplikácie {title} je:",
	"mail.otp.validity_one": "Kód platí {count} minútu.",
	"mail.otp.validity_few": "Kód platí {count} minúty.",
	"mail.otp.validity_many": "Kód platí {count} minúty.",
	"mail.otp.validity_other": "Kód platí {count} minút.",
	"mail.otp.link": "Zadajte ho na prihlasovacej stránke: {url}",
	"mail.otp.ignore": "Ak ste o tento kód nežiadali, môžete tento e-mail ignorovať.",
};
