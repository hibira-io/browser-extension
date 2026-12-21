export async function send(text) {
  const r = await fetch('/api/post', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
  return r.ok;
}
export function feed(el, items) {
  el.innerHTML = '';
  for (const t of items) {
    const a = document.createElement('article');
    a.className = 'post';
    a.textContent = t;
    el.appendChild(a);
  }
}
export function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 8000);
}
export async function load() {
  return (await (await fetch('/api/posts')).json()).posts;
}
