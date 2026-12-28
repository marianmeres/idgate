/**
 * An app that has no sign-in of its own, to copy from: a page, and two routes of an API.
 *
 * It is handed an `IdentityKit` and asks through it who is calling. Whether that goes over
 * HTTP to the site's instance, or to one that runs in this very process, is decided by whoever
 * makes the kit. Nothing in this file depends on it.
 *
 * @module
 */

import { join } from "node:path";
import type { Demino, DeminoHandler } from "@marianmeres/demino";
import { demino } from "@marianmeres/demino";
import { html } from "@marianmeres/safe-html";
import {
	identify,
	identityAnswerOf,
	identityOf,
	requireIdentity,
} from "../src/demino.ts";
import type { Identity, IdentityAnswer, IdentityKit } from "../src/kit.ts";
import { loginAddress } from "../src/kit.ts";

export interface ExampleAppOptions {
	/** Where the app is on its host, such as `"/app"`. */
	mountPath: string;
	kit: IdentityKit;
}

export function createExampleApp({ mountPath, kit }: ExampleAppOptions): Demino {
	// The logger is not for decoration. Without one, demino prints every request with its
	// headers, and the session's cookie and an agent's token are among them.
	const app = demino(mountPath, [noStore, identify(kit)], { logger: console });

	app.get("/", (req, _info, ctx) => {
		const answer = identityAnswerOf(ctx);
		const { identity, loginUrl } = answer;
		if (identity !== null) return homePage(mountPath, identity, answer);
		// Whoever shows a token is a script, which can do nothing with a page to sign in on.
		if (req.headers.has("authorization")) {
			return Response.json({ error: "unauthorized", loginUrl }, { status: 401 });
		}
		// The address the browser is at. Behind a proxy a server may see another one, and has
		// to be told its public address.
		const location = loginAddress(loginUrl, ctx.url.href);
		return new Response(null, { status: 302, headers: { location } });
	});

	app.get("/api/me", requireIdentity(), (_req, _info, ctx) => ({
		identity: identityOf(ctx),
	}));

	const staffOnly = requireIdentity({ kind: "person", groups: ["staff"] });
	app.get("/api/staff", staffOnly, () => ({ ok: true }));

	app.static("/public", join(import.meta.dirname, "app-public"));
	return app;
}

/** Every answer depends on who is calling, or may carry a cookie of theirs. */
const noStore: DeminoHandler = (_req, _info, ctx) => {
	ctx.headers.set("cache-control", "no-store");
};

function homePage(
	mountPath: string,
	{ name, groups }: Identity,
	{ logoutUrl, logUrl }: IdentityAnswer,
): Response {
	const page = html`<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>Example app</title>
	<link rel="icon" href="data:,">
	<link rel="stylesheet" href="${mountPath}/public/app.css">
	<script defer src="${mountPath}/public/sign-out.js"></script>
</head>
<body>
	<h1>Hello ${name}</h1>
	${
		groups.length > 0
			? html`<p>Your groups:</p><ul>${groups.map((group) => html`<li>${group}</li>`)}</ul>`
			: html`<p>You are in no group.</p>`
	}
	${logUrl ? html`<p><a href="${logUrl}">Sign-ins</a></p>` : ""}
	<button type="button" data-logout-url="${logoutUrl}">Sign out</button>
</body>
</html>
`;
	const policy = [
		// No script inside the page, so a name that got into it unescaped could not run either.
		"default-src 'self'",
		// The icon that is none. A browser would ask the host for `/favicon.ico` without it.
		"img-src 'self' data:",
		// Signing out is a request to idgate, which may be on another host of the site.
		`connect-src ${new URL(logoutUrl).origin}`,
		"frame-ancestors 'none'",
	];
	return new Response(String(page), {
		headers: {
			"content-type": "text/html; charset=utf-8",
			"content-security-policy": policy.join("; "),
		},
	});
}
