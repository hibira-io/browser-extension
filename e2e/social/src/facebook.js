// Facebook-like "Create post" dialog on Lexical (facebook.com's composer is Lexical).
import { createEditor, $getRoot } from 'lexical';
import { registerPlainText } from '@lexical/plain-text';
import { registerHistory, createEmptyHistoryState } from '@lexical/history';
import { send, toast, load, feed, mediaPicker, showMedia } from './common.js';

const root = document.getElementById('root');
root.innerHTML = `<main><h1>Facebook</h1><div class="composer"><div role="button" tabindex="0" id="start" class="share-box">What's on your mind, Hibira?</div></div><section aria-label="Feed" id="feed"></section></main>`;
const refresh = async () => feed(document.getElementById('feed'), await load());
refresh();
document.getElementById('start').addEventListener('click', () => {
  const d = document.createElement('div');
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-label', 'Create post');
  d.className = 'modal';
  d.innerHTML = `<h2>Create post</h2><div aria-label="Close" role="button" tabindex="0" class="x">×</div><div class="lex" contenteditable="true" role="textbox" aria-label="What's on your mind, Hibira?" data-lexical-editor="true"></div><div class="attached"></div><div class="bar"><span class="tools"></span><div role="button" tabindex="0" aria-label="Post" aria-disabled="true" class="fbpost">Post</div></div>`;
  document.body.appendChild(d);
  const editor = createEditor({ namespace: 'fb', onError: (e) => console.error(e) });
  editor.setRootElement(d.querySelector('.lex'));
  registerPlainText(editor);
  registerHistory(editor, createEmptyHistoryState(), 300);
  let text = '';
  const btn = d.querySelector('.fbpost');
  const media = [];
  d.querySelector('.tools').append(mediaPicker('Photo/video', 'image/*,image/heif,image/heic,video/*', (f) => { media.push(...f); showMedia(d.querySelector('.attached'), media); }));
  editor.registerUpdateListener(({ editorState }) => {
    editorState.read(() => (text = $getRoot().getTextContent()));
    btn.setAttribute('aria-disabled', text.trim() ? 'false' : 'true');
  });
  d.querySelector('.x').addEventListener('click', () => d.remove());
  btn.addEventListener('click', async () => {
    if (btn.getAttribute('aria-disabled') === 'true') return;
    await send(text, media);
    d.remove();
    refresh();
    toast('Your post is now published.');
  });
  d.querySelector('.lex').focus();
});
