/**
 * The link to the site this instance is a part of.
 *
 * @module
 */

export interface MainSite {
	url: string;
	/** The host name without a leading `www.`, for the link's text. */
	host: string;
}

/**
 * The site at `address`, or `null` for no link. The server has checked the address already.
 * It is checked once more where it becomes a link, because there a `javascript:` address
 * would be a script.
 */
export function mainSite(address: string | null): MainSite | null {
	if (address === null || !URL.canParse(address)) return null;
	const { protocol, href, hostname } = new URL(address);
	if (protocol !== "https:" && protocol !== "http:") return null;
	return { url: href, host: hostname.replace(/^www\./, "") };
}
