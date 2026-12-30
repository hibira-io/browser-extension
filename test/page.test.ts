import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtensionPage, SiteChangedError } from '../src/chrome/page';
import { PAGE_METHODS } from '../src/chrome/protocol';

let url = 'https://shop.test/orders';
let granted = true;
const sent: unknown[] = [];

beforeEach(() => {
  url = 'https://shop.test/orders';
  granted = true;
  sent.length = 0;
  vi.stubGlobal('chrome', {
    tabs: {
      get: async () => ({ url, title: 'Orders', status: 'complete' }),
      sendMessage: async (_id: number, msg: { hibi: string; method?: string; args?: unknown[] }) => {
        sent.push(msg);
        return { ok: true, value: msg.hibi === 'lines' ? { lines: [{ text: 'Page: Orders', under: '', control: false }], hidden: [] } : undefined };
      },
    },
    scripting: { executeScript: async () => [] },
    permissions: { contains: async () => granted },
    storage: { local: { get: async () => ({}) } },
  });
});

describe('ExtensionPage', () => {
  it('reads the page through the content script', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    expect(await page.read()).toBe('Page: Orders');
    expect(sent[0]).toEqual({ hibi: 'lines', ref: undefined, prefix: '' });
    expect(page.current).toEqual({ url, title: 'Orders' });
  });

  it('follows the tab to another website, and stops on pages it cannot work on', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    url = 'https://other.test/';
    expect(await page.read()).toBe('Page: Orders');
    expect(page.origin).toBe('https://other.test/*');
    url = 'chrome://settings';
    await expect(page.read()).rejects.toBeInstanceOf(SiteChangedError);
    url = 'https://shop.test/';
    granted = false;
    await expect(page.click('e1')).rejects.toBeInstanceOf(SiteChangedError);
    expect(sent).toHaveLength(1);
  });

  it('allows inspection but prevents replay after an interrupted write', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    const send = vi.spyOn(chrome.tabs, 'sendMessage');
    send.mockRejectedValueOnce(new Error('port closed'));
    await expect(page.click('e1')).rejects.toThrow('outcome unknown');
    expect(await page.read()).toBe('Page: Orders');
    await expect(page.click('e1')).rejects.toThrow('outcome unknown');
    expect(send).toHaveBeenCalledTimes(2);
    page.beginRequest();
    await page.choose('e2', 'a');
  });

  it('counts a click that loads a new page as done', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    await page.read();
    vi.spyOn(chrome.tabs, 'sendMessage').mockImplementationOnce(async () => {
      url = 'https://shop.test/billing';
      throw new Error('The message port closed before a response was received.');
    });
    await expect(page.click('e1')).resolves.toBeUndefined();
    expect(page.current.url).toBe('https://shop.test/billing');
    await page.click('e2');
  });

  it('counts a click that opens another website as done, and stops on one Hibi is off for', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    await page.read();
    vi.spyOn(chrome.tabs, 'sendMessage').mockImplementationOnce(async () => {
      url = 'https://billing.other.test/';
      throw new Error('port closed');
    });
    await expect(page.click('e1')).resolves.toBeUndefined();
    expect(page.current.url).toBe('https://billing.other.test/');
    vi.spyOn(chrome.tabs, 'sendMessage').mockImplementationOnce(async () => {
      url = 'https://shop.test/x';
      granted = false;
      throw new Error('port closed');
    });
    await expect(page.click('e2')).rejects.toBeInstanceOf(SiteChangedError);
  });

  it('covers every PageAdapter method', () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    for (const m of PAGE_METHODS) expect(typeof page[m]).toBe('function');
  });
});
