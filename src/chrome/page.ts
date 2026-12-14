// The Secretary core's PageAdapter over the content script, for the tab the
// task is on. A task can move between tabs and websites, like a person
// would; every call checks the page is a website Hibi may work on (Chrome
// lets it in, and the person has not turned Hibi off there), injects the
// content script when the page is new, and checks responses before
// reporting success.

import type { PageAdapter, PageSignals } from '../../vendor/secretary/core/page';
import type { Expectation } from '../../vendor/secretary/core/dom';
import type { Target } from '../../vendor/secretary/core/policy';
import type { AttachCall, ImageCall, ImageReply, PageCall, PageMethod, PageReply } from './protocol';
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

  /** The look tool's picture: read by the page, or cropped from a capture
   *  of the tab when another site's image can't be read there. */
  async image(ref: string): Promise<{ media_type: string; data: string }> {
    await this.ready();
    const msg: ImageCall = { hibi: 'image', ref };
    const reply = (await chrome.tabs.sendMessage(this.tabId, msg)) as PageReply | undefined;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
    const got = reply.value as ImageReply;
    if (got.kind === 'data') return { media_type: got.media_type, data: got.data };
    const tab = await chrome.tabs.get(this.tabId);
    // Chrome lets an extension capture a tab only after the person clicked
    // its button there (activeTab), which is how the panel usually opens.
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }).catch(() => {
      throw new Error("this image is from another site and can only be seen after the person clicks the Hibi button on this tab; tell them, or describe it from its alt text");
    });
    return crop(shot, got);
  }

  /** Puts a file from the person's chosen folder into a file field. */
  async attach(ref: string, file: AttachCall['file']): Promise<void> {
    await this.ready();
    const msg: AttachCall = { hibi: 'attach', ref, file };
    const reply = (await chrome.tabs.sendMessage(this.tabId, msg)) as PageReply | undefined;
    if (!reply) throw new Error('the page did not answer; read the page again');
    if (!reply.ok) throw new Error(reply.error);
  }

  private async call<T>(method: PageMethod, ...args: unknown[]): Promise<T> {
    const writes = ["click", "navigate", "back", "type", "choose", "doubleClick", "pressKey"].includes(method);
    if (writes && this.uncertain) throw new Error("Blocked: an earlier action's outcome unknown, so no more actions until the person sends a new message. Don't try other actions; tell the person what you did and ask them to check the page.");
    await this.ready();
    // Messages are JSON: a trailing undefined would arrive as null and
    // replace the method's default.
    while (args.length && args[args.length - 1] === undefined) args.pop();
    const msg: PageCall = { hibi: 'page', method, args };
    const before = this.current.url;
    let reply: PageReply | undefined;
    try {
      reply = (await chrome.tabs.sendMessage(this.tabId, msg)) as PageReply | undefined;
    } catch (e) {
      if (!writes) throw e;
      // A link or button that loads a new page takes the content script
      // with it before it can answer: the action worked.
      if (await this.loadedNewPage(before)) return undefined as T;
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

  read(max?: number) { return this.call<string>('read', max); }
  find(query: string) { return this.call<string>('find', query); }
  describe(ref: string) { return this.call<Target | null>('describe', ref); }
  formFields(ref: string) { return this.call<string[]>('formFields', ref); }
  click(ref: string) { return this.call<void>('click', ref); }
  type(ref: string, text: string, opts: { clear?: boolean; submit?: boolean }) { return this.call<void>('type', ref, text, opts); }
  choose(ref: string, value: string) { return this.call<string>('choose', ref, value); }
  scroll(target: string) { return this.call<void>('scroll', target); }
  navigate(url: string) { return this.call<void>('navigate', url); }
  back() { return this.call<void>('back'); }
  point(ref: string, ms?: number) { return this.call<boolean>('point', ref, ms); }
  unpoint() { this.call<void>('unpoint').catch(() => undefined); }
  settle() { return this.call<void>('settle'); }
  signals() { return this.call<PageSignals>('signals'); }
  hover(ref: string) { return this.call<void>('hover', ref); }
  doubleClick(ref: string) { return this.call<void>('doubleClick', ref); }
  pressKey(ref: string, key: string) { return this.call<void>('pressKey', ref, key); }
  waitFor(text: string, ms: number) { return this.call<boolean>('waitFor', text, ms); }
  extract(ref: string) { return this.call<unknown>('extract', ref); }
  verify(e: Expectation & { ref?: string }) { return this.call<{ ok: boolean; evidence: string[] }>('verify', e); }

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
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { media_type: 'image/jpeg', data: btoa(s) };
}
