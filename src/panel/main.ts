// The side panel: Hibi's conversation for this window (it carries on across
// tabs and websites), the per-site switch, sign-in and this month's
// allowance.

import { HttpTransport, SecretaryError } from '../../vendor/secretary/core/api';
import { ask as askCore, type RunState, type Step } from '../../vendor/secretary/core/runner';
import { builtinTools } from '../../vendor/secretary/core/tools';
import { pickLang } from '../../vendor/secretary/core/i18n';
import { stepTarget } from '../../vendor/secretary/core/livechat';
import type { AuditStep } from '../../vendor/secretary/core/runner';
import type { Message, Summary, Tool, TurnResult } from '../../vendor/secretary/core/types';
import { currentSession, signIn, signOut } from '../chrome/auth';
import { API, BASE } from '../chrome/config';
import { forgetFolder, pickFolder, savedFolder, usableFolder } from '../chrome/folder';
import { folderTools } from '../chrome/folderTools';
import { ExtensionPage } from '../chrome/page';
import { tabTools } from '../chrome/tabTools';
import { clearConversation, loadConversation, saveConversation, type Line } from '../chrome/conversation';
import { ALL_SITES, granted, isOn, originPattern, turnOff, turnOn } from '../chrome/sites';
import { BrowserSpeech } from '../../vendor/secretary/core/speech';
import { insertIntoPage } from '../chrome/dictate';
import { BrowserSpeaker, Voice, type VoicePrefs } from './voice';
import { Phone, snapshotOf, type PhoneState } from './phone';
import type { HandoffCommand } from '../../vendor/secretary/core/api';

const t = (key: string, ...subs: string[]): string => chrome.i18n.getMessage(key, subs) || key;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const log = $('log');
const gate = $('gate');
const form = $<HTMLFormElement>('ask');
const input = $<HTMLTextAreaElement>('input');
const sendBtn = $<HTMLButtonElement>('send');
const stopBtn = $<HTMLButtonElement>('stop');
const siteLabel = $('site');
const meter = $('meter');
const account = $('account');

input.placeholder = t('askPlaceholder');
sendBtn.title = t('send');
stopBtn.title = t('stop');
$('menu').title = t('account');
const newChatBtn = $<HTMLButtonElement>('newChat');
newChatBtn.title = t('newChat');
newChatBtn.dataset.tip = t('newChat');
newChatBtn.setAttribute('aria-label', t('newChat'));
const folderBtn = $<HTMLButtonElement>('folderBtn');
const folderOff = $<HTMLButtonElement>('folderOff');
for (const [b, k] of [[folderBtn, 'chooseFolder'], [folderOff, 'forgetFolder']] as const) {
  b.title = t(k);
  b.dataset.tip = t(k);
  b.setAttribute('aria-label', t(k));
}

const transport = new HttpTransport(new URL('/secretary/v1', API).toString(), {
  session: async () => {
    const s = await currentSession();
    if (!s) throw new SecretaryError(t('signInAgain'), 401, 'secretary_session');
    return s.token;
  },
});
let page: ExtensionPage | null = null;
let tools: Tool[] = [];
let state: RunState = { messages: [], taskId: '' };
let shown = 0;
// The window this panel belongs to, and the log lines shown again when the
// panel reopens.
let windowId = -1;
let lines: Line[] = [];
let restored = false;
let running: AbortController | null = null;
let tab: chrome.tabs.Tab | null = null;
let thinking: HTMLElement | null = null;
// The model mode the person picked ('' = the workspace's), and the modes
// their plan allows (from /me).
let modelMode = '';
let modelModes: string[] = [];
const MODE_KEY: Record<string, string> = { auto: 'modeAuto', economy: 'modeEconomy', balanced: 'modeBalanced', performance: 'modePerformance', opus: 'modeOpus' };
chrome.storage.local.get('modelMode').then((v) => (modelMode = typeof v.modelMode === 'string' ? v.modelMode : ''), () => undefined);

declare const __DEMO__: boolean;

async function activeTab(): Promise<chrome.tabs.Tab | null> {
  // Local demo builds can pin the panel to a tab, for screenshots taken with
  // the panel open in its own window.
  const pinned = __DEMO__ ? Number(new URLSearchParams(location.search).get('tab')) : 0;
  if (pinned) return chrome.tabs.get(pinned);
  const [t0] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t0 ?? null;
}

