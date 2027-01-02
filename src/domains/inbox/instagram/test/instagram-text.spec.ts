import { INSTAGRAM_TEXT_BYTES, splitForInstagram } from '../instagram-text';

const size = (text: string) => Buffer.byteLength(text, 'utf8');
const words = (text: string) => text.split(/\s+/).filter(Boolean);

describe('splitting a reply for Instagram', () => {
  it('leaves one that fits alone', () => {
    expect(splitForInstagram(' Yes, it is in stock. ')).toEqual([
      'Yes, it is in stock.',
    ]);
    const exact = 'a'.repeat(INSTAGRAM_TEXT_BYTES);
    expect(splitForInstagram(exact)).toEqual([exact]);
    expect(splitForInstagram('   ')).toEqual([]);
  });

  it('cuts at the end of a sentence, and loses nothing', () => {
    const sentence = 'The oak bed frame comes in queen and king sizes. ';
    const text = sentence.repeat(60).trim();
    const parts = splitForInstagram(text);
    expect(parts.length).toBe(3);
    for (const part of parts) {
      expect(size(part)).toBeLessThanOrEqual(INSTAGRAM_TEXT_BYTES);
      expect(part.endsWith('.')).toBe(true);
    }
    expect(words(parts.join(' '))).toEqual(words(text));
  });

  it('counts bytes, not characters', () => {
    // ₦ is three bytes: 400 of them are 1,200.
    const naira = '₦'.repeat(400);
    const parts = splitForInstagram(naira);
    expect(parts.map(size)).toEqual([999, 201]);
    expect(parts.join('')).toBe(naira);
  });

  it('never cuts a character in half', () => {
    const emoji = '😍'.repeat(300);
    const parts = splitForInstagram(emoji);
    expect(parts.join('')).toBe(emoji);
    expect(parts.join('')).not.toContain('\uFFFD');
    for (const part of parts) expect(size(part) % 4).toBe(0);
  });

  it('keeps a link whole', () => {
    const link = 'https://ivorylane.example/products/oak-bed-frame?size=queen';
    const text = `${'word '.repeat(190)}${link} thanks`;
    const parts = splitForInstagram(text);
    expect(parts.length).toBe(2);
    expect(parts.some((p) => p.includes(link))).toBe(true);
  });

  it('prefers a paragraph, but not one that leaves the part nearly empty', () => {
    const text = `Hi.\n\n${'Long answer here. '.repeat(70)}`;
    const [first] = splitForInstagram(text);
    expect(size(first)).toBeGreaterThan(INSTAGRAM_TEXT_BYTES * 0.4);
  });
});
