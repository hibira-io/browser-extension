// Reading and working real pages through the built extension: tables, long
// pages, clickable blocks, and pages of other sites embedded in the page.
// Loads a copy of dist/ that Chrome lets into every site, and drives
// ExtensionPage, the panel's page adapter, in the extension's own page.
const { chromium } = require('playwright');
const { buildSync } = require('esbuild');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'hibi-e2e-'));
fs.cpSync(path.join(root, 'dist'), dist, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['http://*/*'];
manifest.permissions.push('tabs');
fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest));
const bundle = buildSync({
  stdin: { contents: "export { ExtensionPage } from './src/chrome/page'; export { builtinTools } from './vendor/secretary/core/tools'; export { turnOff } from './src/chrome/sites';", resolveDir: root, loader: 'ts' },
  bundle: true, write: false, format: 'iife', globalName: 'Hibi', target: 'chrome116',
}).outputFiles[0].text + '\nglobalThis.Hibi = Hibi;';

const html = (body, title = 'Test') => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${body}</body>`;
const slot = (say) => html(`<h2>${say}</h2><table><tr><th>Day</th><th>State</th></tr><tr><td>Mon</td><td>Free</td></tr><tr><td>Tue</td><td>Free</td></tr></table>
  <select id="t"><option>10:00</option><option>14:30</option></select><label>Name <input id="n"></label><button id="b" type="button">Hold slot</button><button id="go" type="button">Next step</button><p id="r"></p>
  <script>b.onclick=()=>r.textContent='Held '+t.value+' for '+n.value;go.onclick=()=>location.href='/done'</script>`, 'Booking');
const PAGES = {
  'shop.test/': html(`<h1>Shop</h1><table><tr><th>Order</th><th>Status</th></tr><tr><td>#1</td><td>Paid</td></tr><tr><td>#2</td><td>Paid</td></tr></table>
    <div id="card" style="cursor:pointer;width:300px;height:120px;position:relative">Open order<button id="del" style="position:absolute;left:120px;top:45px;width:60px;height:30px">Delete</button></div><p id="log"></p>
    <iframe src="http://pay.test/slot" width="500" height="300"></iframe><iframe src="/own" width="300" height="100"></iframe>
    <iframe src="http://off.test/slot" width="300" height="100"></iframe><iframe src="http://ads.test/slot" style="display:none"></iframe>
    <div style="opacity:0"><iframe src="http://ghost.test/slot" width="300" height="100"></iframe></div>
    <iframe src="http://id.test/login" width="300" height="100"></iframe>
    ${Array.from({ length: 700 }, (_, i) => `<p>Line ${i + 1} of the page</p>`).join('')}
    <script>card.onclick=()=>log.textContent+='card;';del.onclick=(e)=>{e.stopPropagation();log.textContent+='DELETED;'}</script>`, 'Shop'),
  'shop.test/check': html('<p>One more step</p><iframe src="http://captcha.test/slot" width="300" height="200"></iframe><button>Go on</button>'),
  'shop.test/own': html('<p>Our own widget</p>'),
  'shop.test/secrets': html(`<style>input{display:block;width:300px;height:40px;font-size:30px;margin:2px;background:#ff0;color:#f0f;border:0;transition:opacity 2s}*{margin:0}</style>
    <h1>Pay</h1><div id="hosts"></div>
    <input type="password" value="hunter2hunter"><input name="cardNumber" value="WWWWWWWWWW"><input value="4242 4242 4242 4242"><input autocomplete="one-time-code" value="WWWWWW"><input aria-label="驗證碼" value="WWWWWW"><input maxlength="1" value="W">
    <div data-secretary="private" style="background:#ff0;color:#f0f;font-size:30px;height:40px"><b style="opacity:1;visibility:visible">WWWWWWWW</b></div>
    <input id="plain" style="background:#0f0;color:#000" value="Mika"><canvas id="cv" width="200" height="60"></canvas><div id="blank" style="width:80px;height:40px;background:#00f"></div>
    <iframe src="http://pay.test/secret" width="320" height="60" style="border:0"></iframe><iframe src="http://off.test/yellow" width="320" height="60" style="border:0"></iframe><iframe src="http://captcha.test/yellow" width="320" height="60" style="border:0;display:none" id="cap"></iframe>
    <script>const sh=hosts.attachShadow({mode:'closed'});sh.innerHTML='<input type="password" value="WWWWWW" style="display:block;width:300px;height:40px;font-size:30px;background:#ff0;color:#f0f;border:0">';
    const g=cv.getContext('2d');g.fillStyle='#0ff';g.fillRect(0,0,200,60);blank.onclick=()=>document.title='blank clicked';cv.onclick=()=>document.title='drawing clicked';
    if(location.hash)setInterval(()=>{const i=document.createElement('input');i.type='password';i.value='W';document.body.append(i)},5)</script>`, 'Secrets'),
  'shop.test/blank': html('<div style="width:200px;height:200px;background:#00f"></div>'),
  'pay.test/secret': html('<style>body{margin:0}input{width:300px;height:40px;background:#ff0;border:0}</style><input autocomplete="cc-number" value="4242424242424242">'),
  'off.test/yellow': html('<body style="background:#ff0">WWWWW'),
  'captcha.test/yellow': html('<body style="background:#ff0">WWWWW'),
  'pay.test/slot': slot('Pick a time'),
  'pay.test/done': html('<p>All done</p>'),
  'off.test/slot': slot('Turned off site'),
  'ads.test/slot': slot('Hidden ad'),
  'ghost.test/slot': slot('Ghost page'),
  'captcha.test/slot': slot('Tick every bus'),
  'id.test/login': html('<button type="button">Continue</button>', 'Sign in'),
};

let failed = 0;
const check = (name, ok, seen) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '\n     saw: ' + JSON.stringify(seen)?.slice(0, 900)}`);
};