async function refresh(): Promise<void> {
  tab = await activeTab();
  const url = tab?.url ?? '';
  const origin = originPattern(url);
  siteLabel.textContent = origin ? new URL(url).host : '';
  const session = await currentSession();
  renderAccount(session?.email ?? null);
  phoneBtn.hidden = !session && !phone.active;
  gate.replaceChildren();
  gate.hidden = true;
  form.hidden = true;
  if (!session) return showGate(t('signInIntro'), t('signIn'), onSignIn);
  // Chrome hides the tab's address until Hibi may use the site. Before the
  // one-time websites grant, ask for it here; after it, a hidden address is a
  // page Hibi can't work on (chrome://, the Web Store).
  if (tab && tab.url === undefined) {
    if (await chrome.permissions.contains({ origins: ALL_SITES })) return showGate(t('unsupportedPage'));
    return showGate(t('allSitesFirst'), t('allowSites'), onAllowSites);
  }
  if (!origin) return showGate(t('unsupportedPage'));
  if (!(await granted(url))) {
    return showGate(t('allSitesIntro', new URL(url).host), t('allowSites'), onTurnOn);
  }
  if (!(await isOn(url))) {
    return showGate(t('siteOffIntro', new URL(url).host), t('turnOn', new URL(url).host), onTurnOn);
  }
  form.hidden = false;
  if (!lines.length && !state.messages.length && !running) say('hibi', t('hello', new URL(url).host));
}

/** Shows this window's conversation again when the panel reopens. */
async function restore(): Promise<void> {
  if (restored) return;
  restored = true;
  windowId = (await chrome.windows.getCurrent().catch(() => null))?.id ?? -1;
  const c = windowId >= 0 ? await loadConversation(windowId) : null;
  if (!c) return;
  state = { messages: c.messages, taskId: c.taskId };
  shown = c.messages.length;
  rememberRefs(c.messages);
  for (const l of c.lines) say(l.who, l.text, false);
  lines = c.lines;
}

function persist(): void {
  if (windowId >= 0) void saveConversation(windowId, { ...state, lines });
}

/** Starts over: a new conversation for this window. */
async function newChat(): Promise<void> {
  if (running) return;
  state = { messages: [], taskId: '' };
  shown = 0;
  lines = [];
  page = null;
  log.replaceChildren();
  stepLines.clear();
  if (windowId >= 0) await clearConversation(windowId);
  await refresh();
}

function showGate(text: string, button?: string, action?: () => void): void {
  gate.hidden = false;
  const p = document.createElement('p');
  p.textContent = text;
  gate.append(p);
  if (button && action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'primary wide';
    b.textContent = button;
    b.addEventListener('click', action);
    gate.append(b);
  }
}

function renderAccount(email: string | null): void {
  account.replaceChildren();
  if (!email) return;
  const who = document.createElement('div');
  who.textContent = email;
  const links = document.createElement('div');
  links.className = 'row';
  const billing = linkButton(t('managePlan'), () => chrome.tabs.create({ url: new URL('/secretary/extension/plan', BASE).toString() }));
  const off = tab?.url && originPattern(tab.url) ? linkButton(t('turnOffSite'), onTurnOff) : null;
  const out = linkButton(t('signOut'), async () => {
    await signOut();
    account.hidden = true;
    await refresh();
  });
  links.append(billing, ...(off ? [off] : []), out);
  account.append(who, modeRow(), links);
  if (!modelModes.length) {
    transport
      .me()
      .then((info) => {
        modelModes = info.model_modes ?? [];
        if (!modelMode && info.model_mode) modelMode = info.model_mode;
        if (modelModes.length && !account.hidden) renderAccount(email);
      })
      .catch(() => undefined);
  }
}

/** The model mode picker: one button per mode the plan allows. */
function modeRow(): HTMLElement {
  const row = document.createElement('div');
  row.className = 'modes';
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', t('modelMode'));
  row.hidden = modelModes.length === 0;
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = t('modelMode');
  row.append(label);
  for (const m of modelModes) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mode';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String((modelMode || 'auto') === m));
    b.textContent = t(MODE_KEY[m] ?? m);
    b.dataset.tip = t(MODE_KEY[m] + 'Tip');
    b.title = b.dataset.tip;
    b.addEventListener('click', () => {
      modelMode = m;
      void chrome.storage.local.set({ modelMode: m });
      for (const x of Array.from(row.querySelectorAll('button'))) x.setAttribute('aria-checked', String(x === b));
    });
    row.append(b);
  }
  return row;
}

