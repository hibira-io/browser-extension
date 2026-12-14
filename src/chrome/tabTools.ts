// Tab tools: list the window's tabs, and open, switch to or close one. A task
// can move to any website Hibi may work on, as a person would to look
// something up; a tab Hibi can't work on (a browser page, the Web Store, or a
// site the person turned Hibi off for) is listed without its title or
// address and can't be switched to or opened.

import type { Tool } from '../../vendor/secretary/core/types';
import { whyNot, type ExtensionPage } from './page';

const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : Number.parseInt(String(v ?? ''), 10));

export interface TabRow {
  tab_id: number;
  active: boolean;
  task: boolean;
  title?: string;
  url?: string;
  off_limits?: true;
}

/** The current window's tabs as the model sees them. */
export async function listTabs(page: ExtensionPage): Promise<TabRow[]> {
  const tabs = (await chrome.tabs.query({ currentWindow: true })).filter((t) => t.id !== undefined);
  return Promise.all(
    tabs.map(async (t) => {
      const row: TabRow = { tab_id: t.id!, active: !!t.active, task: t.id === page.tabId };
      if (t.url && !(await whyNot(t.url))) {
        row.title = (t.title ?? '').slice(0, 120);
        row.url = t.url;
      } else row.off_limits = true;
      return row;
    }),
  );
}

export function tabTools(page: ExtensionPage): Tool[] {
  return [
    {
      name: 'list_tabs',
      risk: 'observe',
      description: "Lists the tabs in this window: their tab_id, title and address. The task's tab is marked task: true; tabs Hibi can't work on are marked off_limits.",
      inputSchema: { type: 'object', properties: {}, required: [] },
      run: async () => listTabs(page),
    },
    {
      name: 'switch_tab',
      risk: 'navigate',
      description: 'Moves the task to another tab, by tab_id from list_tabs. Read the page afterwards.',
      inputSchema: { type: 'object', properties: { tab_id: { type: 'number', description: 'The tab_id from list_tabs.' } }, required: ['tab_id'] },
      run: async (i) => {
        const id = num(i.tab_id);
        if (!Number.isFinite(id)) throw new Error('give a tab_id from list_tabs');
        await page.retarget(id);
        await chrome.tabs.update(id, { active: true });
        return `Now on tab ${id}: ${page.current.title}. Read the page.`;
      },
    },
    {
      name: 'open_tab',
      risk: 'navigate',
      description: 'Opens a page in a new tab and moves the task there: a path like /orders on this site, or a full https:// address on another website. Use it to look something up or to keep the current page open while you look at another; switch_tab goes back.',
      inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'A path on this site, or a full address.' } }, required: ['url'] },
      run: async (i) => {
        const base = page.current.url || page.origin.replace(/\/\*$/, '/');
        const u = new URL(String(i.url ?? '').slice(0, 2000), base || undefined);
        const why = await whyNot(u.href);
        if (why) throw new Error(why);
        const tab = await chrome.tabs.create({ url: u.href, active: true });
        if (tab.id === undefined) throw new Error('the tab did not open');
        await waitComplete(tab.id);
        await page.retarget(tab.id);
        return `Opened tab ${tab.id}. Read the page.`;
      },
    },
    {
      name: 'close_tab',
      risk: 'write',
      description: "Closes a tab that the task opened or no longer needs, by tab_id. Not the task's own tab.",
      inputSchema: { type: 'object', properties: { tab_id: { type: 'number', description: 'The tab_id from list_tabs.' } }, required: ['tab_id'] },
      check: async (i) => {
        const id = num(i.tab_id);
        if (id === page.tabId) return { kind: 'refuse', why: "that is the task's own tab; switch to another tab first" };
        const tab = await chrome.tabs.get(id).catch(() => null);
        if (!tab || (await whyNot(tab.url ?? ''))) return { kind: 'refuse', why: 'Hibi closes only tabs on websites it may work on' };
        return { kind: 'ask', why: 'closing a tab loses anything typed and not saved there' };
      },
      summary: async (i) => {
        const tab = await chrome.tabs.get(num(i.tab_id)).catch(() => null);
        return { text: chrome.i18n.getMessage('sumCloseTab', [tab?.title ?? String(i.tab_id)]) || `Close “${tab?.title ?? i.tab_id}”` };
      },
      run: async (i) => {
        await chrome.tabs.remove(num(i.tab_id));
        return 'Closed.';
      },
    },
  ];
}

async function waitComplete(tabId: number, timeout = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete' && tab.url && tab.url !== 'about:blank') return;
    await new Promise((r) => setTimeout(r, 150));
  }
}
