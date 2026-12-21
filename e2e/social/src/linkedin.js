// LinkedIn-like "Start a post" modal on Quill (LinkedIn's older share box;
// the current one is TipTap, which bsky.js covers).
import Quill from 'quill';
import { send, toast, load, feed } from './common.js';

const root = document.getElementById('root');
root.innerHTML = `<main><h1>Feed</h1><div class="composer"><button id="start" class="share-box">Start a post</button></div><section aria-label="Feed" id="feed"></section></main>`;
const refresh = async () => feed(document.getElementById('feed'), await load());
refresh();
document.getElementById('start').addEventListener('click', () => {
  const d = document.createElement('div');
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-label', 'Create a post');
  d.className = 'modal';
  d.innerHTML = `<h2>Create a post</h2><button class="x" aria-label="Dismiss">×</button><div id="ed"></div><div class="bar"><button class="share-actions__primary-action" disabled>Post</button></div>`;
  document.body.appendChild(d);
  const q = new Quill(d.querySelector('#ed'), { placeholder: 'What do you want to talk about?' });
  const ed = d.querySelector('.ql-editor');
  ed.setAttribute('aria-label', 'Text editor for creating content');
  ed.setAttribute('role', 'textbox');
  const btn = d.querySelector('.share-actions__primary-action');
  q.on('text-change', () => (btn.disabled = q.getText().trim().length === 0));
  d.querySelector('.x').addEventListener('click', () => d.remove());
  btn.addEventListener('click', async () => {
    const text = q.getText().replace(/\n$/, '');
    if (!text.trim()) return;
    await send(text);
    d.remove();
    refresh();
    toast('Post successful. View post');
  });
  ed.focus();
});