function linkButton(text: string, action: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link';
  b.textContent = text;
  b.addEventListener('click', action);
  return b;
}

async function onSignIn(): Promise<void> {
  try {
    await signIn();
  } catch (e) {
    say('note', (e as Error).message);
  }
  await refresh();
}

async function onTurnOn(): Promise<void> {
  if (tab?.url) await turnOn(tab.url);
  await refresh();
}

async function onAllowSites(): Promise<void> {
  await chrome.permissions.request({ origins: ALL_SITES }).catch(() => false);
  await refresh();
}

async function onTurnOff(): Promise<void> {
  if (tab?.url) await turnOff(tab.url);
  account.hidden = true;
  await refresh();
}

function say(who: 'hibi' | 'me' | 'note' | 'action', text: string, keep = true): HTMLElement {
  const div = document.createElement('div');
  div.className = `msg ${who}`;
  div.textContent = text;
  log.append(div);
  if (keep && who !== 'action') {
    lines.push({ who, text });
    persist();
  }
  if (thinking?.isConnected && thinking !== div) log.append(thinking);
  log.scrollTop = log.scrollHeight;
  return div;
}

function ask(card: HTMLElement, yes: string, no: string): Promise<boolean> {
  return new Promise((resolve) => {
    const row = document.createElement('div');
    row.className = 'row';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'primary';
    ok.textContent = yes;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = no;
    const done = (v: boolean) => {
      row.remove();
      card.classList.add(v ? 'approved' : 'declined');
      const s = document.createElement('div');
      s.className = 'verdict';
      s.textContent = v ? t('approved') : t('declined');
      card.append(s);
      resolve(v);
    };
    ok.addEventListener('click', () => done(true));
    cancel.addEventListener('click', () => done(false));
    row.append(ok, cancel);
    card.append(row);
    log.scrollTop = log.scrollHeight;
    ok.focus();
  });
}

// The approval waiting now, for the phone (phone.ts).
let pendingApproval: { id: string; text: string; fields: string[]; card: HTMLElement } | null = null;

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function approvalCard(summary: Summary): Promise<boolean> {
  const card = document.createElement('div');
  card.className = 'msg approval';
  const title = document.createElement('strong');
  title.textContent = summary.text;
  card.append(title);
  // In a spoken conversation Hibi says what it is waiting for; the click is still needed.
  voice.reply(summary.text);
  // A task can move between websites, so the card says where it acts.
  const where = page?.current.url ? safeHost(page.current.url) : '';
  if (where) {
    const site = document.createElement('div');
    site.className = 'where';
    site.textContent = where;
    card.append(site);
  }
  if (summary.fields?.length) {
    const ul = document.createElement('ul');
    for (const line of summary.fields) {
      const li = document.createElement('li');
      li.textContent = line;
      ul.append(li);
    }
    card.append(ul);
  }
  log.append(card);
  pendingApproval = { id: waitingStep || `approval-${Date.now()}`, text: summary.text, fields: summary.fields ?? [], card };
  return ask(card, t('approve'), t('decline')).finally(() => {
    pendingApproval = null;
  });
}

const stepLines = new Map<string, HTMLElement>();

function activity(step: Step): string {
  const ref = typeof step.input.ref === 'string' ? step.input.ref : '';
  const name = (ref && refNames.get(ref)) || '';
  switch (step.tool) {
    case 'read_page':
    case 'find':
      return t('actRead');
    case 'click':
      return t('actClick', name);
    case 'type':
      return t('actType', name);
    case 'select':
      return t('actSelect', String(step.input.value ?? step.input.option ?? ''));
    case 'scroll':
      return t('actScroll');
    case 'navigate':
    case 'go_back':
    case 'go_forward':
    case 'reload':
      return t('actNavigate');
    case 'double_click':
      return t('actClick', name);
    case 'clear':
      return t('actType', name);
    case 'hover':
      return t('actHover', name);
    case 'press_key':
      return t('actKey', String(step.input.key ?? ''));
    case 'wait':
      return t('actWait');
    case 'extract':
      return t('actRead');
    case 'look':
    case 'screenshot':
    case 'ref_at':
      return t('actLook');
    case 'verify':
      return t('actVerify');
    case 'list_tabs':
    case 'switch_tab':
    case 'open_tab':
    case 'close_tab':
      return t('actTabs');
    default:
      return step.tool;
  }
}

