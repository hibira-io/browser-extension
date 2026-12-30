// The Secretary core's PageAdapter over the content script, for the tab the
// task is on. A task can move between tabs and websites, like a person
// would; every call checks the page is a website Hibi may work on (Chrome
// lets it in, and the person has not turned Hibi off there), injects the
// content script when the page is new, and checks responses before
// reporting success.

import type { PageAdapter, PageSignals } from '../../vendor/secretary/core/page';
import type { Expectation } from '../../vendor/secretary/core/dom';
import type { Target } from '../../vendor/secretary/core/policy';
import { partOf, search, type Line, type ReadOptions } from '../../vendor/secretary/core/read';
import type { AimCall, AtCall, AttachCall, ImageCall, ImageReply, LinesCall, LinesReply, PageCall, PageMethod, PageReply } from './protocol';
import { RealInput, type Aim } from './realInput';
import type { Cover } from '../content/cover';
import { isOn, originPattern } from './sites';

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Why Hibi can't work on url, or '' when it can. */
export async function whyNot(url: string): Promise<string> {
  if (!originPattern(url)) return 'that page is not a website Hibi can work on (browser pages and the Web Store are off limits)';
  if (!(await isOn(url))) return `Hibi is turned off for ${hostOf(url)}, or Chrome has not let it in there; tell the person`;
  return '';
}

export class SiteChangedError extends Error {}

/** Robot checks are never read or worked, wherever they are embedded. */
const ROBOT_CHECK = /captcha|turnstile|challenges\.cloudflare|arkoselabs/i;
/** At most this many embedded pages of other sites are read. */
const MAX_FRAMES = 10;

/** The frame a ref is in: f12e3 is e3 in frame 12, e3 is in the page itself. */
export function frameIn(ref: unknown): number {
  const m = typeof ref === 'string' ? /^\[?f(\d+)e\d+\]?$/.exec(ref.trim()) : null;
  return m ? Number(m[1]) : 0;
}

/** Runs in a frame: where it is, and whether the page around it can be read
 *  from the same script (then the core reads it as part of that page). */
function probe() {
  let inner = false;
  try {
    inner = window !== window.top && !!window.frameElement;
  } catch {
    // Another site's page is around it.
  }
  return { url: location.href, inner, w: innerWidth, h: innerHeight };
}

let realInput: RealInput | null = null;
/** The panel's one real-input helper (it tracks which tabs it is attached to). */
function real(): RealInput {
  realInput ??= new RealInput();
  return realInput;
}

export class ExtensionPage implements PageAdapter {
  /** The tab's URL and title as of the last check; the runner reads them synchronously. */
  private uncertain = false;

  beginRequest(): void { this.uncertain = false; }

  current = { url: '', title: '' };

  /** The site the task's tab is on now, as a match pattern. */
  origin: string;

  constructor(public tabId: number, origin = '') {
    this.origin = origin;
  }

  /** Moves the task to another tab (switch_tab, open_tab). */
  async retarget(tabId: number): Promise<void> {
    const tab = await chrome.tabs.get(tabId);
    const why = await whyNot(tab.url ?? '');
    if (why) throw new SiteChangedError(why);
    this.tabId = tabId;
    this.uncertain = false;
    this.shrunk = 0;
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const tab = await chrome.tabs.get(this.tabId);
    this.current = { url: tab.url ?? '', title: tab.title ?? '' };
    this.origin = originPattern(this.current.url) ?? '';
  }

  /** Waits for the page, checks Hibi may work there, and makes sure the
   *  content script is in it. */
  private async ready(): Promise<void> {
    await waitLoaded(this.tabId);
    await this.refresh();
    const why = await whyNot(this.current.url);
    if (why) throw new SiteChangedError(why);
    await chrome.scripting.executeScript({ target: { tabId: this.tabId }, files: ['content.js'] });
  }

