// Four made-up social sites on one port, told apart by Host, each on the
// editor library its real composer uses: x.example (Draft.js, like X),
// linkedin.example (Quill), facebook.example (Lexical, like Facebook and
// Threads) and bsky.example (TipTap/ProseMirror, like Bluesky and today's
// LinkedIn). Each Post button sends to /api/post; /_all shows what every
// site received and /_reset empties them.
//
//   node e2e/social/server.mjs     # :5180, map *.example to it
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { build } from 'esbuild';

const here = new URL('.', import.meta.url).pathname;
const out = `${here}.out`;
const PORT = Number(process.env.PORT ?? 5180);
const SITES = {
  'x.example': { title: 'Home / X', js: 'x.js', bg: '#000', fg: '#e7e9ea' },
  'linkedin.example': { title: 'Feed | LinkedIn', js: 'linkedin.js', bg: '#f4f2ee', fg: '#000' },
  'facebook.example': { title: 'Facebook', js: 'facebook.js', bg: '#f0f2f5', fg: '#050505' },
  'bsky.example': { title: 'Home — Bluesky', js: 'bsky.js', bg: '#fff', fg: '#0b0f14' },
};
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ['x.jsx', 'linkedin.js', 'facebook.js', 'bsky.js'].map((f) => `${here}src/${f}`),
  bundle: true, format: 'esm', outdir: out, logLevel: 'warning', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', global: 'window' },
});
copyFileSync(new URL('../../node_modules/quill/dist/quill.snow.css', import.meta.url), `${out}/quill.snow.css`);

const posts = Object.fromEntries(Object.keys(SITES).map((h) => [h, []]));
const media = Object.fromEntries(Object.keys(SITES).map((h) => [h, []]));
const input = Object.fromEntries(Object.keys(SITES).map((h) => [h, []]));
const css = (s) => `body{margin:0;font:15px/1.4 system-ui,sans-serif;background:${s.bg};color:${s.fg}}main{max-width:600px;margin:20px auto;padding:0 16px}
.composer{border:1px solid #8884;border-radius:12px;padding:12px;margin-bottom:16px}.draft{min-height:60px}.bar{display:flex;justify-content:flex-end;gap:12px;align-items:center;margin-top:8px}
button,.fbpost{padding:8px 16px;border-radius:99px;border:0;background:#1d9bf0;color:#fff;cursor:pointer}button:disabled,.fbpost[aria-disabled=true]{opacity:.5;cursor:default}
.share-box{width:100%;text-align:left;background:#fff;color:#555;border:1px solid #ccc}.modal{position:fixed;top:60px;left:50%;transform:translateX(-50%);width:520px;background:#fff;color:#000;border-radius:12px;box-shadow:0 8px 40px #0005;padding:16px}
.lex,#ed .ql-editor,#ed .ProseMirror{min-height:120px;border:1px solid #ddd;border-radius:8px;padding:8px;outline:none}.x{float:right;background:#eee;color:#000}
.media{background:none;color:inherit;font-size:18px;padding:4px 8px}.attached{font-size:13px;color:#888}.post{border-bottom:1px solid #8884;padding:12px 0;white-space:pre-wrap}.toast{position:fixed;bottom:20px;left:20px;background:#1d9bf0;color:#fff;padding:10px 16px;border-radius:8px}.over{color:red}`;

createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  const s = SITES[host];
  const url = new URL(req.url, 'http://x');
  const json = (v) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
  if (url.pathname === '/_all') return json(posts);
  if (url.pathname === '/_media') return json(media);
  if (url.pathname === '/_input') return json(input);
  if (url.pathname === '/_reset') {
    for (const k in posts) (posts[k] = []), (media[k] = []), (input[k] = []);
    return res.writeHead(204).end();
  }
  if (!s) return res.writeHead(404).end('unknown site');
  if (url.pathname === '/api/posts') return json({ posts: posts[host] });
  if (url.pathname === '/api/post' && req.method === 'POST') {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const p = JSON.parse(b);
      posts[host].unshift(p.text);
      media[host].unshift(p.media ?? []);
      input[host].unshift(p.input ?? {});
      res.writeHead(201).end();
    });
    return;
  }
  if (/^\/[\w.-]+\.(js|css)$/.test(url.pathname)) {
    try {
      const body = readFileSync(`${out}${url.pathname}`);
      return res.writeHead(200, { 'Content-Type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css' }).end(body);
    } catch {
      return res.writeHead(404).end();
    }
  }
  const quill = host === 'linkedin.example' ? '<link rel="stylesheet" href="/quill.snow.css">' : '';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${s.title}</title>${quill}<style>${css(s)}</style></head><body><div id="root"></div><script type="module" src="/${s.js}"></script></body></html>`);
}).listen(PORT, () => console.log(`social sites on :${PORT}`));
