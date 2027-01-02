import type { ChatAttachment } from 'src/infrastructure/drizzle/schema';

export type { ChatAttachment };

type Said = { body: string; attachments?: ChatAttachment[] | null };

const WORDS: Record<ChatAttachment['kind'], string> = {
  image: 'Photo',
  video: 'Video',
  audio: 'Voice note',
  file: 'File',
  share: 'Shared post',
  story_reply: 'Replied to your story',
  story_mention: 'Mentioned you in their story',
  view_once: 'View-once photo',
  unsupported: "A message Instagram doesn't pass on",
  unsent: 'Message unsent',
};

/** "Photo", "2 photos", "Voice note": what came with a message, in words. */
function inWords(attachments: ChatAttachment[]): string {
  const counts = new Map<ChatAttachment['kind'], number>();
  for (const a of attachments)
    counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1);
  return [...counts]
    .map(([kind, n]) => {
      const word = WORDS[kind] ?? WORDS.unsupported;
      const counted = ['image', 'video', 'audio', 'file', 'share'];
      return n > 1 && counted.includes(kind)
        ? `${n} ${word.toLowerCase()}s`
        : word;
    })
    .join(', ');
}

/**
 * A message as one line for the team: what was written, or what was sent
 * when nothing was ("Photo"). For lists, alerts and emails.
 */
export function messageText(m: Said): string {
  const body = m.body.trim();
  if (body) return body;
  return m.attachments?.length ? inWords(m.attachments) : '';
}

/**
 * A message as the agent reads it: what was written, with what came with
 * it in square brackets first, since it can't see or hear any of it.
 * "[Photo] how much is this?"
 */
export function messageForAgent(m: Said): string {
  const body = m.body.trim();
  if (!m.attachments?.length) return body;
  return [`[${inWords(m.attachments)}]`, body].filter(Boolean).join(' ');
}

/** Whether the customer took it back: nothing of it is left to answer. */
export function wasUnsent(m: Said): boolean {
  return !!m.attachments?.some((a) => a.kind === 'unsent');
}

/** What the admin gets: our copy and its kind, never the channel's link. */
export function shownAttachments(list: ChatAttachment[] | null | undefined) {
  return (list ?? []).map((a) => ({
    kind: a.kind,
    url: a.url ?? null,
    contentType: a.contentType ?? null,
    // Still being copied, which takes a second or two.
    pending: !!a.sourceUrl && !a.url && !a.failed,
  }));
}
