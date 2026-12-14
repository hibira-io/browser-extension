// End-to-end on the local demo: loads dist/ (a HIBIRA_DEMO build) into
// Chromium, opens the panel pinned to the demo tab, runs the scripted chore,
// and saves store-sized screenshots (1280×800: site on the left, panel on
// the right) to SHOTS (default e2e/shots).
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const DIST = path.resolve(__dirname, '../dist');
const SHOTS = process.env.SHOTS ?? path.resolve(__dirname, 'shots');
const SCHEME = process.env.SCHEME ?? 'light';
const LANG = process.env.LANG_TAG ?? 'en-US';
const tag = `${LANG}-${SCHEME}`;
fs.mkdirSync(SHOTS, { recursive: true });

const assert = (ok, msg) => {
  if (!ok) throw new Error(`assertion failed: ${msg}`);
};

(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    args: ['--host-resolver-rules=MAP northwind.example:80 127.0.0.1:5174, MAP shop.example:80 127.0.0.1:5174', `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, `--lang=${LANG}`],
    viewport: { width: 880, height: 800 },
    colorScheme: SCHEME,
    locale: LANG,
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  const site = await ctx.newPage();
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 400, height: 800 });
  // Headless Chromium has no speech service: a stand-in recognizer says
  // window.__say, as a partial first and then as a finished sentence.
  await panel.addInitScript(() => {
    class FakeRecognition {
      start() {
        const words = (window.__say ?? []).slice();
        const emit = (isFinal) => {
          const results = words.map((w) => Object.assign([{ transcript: w }], { isFinal }));
          this.onresult?.({ resultIndex: 0, results });
        };
        setTimeout(() => emit(false), 150);
        this.timer = setTimeout(() => emit(true), 1500);
      }
      stop() {
        setTimeout(() => this.onend?.(), 50);
      }
      abort() {
        clearTimeout(this.timer);
        this.onend?.();
      }
    }
    window.SpeechRecognition = FakeRecognition;
  });

  const tabOf = (prefix) => sw.evaluate(async (p) => (await chrome.tabs.query({ url: `${p}/*` }))[0]?.id, prefix);
  const shot = async (name) => {
    const a = await site.screenshot();
    const b = await panel.screenshot();
    fs.writeFileSync(`${SHOTS}/${name}-site.png`, a);
    fs.writeFileSync(`${SHOTS}/${name}-panel.png`, b);
  };

  // Signed out.
  await site.goto('http://shop.example/orders');
  await panel.goto(`chrome-extension://${id}/panel.html?tab=${await tabOf('http://shop.example')}`);
  await panel.waitForSelector('#gate:not([hidden])');
  await shot(`1-signin-${tag}`);

  // Signed in, on a site that is still off.
  // Sign in through the real flow (launchWebAuthFlow against the demo's
  // OAuth stand-in, which approves at once like hibira.io does for Hibi).
  await panel.click('#gate button');
  await panel.waitForFunction(() => document.querySelector('#gate')?.textContent?.includes('shop.example') && document.querySelector('#gate button'), null, { timeout: 15000 });
  const saved = await sw.evaluate(() => chrome.storage.local.get('hibiSession'));
  assert(saved.hibiSession?.token === 'sst_demo', 'signed in with a session token');
  assert((await panel.textContent('#gate')).includes('shop.example'), 'off gate names the site');
  await shot(`2-site-off-${tag}`);

  // A site that is on: the scripted chore.
  await site.goto('http://northwind.example/orders');
  await panel.goto(`chrome-extension://${id}/panel.html?tab=${await tabOf('http://northwind.example')}`);
  await panel.waitForSelector('#ask:not([hidden])');
  const { S, pickLang } = await import('../demo/strings.mjs');
  const L = S[pickLang(LANG)];
  await panel.fill('#input', L.prompt);
  await panel.click('#send');
  await panel.waitForSelector('.msg.approval button.primary', { timeout: 20000 }).catch(async (e) => {
    console.log(await panel.textContent('#log'));
    await shot('fail');
    throw e;
  });
  await site.bringToFront();
  assert(site.url().endsWith('/orders/1042'), `clicked through to the order (${site.url()})`);
  assert((await site.inputValue('#tracking')) === 'JD014600', 'typed the tracking number');
  assert((await site.inputValue('#carrier')) === 'dhl', 'picked the carrier');
  assert(!(await site.textContent('main')).includes(L.saved), 'not saved before approval');
  await shot(`3-approval-${tag}`);
  await panel.click('.msg.approval button.primary');
  await panel.waitForFunction(() => document.querySelectorAll('.msg.hibi').length >= 4 && document.querySelector('#send:not([hidden])'), null, { timeout: 20000 });
  await site.waitForSelector('.ok');
  assert((await site.textContent('h1')).includes(L.shipped), 'order is shipped after approval');
  const verdict = await (await fetch(`http://localhost:${process.env.PORT ?? 5174}/demo/last-verify`)).text();
  assert(verdict.startsWith('Verified:'), `verified with evidence before reporting done (${verdict})`);
  await panel.click('#menu');
  await panel.waitForSelector('#account .modes .mode', { timeout: 10000 });
  assert((await panel.$$('#account .modes .mode')).length === 3, 'model modes the plan allows');
  await panel.click('#account .modes .mode:nth-of-type(2)');
  assert((await panel.getAttribute('#account .modes .mode:nth-of-type(2)', 'aria-checked')) === 'true', 'picked a model mode');
  await shot(`5-model-mode-${tag}`);
  await panel.click('#menu');
  await shot(`4-done-${tag}`);

  // Voice, like Claude in Chrome: Dictate fills the message box and keeps
  // listening until stopped; nothing is sent by itself.
  const spoken = LANG.startsWith('zh') ? '訂單 1042 請明天早上出貨' : 'Please ship order 1042 tomorrow morning';
  const sentBefore = (await panel.$$('.msg.me')).length;
  await panel.evaluate((w) => (window.__say = [w]), spoken);
  await panel.click('#mic');
  await panel.waitForSelector('#voice:not([hidden]) .voice-live');
  assert((await panel.getAttribute('#mic', 'aria-pressed')) === 'true', 'dictating');
  await panel.waitForFunction((w) => document.querySelector('#input').value === w, spoken);
  await shot(`6-voice-dictate-${tag}`);
  await panel.waitForTimeout(1600);
  assert((await panel.getAttribute('#mic', 'aria-pressed')) === 'true', 'a pause does not stop dictation');
  await panel.click('#mic');
  assert((await panel.inputValue('#input')) === spoken, 'dictated words stay in the box');
  assert((await panel.$$('.msg.me')).length === sentBefore, 'dictation sends nothing by itself');
  await panel.click('#micLang');
  await panel.waitForSelector('.langmenu [data-lang="auto"][aria-selected="true"]');
  await shot(`6-voice-lang-${tag}`);
  await panel.click('#micLang');
  await panel.fill('#input', '');
  // Talk to Hibi: a spoken conversation; the bar shows it is listening.
  await panel.evaluate(() => (window.__say = []));
  await panel.click('#talk');
  await panel.waitForSelector('#voice:not([hidden])[data-state="listening"]');
  await shot(`6-voice-talk-${tag}`);
  await panel.click('#talk');
  assert(await panel.$('#voice[hidden]'), 'ending the conversation closes the bar');

  // Continue on the phone: a code, a phone asks, the person allows it.
  const demo = `http://localhost:${process.env.PORT ?? 5174}`;
  await panel.click('#phoneBtn');
  await panel.waitForSelector('#phone:not([hidden]) img');
  await shot(`7-phone-code-${tag}`);
  await fetch(`${demo}/demo/phone/claim`);
  await panel.waitForSelector('#phone .row button.primary', { timeout: 10000 });
  assert((await panel.textContent('#phone strong')).includes('iPhone'), 'names the phone asking to connect');
  await shot(`7-phone-allow-${tag}`);
  await panel.click('#phone .row button.primary');
  await panel.waitForSelector('#phone.on', { timeout: 10000 });
  const seen = await (await fetch(`${demo}/demo/phone/state`)).json();
  assert(seen.state?.items?.some((i) => i.k === 'me'), 'the phone gets the conversation');
  assert(seen.state?.caps?.includes('insert'), 'the phone may dictate into the page');
  await panel.click('#phone button.link');
  await panel.waitForSelector('#phone', { state: 'hidden' });

  // The conversation carries on when the panel reopens; a new one starts empty.
  const lines = await panel.$$eval('.msg.me, .msg.hibi', (els) => els.map((e) => e.textContent));
  await panel.goto(`chrome-extension://${id}/panel.html?tab=${await tabOf('http://northwind.example')}`);
  await panel.waitForSelector('#ask:not([hidden])');
  const again = await panel.$$eval('.msg.me, .msg.hibi', (els) => els.map((e) => e.textContent));
  assert(again.includes(L.prompt) && again.length >= lines.length - 1, `conversation kept after reopening (${again.length}/${lines.length})`);
  await panel.click('#newChat');
  await panel.waitForFunction(() => !document.querySelector('.msg.me') && document.querySelectorAll('.msg.hibi').length === 1);

  // Sign-in pages are left alone.
  await ctx.close();
  console.log('e2e passed', tag);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