  /** ready, for an embedded page of another site: the same rules hold for the site it is from. */
  private async readyFrame(id: number): Promise<void> {
    await this.ready();
    if (!id) return;
    const target = { tabId: this.tabId, frameIds: [id] };
    const [got] = await chrome.scripting.executeScript({ target, func: probe }).catch(() => []);
    if (!got?.result) throw new Error('that embedded page is gone; call read_page again');
    const url = got.result.url;
    const why = ROBOT_CHECK.test(url) ? 'that is a robot check; the person must complete it' : await whyNot(url);
    if (why) throw new SiteChangedError(why);
    await chrome.scripting.executeScript({ target, files: ['content.js'] });
  }

  /** The embedded pages of other sites Hibi may read (the core reads the site's own). */
  private async frames(hidden: string[] = []): Promise<{ id: number; host: string }[]> {
    const got = await chrome.scripting.executeScript({ target: { tabId: this.tabId, allFrames: true }, func: probe }).catch(() => []);
    const out: { id: number; host: string }[] = [];
    for (const { frameId, result } of got) {
      if (out.length >= MAX_FRAMES) break;
      if (!frameId || !result || result.inner || result.w < 20 || result.h < 20 || ROBOT_CHECK.test(result.url)) continue;
      const host = hostOf(result.url);
      if (hidden.includes(host) || (await whyNot(result.url))) continue;
      out.push({ id: frameId, host });
    }
    return out;
  }

  private async linesOf(id: number, ref?: string): Promise<LinesReply> {
    await this.readyFrame(id);
    const msg: LinesCall = { hibi: 'lines', ref, prefix: id ? `f${id}` : '' };
    const reply = (await chrome.tabs.sendMessage(this.tabId, msg, { frameId: id })) as PageReply | undefined;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
    return reply.value as LinesReply;
  }

  /** The page's lines, then those of the embedded pages of other sites. */
  private async lines(): Promise<Line[]> {
    const main = await this.linesOf(0);
    const out = [...main.lines];
    this.hidden = main.hidden;
    for (const f of await this.frames(main.hidden)) {
      const got = await this.linesOf(f.id).catch(() => null);
      // Its first line is its title and path.
      if (!got || got.lines.length < 2) continue;
      const under = `Embedded page from ${f.host}`;
      out.push({ text: `# ${under}`, under, control: false });
      out.push(...got.lines.slice(1).map((l) => ({ ...l, under: l.under ? `${under} / ${l.under}` : under })));
    }
    return out;
  }
  private hidden: string[] = [];
  /** The frame of the latest write, for settle. */
  private wrote = 0;

