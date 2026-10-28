/// <reference types="jest" />
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PlatformAdminsService } from '../services/platform-admins.service';

const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER_OWNER = 'aaaaaaaa-0000-4000-8000-000000000002';
const VIEWER = 'aaaaaaaa-0000-4000-8000-000000000003';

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
      admin(VIEWER, 'viewer'),
    ]);
    const service = new PlatformAdminsService(db as never);

    target(VIEWER);
    const result = await service.setRole(OWNER, VIEWER, 'owner');

    expect(result.role).toBe('owner');
    expect(updates).toEqual([{ id: VIEWER, role: 'owner' }]);
  });

  it('refuses anyone who is not an owner', async () => {
    const { db, updates, target } = makeDb([
      admin(OWNER, 'owner'),
      admin(VIEWER, 'viewer'),
    ]);
    const service = new PlatformAdminsService(db as never);

    target(OWNER);
    await expect(
      service.setRole(VIEWER, OWNER, 'viewer'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(updates).toHaveLength(0);
  });

  it('will not demote the last owner, even themselves', async () => {
    const { db, updates, target } = makeDb([
      admin(OWNER, 'owner'),
      admin(VIEWER, 'viewer'),
    ]);
    const service = new PlatformAdminsService(db as never);

    target(OWNER);
    await expect(
      service.setRole(OWNER, OWNER, 'viewer'),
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
    await service.setRole(OWNER, OWNER, 'viewer');
    expect(updates).toEqual([{ id: OWNER, role: 'viewer' }]);
  });

  it('reports an unknown admin', async () => {
    const { db, target } = makeDb([admin(OWNER, 'owner')]);
    const service = new PlatformAdminsService(db as never);

    target(VIEWER);
    await expect(
      service.setRole(OWNER, VIEWER, 'viewer'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
