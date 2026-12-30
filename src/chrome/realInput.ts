// Real keyboard and mouse input, like Claude in Chrome: Hibi types, clicks
// and presses keys through Chrome's own input pipeline (the debugger
// protocol's Input domain), so the page gets the same trusted events a
// person's hands make. Sites that ignore scripted events (rich-text
// composers, drag handles, canvas apps, "isTrusted" checks) work like they
// do for a person.
//
// Chrome shows its "started debugging this browser" bar while Hibi is
// attached. Hibi attaches only to the tab its task is on, after the panel
// checked Hibi may work there, and lets go after a short quiet spell. If the
// person cancels that bar, Hibi goes back to scripted events until the
// panel is opened again. Approval rules are unchanged: the core decides
// before any of this runs.

import { KEYS, keyName } from '../../vendor/secretary/core/dom';

type Debuggee = chrome.debugger.Debuggee;

/** Where to put the pointer, from the content script. */
export interface Aim {
  x: number;
  y: number;
  /** What the point hits is the element (or inside it): a click there lands on it. */
  hits: boolean;
  /** input (one line), multiline (textarea or rich-text box), or other. */
  kind: 'input' | 'multiline' | 'other';
}

const IDLE_MS = 20_000;
const MODIFIERS: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, command: 4, shift: 8 };

export class RealInput {
  private attached = new Set<number>();
  private idle: ReturnType<typeof setTimeout> | undefined;
  /** The person cancelled Chrome's debugging bar: no real input until the panel reopens. */
  declined = false;

  constructor() {
    chrome.debugger?.onDetach.addListener((src, reason) => {
      if (src.tabId === undefined) return;
      this.attached.delete(src.tabId);
      if (reason === 'canceled_by_user') this.declined = true;
    });
    globalThis.addEventListener?.('pagehide', () => this.releaseAll());
  }

  /** Whether real input can be used now (the API exists, the person didn't cancel it). */
  get available(): boolean {
    return !!chrome.debugger && !this.declined;
  }

  /** Attaches to the tab (once) and keeps it attached while Hibi is busy. */
  async use(tabId: number): Promise<void> {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.releaseAll(), IDLE_MS);
    if (this.attached.has(tabId)) return;
    const target: Debuggee = { tabId };
    await chrome.debugger.attach(target, '1.3');
    this.attached.add(tabId);
    // The side panel has the keyboard focus, not the page; without this,
    // pages that check document.hasFocus() or wait for focus ignore typing.
    await this.send(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  }

  /** A picture of what the tab shows (a JPEG, base64), whether or not it is in front. */
  async picture(tabId: number): Promise<string> {
    await this.use(tabId);
    const { data } = (await this.send(tabId, 'Page.captureScreenshot', { format: 'jpeg', quality: 90 })) as { data: string };
    return data;
  }

  releaseAll(): void {
    clearTimeout(this.idle);
    for (const tabId of this.attached) chrome.debugger.detach({ tabId }).catch(() => undefined);
    this.attached.clear();
  }

  private send(tabId: number, method: string, params: object = {}): Promise<unknown> {
    return chrome.debugger.sendCommand({ tabId }, method, params);
  }

  private async mouse(tabId: number, type: string, x: number, y: number, extra: object = {}): Promise<void> {
    await this.send(tabId, 'Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
  }

  async hover(tabId: number, a: Aim): Promise<void> {
    await this.mouse(tabId, 'mouseMoved', a.x, a.y);
  }

  async click(tabId: number, a: Aim, count = 1): Promise<void> {
    await this.mouse(tabId, 'mouseMoved', a.x, a.y);
    for (let n = 1; n <= count; n++) {
      await this.mouse(tabId, 'mousePressed', a.x, a.y, { button: 'left', buttons: 1, clickCount: n });
      await this.mouse(tabId, 'mouseReleased', a.x, a.y, { button: 'left', buttons: 0, clickCount: n });
    }
  }

  /** Types text into the focused field like a keyboard: line breaks are
   *  Shift+Enter in a multi-line box (a new line, never a send), spaces in a
   *  one-line field. An empty text deletes the selection. */
  async type(tabId: number, a: Aim, text: string): Promise<void> {
    if (!text) return this.key(tabId, 'Backspace');
    const lines = a.kind === 'multiline' ? text.split('\n') : [text.replace(/\s*\n\s*/g, ' ')];
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) await this.key(tabId, 'Enter', MODIFIERS.shift);
      if (lines[i]) await this.send(tabId, 'Input.insertText', { text: lines[i] });
    }
  }

  /** Presses a key (press_key's names, plus "ctrl+a"-style combos). */
  async key(tabId: number, raw: string, mods = 0): Promise<void> {
    const parts = raw.length > 1 ? raw.split('+').map((p) => p.trim()).filter(Boolean) : [raw];
    let name = parts.pop() ?? raw;
    for (const p of parts) {
      const m = MODIFIERS[p.toLowerCase()];
      if (!m) throw new Error(`unknown modifier ${p}`);
      mods |= m;
    }
    const known = keyName(name);
    let code: string;
    let keyCode: number;
    if (known) {
      name = known;
      ({ code, keyCode } = KEYS[known]!);
    } else if (/^[a-z0-9]$/i.test(name) && mods & (MODIFIERS.ctrl | MODIFIERS.meta)) {
      // Shortcuts such as ctrl+a; plain letters are typed, not pressed.
      code = /\d/.test(name) ? `Digit${name}` : `Key${name.toUpperCase()}`;
      keyCode = name.toUpperCase().charCodeAt(0);
      name = name.toLowerCase();
    } else {
      throw new Error(`press_key presses only ${Object.keys(KEYS).map((k) => (k === ' ' ? 'Space' : k)).join(', ')}`);
    }
    const text = mods & ~MODIFIERS.shift ? '' : name === 'Enter' ? '\r' : name === ' ' ? ' ' : '';
    const base = { key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: mods };
    await this.send(tabId, 'Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text, unmodifiedText: text });
    await this.send(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
}
