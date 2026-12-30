// The content script. The side panel injects it into the active tab, only on
// sites the person turned Hibi on for. It hosts the Secretary core's
// LocalPage (the same page tools the SDK uses) and runs one method per
// message from the panel.

import { INTERACTIVE, isBlock, visible } from '../../vendor/secretary/core/dom';
import { LocalPage } from '../../vendor/secretary/core/page';
import { PAGE_METHODS, type AimCall, type AtCall, type AttachCall, type ImageCall, type ImageReply, type LinesCall, type LinesReply, type PageCall, type PageReply } from '../chrome/protocol';

declare global {
  interface Window {
    __hibiPage?: LocalPage;
  }
}

if (!window.__hibiPage) {
  const page = new LocalPage('Hibi', '#c8102e');
  window.__hibiPage = page;
  chrome.runtime.onMessage.addListener((msg: PageCall | AttachCall | ImageCall | AimCall | LinesCall | AtCall, sender, reply: (r: PageReply) => void) => {
    if (msg?.hibi === 'lines' && sender.id === chrome.runtime.id) {
      try {
        reply({ ok: true, value: lines(page, msg) });
      } catch (e) {
        reply({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
      return false;
    }
    if (msg?.hibi === 'at' && sender.id === chrome.runtime.id) {
      reply({ ok: true, value: page.at(msg.x, msg.y) });
      return false;
    }
    if (msg?.hibi === 'image' && sender.id === chrome.runtime.id) {
      image(page, msg.ref).then(
        (value) => reply({ ok: true, value }),
        (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
      );
      return true;
    }
    if (msg?.hibi === 'aim' && sender.id === chrome.runtime.id) {
      aim(page, msg).then(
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

function lines(page: LocalPage, msg: LinesCall): LinesReply {
  page.refs.prefix = msg.prefix;
  const seen = new Set<string>();
  const hidden = new Set<string>();
  for (const f of Array.from(document.querySelectorAll('iframe'))) {
    let host = '';
    try {
      host = new URL(f.src).host;
    } catch {
      continue;
    }
    const r = f.getBoundingClientRect();
    (visible(f) && !hiddenAbove(f) && r.width >= 20 && r.height >= 20 ? seen : hidden).add(host);
  }
  return {
    lines: page.lines(msg.ref, 'what Hibi can read of it is at the end of the page'),
    hidden: Array.from(hidden).filter((h) => !seen.has(h)),
  };
}

/** Whether a parent hides el in a way its own style doesn't show. */
function hiddenAbove(el: Element): boolean {
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (!visible(e)) return true;
  return false;
}

// Gets an element ready for the panel's real mouse and keyboard input (see
// chrome/realInput.ts). The point is the middle of the element's visible
// part; hits says whether a click there lands on the element, not on
// something covering it (a cookie banner, a toast), so the panel never
// clicks a control the person did not approve.
async function aim(page: LocalPage, msg: AimCall): Promise<unknown> {
  const el = page.refs.get(msg.ref);
  if (!el) throw new Error(`no element ${msg.ref} on the page now; call read_page again`);
  if (msg.mode === 'text') return fieldText(el);
  await page.point(msg.ref, 900);
  if (el.ownerDocument !== document) {
    // Inside an embedded page of the same site: the scripted way works there.
    if (msg.mode === 'focus') (el as HTMLElement).focus({ preventScroll: true });
    return { x: 0, y: 0, hits: false, kind: 'other' };
  }
  const r = el.getBoundingClientRect();
  const left = Math.max(0, r.left), top = Math.max(0, r.top);
  const right = Math.min(innerWidth, r.right), bottom = Math.min(innerHeight, r.bottom);
  if (right - left < 1 || bottom - top < 1) return { x: 0, y: 0, hits: false, kind: kindOf(el) };
  const x = (left + right) / 2, y = (top + bottom) / 2;
  const hits = lands(document.elementFromPoint(x, y), el);
  if (msg.mode !== 'point' && el instanceof HTMLElement) {
    el.focus({ preventScroll: true });
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (msg.mode === 'select') el.select();
      else if (msg.mode === 'end') el.setSelectionRange(el.value.length, el.value.length);
    } else if (el.isContentEditable && msg.mode !== 'focus') {
      const range = document.createRange();
      range.selectNodeContents(el);
      if (msg.mode === 'end') range.collapse(false);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  }
  return { x, y, hits, kind: kindOf(el) };
}

/** Whether a click on hit reaches el (hit is el, inside it, or in its shadow tree, or its label).
 *  A button inside a clickable block is not the block: the person approved the block. */
function lands(hit: Element | null, el: Element): boolean {
  const block = isBlock(el);
  for (let n: Element | null = hit; n; ) {
    if (n === el) return true;
    if (block && n.matches(INTERACTIVE)) return false;
    if (n instanceof HTMLLabelElement && n.control === el) return true;
    n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null);
  }
  return false;
}

function kindOf(el: Element): 'input' | 'multiline' | 'other' {
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return 'multiline';
  if (el instanceof HTMLInputElement) return 'input';
  return 'other';
}

function fieldText(el: Element): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  return (el as HTMLElement).innerText ?? el.textContent ?? '';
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
