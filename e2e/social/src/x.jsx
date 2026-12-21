// X-like home composer on Draft.js (x.com's composer is Draft.js).
import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor, EditorState } from 'draft-js';
import { send, toast, load, mediaPicker } from './common.js';

function App() {
  const [es, setEs] = useState(() => EditorState.createEmpty());
  const [posts, setPosts] = useState([]);
  const [media, setMedia] = useState([]);
  const tools = useRef(null);
  useEffect(() => { tools.current.replaceChildren(mediaPicker('Add photos or video', 'image/*,video/*', (f) => setMedia((m) => [...m, ...f]))); }, []);
  useEffect(() => { load().then(setPosts); }, []);
  const text = es.getCurrentContent().getPlainText();
  const left = 280 - [...text].length;
  const can = text.trim().length > 0 && left >= 0;
  const post = async () => {
    if (!can) return;
    await send(text, media);
    setPosts(await load());
    setEs(EditorState.createEmpty());
    setMedia([]);
    toast('Your post was sent.');
  };
  return (
    <main>
      <h1>Home</h1>
      <div className="composer">
        <div data-testid="tweetTextarea_0" className="draft">
          <Editor editorState={es} onChange={setEs} placeholder="What is happening?!" ariaLabel="Post text" role="textbox" ariaMultiline={true} />
        </div>
        <div className="attached">{media.map((f) => `📎 ${f.name}`).join('  ')}</div>
        <div className="bar">
          <span ref={tools} />
          <span className={left < 0 ? 'over' : ''}>{left}</span>
          <button data-testid="tweetButtonInline" disabled={!can} onClick={post}>Post</button>
        </div>
      </div>
      <section aria-label="Timeline">{posts.map((p, i) => <article key={i} className="post">{p}</article>)}</section>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<App />);
