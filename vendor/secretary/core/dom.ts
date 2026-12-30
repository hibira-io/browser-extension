// Reading and operating the page the way a person would: a text snapshot
// of what is on screen with a ref (e1, e2...) for every control, and
// clicks, typing and choosing options on those refs with the events a real
// person's input fires, so React, Vue, Livewire and Alpine pages react as
// usual. Passwords and card numbers are never read out.

import type { Target } from './policy';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';
// By name, not instanceof: an embedded page (iframe) has its own classes, so
// instanceof is false for its elements, password fields included.
const tagged = (el: Element | null, ns: string, tag: string) => !!el && el.namespaceURI === ns && el.localName === tag;
export const isHtml = (el: Element | null): el is HTMLElement => el?.namespaceURI === HTML_NS;
export const isInput = (el: Element | null): el is HTMLInputElement => tagged(el, HTML_NS, 'input');
export const isArea = (el: Element | null): el is HTMLTextAreaElement => tagged(el, HTML_NS, 'textarea');
export const isSelect = (el: Element | null): el is HTMLSelectElement => tagged(el, HTML_NS, 'select');
export const isAnchor = (el: Element | null): el is HTMLAnchorElement => tagged(el, HTML_NS, 'a');
const isButton = (el: Element | null): el is HTMLButtonElement => tagged(el, HTML_NS, 'button');
const isImg = (el: Element | null): el is HTMLImageElement => tagged(el, HTML_NS, 'img');
const isCanvas = (el: Element | null): el is HTMLCanvasElement => tagged(el, HTML_NS, 'canvas');
const isSvg = (el: Element | null): el is SVGSVGElement => tagged(el, SVG_NS, 'svg');

/** The iframe el's page is embedded with, when el is in an embedded page of the same site (not when this script's own page is embedded). */
export function frameOf(el: Element): Element | null {
  const doc = el.ownerDocument;
  return doc === document ? null : (doc.defaultView?.frameElement ?? null);
}

/** closest, looking on past the edge of an embedded page. */
function closestUp(el: Element, sel: string): Element | null {
  for (let e: Element | null = el; e; e = frameOf(e)) {
    const hit = e.closest(sel);
    if (hit) return hit;
  }
  return null;
}

/** The page an iframe shows, when it is of the same site (the browser keeps the others closed) and no robot check. */
export function frameBody(el: Element): HTMLElement | null {
  if (el.localName !== 'iframe' || inCaptcha(el)) return null;
  try {
    return (el as HTMLIFrameElement).contentDocument?.body ?? null;
  } catch {
    return null;
  }
}

/** The page's body and those of the visible embedded pages of the same site. */
export function bodies(root: HTMLElement | null = document.body): HTMLElement[] {
  if (!root) return [];
  const out = [root];
  for (const f of Array.from(root.querySelectorAll('iframe'))) {
    const b = visible(f) ? frameBody(f) : null;
    if (b) out.push(...bodies(b));
  }
  return out;
}

/** Where el is in this window, embedded pages' offsets added. */
export function rectOf(el: Element): DOMRect {
  const r = el.getBoundingClientRect();
  let x = r.left;
  let y = r.top;
  for (let f = frameOf(el); f; f = frameOf(f)) {
    const o = f.getBoundingClientRect();
    x += o.left + f.clientLeft;
    y += o.top + f.clientTop;
  }
  return new DOMRect(x, y, r.width, r.height);
}

/** Elements the panel itself draws, skipped when reading the page. */
export const UI_ATTR = 'data-hibira-secretary';

/** A control by what it is. */
const PROPER =
  'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=searchbox],[role=textbox],[role=treeitem],[contenteditable=""],[contenteditable=true]';
/** PROPER, or an element with a click handler attribute. */
export const INTERACTIVE = PROPER + ',[onclick],[wire\\:click],[x-on\\:click],[\\@click]';

const CAPTCHA_SRC = /captcha|turnstile|challenges\.cloudflare/i;
const CAPTCHA = /captcha|turnstile|cf-chl|g-recaptcha|h-captcha|arkose|funcaptcha/i;

