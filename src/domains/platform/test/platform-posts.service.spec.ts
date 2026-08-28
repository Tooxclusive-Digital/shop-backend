/// <reference types="jest" />
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PlatformPostsService } from '../services/platform-posts.service';

const POST_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const AUTHOR_ID = 'bbbbbbbb-0000-4000-8000-000000000002';

function makeDb(existing?: Record<string, unknown>) {
  // Writes read `slug` off the returned row to invalidate that article's
  // cache key, so the mock has to carry one.
  const returning = jest
    .fn()
    .mockResolvedValue([{ id: POST_ID, slug: 'a-post-abc' }]);
  const db = {
    query: {
      platformPosts: { findFirst: jest.fn().mockResolvedValue(existing) },
    },
    insert: jest.fn(() => ({ values: db._values })),
    _values: jest.fn(() => ({ returning })),
    update: jest.fn(() => ({ set: db._set })),
    _set: jest.fn(() => ({ where: jest.fn(() => ({ returning })) })),
    delete: jest.fn(() => ({ where: jest.fn().mockResolvedValue(undefined) })),
  } as never as Record<string, jest.Mock> & Record<string, unknown>;
  return db;
}

// del() is all PlatformPostsService uses; the rest of CacheService is not
// exercised here.
function makeCache() {
  return { del: jest.fn().mockResolvedValue(undefined) } as never;
}

const base = {
  title: 'A Post',
  body: 'Body text',
  category: 'how_to' as const,
  status: 'draft' as const,
};

describe('PlatformPostsService', () => {
  it('rejects a post with no title or body', async () => {
    const db = makeDb();
    const svc = new PlatformPostsService(db as never, makeCache());

    await expect(
      svc.create({ ...base, title: '   ', authorId: AUTHOR_ID }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.create({ ...base, body: '', authorId: AUTHOR_ID }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('slugifies the title and suffixes it so duplicate titles cannot collide', async () => {
    const db = makeDb();
    const svc = new PlatformPostsService(db as never, makeCache());

    await svc.create({
      ...base,
      title: 'Hello, World! & Friends',
      authorId: AUTHOR_ID,
    });

    const values = (db._values as jest.Mock).mock.calls[0][0];
    expect(values.slug).toMatch(/^hello-world-friends-[a-z0-9]+$/);
  });

  it('stamps publishedAt when created as published, and leaves it null for a draft', async () => {
    const db = makeDb();
    const svc = new PlatformPostsService(db as never, makeCache());

    await svc.create({ ...base, status: 'published', authorId: AUTHOR_ID });
    expect(
      (db._values as jest.Mock).mock.calls[0][0].publishedAt,
    ).toBeInstanceOf(Date);

    await svc.create({ ...base, status: 'draft', authorId: AUTHOR_ID });
    expect((db._values as jest.Mock).mock.calls[1][0].publishedAt).toBeNull();
  });

  it('stamps publishedAt on the draft -> published transition', async () => {
    const db = makeDb({ id: POST_ID, status: 'draft', publishedAt: null });
    const svc = new PlatformPostsService(db as never, makeCache());

    await svc.update(POST_ID, { ...base, status: 'published' });

    expect((db._set as jest.Mock).mock.calls[0][0].publishedAt).toBeInstanceOf(
      Date,
    );
  });

  // The subtle one: editing an already-published post must NOT move its
  // publication date, or "published on" silently changes on every edit.
  it('preserves the original publishedAt when editing an already-published post', async () => {
    const original = new Date('2020-01-01T00:00:00Z');
    const db = makeDb({
      id: POST_ID,
      status: 'published',
      publishedAt: original,
    });
    const svc = new PlatformPostsService(db as never, makeCache());

    await svc.update(POST_ID, { ...base, status: 'published' });

    expect((db._set as jest.Mock).mock.calls[0][0].publishedAt).toBe(original);
  });

  it('throws NotFound when updating or deleting a post that does not exist', async () => {
    const db = makeDb(undefined);
    const svc = new PlatformPostsService(db as never, makeCache());

    await expect(
      svc.update(POST_ID, { ...base, status: 'draft' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.delete(POST_ID)).rejects.toBeInstanceOf(NotFoundException);
  });
});
