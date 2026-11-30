import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extract, keyName, pressKey, verifyPage, waitForText } from '../vendor/secretary/core/dom';
import { LocalPage } from '../vendor/secretary/core/page';
import { ExtensionPage } from '../src/chrome/page';
import { listTabs, tabTools } from '../src/chrome/tabTools';

describe('page helpers (jsdom)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <h1>Orders</h1>
      <table><caption>Open orders</caption><tr><th>ID</th><th>Total</th></tr><tr><td>A1</td><td>$5</td></tr></table>
      <ul><li>Mei</li><li>Ken</li></ul>
      <form id="f"><input id="q" name="q" value="tea"></form>
      <div id="menu">Menu</div>`;
  });

  it('extracts tables and lists as data', () => {
    vi.stubGlobal('getComputedStyle', () => ({ display: 'block', visibility: 'visible', opacity: '1' }));
    Element.prototype.getBoundingClientRect = () => ({ width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const got = extract(document.body);
    expect(got.tables[0].rows).toEqual([['ID', 'Total'], ['A1', '$5']]);
    expect(got.lists[0]).toEqual(['Mei', 'Ken']);
  });

  it('verifies with evidence, and fails when nothing is given', () => {
    const ok = verifyPage({ text: 'orders', absent_text: 'Error' }, null);
    expect(ok.ok).toBe(true);
    expect(ok.evidence.join(' ')).toMatch(/is on the page.*is gone/);
    const field = document.getElementById('q');
    expect(verifyPage({ ref_value: 'tea' }, field).ok).toBe(true);
    expect(verifyPage({ ref_value: 'coffee' }, field).ok).toBe(false);
    expect(verifyPage({}, null).ok).toBe(false);
  });

  it('presses only allowed keys and submits a form on Enter', async () => {
    expect(keyName('esc')).toBe('Escape');
    expect(keyName('F12')).toBe('');
    const form = document.getElementById('f') as HTMLFormElement;
    const submit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener('submit', submit);
    form.requestSubmit = () => form.dispatchEvent(new Event('submit', { cancelable: true }));
    Element.prototype.scrollIntoView = () => undefined;
    await pressKey(document.getElementById('q'), 'Enter');
    expect(submit).toHaveBeenCalledOnce();
    await expect(pressKey(null, 'F5')).rejects.toThrow(/presses only/);
  });

  it('waits for text', async () => {
    setTimeout(() => document.body.append('Saved'), 50);
    expect(await waitForText('Saved', 2000)).toBe(true);
    expect(await waitForText('Never', 300)).toBe(false);
  });

  it('LocalPage offers the newer methods', () => {
    const p = new LocalPage('Hibi', '#E5484D');
    for (const m of ['hover', 'doubleClick', 'pressKey', 'waitFor', 'extract', 'verify', 'forward', 'reload'] as const) expect(typeof p[m]).toBe('function');
  });
});

describe('tab tools', () => {
  const tabs = [
    { id: 1, url: 'https://shop.test/orders', title: 'Orders', active: true, status: 'complete' },
    { id: 2, url: 'https://shop.test/orders/2', title: 'Order 2', active: false, status: 'complete' },
    { id: 3, url: undefined, title: undefined, active: false, status: 'complete' },
  ];
  let removed: number[] = [];
  beforeEach(() => {
    removed = [];
    vi.stubGlobal('chrome', {
      tabs: {
        query: async () => tabs,
        get: async (id: number) => tabs.find((t) => t.id === id) ?? Promise.reject(new Error('no tab')),
        update: async () => ({}),
        create: async () => ({ id: 2 }),
        remove: async (id: number) => void removed.push(id),
        sendMessage: async () => ({ ok: true }),
      },
      scripting: { executeScript: async () => [] },
      permissions: { contains: async () => true },
      storage: { local: { get: async () => ({}) } },
      i18n: { getMessage: () => '' },
    });
  });

  it('lists this site tabs and hides other sites', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    const rows = await listTabs(page);
    expect(rows[0]).toMatchObject({ tab_id: 1, task: true, title: 'Orders' });
    expect(rows[2]).toEqual({ tab_id: 3, active: false, task: false, other_site: true });
  });

  it('switches only to tabs on the same site', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    const sw = tabTools(page).find((t) => t.name === 'switch_tab')!;
    await sw.run({ tab_id: 2 }, { signal: new AbortController().signal });
    expect(page.tabId).toBe(2);
    await expect(sw.run({ tab_id: 3 }, { signal: new AbortController().signal })).rejects.toThrow(/another site/);
  });

  it('asks before closing a tab and refuses the task tab or another site', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    const close = tabTools(page).find((t) => t.name === 'close_tab')!;
    expect((await close.check!({ tab_id: 1 })).kind).toBe('refuse');
    expect((await close.check!({ tab_id: 3 })).kind).toBe('refuse');
    expect((await close.check!({ tab_id: 2 })).kind).toBe('ask');
  });

  it('opens only pages on this site', async () => {
    const page = new ExtensionPage(1, 'https://shop.test/*');
    await page.refresh();
    const open = tabTools(page).find((t) => t.name === 'open_tab')!;
    await expect(open.run({ url: 'https://evil.test/' }, { signal: new AbortController().signal })).rejects.toThrow(/only pages on this site/);
    await open.run({ url: '/orders/2' }, { signal: new AbortController().signal });
    expect(page.tabId).toBe(2);
  });
});