  /** The look tool's picture: read by the page, or cropped from a capture
   *  of the tab when another site's image can't be read there. */
  async image(ref: string): Promise<{ media_type: string; data: string }> {
    const frameId = frameIn(ref);
    await this.readyFrame(frameId);
    const msg: ImageCall = { hibi: 'image', ref };
    const reply = (await chrome.tabs.sendMessage(this.tabId, msg, { frameId })) as PageReply | undefined;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
    const got = reply.value as ImageReply;
    if (got.kind === 'data') return { media_type: got.media_type, data: got.data };
    if (frameId) throw new Error('that image is inside an embedded page and cannot be read; describe it from its alt text');
    const tab = await chrome.tabs.get(this.tabId);
    // Chrome lets an extension capture a tab only after the person clicked
    // its button there (activeTab), which is how the panel usually opens.
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }).catch(() => {
      throw new Error("this image is from another site and can only be seen after the person clicks the Hibi button on this tab; tell them, or describe it from its alt text");
    });
    return crop(shot, got);
  }

  /** How much smaller than the window the latest screenshot is. */
  private shrunk = 0;

  /**
   * A picture of what the tab shows. Every frame first hides its secret
   * fields and private areas (content/cover.ts); frames Hibi may not see
   * (robot checks, sites it is turned off for) hide all of themselves. The
   * picture is thrown away when a frame can't say, right after it was
   * taken, that everything was still hidden.
   */
  async screen(): Promise<{ media_type: string; data: string; w: number; h: number }> {
    if (!real().available) throw new Error("a picture can't be taken now (the person stopped Chrome's debugging bar); use read_page");
    await this.ready();
    for (let n = 0; n < 2; n++) {
      const got = await this.picture();
      if (!got) continue;
      const pic = await shrink(got.data, got.w, got.h);
      this.shrunk = pic.w / got.w;
      return pic;
    }
    throw new Error("a picture can't be taken now: the page keeps changing, and what is private on it could show; use read_page");
  }

  private async picture(): Promise<{ data: string; w: number; h: number } | null> {
    const target = { tabId: this.tabId };
    const frames = (await chrome.scripting.executeScript({ target: { ...target, allFrames: true }, func: probe })).filter((f) => f.result);
    const top = frames.find((f) => f.frameId === 0)?.result;
    if (!top) return null;
    const ids = frames.map((f) => f.frameId);
    const banned = new Set<number>();
    for (const { frameId, result: r } of frames) {
      if (frameId && r && (ROBOT_CHECK.test(r.url) || (!r.inner && (await whyNot(r.url))))) banned.add(frameId);
    }
    // One frame going away fails only its own call.
    const each = <T>(func: (all: boolean) => T | Promise<T>, all: (id: number) => boolean = () => false) =>
      Promise.all(ids.map((id) => chrome.scripting.executeScript({ target: { ...target, frameIds: [id] }, func, args: [all(id)] }).then((r) => r[0]?.result as T | undefined, () => undefined)));
    try {
      await Promise.all(ids.map((id) => chrome.scripting.executeScript({ target: { ...target, frameIds: [id] }, files: ['cover.js'] }).catch(() => undefined)));
      const on = await each((all) => (globalThis as unknown as { __hibiCover: Cover }).__hibiCover.on(all), (id) => banned.has(id));
      if (on.some((r) => !r?.ok)) return null;
      // A frame no script gets into can't hide anything: hide where it is embedded.
      const inside = on.reduce((sum, r) => sum + (r?.frames ?? 0), 0);
      if (inside !== ids.length - 1 && (await each(() => (globalThis as unknown as { __hibiCover: Cover }).__hibiCover.frames())).some((ok) => !ok)) return null;
      const data = await real().picture(this.tabId);
      const still = await each(() => (globalThis as unknown as { __hibiCover: Cover }).__hibiCover.still());
      return still.every(Boolean) ? { data, w: top.w, h: top.h } : null;
    } finally {
      await each(() => (globalThis as unknown as { __hibiCover?: Cover }).__hibiCover?.off());
    }
  }

  async refAt(x: number, y: number): Promise<string | null> {
    if (!this.shrunk) throw new Error('take a screenshot first');
    await this.ready();
    const msg: AtCall = { hibi: 'at', x: x / this.shrunk, y: y / this.shrunk };
    const reply = (await chrome.tabs.sendMessage(this.tabId, msg, { frameId: 0 })) as PageReply | undefined;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
    return reply.value as string | null;
  }

  /** Puts a file from the person's chosen folder into a file field. */
  async attach(ref: string, file: AttachCall['file']): Promise<void> {
    const frameId = frameIn(ref);
    await this.readyFrame(frameId);
    const msg: AttachCall = { hibi: 'attach', ref, file };
    const reply = (await chrome.tabs.sendMessage(this.tabId, msg, { frameId })) as PageReply | undefined;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
  }

  private call<T>(method: PageMethod, ...args: unknown[]): Promise<T> {
    return this.callIn<T>(frameIn(args[0]), method, ...args);
  }

  private async callIn<T>(frameId: number, method: PageMethod, ...args: unknown[]): Promise<T> {
    const writes = ["click", "navigate", "back", "type", "choose", "doubleClick", "pressKey"].includes(method);
    if (writes && this.uncertain) throw new Error("Blocked: an earlier action's outcome unknown, so no more actions until the person sends a new message. Don't try other actions; tell the person what you did and ask them to check the page.");
    await this.readyFrame(frameId);
    if (writes) this.wrote = frameId;
    // Messages are JSON: a trailing undefined would arrive as null and
    // replace the method's default.
    while (args.length && args[args.length - 1] === undefined) args.pop();
    const msg: PageCall = { hibi: 'page', method, args };
    const before = this.current.url;
    let reply: PageReply | undefined;
    try {
      reply = (await chrome.tabs.sendMessage(this.tabId, msg, { frameId })) as PageReply | undefined;
    } catch (e) {
      if (!writes) throw e;
      // A link or button that loads a new page takes the content script
      // with it before it can answer: the action worked.
      if (await this.loadedNewPage(before)) return undefined as T;
      if (frameId && (await this.frameMoved(frameId))) return undefined as T;
      this.uncertain = true;
      throw new Error("Action outcome unknown. Read the page to see what happened; no more actions are possible until the person sends a new message.");
    }
    if (!reply && writes) this.uncertain = true;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
    if (method === 'click' || method === 'navigate' || method === 'back' || method === 'doubleClick' || method === 'pressKey') {
      await settleLoad(this.tabId);
      await this.refresh();
    }
    return reply.value as T;
  }

  /** Whether an embedded page went to a new page, or closed, taking the content script with it. */
  private async frameMoved(id: number): Promise<boolean> {
    await sleep(400);
    const [got] = await chrome.scripting.executeScript({ target: { tabId: this.tabId, frameIds: [id] }, func: () => '__hibiPage' in window }).catch(() => []);
    return !got?.result;
  }

  /** Whether the tab started loading a page since the action (before is
   *  the URL it was on); if so, waits for it. The next call checks Hibi may
   *  work on the page it landed on. */
  private async loadedNewPage(before: string): Promise<boolean> {
    const tab = await chrome.tabs.get(this.tabId).catch(() => null);
    if (!tab || (tab.status !== 'loading' && (tab.url ?? '') === before)) return false;
    await settleLoad(this.tabId);
    await this.refresh();
    const why = await whyNot(this.current.url);
    if (why) throw new SiteChangedError(`that opened ${hostOf(this.current.url)}: ${why}`);
    return true;
  }

  async read(opts: ReadOptions = {}) {
    return partOf(opts.ref ? (await this.linesOf(frameIn(opts.ref), opts.ref)).lines : await this.lines(), opts);
  }
  /** The page's lines, for what an action changed. */
  async state() {
    const lines = await this.lines();
    return { url: this.current.url, lines: lines.map((l) => l.text) };
  }
  async find(query: string) {
    return search(await this.lines(), query);
  }
  describe(ref: string) { return this.call<Target | null>('describe', ref); }
  formFields(ref: string) { return this.call<string[]>('formFields', ref); }
  click(ref: string) {
    return this.withReal('click', [ref], async () => {
      const a = await this.aim(ref, 'point');
      if (!a.hits) return false;
      await real().click(this.tabId, a);
      return true;
    });
  }
  type(ref: string, text: string, opts: { clear?: boolean; submit?: boolean }) {
    return this.withReal('type', [ref, text, opts], async () => {
      const a = await this.aim(ref, opts.clear === false ? 'end' : 'select');
      if (a.kind === 'other') return false;
      const before = await this.aim<string>(ref, 'text');
      await real().type(this.tabId, a, text);
      const after = await this.aim<string>(ref, 'text');
      if (!shows(after, text, a.kind)) {
        // Nothing arrived (the page took no keyboard input): type the scripted way.
        if (after === before) return false;
        throw new Error(`typed, but the field now shows "${after.slice(0, 300)}"; read the page and fix it`);
      }
      if (opts.submit) await real().key(this.tabId, 'Enter');
      return true;
    });
  }
  choose(ref: string, value: string) { return this.call<string>('choose', ref, value); }
  scroll(target: string) { return this.call<void>('scroll', target); }
  navigate(url: string) { return this.call<void>('navigate', url); }
  back() { return this.call<void>('back'); }
  point(ref: string, ms?: number) { return this.call<boolean>('point', ref, ms); }
  unpoint() {
    // To every frame: the outline is in the one the element is in.
    chrome.tabs.sendMessage(this.tabId, { hibi: 'page', method: 'unpoint', args: [] } satisfies PageCall).catch(() => undefined);
  }
  async settle() {
    const id = this.wrote;
    this.wrote = 0;
    if (id) await this.callIn<void>(id, 'settle').catch(() => undefined);
    return this.callIn<void>(0, 'settle');
  }
  /** With a ref in an embedded page of another site, that page's address, and what either shows. */
  async signals(ref?: string) {
    const id = frameIn(ref);
    if (!id) return this.call<PageSignals>('signals', ref);
    const top = await this.callIn<PageSignals>(0, 'signals');
    const own = await this.callIn<PageSignals>(id, 'signals', ref);
    return { ...own, password: own.password || top.password, captcha: own.captcha || top.captcha };
  }
  hover(ref: string) {
    return this.withReal('hover', [ref], async () => {
      const a = await this.aim(ref, 'point');
      if (!a.hits) return false;
      await real().hover(this.tabId, a);
      await sleep(800);
      return true;
    });
  }
  doubleClick(ref: string) {
    return this.withReal('doubleClick', [ref], async () => {
      const a = await this.aim(ref, 'point');
      if (!a.hits) return false;
      await real().click(this.tabId, a, 2);
      return true;
    });
  }
  pressKey(ref: string, key: string) {
    return this.withReal('pressKey', [ref, key], async () => {
      if (ref) await this.aim(ref, 'focus');
      await real().key(this.tabId, key);
      return true;
    });
  }

  /** Asks the content script to get an element ready for real input. */
  private async aim<T = Aim>(ref: string, mode: AimCall['mode']): Promise<T> {
    const msg: AimCall = { hibi: 'aim', ref, mode };
    const reply = (await chrome.tabs.sendMessage(this.tabId, msg, { frameId: 0 })) as PageReply | undefined;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
    return reply.value as T;
  }

  /**
   * Runs a write with real mouse and keyboard input (see realInput.ts).
   * act returns false, before sending any input, when the scripted way fits
   * better (the element is covered, or it is not a text box); the method
   * then runs the scripted way, as it does when Chrome can't attach (DevTools
   * open on the tab) or the person cancelled the debugging bar.
   */
  private async withReal(method: PageMethod, args: unknown[], act: () => Promise<boolean>): Promise<void> {
    if (!real().available) return this.call<void>(method, ...args);
    if (this.uncertain) return this.call<void>(method, ...args);
    // Where an embedded page of another site is on screen can't be told from here.
    if (frameIn(args[0])) return this.call<void>(method, ...args);
    await this.ready();
    try {
      await real().use(this.tabId);
    } catch {
      return this.call<void>(method, ...args);
    }
    const before = this.current.url;
    let done: boolean;
    try {
      done = await act();
    } catch (e) {
      // A click that loads a new page takes the content script with it.
      if (method !== 'type' && (await this.loadedNewPage(before))) return;
      throw e;
    }
    if (!done) return this.call<void>(method, ...args);
    if (method !== 'hover' && method !== 'type') {
      await settleLoad(this.tabId);
      await this.refresh();
    }
  }
  async waitFor(text: string, ms: number) {
    if (await this.callIn<boolean>(0, 'waitFor', text, ms)) return true;
    return !!text.trim() && (await this.verify({ text })).ok;
  }
  async extract(ref: string) {
    if (ref) return this.call<unknown>('extract', ref);
    type Data = { tables: unknown[]; lists: unknown[] };
    const out = await this.callIn<Data>(0, 'extract', '');
    for (const f of await this.frames(this.hidden)) {
      const got = await this.callIn<Data>(f.id, 'extract', '').catch(() => null);
      if (got) out.tables.push(...got.tables), out.lists.push(...got.lists);
    }
    return out;
  }
  /** Text may show in the page or in any page embedded in it; text that should be gone must be gone from all. */
  async verify(e: Expectation & { ref?: string }) {
    type Seen = { ok: boolean; evidence: string[] };
    const at = frameIn(e.ref);
    const own = await this.callIn<Seen>(at, 'verify', e);
    const { text, absent_text } = e;
    if (!text && !absent_text) return own;
    const others = (await this.frames(this.hidden)).map((f) => f.id).filter((id) => id !== at);
    if (at) others.push(0);
    if (!others.length) return own;
    const ask = async (what: Expectation) => (await Promise.all(others.map((id) => this.callIn<Seen>(id, 'verify', what).catch(() => null)))).filter((s): s is Seen => !!s);
    const rest: Expectation & { ref?: string } = { ...e, text: undefined, absent_text: undefined };
    const seen: Seen[] = [];
    if (rest.url_contains || rest.ref_value !== undefined) seen.push(await this.callIn<Seen>(at, 'verify', rest));
    if (text) {
      const all = [await this.callIn<Seen>(at, 'verify', { text }), ...(await ask({ text }))];
      seen.push(all.find((s) => s.ok) ?? all[0]!);
    }
    if (absent_text) {
      const all = [await this.callIn<Seen>(at, 'verify', { absent_text }), ...(await ask({ absent_text }))];
      seen.push(all.find((s) => !s.ok) ?? all[0]!);
    }
    return { ok: seen.every((s) => s.ok), evidence: seen.flatMap((s) => s.evidence) };
  }

  /** Forward and reload run in the browser, not the page (the page goes away). */
  async forward(): Promise<void> {
    await this.ready();
    await chrome.tabs.goForward(this.tabId);
    await settleLoad(this.tabId);
    await this.refresh();
  }
  async reload(): Promise<void> {
    await this.ready();
    await chrome.tabs.reload(this.tabId);
    await settleLoad(this.tabId);
    await this.refresh();
  }
}

