// Where the built-in tools act. In a customer's page that is the page
// itself (LocalPage); a browser extension implements PageAdapter over its
// content script, so the agent loop and the panel stay the same.

import { makeMarks, type Marks } from '../../shared/marks';
import { captureImage, elementAt, nameOf, roleOf, choose, click, describe, doubleClick, extract, formSummary, hover, pressKey, rectOf, Refs, scrollTo, settle, type, pageSignals, verifyPage, waitForText, type Expectation } from './dom';
import type { Target } from './policy';
import type { PageState } from './progress';
import { collect, partOf, search, type Line, type ReadOptions } from './read';

export interface PageSignals {
  path: string;
  title: string;
  url: string;
  password: boolean;
  captcha: boolean;
}

export interface PageAdapter {
  /** The page's text and controls; a long page comes in parts. */
  read(opts?: ReadOptions): Promise<string>;
  /** The page's address and lines, to tell what an action changed (optional: without it the model reads the page itself). */
  state?(): Promise<PageState>;
  /** Text and controls anywhere on the page that match. */
  find(query: string): Promise<string>;
  describe(ref: string): Promise<Target | null>;
  /** Fields the form around ref will send. */
  formFields(ref: string): Promise<string[]>;
  click(ref: string): Promise<void>;
  type(ref: string, text: string, opts: { clear?: boolean; submit?: boolean }): Promise<void>;
  choose(ref: string, value: string): Promise<string>;
  scroll(target: string): Promise<void>;
  /** An image, canvas or drawing on the page, for the model to look at (optional: a page without it has no look tool). */
  image?(ref: string): Promise<{ media_type: string; data: string }>;
  /**
   * A picture of the part of the page on screen, w by h pixels. Only a
   * browser extension can take one. The adapter must hide every password,
   * card, code and ID number field, private areas and robot checks before
   * it takes the picture, and take none when it can't be sure they are.
   */
  screen?(): Promise<{ media_type: string; data: string; w: number; h: number }>;
  /** What is at a point of the latest picture, as a line with its ref; null when nothing Hibi may use. */
  refAt?(x: number, y: number): Promise<string | null>;
  /** Opens a URL on the same site (a full page load). */
  navigate(url: string): Promise<void>;
  back(): Promise<void>;
  /** The newer tools (optional: an adapter without one has no such tool). */
  forward?(): Promise<void>;
  reload?(): Promise<void>;
  hover?(ref: string): Promise<void>;
  doubleClick?(ref: string): Promise<void>;
  /** Presses one key on ref, or on what has focus when ref is "". */
  pressKey?(ref: string, key: string): Promise<void>;
  /** Waits until text is on the page, up to ms; false when it never came. */
  waitFor?(text: string, ms: number): Promise<boolean>;
  /** Tables and lists under ref (the whole page when ""), as data. */
  extract?(ref: string): Promise<unknown>;
  /** Checks the page and says what it saw. */
  verify?(e: Expectation & { ref?: string }): Promise<{ ok: boolean; evidence: string[] }>;
  /** Frames ref on the page for ms, with a label. */
  point(ref: string, ms?: number): Promise<boolean>;
  /** Takes away the frames point drew. */
  unpoint(): void;
  settle(): Promise<void>;
  /** The page's address and what it shows; with ref, the address of the embedded page ref is in. */
  signals(ref?: string): Promise<PageSignals>;
}

/** The page the script runs in. */
export class LocalPage implements PageAdapter {
  readonly refs = new Refs();
  /** Refs given out by at for things without a name: clicking one asks the person. */
  private unnamed = new WeakSet<Element>();
  private marks: Marks | null = null;

  constructor(private label: string, private color: string, private nonce?: string) {}

  setLook(label: string, color: string) {
    this.label = label;
    this.color = color;
    this.marks?.remove();
    this.marks = null;
  }

  private mark(): Marks {
    // The marks live on <html>, outside <body>, so read_page never sees them.
    if (!this.marks) this.marks = makeMarks('hibira-secretary-marks', this.label, this.nonce, this.color);
    return this.marks;
  }

  private el(ref: string): Element {
    const el = this.refs.get(ref);
    if (!el) throw new Error(`no element ${ref} on the page now; call read_page again`);
    return el;
  }

