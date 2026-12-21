// Local demo: a made-up shop admin to work on, and a stand-in for the Hibira
// extension API that plays a fixed script (no model, no account). Used for
// development and store screenshots, never against production.
//
//   node demo/server.mjs            # http://localhost:5174
import { createServer } from 'node:http';
import { S, pickLang } from './strings.mjs';

const PORT = Number(process.env.PORT ?? 5174);
// DEMO_TURN_URL=http://127.0.0.1:8099/secretary/v1/turn sends Hibi's turns to a real model.
const TURN_URL = process.env.DEMO_TURN_URL ?? '';
const orders = [
  { id: 1042, row: 0, total: '$36.00', shipped: false, carrier: '', tracking: '' },
  { id: 1043, row: 1, total: '$28.00', shipped: false, carrier: '', tracking: '' },
  { id: 1044, row: 2, total: '$84.00', shipped: false, carrier: '', tracking: '' },
];

const css = `body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#1f2430;background:#f5f6f8}
header{background:#24324a;color:#fff;padding:14px 28px;font-weight:600;display:flex;gap:24px;align-items:center}
header nav a{color:#c9d3e6;text-decoration:none;font-weight:400}main{max-width:820px;margin:28px auto;padding:0 20px}
h1{font-size:22px;margin:0 0 16px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 3px #0001}
th,td{text-align:left;padding:12px 14px;border-bottom:1px solid #eceef2}th{font-size:13px;color:#667;background:#fafbfc}
a{color:#2457c5}.card{background:#fff;border-radius:10px;padding:20px 22px;box-shadow:0 1px 3px #0001;margin-bottom:16px}
label{display:block;font-size:13px;color:#556;margin:12px 0 4px}input,select{font:inherit;padding:8px 10px;border:1px solid #cfd5df;border-radius:8px;width:100%;max-width:340px;box-sizing:border-box}
button{font:inherit;margin-top:16px;padding:9px 18px;border:0;border-radius:8px;background:#2457c5;color:#fff;cursor:pointer}
.badge{display:inline-block;padding:2px 10px;border-radius:99px;font-size:12px;background:#fff3d6;color:#7a5600}.badge.done{background:#dcf5e6;color:#1e6b40}
.ok{background:#dcf5e6;color:#1e6b40;padding:10px 14px;border-radius:8px;margin-bottom:16px}`;

function layout(L, lang, title, body) {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title} · Northwind Supply</title><style>${css}</style></head>
<body><header>Northwind Supply<nav>${L.nav.map((n) => `<a href="/orders">${n}</a>`).join(' ')}</nav></header><main>${body}</main></body></html>`;
}

const badge = (L, o) => `<span class="badge ${o.shipped ? 'done' : ''}">${o.shipped ? L.shipped : L.waiting}</span>`;

function ordersPage(lang) {
  const L = S[lang];
  const rows = orders.map((o) => `<tr><td><a href="/orders/${o.id}">#${o.id}</a></td><td>${L.rows[o.row][0]}</td><td>${L.rows[o.row][1]}</td><td>${o.total}</td><td>${badge(L, o)}</td></tr>`).join('');
  return layout(L, lang, L.orders, `<h1>${L.orders}</h1><table><thead><tr>${L.cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`);
}

function orderPage(lang, o, saved) {
  const L = S[lang];
  const opt = (v, t) => `<option value="${v}" ${o.carrier === v ? 'selected' : ''}>${t}</option>`;
  return layout(L, lang, `${L.order} #${o.id}`, `${saved ? `<div class="ok">${L.saved}</div>` : ''}<h1>${L.order} #${o.id} ${badge(L, o)}</h1>
<div class="card"><strong>${L.rows[o.row][0]}</strong><p>${L.rows[o.row][1]} · ${o.total}</p></div>
<form class="card" method="post" action="/orders/${o.id}"><h2 style="font-size:17px;margin:0">${L.shipment}</h2>
<label for="carrier">${L.carrier}</label><select id="carrier" name="carrier">${opt('', L.choose)}${opt('dhl', 'DHL')}${opt('ups', 'UPS')}${opt('fedex', 'FedEx')}</select>
<label for="tracking">${L.tracking}</label><input id="tracking" name="tracking" value="${o.tracking}">
<button type="submit">${L.save}</button></form><p><a href="/orders">${L.back}</a></p>`);
}

