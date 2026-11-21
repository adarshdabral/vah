/**
 * Removes bracketed labels that look like citations but are not [S#] markers.
 * Markdown links are preserved by requiring that the closing bracket is not
 * followed by a URL parenthesis.
 */
export function stripInvalidCitationMarkers(text: string): string {
  return text.replace(/\[(?!S\d+\])[A-Za-z][A-Za-z0-9 _-]{0,60}\](?!\()/g, '').trim();
}
