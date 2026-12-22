/** Serializes data for a <script type="application/ld+json"> tag.
 *
 * JSON.stringify does not escape "<", so user-supplied text such as "</script>"
 * could otherwise close the tag and allow HTML/JS injection on public pages.
 * Escaping every "<" as the JSON unicode escape keeps the output valid JSON
 * while making breakout impossible.
 */
export function jsonLdHtml(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