// The scripted stand-in for the model, speaking the Secretary API's turn
// format: one fixed chore, driven by the refs in the latest page read.
let lastVerify = '';
function scriptedTurn(req) {
  const L = S[pickLang(req.locale)];
  const step = req.messages.filter((m) => m.role === 'assistant').length;
  const lastRead = [...req.messages].reverse().flatMap((m) => m.content).find((b) => b.type === 'tool_result' && String(b.content).startsWith('Page:'));
  const ref = (label) => lastRead?.content.split('\n').find((l) => l.includes(label))?.match(/\[(e\d+)\]/)?.[1];
  const use = (name, input) => ({ type: 'tool_use', id: `t${step}_${name}`, name, input });
  // A switch rather than an array of steps indexed by the request.
  let content;
  switch (step) {
    case 0: content = [{ type: 'text', text: L.opening }, use('read_page', {})]; break;
    case 1: content = [use('click', { ref: ref('"#1042"') })]; break;
    case 2: content = [use('read_page', {})]; break;
    case 3: content = [use('select', { ref: ref(`"${L.carrier}"`), value: 'DHL' }), use('type', { ref: ref(`"${L.tracking}"`), text: 'JD014600' })]; break;
    case 4: content = [{ type: 'text', text: L.filled }, use('click', { ref: ref(`"${L.save}"`) })]; break;
    // Evidence before "done": the saved banner must be on the page.
    case 5: content = [use('verify', { text: L.saved })]; break;
    default: {
      const verdict = [...req.messages].reverse().flatMap((m) => m.content).find((b) => b.type === 'tool_result' && /verified/i.test(String(b.content)));
      lastVerify = String(verdict?.content ?? '');
      content = [{ type: 'text', text: lastVerify.startsWith('Verified') ? L.done : lastVerify }];
    }
  }
  return {
    message: { role: 'assistant', content },
    stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    task_id: 'task_demo',
    units: 1,
    tasks: { used: 3, included: 30, extra: 0 },
  };
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => resolve(b));
  });
}