/** The refs given out, and back. An element keeps its ref while it is on the page, so the parts of a long page share one set. */
export class Refs {
  private byRef = new Map<string, Element>();
  private byEl = new WeakMap<Element, string>();
  private n = 0;
  /** In front of every ref: tells the refs of several embedded pages apart. */
  prefix = '';
  /** Forgets elements that are gone from the page. */
  prune() {
    for (const [r, el] of this.byRef) if (!el.isConnected) this.byRef.delete(r);
  }
  add(el: Element): string {
    const had = this.byEl.get(el);
    if (had) {
      this.byRef.set(had, el);
      return had;
    }
    const r = this.prefix + 'e' + ++this.n;
    this.byRef.set(r, el);
    this.byEl.set(el, r);
    return r;
  }
  get(ref: unknown): Element | null {
    if (typeof ref !== 'string') return null;
    const el = this.byRef.get(ref.trim().replace(/^\[|\]$/g, ''));
    return el && el.isConnected && el.ownerDocument.defaultView ? el : null;
  }
}

export function visible(el: Element): boolean {
  if (!isHtml(el) && el.namespaceURI !== SVG_NS) return true;
  if (el.closest(`[${UI_ATTR}],[data-secretary=private]`)) return false;
  if ((el as HTMLElement).hidden || el.getAttribute('aria-hidden') === 'true') return false;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 || r.height > 0 || cs.display === 'contents';
}

export const squash = (s: string | null | undefined, n = 160) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

/** A control's accessible name, as near as we can tell. */
export function nameOf(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return squash(aria);
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = by
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ');
    if (t.trim()) return squash(t);
  }
  if (isInput(el) || isArea(el) || isSelect(el)) {
    if (el.id) {
      const l = el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      const lt = l && labelText(l);
      if (lt) return squash(lt);
    }
    const wrap = el.closest('label');
    const own = wrap && labelText(wrap);
    if (own) return squash(own);
    if ('placeholder' in el && el.placeholder) return squash(el.placeholder);
    if (isInput(el) && (el.type === 'submit' || el.type === 'button') && el.value) return squash(el.value);
    if (el.name) return squash(el.name.replace(/[_\-[\].]+/g, ' '));
  }
  const text = (el as HTMLElement).innerText ?? el.textContent;
  if (text?.trim()) return squash(text, 80);
  const img = el.querySelector('img[alt],svg[aria-label],[title]');
  const alt = img?.getAttribute('alt') || img?.getAttribute('aria-label') || img?.getAttribute('title');
  return squash(alt || el.getAttribute('title') || el.getAttribute('data-tooltip') || el.getAttribute('x-tooltip') || '');
}

/** A wrapping label's own words, without the text of the controls inside it (a select's options). */
function labelText(label: Element): string {
  const copy = label.cloneNode(true) as Element;
  copy.querySelectorAll('select,textarea,input,button,datalist,script,style,template').forEach((n) => n.remove());
  return copy.textContent?.trim() ?? '';
}

export function roleOf(el: Element): string {
  const r = el.getAttribute('role');
  if (r) return r;
  const tag = el.tagName.toLowerCase();
  if (tag === 'a') return 'link';
  if (tag === 'select') return 'select';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'summary') return 'disclosure';
  if (tag === 'input') {
    const t = (el as HTMLInputElement).type;
    if (t === 'checkbox' || t === 'radio') return t;
    if (t === 'submit' || t === 'button' || t === 'reset' || t === 'image') return 'button';
    if (t === 'search') return 'searchbox';
    if (t === 'file') return 'file';
    return 'textbox';
  }
  if ((el as HTMLElement).isContentEditable) return 'textbox';
  return tag === 'button' ? 'button' : 'button';
}

function secretField(el: Element): boolean {
  if (!isInput(el)) return false;
  return el.type === 'password' || /password|one-time-code|^cc-/.test(el.autocomplete || '');
}

