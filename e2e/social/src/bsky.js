// Bluesky-like composer on TipTap/ProseMirror (bsky.app's composer is TipTap).
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { send, toast, load, feed, showMedia } from './common.js';

const root = document.getElementById('root');
root.innerHTML = `<main><h1>Home</h1><div class="composer"><button id="start" aria-label="Compose new post" class="share-box">New Post</button></div><section aria-label="Feed" id="feed"></section></main>`;
const refresh = async () => feed(document.getElementById('feed'), await load());
refresh();
document.getElementById('start').addEventListener('click', () => {
  const d = document.createElement('div');
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-label', 'New post');
  d.className = 'modal';
  d.innerHTML = `<div class="bar"><button class="x">Cancel</button><button class="bpost" disabled aria-label="Publish post">Post</button></div><div id="ed"></div><div class="attached"></div><div class="count"></div>`;
  document.body.appendChild(d);
  const btn = d.querySelector('.bpost');
  const count = d.querySelector('.count');
  // Bluesky takes pictures pasted or dropped into the box.
  const media = [];
  const take = (files) => { const f = [...(files ?? [])].filter((x) => /^(image|video)\//.test(x.type)); if (!f.length) return false; media.push(...f); showMedia(d.querySelector('.attached'), media); return true; };
  const ed = new Editor({
    element: d.querySelector('#ed'),
    extensions: [StarterKit, Placeholder.configure({ placeholder: "What's up?" })],
    editorProps: { handlePaste: (_v, e) => take(e.clipboardData?.files), handleDrop: (_v, e) => take(e.dataTransfer?.files), attributes: { 'aria-label': 'Rich-Text Editor', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor }) => {
      const n = [...editor.getText()].length;
      count.textContent = String(300 - n);
      btn.disabled = n === 0 || n > 300;
    },
  });
  d.querySelector('.x').addEventListener('click', () => d.remove());
  btn.addEventListener('click', async () => {
    await send(ed.getText({ blockSeparator: '\n' }), media);
    d.remove();
    refresh();
    toast('Your post was sent');
  });
  ed.commands.focus();
});
