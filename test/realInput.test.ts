import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtensionPage, shows } from '../src/chrome/page';

const cdp: [string, Record<string, unknown>][] = [];
const sent: { hibi: string; method?: string; mode?: string }[] = [];
let aim = { x: 40, y: 20, hits: true, kind: 'multiline' };
let field = '';
let attachFails = false;
let onDetach: ((src: { tabId?: number }, reason: string) => void) | undefined;

beforeEach(() => {
  cdp.length = 0;
  sent.length = 0;
  aim = { x: 40, y: 20, hits: true, kind: 'multiline' };
  field = '';
  attachFails = false;
  vi.stubGlobal('chrome', {
    tabs: {
      get: async () => ({ url: 'https://x.test/home', title: 'Home', status: 'complete' }),
      sendMessage: async (_id: number, msg: { hibi: string; method?: string; mode?: string }) => {
        sent.push(msg);
        if (msg.hibi === 'aim') return { ok: true, value: msg.mode === 'text' ? field : aim };
        return { ok: true, value: undefined };
      },
    },
    scripting: { executeScript: async () => [] },
    permissions: { contains: async () => true },
    storage: { local: { get: async () => ({}) } },
    debugger: {
      attach: async () => {
        if (attachFails) throw new Error('Another debugger is already attached');
      },
      detach: async () => undefined,
      sendCommand: async (_t: unknown, method: string, params: Record<string, unknown>) => {
        cdp.push([method, params]);
        if (method === 'Input.insertText') field += params.text as string;
        if (method === 'Input.dispatchKeyEvent' && params.key === 'Enter' && params.type !== 'keyUp' && params.modifiers === 8) field += '\n';
        return {};
      },
      onDetach: { addListener: (f: typeof onDetach) => (onDetach = f) },
    },
  });
});

const inputs = () => cdp.filter(([m]) => m.startsWith('Input.')).map(([m, p]) => [m.slice(6), p.type, p.key ?? p.text].filter(Boolean).join(' '));

describe('real input', () => {
  it('clicks with the real mouse where the element is', async () => {
    const page = new ExtensionPage(1, 'https://x.test/*');
    await page.click('e1');
    expect(inputs()).toEqual(['dispatchMouseEvent mouseMoved', 'dispatchMouseEvent mousePressed', 'dispatchMouseEvent mouseReleased']);
    expect(cdp.find(([m]) => m === 'Input.dispatchMouseEvent')?.[1]).toMatchObject({ x: 40, y: 20 });
    expect(sent.some((m) => m.hibi === 'page')).toBe(false);
  });

  it('never clicks through something covering the element: the scripted click goes to the element itself', async () => {
    aim.hits = false;
    const page = new ExtensionPage(1, 'https://x.test/*');
    await page.click('e1');
    expect(inputs()).toEqual([]);
    expect(sent.at(-1)).toMatchObject({ hibi: 'page', method: 'click' });
  });

  it('types lines with Shift+Enter between them, and presses Enter to submit', async () => {
    const page = new ExtensionPage(1, 'https://x.test/*');
    await page.type('e2', 'Line one 🚀\nLine two', { submit: true });
    expect(inputs()).toEqual([
      'insertText Line one 🚀',
      'dispatchKeyEvent keyDown Enter',
      'dispatchKeyEvent keyUp Enter',
      'insertText Line two',
      'dispatchKeyEvent keyDown Enter',
      'dispatchKeyEvent keyUp Enter',
    ]);
    expect(cdp.filter(([m]) => m === 'Input.dispatchKeyEvent')[0]![1].modifiers).toBe(8);
    expect(cdp.filter(([m]) => m === 'Input.dispatchKeyEvent')[2]![1].modifiers).toBe(0);
    expect(sent.find((m) => m.hibi === 'aim')?.mode).toBe('select');
  });

  it('types the scripted way when the page took no keyboard input', async () => {
    const page = new ExtensionPage(1, 'https://x.test/*');
    const real = chrome.debugger.sendCommand;
    chrome.debugger.sendCommand = (async (t: unknown, m: string, p: Record<string, unknown>) => (m === 'Input.insertText' ? {} : real(t as never, m, p as never))) as never;
    await page.type('e2', 'hello', {});
    expect(sent.at(-1)).toMatchObject({ hibi: 'page', method: 'type' });
  });

  it('uses scripted events when Chrome cannot attach, or after the person cancels the debugging bar', async () => {
    attachFails = true;
    const page = new ExtensionPage(7, 'https://x.test/*');
    await page.click('e1');
    expect(sent.at(-1)).toMatchObject({ hibi: 'page', method: 'click' });
    attachFails = false;
    onDetach?.({ tabId: 7 }, 'canceled_by_user');
    await page.pressKey('', 'Escape');
    expect(inputs()).toEqual([]);
    expect(sent.at(-1)).toMatchObject({ hibi: 'page', method: 'pressKey' });
  });

  it('checks what the field shows', () => {
    expect(shows('Line one 🚀\nLine two', 'Line one 🚀\nLine two', 'multiline')).toBe(true);
    expect(shows('a b', 'a\nb', 'input')).toBe(true);
    expect(shows('a', 'ab', 'input')).toBe(false);
    expect(shows('', '', 'input')).toBe(true);
  });
});