// A stand-in hand-off (internal/secretary/handoff.go, pairing.go): one at a
// time; /demo/phone/* plays the phone.
const DEMO_QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUgAAAFIAQAAAAAab1qeAAAAJHRFWHRTb2Z0d2FyZQBRUi1QTkcgaHR0cDovL3FyLnN3dGNoLmNvbS9nj329AAAGi0lEQVR4AWP4TywYVTmqclTlqMpRlcgqGf7///+fgYGBgYGB4f///wz//zP8Z/j/n4GB4T8Dw///DAwMDAwMDP////8/qpIYlQz/////z/D//////xn+MzAw/Gf4z8DAwMDA8J/hP8P//wz//////5/h/////0dVEqOS4f////8Z/jMwMPxn+P//P8N/BgaG/wz/Gf7//8/wn+E/w38GBob/DP////8/qpIYlQz/////z/CfgYHhP8P///8ZGBgYGBgY/jMw/P/P8J/hP8N/BgaG/wz/////P6qSGJUM/////8/wn4GB4T/Df4b/DP///2f4z8DAwPCfgYHh/3+G/wwMDP8Z/v///39UJTEqGf7///+f4f//////M/z/z8Dw/////wwM/xkYGP4zMDD8Z/j//////wz/////P6qSGJUM/////8/AwMDAwMDwn+E/w3+G/wz/Gf4z/Gf4z/Cf4T8DAwMDAwPD/////4+qJEYlw///////////////////Z2Bg+M/wn+E/A8N/BgYGBob/////////////////H1VJjEqG/////2f4z/Cf4T/D////Gf7/Z/j/n4HhP8N/hv8MDP///2f4/5/h//////+PqiRGJcP//////2f4/5/h////DP///2dgYPjPwMDw//9/hv8MDAz/////z8Dw/////6MqiVHJ8P////8M//8zMPxn+P//PwMDw3+G/wz//////5/hPwPDf4b//xkYGP7///9/VCUxKhn+////n+H/////Gf4zMDD8/8/AwMDAwMDwn4HhPwPDf4b/DP//MzD8/////6hKYlQy/P////////8Z/jMw/P/P8P8/w3+G/wz/Gf4zMPxnYGBg+P+f4f9/hv////8fVUmMSob//////8/w//////8ZGP7/////PwMDA8P//wwM////Z2Bg+P///3+G/////x9VSYxKhv////9n+M/wn4GB4f9/BgaG/wz/GRgYGP7/Z2D4/5/hPwMDAwMDw/////+PqiRGJcP////////PwPD/////DP8Z/jP8Z/jPwMDw/z8Dw38Ghv//////z/D//////0dVEqOS4f//////M/xnYPjPwPCfgeE/w38Ghv8M////Z/jPwMDA8P//////////////qEpiVDL8////P8N/BgaG//8ZGBgYGBj+///P8P//////Gf4zMDAw/P///z/D/////4+qJEYlw/////8z/P//n+E/w///////Z/jP8P8/w////xn+///PwMDw/z8DA8P/////j6okRiXD/////////5+B4f////8Z/jP8Z2BgYPj/n+E/AwPDf4b//xn+///P8P////+jKolRyfD/////DP8ZGP4zMDAwMDAwMDAw/P////9/Bob//xkYGP7/Z/jP8P//////R1USo5Lh/////////8/A8P8/w///DAwMDAwM/xn+/2dg+P+fgYHh////DAwM/////z+qkhiVDP/////P8J/h////DP8Z/jMw/P////////////////9/hv//GRgYGBj+////f1QlMSoZ/v////8/w38Ghv////9nYGBg+P+f4T8DAwMDw38Ghv8M/////8/A8P////+jKolRyfD/////DP//M/z/z/Cf4f9/Bob/DP8ZGP4z/GdgYGBgYGBg+P+fgeH/////R1USo5Lh/////////////////xn+/2dg+M/wn4Hh/////xkYGP7//8/A8J+B4f////9HVRKjkuH/////GRgYGBgYGP7///+f4f////8Z/jP8/8/wn4HhP8N/hv8M/xn+////f1QlMSoZ/v///5/h//////8z/P/P8J/hP8P///8ZGBgYGP7/Z/j//z8Dw/////////9/VCUxKhn+////n+E/AwPDf4b/DAz///////8/w3+G/wwM//8zMDAwMDD8/////////0dVEqOS4f////8Z/jMwMPxn+P+f4T8DAwMDAwMDw///////Z/j/n4HhP8N/hv////8fVUmMSob/////Z/jPwMDwn+E/w///DAz/GRgYGBj+/2dg+M/w//9/Bob//xn+////f1QlMSoZ/v///5/h//////8z/P/P8P///////zMwMDAwMPxnYPj/n4Hh/3+G//////8/qpIYlQz/////z8DAwMDAwPCfgeH/fwYGBob/DP///2dgYGBgYPj/n+E/A8P/////j6okRiXDf2LBqMpRlaMqR1WOqkRWCQDCTeb3AONO5AAAAABJRU5ErkJggg==';
let handoff = null;

