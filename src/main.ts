/**
 * The program: `node dist/main.js` with an environment, or `node src/main.ts` in the
 * repository.
 *
 * It turns the environment into options, makes the mail transport that `MAIL_TRANSPORT`
 * names, if it names one, starts the server, and closes it on `SIGTERM` and `SIGINT`. A
 * setting that cannot work ends it with its message and exit code `1`. When it is imported,
 * nothing runs, and {@link startServer} is there for a host that has its options from
 * somewhere else.
 *
 * Only this module and `healthcheck.ts` read the environment.
 *
 * @module
 */

import { stat } from "node:fs/promises";
import process from "node:process";
import { createClog } from "@marianmeres/clog";
import { serve } from "@marianmeres/demino/node";
import type { EmailTransport, EnvGetter } from "@marianmeres/send-email";
import {
	createMockTransport,
	createNodemailerTransport,
	resolveSmtpOptions,
	SmtpEnvError,
} from "@marianmeres/send-email";
import { createIdgate } from "./app.ts";
import type { MailTransportKind } from "./env.ts";
import { DEFAULT_HOST, DEFAULT_PORT, resolveEnvOptions } from "./env.ts";
import type { IdgateLogger, IdgateOptions } from "./options.ts";
import { ConfigError, resolveOptions } from "./options.ts";

/** Where {@link startServer} listens. */
export interface ListenOptions {
	/** Default `"127.0.0.1"`: only this machine can connect. */
	host?: string;
	/** Default `21490`. `0` lets the operating system choose a free one. */
	port?: number;
}

/** A server that is running. */
export interface IdgateServer {
	/**
	 * Where it answers on this machine, with the mount path and no slash at the end:
	 * `"http://127.0.0.1:21490/id"`. It is the identity URL for an app on the same machine.
	 */
	url: string;
	/** The port it listens on, also when the operating system chose it. */
	port: number;
	/** Takes no more requests, waits for those that have begun, and stops the instance. */
	close(): Promise<void>;
}

/**
 * Makes an instance and serves it, once `configDir` is known to exist and the access log to
 * be writable.
 *
 * @throws {ConfigError} that names the option that cannot work.
 * @throws What listening fails with, such as an error with the code `EADDRINUSE`.
 */
export async function startServer(
	options: IdgateOptions,
	listen: ListenOptions = {},
): Promise<IdgateServer> {
	// Before there is an instance, which would begin to remove old files of the log.
	await assertDirectory("configDir", resolveOptions(options).configDir);

	const idgate = createIdgate(options);
	const { basePath, logger, publicUrl } = idgate.options;
	try {
		await idgate.checkWritable();
		const handle = await serve(idgate.app, {
			hostname: listen.host ?? DEFAULT_HOST,
			port: listen.port ?? DEFAULT_PORT,
			webSockets: false,
			// It is said below, through the logger.
			onListen: () => {},
		});
		const url = handle.url.replace(/\/$/, "") + basePath;
		logger.log(`Listening on ${url}/ for ${publicUrl}`);
		return {
			url,
			port: handle.port,
			async close() {
				await handle.shutdown();
				await idgate.close();
			},
		};
	} catch (err) {
		await idgate.close();
		throw err;
	}
}

async function assertDirectory(option: string, path: string): Promise<void> {
	const stats = await stat(path).catch(() => null);
	if (!stats?.isDirectory()) {
		throw new ConfigError(
			`Option "${option}" must be an existing directory: ${path}`,
		);
	}
}

/**
 * The mail transport of a kind:
 *
 * - `smtp` sends over the server that the `SMTP_*` variables name. It connects when it first
 *   has something to send.
 * - `mock` keeps every message in memory and sends none, for tests of a whole deployment.
 * - `log` is {@link createLogTransport}, for development.
 *
 * With either of the last two nobody gets a mail, and a warning says so.
 *
 * @throws {ConfigError} that names the `SMTP_*` variable that is missing or makes no sense.
 */
export function createMailTransport(
	kind: MailTransportKind,
	env: EnvGetter,
	logger: IdgateLogger,
): EmailTransport {
	switch (kind) {
		case "smtp":
			try {
				return createNodemailerTransport(resolveSmtpOptions(env));
			} catch (err) {
				if (err instanceof SmtpEnvError) throw new ConfigError(err.message);
				throw err;
			}
		case "mock":
			logger.warn("MAIL_TRANSPORT=mock: no mail is sent, so nobody gets a code");
			return createMockTransport();
		case "log":
			logger.warn(
				"MAIL_TRANSPORT=log: every mail is printed here in place of being sent, " +
					"codes included. This is for development only",
			);
			return createLogTransport(logger);
		default:
			throw new ConfigError(
				`There is no mail transport ${JSON.stringify(kind satisfies never)}`,
			);
	}
}

/** Prints each message, its text body included, and sends none: the code is read from there. */
export function createLogTransport(logger: IdgateLogger): EmailTransport {
	let count = 0;
	return {
		name: "log",
		async send({ from, to, subject, text }) {
			const externalId = `log-${++count}`;
			logger.log(
				[
					`Mail ${externalId}, not sent`,
					`From: ${from}`,
					`To: ${[to].flat().join(", ")}`,
					`Subject: ${subject}`,
					"",
					text ?? "(no text body)",
				].join("\n"),
			);
			return { externalId };
		},
	};
}

async function main(): Promise<void> {
	const logger = createClog("idgate");
	const env: EnvGetter = (key) => process.env[key];
	let server: IdgateServer;
	try {
		const { options, mail, listen } = resolveEnvOptions(env);
		const transport = mail && createMailTransport(mail.kind, env, logger);
		server = await startServer(
			{
				...options,
				logger,
				mail: mail && transport && { transport, from: mail.from },
			},
			listen,
		);
		// A wrong SMTP setting shows now, and not when somebody waits for a code. The server
		// goes on either way, because a mail server may be away only for a while.
		if (mail?.kind === "smtp") {
			transport?.verify?.().then(
				() => logger.log("The mail server can be reached"),
				(err: unknown) =>
					logger.warn(
						`The mail server cannot be used, so nobody gets a code: ${
							err instanceof Error ? err.message : String(err)
						}`,
					),
			);
		}
	} catch (err) {
		// The message names the setting. A stack trace would only hide it.
		logger.error(err instanceof ConfigError ? err.message : err);
		process.exit(1);
	}

	// Node does nothing about SIGTERM for the first process of a container, which then would
	// be killed only after the time a container has to stop in.
	const stop = async () => {
		await server.close();
		process.exit(0);
	};
	process.once("SIGTERM", stop);
	process.once("SIGINT", stop);
}

if (import.meta.main) await main();