/** Whether text is a card number (13 to 19 digits with the right check digit), whatever its field is called. */
export function isCardNumber(text: string): boolean {
  if (!/^[\d \-]{13,25}$/.test(text.trim())) return false;
  const d = text.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

export function valueOf(el: Element): string {
  if (secretField(el) || (isInput(el) && isCardNumber(el.value))) return (el as HTMLInputElement).value ? '(hidden)' : '';
  if (isSelect(el)) return squash(Array.from(el.selectedOptions).map((o) => o.text).join(', '));
  if (isInput(el)) {
    if (el.type === 'checkbox' || el.type === 'radio') return '';
    if (el.type === 'file') return el.files?.length ? squash(Array.from(el.files).map((f) => f.name).join(', '), 120) : '';
    return squash(el.value, 120);
  }
  if (isArea(el)) return squash(el.value, 200);
  if ((el as HTMLElement).isContentEditable) return squash((el as HTMLElement).innerText, 200);
  return '';
}

export function states(el: Element): string[] {
  const out: string[] = [];
  const h = el as HTMLInputElement;
  if (h.disabled || el.getAttribute('aria-disabled') === 'true') out.push('disabled');
  if ((isInput(el) && (h.type === 'checkbox' || h.type === 'radio') && h.checked) || el.getAttribute('aria-checked') === 'true') out.push('checked');
  if (el.getAttribute('aria-pressed') === 'true') out.push('pressed');
  if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current')) out.push('current');
  const exp = el.getAttribute('aria-expanded');
  if (exp) out.push(exp === 'true' ? 'expanded' : 'collapsed');
  if (h.required || el.getAttribute('aria-required') === 'true') out.push('required');
  if (el.getAttribute('aria-invalid') === 'true') out.push('invalid');
  return out;
}

/** The plain description the policy decides on. */
export function describe(el: Element): Target {
  const form = (el as HTMLInputElement).form ?? el.closest('form');
  let type: string | undefined = (el as HTMLInputElement).type || undefined;
  if (isButton(el)) type = el.getAttribute('type') || (form ? 'submit' : 'button');
  const ov = closestUp(el, '[data-secretary]')?.getAttribute('data-secretary');
  const handler = ['wire:click', 'x-on:click', '@click', 'onclick', 'data-method', 'aria-haspopup', 'aria-expanded', 'hx-post', 'hx-delete', 'hx-put', 'hx-patch']
    .filter((a) => el.hasAttribute(a))
    .map((a) => a + '=' + (el.getAttribute(a) ?? ''))
    .join(' ');
  const href = isAnchor(el) ? el.href : undefined;
  return {
    tag: el.tagName.toLowerCase(),
    type,
    role: el.getAttribute('role') ?? undefined,
    // A clickable block is judged on all it says, not on the start of it.
    name: isBlock(el) ? squash(el.innerText, 300) || nameOf(el) : nameOf(el),
    override: ov === 'private' ? 'never' : ov === 'safe' || ov === 'confirm' || ov === 'never' ? ov : undefined,
    autocomplete: (el as HTMLInputElement).autocomplete || el.getAttribute('autocomplete') || undefined,
    href,
    sameOrigin: href ? new URL(href, location.href).origin === location.origin : undefined,
    form: form ? { hasPassword: !!form.querySelector('input[type=password]'), action: form.getAttribute('action') ?? undefined, name: squash(form.getAttribute('aria-label') || form.id || '') } : undefined,
    handler: handler || undefined,
    captcha: inCaptcha(el),
  };
}

function inCaptcha(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement ?? frameOf(e)) {
    if (CAPTCHA.test(e.id) || CAPTCHA.test(typeof e.className === 'string' ? e.className : '') || CAPTCHA.test(e.getAttribute('name') ?? '')) return true;
    if (e.localName === 'iframe' && CAPTCHA_SRC.test((e as HTMLIFrameElement).src)) return true;
  }
  return false;
}

/** Whether the page (or a page of the same site embedded in it) has a robot check or a password field showing. */
export function pageSignals() {
  const any = (sel: string) => bodies().some((b) => Array.from(b.querySelectorAll(sel)).some(visible));
  return {
    password: any('input[type=password]'),
    captcha: any('iframe[src*="captcha"],iframe[src*="turnstile"],iframe[src*="challenges.cloudflare"],.g-recaptcha,.h-captcha,.cf-turnstile'),
  };
}

/** Boxes whose pointer cursor is about the items inside. */
const LISTS = new Set(['UL', 'OL', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'BODY', 'HTML']);

/**
 * A block that takes clicks without being marked up as a control: it has a
 * click handler attribute, React or Vue gave it one, or the page shows the
 * pointer cursor from it on. (Listeners themselves can't be seen from a page.)
 */