async function waitLoaded(tabId: number, timeout = 10_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
    await sleep(150);
  }
}

/** settleLoad gives a click time to start a page load, then waits for it. */
async function settleLoad(tabId: number): Promise<void> {
  await sleep(400);
  await waitLoaded(tabId);
}

/** Whether a field's text shows what was typed (spacing aside; a one-line
 *  field gets line breaks as spaces). */
export function shows(field: string, typed: string, kind: Aim['kind']): boolean {
  const squash = (t: string) => t.replace(/\s+/g, '');
  const want = squash(typed);
  return want ? squash(field).includes(want) : squash(field) === '' || kind === 'other';
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

const LOOK_MAX = 1024;

async function crop(shot: string, r: Extract<ImageReply, { kind: 'rect' }>): Promise<{ media_type: string; data: string }> {
  const bmp = await createImageBitmap(await (await fetch(shot)).blob());
  const sx = Math.round(r.x * r.dpr);
  const sy = Math.round(r.y * r.dpr);
  const sw = Math.min(bmp.width - sx, Math.round(r.w * r.dpr));
  const sh = Math.min(bmp.height - sy, Math.round(r.h * r.dpr));
  const k = Math.min(1, LOOK_MAX / Math.max(sw, sh, 1));
  const c = new OffscreenCanvas(Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k)));
  const g = c.getContext('2d');
  if (!g) throw new Error('this browser cannot read images');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return { media_type: 'image/jpeg', data: await jpeg(c, 0.8) };
}

/** Longest side of a screenshot: small text stays readable, at about 1,300 tokens. */
const SHOT_MAX = 1280;
/** The server takes 1.5 MB a turn, everything included. */
const SHOT_BYTES = 700_000;

/** The screenshot at the window's size (a sharp screen has more pixels), or smaller. */
async function shrink(data: string, w: number, h: number): Promise<{ media_type: string; data: string; w: number; h: number }> {
  const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
  const k = Math.min(1, SHOT_MAX / Math.max(w, h, 1));
  const c = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const g = c.getContext('2d');
  if (!g) throw new Error('this browser cannot read images');
  g.drawImage(bmp, 0, 0, c.width, c.height);
  let out = await jpeg(c, 0.8);
  if (out.length > SHOT_BYTES) out = await jpeg(c, 0.45);
  if (out.length > SHOT_BYTES) throw new Error('the picture is too large; use read_page');
  return { media_type: 'image/jpeg', data: out, w: c.width, h: c.height };
}

async function jpeg(c: OffscreenCanvas, quality: number): Promise<string> {
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
