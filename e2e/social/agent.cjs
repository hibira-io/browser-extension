// Hibi end to end on the four made-up social sites, with a real model: one
// ask to post the same text on X, LinkedIn, Facebook and Bluesky (open in
// tabs), every approval card accepted. Passes when each site received the
// text once (LOOSE=1: any text within the site's limit, for asks that need
// shortening). PICTURE=file.png puts it in the person's chosen folder and
// checks every post carries it. FOLLOWUP="a|b" sends more messages after each answer.
//
//   cd ../pusher-server && go run ./cmd/secretary-local &      # real model
//   DEMO_TURN_URL=http://127.0.0.1:8099/secretary/v1/turn node demo/server.mjs &
//   node e2e/social/server.mjs &
//   npm run build:social && node e2e/social/agent.cjs
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const DIST = process.env.DIST ?? path.resolve(__dirname, '../../dist');
const PORT = process.env.SOCIAL_PORT ?? 5180;
const OUT = process.env.OUT ?? path.resolve(__dirname, '.out/run');
fs.mkdirSync(OUT, { recursive: true });
const SITES = ['x.example', 'linkedin.example', 'facebook.example', 'bsky.example'];
const POST = process.env.POST ?? 'We just shipped Hibi for Chrome 0.5 🚀\nIt now posts to every network you use, with your OK before each one.';
const ASK = process.env.ASK ?? `Post this on X, LinkedIn, Facebook and Bluesky (they're open in my tabs):\n\n${POST}`;
(async () => {
  await fetch(`http://127.0.0.1:${PORT}/_reset`);
  const ctx = await chromium.launchPersistentContext('', {
    headless: true, channel: 'chromium',
    args: [`--host-resolver-rules=MAP *.example 127.0.0.1:${PORT}`, `--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--lang=en-US'],
    viewport: { width: 1000, height: 800 }, locale: 'en-US',
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  const tabs = [];
  for (const h of SITES) { const p = await ctx.newPage(); p.on('pageerror', (e) => console.log(h, 'PAGE ERROR', e.message)); await p.goto(`http://${h}/`); tabs.push(p); }
  const first = tabs[0];
  await first.bringToFront();
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'http://x.example/*' }))[0]?.id);
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 400, height: 800 });
  await panel.goto(`chrome-extension://${id}/panel.html?tab=${tabId}`);
  await panel.waitForSelector('#gate:not([hidden]), #ask:not([hidden])');
  if (await panel.$('#gate:not([hidden]) button')) {
    await panel.click('#gate button');
    await panel.waitForSelector('#ask:not([hidden])', { timeout: 20000 });
  }
  if (process.env.PICTURE) {
    // The person's chosen folder, with one picture in it: a stand-in for
    // Chrome's folder picker over the panel's own private storage.
    const png = fs.readFileSync(process.env.PICTURE).toString('base64');
    await panel.evaluate(async ([name, b64]) => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('Launch', { create: true });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      await w.close();
      window.showDirectoryPicker = async () => dir;
    }, [path.basename(process.env.PICTURE), png]);
    await panel.click('#folderBtn');
    await panel.waitForSelector('#folder:not([hidden])');
  }
  await panel.fill('#input', ASK);
  await panel.click('#send');
  const t0 = Date.now(); let approvals = 0; const cards = [];
  const followups = (process.env.FOLLOWUP ?? '').split('|').filter(Boolean);
  for (let round = 0; round <= followups.length; round++) {
  if (round > 0) { console.log('FOLLOWUP', followups[round - 1]); await panel.fill('#input', followups[round - 1]); await panel.click('#send'); await panel.waitForTimeout(1500); }
  const r0 = Date.now();
  while (Date.now() - r0 < 6 * 60e3) {
    await panel.waitForTimeout(800);
    const btn = await panel.$('.msg.approval:not(.done) button.primary');
    if (btn && (await btn.isVisible())) {
      const card = (await panel.$$eval('.msg.approval', (e) => e[e.length - 1].innerText)).replace(/\s+/g, ' ');
      cards.push(card); approvals++;
      console.log('APPROVAL', approvals, card.slice(0, 220));
      await btn.click();
      continue;
    }
    const busy = await panel.$('#send[hidden]');
    if (!busy && Date.now() - r0 > 5000) {
      await panel.waitForTimeout(2500);
      if (!(await panel.$('#send[hidden]')) && !(await panel.$('.msg.approval:not(.done) button.primary'))) break;
    }
  }
  const last = await panel.$$eval('.msg.hibi', (e) => e[e.length - 1].innerText.replace(/\s+/g, ' '));
  console.log('HIBI SAYS', last.slice(0, 700));
  }
  const log = await panel.$$eval('.msg', (els) => els.map((e) => `[${e.className}] ${e.innerText.replace(/\s+/g, ' ')}`));
  fs.writeFileSync(`${OUT}/panel.txt`, log.join('\n'));
  await panel.screenshot({ path: `${OUT}/panel.png`, fullPage: true });
  for (let i = 0; i < tabs.length; i++) await tabs[i].screenshot({ path: `${OUT}/${SITES[i]}.png` }).catch(() => {});
  const got = await (await fetch(`http://127.0.0.1:${PORT}/_all`)).json();
  const media = await (await fetch(`http://127.0.0.1:${PORT}/_media`)).json();
  const input = await (await fetch(`http://127.0.0.1:${PORT}/_input`)).json();
  let pass = 0;
  const LIMIT = { 'x.example': 280, 'bsky.example': 300 };
  for (const h of SITES) {
    const t = got[h][0] ?? '';
    const pic = !process.env.PICTURE || (media[h][0] ?? []).some((m) => m.startsWith(path.basename(process.env.PICTURE)));
    // REAL=1: the text and the Post click must come from real input.
    const real = !process.env.REAL || (input[h][0]?.typed === true && input[h][0]?.clicked === true);
    const ok = real && pic && got[h].length === 1 && (process.env.LOOSE ? t.length > 0 && [...t].length <= (LIMIT[h] ?? 1e9) : t.trim() === POST.trim());
    if (ok) pass++;
    console.log(h, ok ? 'PASS' : 'FAIL', [...t].length, JSON.stringify(got[h]), JSON.stringify(media[h] ?? []), JSON.stringify(input[h]?.[0] ?? {}));
  }
  console.log(`RESULT ${pass}/4 posted correctly, ${approvals} approvals, ${Math.round((Date.now() - t0) / 1000)}s`);
  await ctx.close();
  if (pass !== SITES.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