export function isBlock(el: Element): el is HTMLElement {
  if (!isHtml(el) || el.matches(PROPER) || LISTS.has(el.tagName) || el.localName === 'label' || el.localName === 'iframe') return false;
  if (el.matches(INTERACTIVE)) return true;
  if (el.closest(PROPER + ',label')) return false;
  for (const k of Object.keys(el)) {
    const v = (el as unknown as Record<string, unknown>)[k] as Record<string, unknown> | null | undefined;
    if ((k.startsWith('__reactProps$') || k === '_vei' || k.startsWith('Symbol(_vei')) && v && (v.onClick || v.onclick)) return true;
  }
  const cs = getComputedStyle(el);
  if (cs.cursor !== 'pointer' || cs.pointerEvents === 'none') return false;
  const up = el.parentElement;
  return !up || LISTS.has(up.tagName) || getComputedStyle(up).cursor !== 'pointer';
}

/** An image, canvas or drawing big enough to be worth looking at. */
export function isPicture(el: Element): boolean {
  if (!(isImg(el) || isCanvas(el) || (isSvg(el) && !el.closest('button,a,[role=button]')))) return false;
  const r = el.getBoundingClientRect();
  return r.width >= 48 && r.height >= 48;
}

/** The longest side an image is sent at. */
const LOOK_MAX = 1024;

/**
 * Captures an image, canvas or drawing on the page as a JPEG (data without
 * the data: prefix), at most LOOK_MAX pixels a side. Never one inside the
 * assistant or a data-secretary="private" area, and never an image from
 * another site that does not allow it (the browser keeps those unreadable).
 */
