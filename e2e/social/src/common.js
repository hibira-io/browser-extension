// Whether the text and the Post click came from real input (a person's
// keyboard and mouse, or Chrome's debugger input) or from page scripts.
const input = { typed: null, clicked: null };
document.addEventListener('beforeinput', (e) => { if (e.inputType.startsWith('insert')) input.typed = input.typed === false ? false : e.isTrusted; }, true);
document.addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('button,[role=button]')) input.clicked = e.isTrusted; }, true);

export async function send(text, media = []) {
  const r = await fetch('/api/post', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, media: media.map((f) => `${f.name} (${f.type}, ${f.size} B)`), input: { ...input } }) });
  input.typed = null;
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

/** A hidden file field behind a media button, as the real composers have. */
export function mediaPicker(label, accept, onFiles) {
  const wrap = document.createElement('span');
  wrap.innerHTML = `<button type="button" class="media" aria-label="${label}">🖼</button><input type="file" accept="${accept}" multiple hidden>`;
  const input = wrap.querySelector('input');
  wrap.querySelector('button').addEventListener('click', () => input.click());
  input.addEventListener('change', () => onFiles([...input.files]));
  return wrap;
}
export function showMedia(el, files) {
  el.textContent = files.map((f) => `📎 ${f.name}`).join('  ');
}