/** refNames remembers control names from the last page read, for activity lines. */
const refNames = new Map<string, string>();

function rememberRefs(messages: Message[]): void {
  for (const m of messages) {
    for (const b of m.content) {
      if (b.type !== 'tool_result' || !b.content) continue;
      for (const line of b.content.split('\n')) {
        const hit = line.match(/\[(f?\d*e\d+)\] [^"]*"([^"]*)"/);
        if (hit?.[1] && hit[2]) refNames.set(hit[1], hit[2]);
      }
    }
  }
}

// The workspace's audit log: one row per step that acted, and for an
// approved step the fields the approval card showed, as the SDK's panel
// sends them (private fields and passwords are already left out by the core).
const audits: AuditStep[] = [];
const targets = new Map<string, Promise<string>>();
const asked = new Map<string, string[]>();
let waitingStep = '';

function trace(step: Step): void {
  if (step.tool === 'read_page' || step.tool === 'find' || step.tool === 'point') return;
  if (!targets.has(step.id)) targets.set(step.id, page ? stepTarget(step, page).catch(() => '') : Promise.resolve(''));
  if (step.state === 'waiting') waitingStep = step.id;
  if (step.state === 'running' || step.state === 'waiting') return;
  const fields = asked.get(step.id);
  const outcome: AuditStep['outcome'] = step.state === 'done' ? (fields ? 'approved' : 'done') : step.state;
  const target = targets.get(step.id)!;
  asked.delete(step.id);
  targets.delete(step.id);
  const row: AuditStep = { tool: step.tool, target: '', outcome, by: fields ? 'desk' : undefined, fields };
  audits.push(row);
  // Read when the step started, so it has long resolved by the next turn.
  void target.then((t) => (row.target = t));
}

function onStep(step: Step): void {
  trace(step);
  if (step.state === 'waiting') return;
  let line = stepLines.get(step.id);
  if (!line) {
    line = say('action', activity(step));
    stepLines.set(step.id, line);
  }
  line.dataset.state = step.state;
  if (step.state === 'refused' || step.state === 'failed') line.title = step.error ?? '';
}

function onMessages(messages: Message[]): void {
  rememberRefs(messages.slice(shown));
  for (const m of messages.slice(shown)) {
    if (m.role !== 'assistant') continue;
    for (const b of m.content)
      if (b.type === 'text' && b.text?.trim() && b.text !== '…') {
        say('hibi', b.text);
        voice.reply(b.text);
      }
  }
  shown = messages.length;
}

function showUsage(out: TurnResult): void {
  const { used, included, extra } = out.tasks;
  const left = Math.max(0, included - used);
  meter.textContent = left > 0 ? t('tasksLeft', String(left), String(included)) : t('tasksExtra', String(extra));
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  void run();
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
});
stopBtn.addEventListener('click', () => running?.abort());

// The person's chosen folder (src/chrome/folder.ts).
async function showFolder(): Promise<void> {
  const h = await savedFolder();
  $('folder').hidden = !h;
  $('folderName').textContent = h ? t('folderOn', h.name) : '';
}
folderBtn.addEventListener('click', () => {
  pickFolder().then(showFolder, () => undefined);
});
folderOff.addEventListener('click', () => {
  forgetFolder().then(showFolder, () => undefined);
});
void showFolder();
$('menu').addEventListener('click', () => {
  account.hidden = !account.hidden || account.childElementCount === 0;
});

async function run(): Promise<void> {
  const text = input.value.trim();
  if (!text || running || !tab?.id || !tab.url) return;
  // Sending stops dictation; the words already in the box are what is sent.
  voice.detach();
  const origin = originPattern(tab.url);
  if (!origin) return;
  input.value = '';
  say('me', text);
  // The send is a click, so Chrome may ask again for the folder here.
  const folder = await usableFolder(true).catch(() => null);
  // Each message starts on the tab the person is looking at; during the
  // task Hibi may open or switch to other tabs and websites.
  page = new ExtensionPage(tab.id, origin);
  tools = [...builtinTools(page, () => pickLang(chrome.i18n.getUILanguage())).filter((x) => x.name !== 'point'), ...tabTools(page), ...(folder ? folderTools(page) : [])];
  await page.refresh();
  const current = page;
  current.beginRequest();
  running = new AbortController();
  sendBtn.hidden = true;
  stopBtn.hidden = false;
  thinking = say('note', t('working'), false);
  try {
    shown = state.messages.length + 1;
    state = await askCore(state, text, {
      transport,
      tools: () => tools,
      auto: () => false,
      page: () => current.current,
      state: () => current.state(),
      locale: () => chrome.i18n.getUILanguage(),
      approve: (_tool, _input, summary) => {
        if (waitingStep) asked.set(waitingStep, summary.fields ?? []);
        return approvalCard(summary);
      },
      audit: () => audits.splice(0),
      onMessages,
      onStep,
      onTurn: showUsage,
      onState: (st) => {
        if (thinking) thinking.textContent = t(st === 'waiting_approval' ? 'waitingApproval' : 'working');
      },
      modelMode: () => modelMode,
      save: (s) => {
        state = { messages: s.messages, taskId: s.taskId };
        persist();
      },
      signal: running.signal,
    });
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      if (e instanceof SecretaryError && e.status === 401) await signOut();
      if (e instanceof SecretaryError && e.code === 'secretary_limit') {
        say('note', t('allowanceUsed'));
      } else say('note', (e as Error).message);
    }
  } finally {
    thinking.remove();
    thinking = null;
    running = null;
    sendBtn.hidden = false;
    stopBtn.hidden = true;
    persist();
    await refresh();
  }
}

// Voice: the mic button and its bar (voice.ts). The microphone is granted on
// an extension page (mic.html), because a side panel can't show Chrome's
// microphone prompt.
const voice = new Voice({
  t,
  speech: new BrowserSpeech(),
  speaker: new BrowserSpeaker(),
  uiLang: chrome.i18n.getUILanguage(),
  input,
  log,
  bar: $('voice'),
  mic: $<HTMLButtonElement>('mic'),
  talk: $<HTMLButtonElement>('talk'),
  langBtn: $<HTMLButtonElement>('micLang'),
  menuHost: form,
  ask: (text) => {
    input.value = text;
    return run();
  },
  busy: () => running !== null,
  micSetup: () => void chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') }),
  load: async () => ((await chrome.storage.local.get('voice')).voice ?? {}) as Partial<VoicePrefs>,
  save: (p) => chrome.storage.local.set({ voice: p }),
});
// Continue on the phone (phone.ts).
const INSERT_NOTE: Record<string, string> = { none: 'dictNoField', private: 'dictPrivate', signin: 'dictSignin', off: 'dictSiteOff' };
function phoneCommand(c: HandoffCommand): void {
  if (c.type === 'stop') running?.abort();
  else if (c.type === 'approve' || c.type === 'decline') {
    if (!pendingApproval || pendingApproval.id !== c.ref) return;
    const sel = c.type === 'approve' ? '.row button.primary' : '.row button:not(.primary)';
    (pendingApproval.card.querySelector(sel) as HTMLButtonElement | null)?.click();
  } else if (c.type === 'ask' && c.text) {
    input.value = c.text;
    if (!running) void run();
  } else if (c.type === 'insert' && c.text) {
    const text = c.text;
    void (tab?.id && tab.url ? insertIntoPage(tab.id, tab.url, text) : Promise.resolve('none' as const)).then((res) => {
      if (res !== 'ok') say('note', t(INSERT_NOTE[res] ?? 'dictNoField'));
    });
  }
}
const phoneBtn = $<HTMLButtonElement>('phoneBtn');
const phone = new Phone({
  t,
  transport,
  mount: $('phone'),
  button: phoneBtn,
  snapshot: () =>
    snapshotOf(log, {
      busy: running !== null,
      lang: chrome.i18n.getUILanguage(),
      pending: pendingApproval && { id: pendingApproval.id, text: pendingApproval.text, fields: pendingApproval.fields },
    }),
  run: phoneCommand,
  load: async () => ((await chrome.storage.session.get('phone')).phone ?? null) as PhoneState | null,
  save: (p) => chrome.storage.session.set({ phone: p }),
});
new MutationObserver(() => phone.nudge()).observe(log, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-state', 'class'] });

// Leaving the tab ends listening, keeping what was said.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && voice.listening) voice.stop();
});

chrome.tabs.onActivated.addListener(() => void (running ? undefined : refresh()));
chrome.tabs.onUpdated.addListener((id, info) => {
  if (id === tab?.id && info.url && !running) void refresh();
});
chrome.permissions.onAdded.addListener(() => void refresh());
chrome.permissions.onRemoved.addListener(() => void refresh());
newChatBtn.addEventListener('click', () => void newChat());
void restore().then(refresh, refresh);