  async image(ref: string) {
    return captureImage(this.el(ref));
  }
  /** All the page's lines. others says what becomes of embedded pages of other sites, which only an extension can read. */
  lines(ref?: string, others?: string): Line[] {
    this.refs.prune();
    return collect(this.refs, ref ? this.el(ref) : undefined, others);
  }
  async read(opts: ReadOptions = {}) {
    return partOf(this.lines(opts.ref), opts);
  }
  async state() {
    return { url: location.href, lines: this.lines().map((l) => l.text) };
  }
  async find(q: string) {
    return search(this.lines(), q);
  }
  async describe(ref: string) {
    const el = this.refs.get(ref);
    return el ? { ...describe(el), unknown: this.unnamed.has(el) || undefined } : null;
  }
  /** The control, or else the bare area, at a point of the window (an extension's refAt). */
  at(x: number, y: number): string | null {
    const el = elementAt(x, y);
    if (!el) return null;
    const ref = this.refs.add(el);
    const line = this.lines().find((l) => l.text.includes(`[${ref}]`));
    if (line) return line.text;
    const name = nameOf(el);
    if (!name) this.unnamed.add(el);
    return `[${ref}] ${roleOf(el)}${name ? ` "${name}"` : ' without a name (clicking it asks the person first)'}`;
  }
  async formFields(ref: string) {
    const el = this.refs.get(ref);
    return el ? formSummary(el) : [];
  }
  async click(ref: string) {
    const el = this.el(ref);
    await this.point(ref, 900);
    await click(el);
  }
  async type(ref: string, text: string, opts: { clear?: boolean; submit?: boolean }) {
    const el = this.el(ref);
    await this.point(ref, 900);
    await type(el, text, opts);
  }
  async choose(ref: string, value: string) {
    const el = this.el(ref);
    await this.point(ref, 900);
    return choose(el, value);
  }
  async scroll(target: string) {
    const el = this.refs.get(target);
    if (el) return scrollTo(el);
    const dy = target === 'up' ? -0.8 : target === 'top' ? -1e9 : target === 'bottom' ? 1e9 : 0.8;
    window.scrollBy({ top: Math.abs(dy) > 10 ? dy : dy * innerHeight, behavior: 'smooth' });
    await new Promise((r) => setTimeout(r, 400));
  }
  async navigate(url: string) {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin) throw new Error('only pages on this site can be opened');
    location.assign(u.href);
    await new Promise((r) => setTimeout(r, 5000));
  }
  async back() {
    history.back();
    await settle();
  }
  async forward() {
    history.forward();
    await settle();
  }
  async reload() {
    location.reload();
    await new Promise((r) => setTimeout(r, 5000));
  }
  async hover(ref: string) {
    await hover(this.el(ref));
    await settle(800);
  }
  async doubleClick(ref: string) {
    const el = this.el(ref);
    await this.point(ref, 900);
    await doubleClick(el);
  }
  async pressKey(ref: string, key: string) {
    await pressKey(ref ? this.el(ref) : null, key);
  }
  async waitFor(text: string, ms: number) {
    return waitForText(text, ms);
  }
  async extract(ref: string) {
    return extract(ref ? this.el(ref) : undefined);
  }
  async verify(e: Expectation & { ref?: string }) {
    return verifyPage(e, e.ref ? (this.refs.get(e.ref) ?? null) : null);
  }
  async point(ref: string, ms = 2600) {
    const el = this.refs.get(ref);
    if (!el) return false;
    await scrollTo(el);
    const m = this.mark();
    m.clearFrames();
    m.frame(rectOf(el), ms);
    return true;
  }
  unpoint() {
    this.mark().clearFrames();
  }
  async settle() {
    await settle();
  }
  async signals(ref?: string) {
    const s = pageSignals();
    const doc = (ref && this.refs.get(ref)?.ownerDocument) || document;
    const at = /^https?:/.test(doc.URL) ? new URL(doc.URL) : location;
    return { path: at.pathname, title: doc.title, url: at.href, ...s };
  }
  dispose() {
    this.marks?.remove();
    this.marks = null;
  }
}
