/**
 * Writes every email, with sample data, to .tmp/email-previews so they can
 * be checked in a browser before shipping:
 *
 *   npm run emails:preview
 *   open .tmp/email-previews/index.html
 *
 * Each email gets its HTML and its plain-text part. The fixtures live in
 * src/domains/notification/email/test/email-fixtures.ts.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  ASYNC_EMAIL_FIXTURES,
  EMAIL_FIXTURES,
} from '../src/domains/notification/email/test/email-fixtures';
import { extractPlainText } from '../src/domains/notification/email/layout/plain-text';

const out = path.resolve(__dirname, '../.tmp/email-previews');
fs.mkdirSync(out, { recursive: true });

const fixtures: Record<string, () => string | Promise<string>> = {
  ...EMAIL_FIXTURES,
  ...ASYNC_EMAIL_FIXTURES,
};
const names = Object.keys(fixtures).sort();

async function writeAll() {
  for (const name of names) {
    const { html, text } = extractPlainText(await fixtures[name]());
    fs.writeFileSync(path.join(out, `${name}.html`), html);
    fs.writeFileSync(path.join(out, `${name}.txt`), text ?? '');
  }
}

const cards = names
  .map(
    (
      n,
    ) => `<figure><figcaption>${n} · <a href="${n}.html">open</a> · <a href="${n}.txt">text</a></figcaption>
<iframe src="${n}.html" loading="lazy" title="${n}"></iframe></figure>`,
  )
  .join('\n');

void writeAll().then(() => {
  fs.writeFileSync(
    path.join(out, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>Email previews</title>
<style>body{font:14px system-ui;margin:24px;background:#f3f5f8}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:24px}
figure{margin:0;background:#fff;border:1px solid #e3e8ef;border-radius:8px;overflow:hidden}figcaption{padding:8px 12px;border-bottom:1px solid #e3e8ef}
iframe{width:100%;height:720px;border:0}</style><h1>Email previews (${names.length})</h1><main>${cards}</main>`,
  );

  console.log(`Wrote ${names.length} emails to ${out}`);
});
