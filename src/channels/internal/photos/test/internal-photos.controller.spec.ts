import { UnauthorizedException } from '@nestjs/common';
import { InternalPhotosController } from '../internal-photos.controller';

function setup(secret?: string) {
  const photos = { prepare: jest.fn() };
  const config = { get: () => secret };
  return {
    photos,
    controller: new InternalPhotosController(photos as any, config as any),
  };
}

describe('InternalPhotosController', () => {
  it('has a photo prepared for the storefront', () => {
    const { controller, photos } = setup('shared');
    controller.prepare('shared', { photo: 'companies/1/a.webp' });
    expect(photos.prepare).toHaveBeenCalledWith('companies/1/a.webp');
  });

  it.each([
    ['a wrong secret', 'shared', 'other'],
    ['no secret', 'shared', undefined],
    ['none set on the server', undefined, 'shared'],
    ['none anywhere', undefined, undefined],
  ])('turns away %s', (_, expected, given) => {
    const { controller, photos } = setup(expected);
    expect(() => controller.prepare(given, { photo: 'a.webp' })).toThrow(
      UnauthorizedException,
    );
    expect(photos.prepare).not.toHaveBeenCalled();
  });
});
