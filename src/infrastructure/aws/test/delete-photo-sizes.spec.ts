import { DeleteObjectCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { photoSizeKeys } from 'src/infrastructure/photo-sizes/photo-sizes';
import { AwsService } from '../aws.service';

function setup() {
  const config = {
    get: (name: string) =>
      ({ AWS_REGION: 'eu-west-3', AWS_BUCKET_NAME: 'bucket' })[name],
  };
  const aws = new AwsService(config as any, {} as any);
  const send = jest.fn().mockResolvedValue({});
  (aws as any).s3Client = { send };
  const deleted = () =>
    send.mock.calls.flatMap(([cmd]) =>
      cmd instanceof DeleteObjectsCommand
        ? (cmd.input.Delete?.Objects ?? []).map((o) => o.Key)
        : cmd instanceof DeleteObjectCommand
          ? [cmd.input.Key]
          : [],
    );
  return { aws, send, deleted };
}

describe('deleting a photo', () => {
  it('takes its ready-made sizes with it', async () => {
    const { aws, deleted } = setup();
    await aws.deleteFromS3('p/a.webp');
    expect(deleted()).toEqual(['p/a.webp', ...photoSizeKeys('p/a.webp')]);
  });

  it('still deletes it when the sizes fail', async () => {
    const { aws, send } = setup();
    send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('no'));
    await expect(aws.deleteFromS3('p/a.webp')).resolves.toEqual({ ok: true });
  });

  it('asks for nothing more for other files', async () => {
    const { aws, send } = setup();
    await aws.deleteFromS3('p/invoice.pdf');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('counts the files, not their sizes, and keeps to 1000 a request', async () => {
    const { aws, send, deleted } = setup();
    const keys = Array.from({ length: 150 }, (_, i) => `p/${i}.jpg`);
    expect(await aws.deleteKeys([...keys, 'p/0.jpg', ''])).toBe(150);
    expect(deleted()).toHaveLength(150 + 150 * 9);
    for (const [cmd] of send.mock.calls)
      expect(cmd.input.Delete.Objects.length).toBeLessThanOrEqual(1000);
  });
});
