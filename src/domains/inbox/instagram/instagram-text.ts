/** The most text Meta takes in one Instagram message, in UTF-8 bytes. */
export const INSTAGRAM_TEXT_BYTES = 1000;

const bytes = (text: string) => Buffer.byteLength(text, 'utf8');

/** As much of the text as fits, never cutting a character in half. */
function fitting(text: string, max: number): string {
  let size = 0;
  let end = 0;
  for (const char of text) {
    size += bytes(char);
    if (size > max) break;
    end += char.length;
  }
  return text.slice(0, end);
}

/** Where the last match ends, or 0. */
function lastEnd(text: string, pattern: RegExp): number {
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    end = match.index + match[0].length;
  }
  return end;
}

/**
 * A reply in parts Instagram takes, in order. Cut at a paragraph, a line, a
 * sentence or a word, whichever comes last in the part without leaving it
 * mostly empty. A link is never split, as it has no spaces to cut at.
 */
export function splitForInstagram(
  text: string,
  max = INSTAGRAM_TEXT_BYTES,
): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (bytes(rest) > max) {
    const room = fitting(rest, max);
    const least = room.length * 0.4;
    // The character after the part counts: a word that just fits is whole.
    const seen = rest.slice(0, room.length + 1);
    const cut =
      [/\n\s*\n/g, /\n/g, /[.!?…]["')\]]*\s/g]
        .map((p) => lastEnd(seen, p))
        .find((end) => end > least) ||
      lastEnd(seen, /\s/g) ||
      room.length;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
}
