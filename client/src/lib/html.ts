/**
 * For the few places where the UI library writes a text as HTML. A deployment may have a text
 * of its own there, and a text is never markup.
 *
 * @module
 */

/** `text` as HTML that shows it as it is. */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