(async () => {
  const server = http.createServer((q, r) => {
    const body = PAGES[q.headers.host.split(':')[0] + q.url];
    r.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    r.end(body ?? '');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
    args: [`--host-resolver-rules=MAP *.test:80 127.0.0.1:${server.address().port}`, '--site-per-process', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    viewport: { width: 900, height: 800 },
  });
  try {
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
    const site = await ctx.newPage();
    await site.goto('http://shop.test/');
    const panel = await ctx.newPage();
    await panel.goto(`chrome-extension://${new URL(sw.url()).host}/panel.html`);
    await panel.evaluate(bundle);
    await panel.evaluate(async () => {
      await Hibi.turnOff('http://off.test/');
      const [tab] = await chrome.tabs.query({ url: 'http://shop.test/*' });
      window.adapter = new Hibi.ExtensionPage(tab.id);
      window.tools = Hibi.builtinTools(window.adapter);
    });
    await site.bringToFront();
    const tool = (name, input = {}) => panel.evaluate(([n, i]) => window.tools.find((t) => t.name === n).run(i).catch((e) => 'ERROR ' + e.message), [name, input]);
    const ask = (name, input = {}) => panel.evaluate(([n, i]) => Promise.resolve(window.tools.find((t) => t.name === n).check(i)).catch((e) => 'ERROR ' + e.message), [name, input]);
    const refOf = (text, words) => text.split('\n').find((l) => l.includes(words))?.match(/\[(f?\d*e\d+)\]/)?.[1] ?? 'none';
    const pay = () => site.frames().find((f) => f.url().includes('pay.test'));

    const first = await tool('read_page');
    const parts = Number(first.match(/part 1 of (\d+)/)?.[1] ?? 1);
    let all = first;
    for (let n = 2; n <= parts; n++) all += '\n' + (await tool('read_page', { part: n }));
    check('tables keep every row', all.includes('Order: #1 | Status: Paid') && all.includes('Order: #2 | Status: Paid'), first.slice(0, 600));
    check('a long page is read to its end', parts > 1 && all.includes('Line 700 of the page'), parts);
    check('an embedded page of another site is read, tables too', all.includes('# Embedded page from pay.test') && all.includes('Pick a time') && all.includes('Day: Tue | State: Free'), all.slice(-1500));
    check('the site\'s own embedded page is read once', all.split('Our own widget').length === 2, all.length);
    check('a site Hibi is off for is not read', !all.includes('Turned off site'), '');
    check('embedded pages the person cannot see are not read', !all.includes('Hidden ad') && !all.includes('Ghost page'), '');
    const found = await tool('find', { query: 'Tue' });
    check('find looks inside it, and says where', /Embedded page from pay\.test/.test(found) && found.includes('State: Free'), found);

    const f = { select: refOf(all, 'options: 10:00'), name: refOf(all, 'textbox "Name"'), hold: refOf(all, 'Hold slot'), next: refOf(all, 'Next step'), login: refOf(all, 'button "Continue"') };
    check('its refs are its own', Object.values(f).every((r) => /^f\d+e\d+$/.test(r)), f);
    await tool('select', { ref: f.select, value: '14:30' });
    await tool('type', { ref: f.name, text: 'Mika' });
    await tool('click', { ref: f.hold });
    check('its fields and buttons work', (await pay().textContent('#r')) === 'Held 14:30 for Mika', await pay().textContent('#r'));
    const seen = await tool('verify', { text: 'Held 14:30 for Mika' });
    check('verify sees what it shows', !/not verified|is not on the page/i.test(JSON.stringify(seen)), seen);
    check('a sign-in page embedded in the page is the person\'s', (await ask('click', { ref: f.login }))?.why?.includes('sign-in'), await ask('click', { ref: f.login }));
    check('the rest of the page still works', (await ask('click', { ref: refOf(all, 'clickable:') }))?.kind !== 'refuse', await ask('click', { ref: refOf(all, 'clickable:') }));
    const gone = await tool('click', { ref: f.next });
    const after = await tool('find', { query: 'All done' });
    check('a click that takes it to a new page counts as done', /Clicked/.test(gone) && after.includes('All done'), [gone, after]);

    await tool('click', { ref: refOf(all, 'clickable:') });
    check('clicking a block never presses the button inside it', (await site.textContent('#log')) === 'card;', await site.textContent('#log'));

    await site.goto('http://shop.test/check');
    const robot = await tool('read_page');
    check('a robot check is not read', robot.includes('One more step') && !robot.includes('Tick every bus'), robot);
    check('and a page showing one is not worked', (await ask('click', { ref: refOf(robot, 'Go on') }))?.kind === 'refuse', robot);

    await site.goto('http://shop.test/secrets');
    // Yellow is the background of everything that must not show.
    const shot = async (raw) => panel.evaluate(async (raw) => {
      const at = performance.now();
      const r = await (raw ? Promise.resolve({ data: raw }) : window.adapter.screen()).catch((e) => ({ error: e.message }));
      if (r.error) return r;
      const b = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${r.data}`)).blob());
      const g = new OffscreenCanvas(b.width, b.height).getContext('2d');
      g.drawImage(b, 0, 0);
      const d = g.getImageData(0, 0, b.width, b.height).data;
      const n = { yellow: 0, green: 0, cyan: 0 };
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] > 180 && d[i + 1] > 180 && d[i + 2] < 120) n.yellow++;
        if (d[i] < 90 && d[i + 1] > 200 && d[i + 2] < 90) n.green++;
        if (d[i] < 90 && d[i + 1] > 200 && d[i + 2] > 200) n.cyan++;
      }
      return { ...n, w: r.w, h: r.h, size: r.data.length, ms: Math.round(performance.now() - at), data: r.data };
    }, raw);
    await site.evaluate(() => (document.querySelector('#cap').style.display = 'inline'));
    await site.waitForTimeout(300);
    const direct = await panel.evaluate(() => window.adapter.screen().then((r) => r, (e) => ({ error: e.message })));
    if (process.env.SHOTS && direct.data) fs.writeFileSync(path.join(process.env.SHOTS, 'hidden.jpg'), Buffer.from(direct.data, 'base64'));
    await site.evaluate(() => document.querySelector('#cap').remove());
    const open = await shot((await site.screenshot({ type: 'jpeg' })).toString('base64'));
    check('(without hiding, they would show)', open.yellow > 50000, { ...open, data: '' });
    const pic = await shot();
    check('a screenshot shows the page', pic.w === 900 && pic.green > 2000 && pic.cyan > 5000, { ...pic, data: '' });
    check('and none of the passwords, cards, codes, private areas and sites Hibi is off for', pic.yellow === 0, { ...pic, data: '' });
    const styles = await site.evaluate(() => [...document.querySelectorAll('input,div')].map((e) => e.getAttribute('style') ?? '').filter((s) => /opacity|transition/.test(s)));
    check('the page is as it was afterwards', styles.length === 0, styles);
    console.log(`     ${pic.w}x${pic.h}, ${Math.round(pic.size / 1000)} KB, ${pic.ms} ms`);
    const centre = (sel) => site.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, sel);
    const drawing = await tool('ref_at', await centre('#cv'));
    const bare = await tool('ref_at', await centre('#blank'));
    check('a point of it gives a ref', /\[e\d+\]/.test(drawing) && /\[e\d+\] .*without a name/.test(bare), [drawing, bare]);
    check('a page with a password field on it is the person\'s, for the tool', (await ask('screenshot'))?.kind === 'refuse', await ask('screenshot'));
    check('a private area gives none', !/\[e\d+\]/.test(await tool('ref_at', await centre('[data-secretary]'))), '');
    await tool('click', { ref: refOf(bare, 'without a name') });
    check('and the click lands there', (await site.title()) === 'blank clicked', await site.title());
    const st = await panel.evaluate(() => window.adapter.state());
    check('state gives the page\'s lines', st.url === 'http://shop.test/secrets' && st.lines.some((l) => l.includes('Pay')) && !st.lines.some((l) => l.includes('4242')), st);
    await site.goto('http://shop.test/blank');
    await site.goto('http://shop.test/secrets#moving');
    const moving = await shot();
    check('a page that keeps adding secret fields gives no picture', !!moving.error, { ...moving, data: '' });
    await site.goto('http://shop.test/check');
    await site.goto('http://shop.test/secrets');
    await panel.bringToFront();
    const behind = await shot();
    check('a tab behind another gives its own picture', behind.green > 2000 && behind.yellow === 0, { ...behind, data: '' });
    await site.bringToFront();
    await site.goto('http://shop.test/check');
    const robotShot = await ask('screenshot');
    check('nor does one with a robot check', robotShot?.kind === 'refuse' && /robot check/i.test(robotShot.why), robotShot);
    await site.goto('http://shop.test/blank');
    const [text, dot] = [await tool('screenshot'), await tool('ref_at', { x: 60, y: 60 })];
    check('the tool gives the picture and its size', (await ask('screenshot'))?.kind === 'run' && /900 by 800/.test(text.text) && text.image.data.length > 1000, text);
    check('clicking what has no name asks first', (await ask('click', { ref: refOf(dot, 'without a name') }))?.kind === 'ask', [dot, await ask('click', { ref: refOf(dot, 'without a name') })]);
  } finally {
    await ctx.close();
    server.close();
    fs.rmSync(dist, { recursive: true, force: true });
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