export async function captureImage(el: Element): Promise<{ media_type: string; data: string }> {
  if (!isPicture(el)) throw new Error('that is not an image, chart or drawing; use read_page for text');
  if (!visible(el)) throw new Error('that image is hidden or private');
  let src: CanvasImageSource;
  let w: number;
  let h: number;
  if (isCanvas(el)) {
    src = el;
    w = el.width;
    h = el.height;
  } else {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    if (isImg(el)) {
      img.src = el.currentSrc || el.src;
    } else {
      const svg = el.cloneNode(true) as SVGSVGElement;
      const r = el.getBoundingClientRect();
      svg.setAttribute('width', String(r.width));
      svg.setAttribute('height', String(r.height));
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    }
    await img.decode().catch(() => {
      throw new Error('this image cannot be read (another site keeps it private)');
    });
    src = img;
    w = img.naturalWidth || el.getBoundingClientRect().width;
    h = img.naturalHeight || el.getBoundingClientRect().height;
  }
  const k = Math.min(1, LOOK_MAX / Math.max(w, h, 1));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d');
  if (!g) throw new Error('this browser cannot read images');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  let url: string;
  try {
    url = c.toDataURL('image/jpeg', 0.8);
  } catch {
    throw new Error('this image cannot be read (another site keeps it private)');
  }
  return { media_type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until the page stops changing (or ms passes). */
export async function settle(ms = 2500): Promise<void> {
  const start = Date.now();
  let last = Date.now();
  const mo = new MutationObserver(() => (last = Date.now()));
  for (const b of bodies()) mo.observe(b.ownerDocument.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  try {
    await sleep(120);
    while (Date.now() - start < ms && Date.now() - last < 350) await sleep(80);
    while (Date.now() - start < ms && Date.now() - last < 350) await sleep(80);
  } finally {
    mo.disconnect();
  }
}

/** The control at a point of the window, or else the element itself; null for what Hibi may not see. */
export function elementAt(x: number, y: number): Element | null {
  let doc = document;
  for (;;) {
    let hit = doc.elementFromPoint(x, y);
    for (let inner = hit?.shadowRoot?.elementFromPoint(x, y); hit && inner && inner !== hit; inner = hit.shadowRoot?.elementFromPoint(x, y)) hit = inner;
    if (!hit || !visible(hit) || inCaptcha(hit)) return null;
    const body = hit.localName === 'iframe' ? frameBody(hit) : null;
    if (!body) {
      for (let e: Element | null = hit; e && e !== doc.body; e = e.parentElement) if (e.matches(INTERACTIVE) || isBlock(e)) return e;
      return hit === doc.body || hit === doc.documentElement || hit.localName === 'iframe' ? null : hit;
    }
    const r = hit.getBoundingClientRect();
    x -= r.left + hit.clientLeft;
    y -= r.top + hit.clientTop;
    doc = body.ownerDocument;
  }
}

function centre(el: Element) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

export async function scrollTo(el: Element) {
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  await sleep(250);
}

/** Clicks like a person: pointer and mouse events, then click. */
export async function click(el: Element) {
  await scrollTo(el);
  const { x, y } = centre(el);
  const opts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, view: window };
  el.dispatchEvent(new PointerEvent('pointerover', opts));
  el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerId: 1, isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mousedown', opts));
  if (isHtml(el)) el.focus({ preventScroll: true });
  el.dispatchEvent(new PointerEvent('pointerup', { ...opts, pointerId: 1, isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mouseup', opts));
  if (isHtml(el)) el.click();
  else el.dispatchEvent(new MouseEvent('click', opts));
}

/** Sets a field's value the way frameworks notice (React tracks the native setter). */
function setNative(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = isArea(el) ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (set) set.call(el, value);
  else el.value = value;
}

export async function type(el: Element, text: string, opts: { clear?: boolean; submit?: boolean } = {}) {
  await scrollTo(el);
  if (isHtml(el)) el.focus();
  if (isInput(el) || isArea(el)) {
    const next = opts.clear === false ? el.value + text : text;
    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: text }));
    setNative(el, next);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (isHtml(el) && el.isContentEditable) {
    await typeEditable(el, text, opts.clear !== false);
  } else {
    throw new Error('that element is not a text field');
  }
  if (opts.submit) {
    const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    const go = el.dispatchEvent(new KeyboardEvent('keydown', key));
    el.dispatchEvent(new KeyboardEvent('keypress', key));
    el.dispatchEvent(new KeyboardEvent('keyup', key));
    const form = (el as HTMLInputElement).form;
    if (go && form && isInput(el)) form.requestSubmit();
  }
}

/**
 * Types into a rich-text editor (contenteditable) the way a person's paste
 * arrives. Post composers are editors with their own model (Draft.js on X,
 * Lexical on Facebook and Threads, Quill on LinkedIn, ProseMirror/TipTap on
 * Bluesky): they read a paste event's text, keep its line breaks and turn on
 * their Post button. Changing the DOM behind their back, or sending an extra
 * input event after execCommand, makes them crash (Draft.js) or insert the
 * text twice (Lexical). A plain contenteditable that ignores the paste gets
 * execCommand, line by line.
 */
async function typeEditable(el: HTMLElement, text: string, clear: boolean) {
  const doc = el.ownerDocument;
  const sel = doc.getSelection();
  const range = doc.createRange();
  range.selectNodeContents(el);
  if (clear) {
    sel?.removeAllRanges();
    sel?.addRange(range);
  } else if (!sel?.rangeCount || !el.contains(sel.anchorNode)) {
    range.collapse(false);
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
  // Editors follow the selection on selectionchange, which fires later.
  await sleep(30);
  const data = new DataTransfer();
  data.setData('text/plain', text);
  const paste = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true });
  if (!el.dispatchEvent(paste)) {
    // The editor took the paste; let it render before the next read.
    await sleep(60);
    return;
  }
  let ok = true;
  text.split(/\r?\n/).forEach((line, i) => {
    if (i > 0) ok = doc.execCommand('insertLineBreak') && ok;
    if (line) ok = doc.execCommand('insertText', false, line) && ok;
  });
  if (!ok) {
    el.textContent = text;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }
}

export async function choose(el: Element, value: string) {
  await scrollTo(el);
  if (!(isSelect(el))) {
    throw new Error('that is not a list of options; click it, then click the option');
  }
  const want = value.toLowerCase().trim();
  const opt = Array.from(el.options).find((o) => o.value.toLowerCase() === want || o.text.toLowerCase().trim() === want) ?? Array.from(el.options).find((o) => o.text.toLowerCase().includes(want));
  if (!opt) throw new Error(`no option "${value}"; options are ${Array.from(el.options).map((o) => o.text).join(', ')}`);
  el.value = opt.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return opt.text;
}

const FIELDS = 'input,select,textarea,[contenteditable=""],[contenteditable=true]';

/** The box around a button that sends text typed beside it without a form
 *  (X's home composer): the nearest of a few ancestors holding a text field. */
function composerOf(el: Element): Element | null {
  let box = el.parentElement;
  for (let i = 0; box && box !== el.ownerDocument.body && i < 6; i++, box = box.parentElement) {
    if (box.querySelector('textarea,[contenteditable=""],[contenteditable=true]')) return box;
  }
  return null;
}

/** The fields a form is about to send, for the approval card (no secrets). */
export function formSummary(el: Element): string[] {
  const form = (el as HTMLInputElement).form ?? el.closest('form') ?? el.closest('[role=dialog]') ?? composerOf(el);
  if (!form) return [];
  const out: string[] = [];
  for (const f of Array.from(form.querySelectorAll(FIELDS))) {
    if (out.length >= 8) break;
    const i = f as HTMLInputElement;
    // A composer's file field is hidden behind its photo button; its files still go out.
    if (i.type === 'hidden' || i.type === 'submit' || i.type === 'button' || (!visible(f) && i.type !== 'file')) continue;
    // A rich-text editor counts once, at its root.
    if (f.parentElement?.isContentEditable) continue;
    let v = valueOf(f);
    if (i.type === 'checkbox' || i.type === 'radio') {
      if (!i.checked) continue;
      v = '✓';
    }
    if (!v) continue;
    out.push(`${(nameOf(f) || i.name || (i.type === 'file' ? '📎' : '')).replace(/\s*\*$/, '')}: ${v}`);
  }
  return out;
}

/** Moves the pointer over an element, for menus and tooltips that open on hover. */
export async function hover(el: Element) {
  await scrollTo(el);
  const { x, y } = centre(el);
  const opts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window };
  el.dispatchEvent(new PointerEvent('pointerover', opts));
  el.dispatchEvent(new PointerEvent('pointerenter', { ...opts, bubbles: false }));
  el.dispatchEvent(new MouseEvent('mouseover', opts));
  el.dispatchEvent(new MouseEvent('mouseenter', { ...opts, bubbles: false }));
  el.dispatchEvent(new PointerEvent('pointermove', opts));
  el.dispatchEvent(new MouseEvent('mousemove', opts));
}

/** Double-clicks like a person: two clicks, then dblclick. */
export async function doubleClick(el: Element) {
  await click(el);
  await click(el);
  const { x, y } = centre(el);
  el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, detail: 2, view: window }));
}

