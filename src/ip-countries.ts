/**
 * The country of an IP address, for those who read the access log on the page.
 *
 * It comes from a database file on this host, an IPinfo Lite one, so no address of a person
 * goes to anybody else. All of the file is held in memory, some 24 MB. So it is loaded when
 * the log is first read, and never in an instance whose log nobody opens. From then on a file
 * that takes its place is noticed and loaded by itself.
 *
 * Nothing here keeps the log from being read. While the file is missing, or cannot be used, no
 * address has a country, and every reading tries the file again.
 *
 * @module
 */

import type { IpCountry } from "@marianmeres/ip-country";
import { createIpCountry } from "@marianmeres/ip-country";
import type { IdgateLogger } from "./options.ts";

/**
 * The country of an address, as two capital letters (ISO 3166-1). `null` for one that is
 * private or not known, and for what is no address.
 */
export type CountryOf = (ip: string) => string | null;

/** What {@link createIpCountries} takes. */
export interface IpCountriesOptions {
	/** The database file, or `null` for none: then nothing has a country. */
	file: string | null;
	logger: IdgateLogger;
}

/** The countries of one instance. */
export interface IpCountries {
	/**
	 * Resolves to the lookup, once the database is loaded. Those who ask while it is being
	 * loaded wait for the same one. It never rejects: without a database that can be used, the
	 * lookup knows no country. The log says why, once for each thing that is wrong.
	 */
	load(): Promise<CountryOf>;
	/** Stops watching the file, also one that is still being loaded. No other is loaded. */
	close(): Promise<void>;
}

const NOT_KNOWN: CountryOf = () => null;

/** The countries out of the database in `file`. See the module's description. */
export function createIpCountries({ file, logger }: IpCountriesOptions): IpCountries {
	/** The one that is loaded or being loaded. */
	let database: Promise<IpCountry | null> | null = null;
	/** What was wrong with the file the last time. */
	let problem: string | null = null;
	let isClosed = false;

	async function open(path: string): Promise<IpCountry | null> {
		try {
			return await createIpCountry(path, {
				onReload: (built) => {
					const day = built.toISOString().slice(0, 10);
					logger.log(`IP countries: a new database is in use, built ${day}`);
				},
				onReloadError: (err) => {
					logger.warn(
						`IP countries: the one before stays in use. ${err.message}`,
					);
				},
			});
		} catch (err) {
			// The next reading tries again: nothing watches for a file that arrives later.
			database = null;
			const text = err instanceof Error ? err.message : String(err);
			if (text !== problem) {
				logger.warn(`IP countries: the log is shown without them. ${text}`);
			}
			problem = text;
			return null;
		}
	}

	return {
		async load() {
			if (file === null || isClosed) return NOT_KNOWN;
			database ??= open(file);
			const loaded = await database;
			return loaded === null ? NOT_KNOWN : (ip) => loaded.lookup(ip);
		},

		async close() {
			isClosed = true;
			(await database)?.close();
		},
	};
}
