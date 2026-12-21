// X-like home composer on Draft.js (x.com's composer is Draft.js).
import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor, EditorState } from 'draft-js';
import { send, toast, load } from './common.js';

function App() {
  const [es, setEs] = useState(() => EditorState.createEmpty());
  const [posts, setPosts] = useState([]);
  useEffect(() => { load().then(setPosts); }, []);
  const text = es.getCurrentContent().getPlainText();
  const left = 280 - [...text].length;
  const can = text.trim().length > 0 && left >= 0;
  const post = async () => {
    if (!can) return;
    await send(text);
    setPosts(await load());
    setEs(EditorState.createEmpty());
    toast('Your post was sent.');
  };
  return (
    <main>
      <h1>Home</h1>
      <div className="composer">
        <div data-testid="tweetTextarea_0" className="draft">
          <Editor editorState={es} onChange={setEs} placeholder="What is happening?!" ariaLabel="Post text" role="textbox" ariaMultiline={true} />
        </div>
        <div className="bar">
          <span className={left < 0 ? 'over' : ''}>{left}</span>
          <button data-testid="tweetButtonInline" disabled={!can} onClick={post}>Post</button>
        </div>
      </div>
      <section aria-label="Timeline">{posts.map((p, i) => <article key={i} className="post">{p}</article>)}</section>
    </main>
  );
}
createRoot(document.getElementById('root')).render(<App />);
