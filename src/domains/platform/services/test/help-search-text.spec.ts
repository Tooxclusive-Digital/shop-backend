import { htmlToText } from '../platform-content.service';

describe('htmlToText', () => {
  it('strips markup and collapses whitespace', () => {
    expect(
      htmlToText(
        '<h2>1. Start</h2>\r\n<p>Go to <strong>Sales → Orders</strong>.</p>',
      ),
    ).toBe('1. Start Go to Sales → Orders .');
  });

  it('decodes the entities article bodies use', () => {
    expect(
      htmlToText('<p>Cancel &amp; Refund isn&#39;t &quot;free&quot;</p>'),
    ).toBe('Cancel & Refund isn\'t "free"');
  });

  it('drops image tags but keeps nothing of their attributes', () => {
    expect(
      htmlToText('<p><img src="x.webp" alt="Orders page"></p><p>Next</p>'),
    ).toBe('Next');
  });
});
