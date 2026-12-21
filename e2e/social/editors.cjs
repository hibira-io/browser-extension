// Hibi's own typing and clicking (vendor/secretary/core/dom.ts) on the four
// made-up composers, with no model: the text must reach each editor once,
// line breaks kept, the Post button must turn on, the approval card must
// show the text, and the site must receive exactly that text.
//
//   node e2e/social/server.mjs & node e2e/social/editors.cjs
const { chromium } = require('playwright');
const { buildSync } = require('esbuild');
const path = require('node:path');

const PORT = process.env.PORT ?? 5180;
const H = buildSync({
  stdin: { contents: "import * as dom from './vendor/secretary/core/dom'; window.H = { ...dom, refs: new dom.Refs() };", resolveDir: path.resolve(__dirname, '../..'), loader: 'ts' },
  bundle: true, format: 'iife', write: false,
}).outputFiles[0].text;
const SITES = {
  'x.example': { field: 'Post text', post: 'Post' },
  'linkedin.example': { open: 'Start a post', field: 'Text editor for creating content', post: 'Post' },
  'facebook.example': { open: "What's on your mind, Hibira?", field: "What's on your mind, Hibira?", post: 'Post', dialog: true },
  'bsky.example': { open: 'Compose new post', field: 'Rich-Text Editor', post: 'Publish post' },
};
const TEXTS = ['Shipped today 🚀', 'Line one 🚀\nLine two'];
const failures = [];
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (failures.push(msg), console.log('FAIL', msg)));

(async () => {
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP *.example 127.0.0.1:${PORT}`] });
  for (const text of TEXTS) {
    for (const [host, s] of Object.entries(SITES)) {
      await fetch(`http://127.0.0.1:${PORT}/_reset`);
      const page = await browser.newPage();
      let crashed = '';
      page.on('pageerror', (e) => (crashed = e.message));
      await page.goto(`http://${host}/`);
      await page.waitForTimeout(300);
      await page.addScriptTag({ content: H });
      const got = await page.evaluate(async ({ s, text }) => {
        const { H } = window;
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const named = (name, sel, dialog) => [...document.querySelectorAll(sel)].filter((e) => H.nameOf(e) === name && (!dialog || e.closest('[role=dialog]'))).pop();
        if (s.open) {
          await H.click(named(s.open, 'button,[role=button]'));
          await wait(300);
        }
        const field = () => named(s.field, '[role=textbox]', s.dialog);
        // A first draft, then the real text over it (clear), as a retry would.
        await H.type(field(), 'draft to replace', {});
        await H.type(field(), text, {});
        await wait(300);
        const btn = named(s.post, 'button,[role=button]');
        const off = btn.disabled || btn.getAttribute('aria-disabled') === 'true';
        const card = H.formSummary(btn);
        await H.click(btn);
        await wait(500);
        return { off, card, box: field()?.innerText ?? '' };
      }, { s, text }).catch((e) => ({ off: true, card: [], error: e.message.split('\n')[0] }));
      const sent = (await (await fetch(`http://127.0.0.1:${PORT}/_all`)).json())[host];
      const label = `${host} ${JSON.stringify(text)}`;
      check(!crashed && !got.error, `${label}: editor did not crash ${crashed} ${got.error ?? ''}`);
      check(!got.off, `${label}: Post button turned on`);
      check(got.card.some((l) => l.includes(text.split('\n')[0])), `${label}: approval card shows the text (${JSON.stringify(got.card)})`);
      // Bluesky's TipTap gives a blank line per paragraph break; the text is the same.
      check(sent.length === 1 && sent[0].replace(/\n+/g, '\n') === text, `${label}: site got the text once (${JSON.stringify(sent)})`);
      await page.close();
    }
  }
  await browser.close();
  if (failures.length) {
    console.error(`${failures.length} failed`);
    process.exit(1);
  }
  console.log('editors passed');
})();
