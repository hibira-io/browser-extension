// The content script. The side panel injects it into the active tab, only on
// sites the person turned Hibi on for. It hosts the Secretary core's
// LocalPage (the same page tools the SDK uses) and runs one method per
// message from the panel.

import { LocalPage } from '../../vendor/secretary/core/page';
import { PAGE_METHODS, type AttachCall, type ImageCall, type ImageReply, type PageCall, type PageReply } from '../chrome/protocol';

declare global {
  interface Window {
    __hibiPage?: LocalPage;
  }
}

if (!window.__hibiPage) {
  const page = new LocalPage('Hibi', '#c8102e');
  window.__hibiPage = page;
  chrome.runtime.onMessage.addListener((msg: PageCall | AttachCall | ImageCall, sender, reply: (r: PageReply) => void) => {
    if (msg?.hibi === 'image' && sender.id === chrome.runtime.id) {
      image(page, msg.ref).then(
        (value) => reply({ ok: true, value }),
        (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
      );
      return true;
    }
    if (msg?.hibi === 'attach' && sender.id === chrome.runtime.id) {
      attach(page, msg).then(
        () => reply({ ok: true, value: undefined }),
        (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
      );
      return true;
    }
    if (msg?.hibi !== 'page' || sender.id !== chrome.runtime.id || !PAGE_METHODS.includes(msg.method)) return false;
    const fn = page[msg.method] as (...a: unknown[]) => unknown;
    Promise.resolve()
      .then(() => fn.apply(page, msg.args))
      .then(
        (value) => reply({ ok: true, value }),
        (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
      );
    return true;
  });
}

// Puts a file from the person's chosen folder into the page, as if the
// person had picked it. ref is a file field, or, on a post composer, its
// text box or photo button: composers keep their file field hidden behind
// that button (X, LinkedIn, Facebook), or take pictures pasted into the
// box (Bluesky). The browser's own file picker is never opened.
async function attach(page: LocalPage, msg: AttachCall): Promise<void> {
  const el = page.refs.get(msg.ref);
  if (!el) throw new Error(`no element ${msg.ref} on the page now; call read_page again`);
  const bin = atob(msg.file.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new File([bytes], msg.file.name, { type: msg.file.type || 'application/octet-stream' });
  const input = el instanceof HTMLInputElement && el.type === 'file' ? el : fileFieldNear(el, file);
  if (input) {
    if (input.disabled) throw new Error('that file field is turned off');
    const dt = new DataTransfer();
    if (input.multiple) for (const f of Array.from(input.files ?? [])) dt.items.add(f);
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    const box = editableIn(el);
    if (!box) throw new Error(`${msg.ref} is not a file field, and no file field or post box is near it; give the post box or its photo button`);
    const dt = new DataTransfer();
    dt.items.add(file);
    box.focus();
    const paste = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true });
    if (box.dispatchEvent(paste)) {
      // The box ignored the paste; a drop is the other way people add files.
      const drop = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, composed: true });
      if (box.dispatchEvent(drop)) throw new Error('this post box does not take files here. Click its photo or media button (that never opens a file picker for you), read_page again, and attach to the file step it shows');
    }
  }
  await page.point(msg.ref, 900);
}

/**
 * A file field (shown or hidden) in the box around el that takes this file.
 * Composers can keep it far from the text box (X: about 20 levels up), so
 * the search climbs up to 30 levels, but stops once the box holds a second
 * text box: past that point the field belongs to some other form.
 */
function fileFieldNear(el: Element, file: File): HTMLInputElement | null {
  let box: Element | null = el;
  for (let i = 0; box && box !== document.documentElement && i < 30; i++, box = box.parentElement) {
    if (i > 0 && editorsIn(box) > 1) return null;
    const inputs = Array.from(box.querySelectorAll<HTMLInputElement>('input[type=file]')).filter((f) => !f.disabled && accepts(f, file));
    if (inputs.length) return inputs[0]!;
  }
  return null;
}

/** How many separate text boxes are inside box (nested ones count once). */
function editorsIn(box: Element): number {
  const all = Array.from(box.querySelectorAll<HTMLElement>('[contenteditable=""],[contenteditable=true],textarea'));
  return all.filter((t) => !all.some((o) => o !== t && o.contains(t))).length;
}

function accepts(input: HTMLInputElement, file: File): boolean {
  const list = input.accept.split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return true;
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return list.some((a) => (a.startsWith('.') ? name.endsWith(a) : a.endsWith('/*') ? type.startsWith(a.slice(0, -1)) : type === a));
}

/** el itself if it is a text box, or the text box in the box around it. */
function editableIn(el: Element): HTMLElement | null {
  if (el instanceof HTMLElement && (el.isContentEditable || el instanceof HTMLTextAreaElement)) return el;
  let box: Element | null = el.parentElement;
  for (let i = 0; box && box !== document.body && i < 8; i++, box = box.parentElement) {
    const t = box.querySelector<HTMLElement>('[contenteditable=""],[contenteditable=true],textarea');
    if (t) return t;
  }
  return null;
}

// The core reads the image itself when it can. Another site's image can't be
// read from the page, so the panel crops it from a capture of the tab; the
// core has already checked it is a visible picture outside private parts.
async function image(page: LocalPage, ref: string): Promise<ImageReply> {
  try {
    return { kind: 'data', ...(await page.image(ref)) };
  } catch (e) {
    if (!(e instanceof Error) || !e.message.includes('another site')) throw e;
  }
  const el = page.refs.get(ref);
  if (!el) throw new Error(`no element ${ref} on the page now; call read_page again`);
  el.scrollIntoView({ block: 'center', inline: 'center' });
  await new Promise((r) => setTimeout(r, 300));
  const r = el.getBoundingClientRect();
  const x = Math.max(0, r.left);
  const y = Math.max(0, r.top);
  const w = Math.min(innerWidth, r.right) - x;
  const h = Math.min(innerHeight, r.bottom) - y;
  if (w < 4 || h < 4) throw new Error('that image is not on screen');
  return { kind: 'rect', x, y, w, h, dpr: devicePixelRatio };
}