/** The keys press_key may press. */
export const KEYS: Record<string, { code: string; keyCode: number }> = {
  Enter: { code: 'Enter', keyCode: 13 },
  Escape: { code: 'Escape', keyCode: 27 },
  Tab: { code: 'Tab', keyCode: 9 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  ' ': { code: 'Space', keyCode: 32 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
};

/** The key's name as KEYS spells it ("esc", "down", "space" are understood), or "". */
export function keyName(raw: string): string {
  const k = raw.trim();
  const alias: Record<string, string> = { esc: 'Escape', return: 'Enter', space: ' ', spacebar: ' ', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', del: 'Delete' };
  const hit = alias[k.toLowerCase()] ?? Object.keys(KEYS).find((n) => n.toLowerCase() === k.toLowerCase());
  return hit ?? '';
}

/** What has focus, inside an embedded page of the same site too. */
function activeElement(): Element {
  let a: Element = document.activeElement ?? document.body;
  for (let b = frameBody(a); b; b = frameBody(a)) a = b.ownerDocument.activeElement ?? b;
  return a;
}

/** Presses one key on el (or what has focus). */
export async function pressKey(el: Element | null, key: string) {
  const name = keyName(key);
  if (!name) throw new Error(`press_key presses only ${Object.keys(KEYS).map((k) => (k === ' ' ? 'Space' : k)).join(', ')}`);
  const target = el ?? activeElement();
  if (el) {
    await scrollTo(el);
    if (isHtml(el)) el.focus({ preventScroll: true });
  }
  const { code, keyCode } = KEYS[name];
  const init = { key: name, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true };
  const go = target.dispatchEvent(new KeyboardEvent('keydown', init));
  if (name === 'Enter' || name === ' ') target.dispatchEvent(new KeyboardEvent('keypress', init));
  target.dispatchEvent(new KeyboardEvent('keyup', init));
  if (go && name === 'Enter' && isInput(target) && target.form) target.form.requestSubmit();
}

/** The page's visible text (textContent where innerText is missing). */
function pageText(): string {
  return bodies()
    .map((b) => b.innerText ?? b.textContent ?? '')
    .join('\n');
}

/** Waits until text shows on the page (or ms pass); reports which. */
export async function waitForText(text: string, ms: number): Promise<boolean> {
  const want = text.trim().toLowerCase();
  const end = Date.now() + Math.min(Math.max(ms, 0), 15_000);
  for (;;) {
    if (!want) {
      await sleep(Math.min(ms, 15_000));
      return true;
    }
    if (pageText().toLowerCase().includes(want)) return true;
    if (Date.now() >= end) return false;
    await sleep(200);
  }
}

/** The tables and lists in root as data: rows of cells, items of lists (no secrets, capped). */
export function extract(root?: Element, maxRows = 50) {
  const roots: Element[] = root ? [root] : bodies();
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const tables = roots
    .flatMap((r) => [...(r.localName === 'table' ? [r as HTMLTableElement] : []), ...Array.from(r.querySelectorAll('table'))])
    .filter(visible)
    .slice(0, 5)
    .map((tbl) => {
      const rows = Array.from(tbl.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th,td')).map((c) =>
          c.querySelector('input[type=password]') || c.closest('[data-secretary=private]') ? '••••' : clean((c as HTMLElement).innerText ?? c.textContent),
        ),
      );
      const caption = clean(tbl.querySelector('caption')?.textContent) || nameOf(tbl);
      return { caption, rows: rows.filter((r) => r.length).slice(0, maxRows), more: Math.max(0, rows.length - maxRows) };
    });
  const lists = roots
    .flatMap((r) => Array.from(r.querySelectorAll('ul,ol,[role=list]')))
    .filter((l) => visible(l) && !l.closest('nav') && l.children.length > 1)
    .slice(0, 5)
    .map((l) => Array.from(l.children).slice(0, maxRows).map((li) => clean((li as HTMLElement).innerText ?? li.textContent)));
  return { tables, lists };
}

/** What verify checks; every given part must hold. */
export interface Expectation {
  text?: string;
  absent_text?: string;
  ref_value?: string;
  url_contains?: string;
}

/** Checks the page against an expectation and says what it saw, as evidence. */
export function verifyPage(e: Expectation, el: Element | null): { ok: boolean; evidence: string[] } {
  const body = pageText().toLowerCase();
  const evidence: string[] = [];
  let ok = true;
  if (e.text) {
    const hit = body.includes(e.text.toLowerCase());
    ok &&= hit;
    evidence.push(`text "${e.text}" ${hit ? 'is on the page' : 'is not on the page'}`);
  }
  if (e.absent_text) {
    const hit = body.includes(e.absent_text.toLowerCase());
    ok &&= !hit;
    evidence.push(`text "${e.absent_text}" ${hit ? 'is still on the page' : 'is gone'}`);
  }
  if (e.url_contains) {
    const hit = location.href.includes(e.url_contains);
    ok &&= hit;
    evidence.push(`address ${hit ? 'contains' : 'does not contain'} "${e.url_contains}" (${location.pathname})`);
  }
  if (e.ref_value !== undefined) {
    if (!el) {
      ok = false;
      evidence.push('the element is not on the page now');
    } else {
      const v = valueOf(el);
      const hit = v.trim().toLowerCase() === e.ref_value.trim().toLowerCase();
      ok &&= hit;
      evidence.push(`the element's value is "${v}"`);
    }
  }
  if (!evidence.length) return { ok: false, evidence: ['nothing to check: give text, absent_text, url_contains or ref with ref_value'] };
  return { ok, evidence };
}

/**
 * Types dictated or translated text into the field that has focus, only
 * when the person pressed a button for it. It never presses Enter or
 * submits, and refuses sign-in pages and password, card and one-time-code
 * fields. It uses nothing from outside its body, so the extension can
 * inject it into a tab on its own (chrome.scripting).
 */
export function insertFocused(text: string): 'ok' | 'none' | 'private' | 'signin' {
  // Sign-in pages are the person's (policy.authPage, kept short here).
  if (document.querySelector('input[type="password"]') || /\/(login|log-in|signin|sign-in|sign_in|signup|sign-up|register|password|forgot|2fa|otp|auth)(\/|$)/i.test(location.pathname)) return 'signin';
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  if (!el || el === document.body || el.tagName === 'IFRAME') return 'none';
  const auto = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  if (/(^|\s)(cc-|one-time-code|current-password|new-password)/.test(auto)) return 'private';
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el instanceof HTMLInputElement) {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'password') return 'private';
      if (!['text', 'search', 'email', 'url', 'tel'].includes(type)) return 'none';
    }
    if (el.readOnly || el.disabled) return 'none';
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    el.setRangeText(text, start, end, 'end');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  }
  if (el.isContentEditable) {
    // execCommand keeps the page's own undo and editors' listeners working.
    if (document.execCommand('insertText', false, text)) return 'ok';
    el.append(document.createTextNode(text));
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return 'ok';
  }
  return 'none';
}
