// LinkedIn-like "Start a post" modal on Quill (LinkedIn's older share box;
// the current one is TipTap, which bsky.js covers).
import Quill from 'quill';
import { send, toast, load, feed, mediaPicker, showMedia } from './common.js';

const root = document.getElementById('root');
root.innerHTML = `<main><h1>Feed</h1><div class="composer"><button id="start" class="share-box">Start a post</button></div><section aria-label="Feed" id="feed"></section></main>`;
const refresh = async () => feed(document.getElementById('feed'), await load());
refresh();
document.getElementById('start').addEventListener('click', () => {
  const d = document.createElement('div');
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-label', 'Create a post');
  d.className = 'modal';
  d.innerHTML = `<h2>Create a post</h2><button class="x" aria-label="Dismiss">×</button><div id="ed"></div><div class="attached"></div><div class="bar"><span class="tools"></span><button class="share-actions__primary-action" disabled>Post</button></div>`;
  document.body.appendChild(d);
  const q = new Quill(d.querySelector('#ed'), { placeholder: 'What do you want to talk about?' });
  const ed = d.querySelector('.ql-editor');
  ed.setAttribute('aria-label', 'Text editor for creating content');
  ed.setAttribute('role', 'textbox');
  const btn = d.querySelector('.share-actions__primary-action');
  const media = [];
  // Like linkedin.com: the text box takes no pasted or dropped files, and
  // the file field only exists after "Add media" opens its step.
  for (const t of ['paste', 'drop']) {
    ed.addEventListener(t, (e) => {
      const dt = e.clipboardData || e.dataTransfer;
      if (dt && dt.files.length) e.stopImmediatePropagation();
    }, true);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'media';
  add.setAttribute('aria-label', 'Add media');
  add.textContent = '🖼';
  add.addEventListener('click', () => {
    if (d.querySelector('.media-step')) return;
    const step = document.createElement('section');
    step.className = 'media-step';
    step.setAttribute('aria-label', 'Editor');
    step.innerHTML = '<p>Select files to begin</p>';
    step.append(mediaPicker('Upload from computer', 'image/jpeg,image/png,image/gif,video/mp4', (f) => {
      media.push(...f);
      showMedia(d.querySelector('.attached'), media);
      step.remove();
    }));
    d.querySelector('.bar').before(step);
  });
  d.querySelector('.tools').append(add);
  q.on('text-change', () => (btn.disabled = q.getText().trim().length === 0));
  d.querySelector('.x').addEventListener('click', () => d.remove());
  btn.addEventListener('click', async () => {
    const text = q.getText().replace(/\n$/, '');
    if (!text.trim()) return;
    await send(text, media);
    d.remove();
    refresh();
    toast('Post successful. View post');
  });
  ed.focus();
});