// Canned translations for the e2e's spoken sentences.
const DEMO_TRANSLATIONS = {
  'Please ship order 1042 tomorrow morning': { 'zh-TW': '請在明天早上出貨訂單 1042', ja: '注文 1042 を明日の朝に発送してください', en: 'Please ship order 1042 tomorrow morning' },
  '訂單 1042 請明天早上出貨': { en: 'Please ship order 1042 tomorrow morning', ja: '注文 1042 を明日の朝に発送してください', 'zh-TW': '訂單 1042 請明天早上出貨' },
};

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE' };
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  if (url.pathname === '/demo/last-verify') return res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }).end(lastVerify);
  if (url.pathname === '/secretary/v1/me') {
    const me = { workspace: 'Personal', auto_mode: false, branding: true, user: 'demo@example.com', enabled: true, tasks: { used: 3, included: 30, extra: 0 }, model_mode: 'auto', model_modes: ['auto', 'economy', 'balanced'] };
    return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(me));
  }
  const json = (code, v) => res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(v));
  if (url.pathname === '/secretary/v1/handoff' && req.method === 'POST') {
    handoff = { id: 'hof_demo', commands: [], pairing: { state: 'open' }, state: null };
    return json(201, { id: handoff.id, url: `http://localhost:${PORT}/secretary/remote/demo-phone-code`, qr: DEMO_QR, expires_at: new Date(Date.now() + 4 * 3600e3).toISOString() });
  }
  const ho = url.pathname.match(/^\/secretary\/v1\/handoff\/([^/]+)(\/pair|\/end)?$/);
  if (ho && req.method === 'POST') {
    if (!handoff || handoff.id !== ho[1]) return json(404, { error: 'This hand-off has ended.', code: 'secretary_handoff_ended' });
    const body = JSON.parse((await readBody(req)) || '{}');
    if (ho[2] === '/end' || (ho[2] === '/pair' && !body.allow)) {
      handoff = null;
      return res.writeHead(204, cors).end();
    }
    if (ho[2] === '/pair') {
      handoff.pairing = { state: 'paired', phone: handoff.pairing.phone };
      return json(200, { pairing: handoff.pairing });
    }
    handoff.state = body.state;
    const after = body.after ?? 0;
    return json(200, { commands: handoff.commands.filter((c) => c.seq > after), phone: handoff.pairing.state === 'paired', pairing: handoff.pairing });
  }
  if (url.pathname === '/demo/phone/claim') {
    if (handoff) handoff.pairing = { state: 'waiting', phone: 'iPhone · Safari' };
    return json(200, { ok: !!handoff });
  }
  if (url.pathname === '/demo/phone/state') return json(200, handoff ?? {});
  if (url.pathname === '/demo/phone/command') {
    if (handoff) handoff.commands.push({ seq: handoff.commands.length + 1, type: url.searchParams.get('type'), text: url.searchParams.get('text') ?? undefined, ref: url.searchParams.get('ref') ?? undefined });
    return json(200, { ok: !!handoff });
  }
  if (url.pathname === '/secretary/v1/translate' && req.method === 'POST') {
    // A stand-in for the server's translation (internal/secretary/translate.go).
    const body = JSON.parse(await readBody(req));
    const text = DEMO_TRANSLATIONS[body.text]?.[body.to] ?? body.text;
    return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ text, from: body.from ?? '', to: body.to }));
  }
  if (url.pathname === '/secretary/v1/turn' && req.method === 'POST' && TURN_URL) {
    // A real model (pusher-server cmd/secretary-local) instead of the script.
    const got = await fetch(TURN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: await readBody(req) });
    return res.writeHead(got.status, { ...cors, 'Content-Type': 'application/json' }).end(await got.text());
  }
  if (url.pathname === '/secretary/v1/turn' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req));
    return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(scriptedTurn(body)));
  }
  // Sign in with Hibira, as hibira.io answers a first-party client.
  if (url.pathname === '/oauth/authorize') {
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.search = new URLSearchParams({ code: 'demo_code', state: url.searchParams.get('state') ?? '' }).toString();
    return res.writeHead(302, { Location: back.toString() }).end();
  }
  if (url.pathname === '/oauth/token' && req.method === 'POST') {
    return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token: 'si_demo', token_type: 'Bearer', scope: 'email', expires_in: 300 }));
  }
  if (url.pathname === '/secretary/v1/extension/session' && req.method === 'POST') {
    const session = { token: 'sst_demo', email: 'demo@example.com', expires_at: new Date(Date.now() + 30 * 864e5).toISOString() };
    return res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(session));
  }
  // Pictures for trying the look tool: one from this site, one from another.
  if (url.pathname === '/pic.svg') {
    return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#2457c5"/><text x="20" y="60" fill="#fff" font-size="28">Q3 +12%</text></svg>');
  }
  if (url.pathname === '/pictures') {
    return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><meta charset="utf-8"><title>Pictures</title><img alt="Sales chart" src="/pic.svg" width="160" height="100"><img alt="Partner chart" src="http://shop.example/pic.svg" width="160" height="100">');
  }
  // A file field, for trying attach_file (Hibi's folder tools).
  if (url.pathname === '/upload') {
    return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><title>Upload</title><form><label for="doc">Invoice</label><input id="doc" name="doc" type="file"><button>Send</button></form><p id="got"></p><script>doc.onchange=async()=>{got.textContent=doc.files[0].name+' '+doc.files[0].size+' '+(await doc.files[0].text()).slice(0,20)}</script>`);
  }
  const m = url.pathname.match(/^\/orders\/(\d+)$/);
  const o = m && orders.find((x) => x.id === Number(m[1]));
  if (o && req.method === 'POST') {
    const f = new URLSearchParams(await readBody(req));
    o.carrier = f.get('carrier') ?? '';
    o.tracking = f.get('tracking') ?? '';
    if (o.carrier && o.tracking) o.shipped = true;
    return res.writeHead(303, { Location: `/orders/${o.id}?saved=1` }).end();
  }
  const lang = pickLang(url.searchParams.get('lang') ?? req.headers['accept-language']);
  const html = o ? orderPage(lang, o, url.searchParams.has('saved')) : ordersPage(lang);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
}).listen(PORT, () => console.log(`demo on http://localhost:${PORT}`));
