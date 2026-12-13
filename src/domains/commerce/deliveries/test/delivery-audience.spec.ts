/// <reference types="jest" />
import { DeliveriesService } from '../deliveries.service';

/**
 * Who oversees a delivery and hears how it's going: the Logistics
 * Officers at its location, or the owners when there are none.
 */
describe('DeliveriesService overseers', () => {
  const company = 'company-1';
  const location = 'location-1';

  const build = (officers: string[], owners: string[]) => {
    const execute = jest
      .fn()
      .mockResolvedValueOnce({ rows: officers.map((id) => ({ id })) })
      .mockResolvedValueOnce({ rows: owners.map((id) => ({ id })) });
    const service = new DeliveriesService(
      { execute } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const overseers = (actorId: string | null) =>
      (service as any).overseersAt(company, location, actorId) as Promise<
        string[]
      >;
    return { execute, overseers };
  };

  it('tells only the Logistics Officers when the location has them', async () => {
    const { execute, overseers } = build(['officer-1', 'officer-2'], ['owner']);
    await expect(overseers(null)).resolves.toEqual(['officer-1', 'officer-2']);
    // The owners aren't looked up at all.
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('tells the owners when there is no Logistics Officer', async () => {
    const { execute, overseers } = build([], ['owner-1', 'owner-2']);
    await expect(overseers(null)).resolves.toEqual(['owner-1', 'owner-2']);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('leaves out the person who did the step', async () => {
    const { overseers } = build([], ['owner-1', 'owner-2']);
    await expect(overseers('owner-1')).resolves.toEqual(['owner-2']);
  });

  it("doesn't pass an officer's own step on to the owner", async () => {
    const { execute, overseers } = build(['officer-1'], ['owner']);
    await expect(overseers('officer-1')).resolves.toEqual([]);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
