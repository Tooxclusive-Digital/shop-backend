/// <reference types="jest" />
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PlatformAdminsService } from '../services/platform-admins.service';

const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER_OWNER = 'aaaaaaaa-0000-4000-8000-000000000002';
const SUPPORT = 'aaaaaaaa-0000-4000-8000-000000000003';

type Admin = {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: Date;
};

function admin(id: string, role: string): Admin {
  return {
    id,
    email: `${id}@salescenta.test`,
    name: id,
    role,
    createdAt: new Date(),
  };
}

/**
 * A transaction double over a fixed admin list: the owner lock query,
 * the target lookup and the update, in the order setRole issues them.
 */
function makeDb(admins: Admin[]) {
  const updates: { id?: string; role?: string }[] = [];
  let selects = 0;

  const tx = {
    select: jest.fn(() => ({
      from: () => ({
        where: () => {
          selects += 1;
          const isOwnerLock = selects % 2 === 1;
          if (isOwnerLock) {
            return {
              for: () => ({
                execute: async () =>
                  admins
                    .filter((a) => a.role === 'owner')
                    .map((a) => ({ id: a.id })),
              }),
            };
          }
          return {
            execute: async () => admins.filter((a) => a.id === pendingTarget),
          };
        },
      }),
    })),
    update: jest.fn(() => ({
      set: (values: { role: string }) => ({
        where: () => ({
          returning: () => ({
            execute: async () => {
              updates.push({ id: pendingTarget, role: values.role });
              const target = admins.find((a) => a.id === pendingTarget)!;
              return [{ ...target, role: values.role }];
            },
          }),
        }),
      }),
    })),
  };

  let pendingTarget = '';
  const db = {
    transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };

  return {
    db,
    updates,
    target: (id: string) => {
      pendingTarget = id;
    },
  };
}

describe('PlatformAdminsService.setRole', () => {
  it('lets an owner change another admin', async () => {
    const { db, updates, target } = makeDb([
      admin(OWNER, 'owner'),
      admin(SUPPORT, 'support'),
    ]);
    const service = new PlatformAdminsService(db as never);

    target(SUPPORT);
    const result = await service.setRole(OWNER, SUPPORT, 'content');

    expect(result.role).toBe('content');
    expect(updates).toEqual([{ id: SUPPORT, role: 'content' }]);
  });

  it('refuses anyone who is not an owner', async () => {
    const { db, updates, target } = makeDb([
      admin(OWNER, 'owner'),
      admin(SUPPORT, 'support'),
    ]);
    const service = new PlatformAdminsService(db as never);

    target(OWNER);
    await expect(
      service.setRole(SUPPORT, OWNER, 'content'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(updates).toHaveLength(0);
  });

  it('will not demote the last owner, even themselves', async () => {
    const { db, updates, target } = makeDb([
      admin(OWNER, 'owner'),
      admin(SUPPORT, 'support'),
    ]);
    const service = new PlatformAdminsService(db as never);

    target(OWNER);
    await expect(
      service.setRole(OWNER, OWNER, 'support'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(updates).toHaveLength(0);
  });

  it('lets an owner step down while another owner remains', async () => {
    const { db, updates, target } = makeDb([
      admin(OWNER, 'owner'),
      admin(OTHER_OWNER, 'owner'),
    ]);
    const service = new PlatformAdminsService(db as never);

    target(OWNER);
    await service.setRole(OWNER, OWNER, 'support');
    expect(updates).toEqual([{ id: OWNER, role: 'support' }]);
  });

  it('reports an unknown admin', async () => {
    const { db, target } = makeDb([admin(OWNER, 'owner')]);
    const service = new PlatformAdminsService(db as never);

    target(SUPPORT);
    await expect(
      service.setRole(OWNER, SUPPORT, 'content'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
