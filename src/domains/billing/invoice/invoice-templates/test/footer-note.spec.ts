import Handlebars from 'handlebars';
import { footerNoteForRender } from '../footer-note';

const render = (tpl: string, note: unknown) =>
  Handlebars.compile(tpl)({
    branding: { footerNote: footerNoteForRender(note) },
  });

describe('footerNoteForRender', () => {
  it("hides an empty note the editor saved as '<p></p>'", () => {
    const tpl = '{{#if branding.footerNote}}NOTE{{/if}}';
    expect(render(tpl, '<p></p>')).toBe('');
    expect(render(tpl, '<p> &nbsp; </p><p><br></p>')).toBe('');
    expect(render(tpl, null)).toBe('');
  });

  it('prints formatting, not tags, through {{ }} as well as {{{ }}}', () => {
    const note =
      '<p>- Payment validates an order</p><p>- Delivery takes 3-4 weeks</p>';
    const html =
      '<p>- Payment validates an order</p><p>- Delivery takes 3-4 weeks</p>';
    expect(render('{{branding.footerNote}}', note)).toBe(html);
    expect(render('{{{branding.footerNote}}}', note)).toBe(html);
  });

  it('drops anything but simple formatting', () => {
    const out = render(
      '{{branding.footerNote}}',
      '<p onclick="x()">Thanks <script>alert(1)</script><a href="https://x.co">here</a></p>',
    );
    expect(out).toBe('<p>Thanks here</p>');
  });

  it('keeps the line breaks of a plain-text note', () => {
    expect(render('{{branding.footerNote}}', 'Line one\nLine two')).toBe(
      'Line one<br/>Line two',
    );
  });
});
