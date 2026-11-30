// Voice in the side panel: the mic button next to the message box, and the
// bar above it while voice is open. Hold the button to talk (push-to-talk),
// or click it to start and click again to stop; "Keep listening" carries on
// across pauses. What was said is used one of three ways:
//   command      the words go into the message box and are sent to Hibi
//   dictation    the words wait in a card until the person inserts them into
//                the page field they chose, copies or discards them
//   translation  each finished sentence is translated (SegmentTranslator) and
//                shown next to what was said, to copy, insert or send
// Nothing is typed into a page or submitted without the person pressing a
// button for it, and Insert only types: it never presses Enter.

import { formatDuration, SegmentTranslator, SPEECH_LANGS, type EndReason, type ListenSession, type SpeechProvider, type TranslateFn, type Translated, type VoiceMode } from '../../vendor/secretary/core/speech';
import type { InsertResult } from '../chrome/dictate';

export interface VoicePrefs {
  mode: VoiceMode;
  lang: string;
  to: string;
  continuous: boolean;
}

export interface VoiceDeps {
  t: (key: string, ...subs: string[]) => string;
  speech: SpeechProvider;
  translate: TranslateFn;
  /** The panel's UI language, for the default speech language. */
  uiLang: string;
  input: HTMLTextAreaElement;
  log: HTMLElement;
  bar: HTMLElement;
  mic: HTMLButtonElement;
  /** Sends the message box to Hibi (command mode). */
  send: () => void;
  /** Whether Hibi is working on a task now. */
  busy: () => boolean;
  insert: (text: string) => Promise<InsertResult>;
  copy: (text: string) => Promise<void>;
  /** Opens the page where Chrome asks for the microphone. */
  micSetup: () => void;
  load: () => Promise<Partial<VoicePrefs>>;
  save: (p: VoicePrefs) => Promise<void>;
}

/** Names shown for each speech language, in that language. */
export const LANG_NAMES: Record<string, string> = {
  'zh-TW': '繁體中文',
  'zh-CN': '简体中文',
  'en-US': 'English',
  'ja-JP': '日本語',
  'ko-KR': '한국어',
};

const MODES: VoiceMode[] = ['command', 'dictation', 'translation'];
const MODE_KEY: Record<VoiceMode, string> = { command: 'voiceCommand', dictation: 'voiceDictation', translation: 'voiceTranslation' };
/** Holding the mic button longer than this means push-to-talk. */
const HOLD_MS = 450;

/** The speech language that fits a UI language ("zh-TW" for zh-Hant, "en-US" otherwise). */
export function defaultLang(ui: string): string {
  const [base, region] = ui.split(/[-_]/);
  if (base === 'zh') return region === 'CN' || region === 'SG' || region === 'Hans' ? 'zh-CN' : 'zh-TW';
  return SPEECH_LANGS.find((l) => l.startsWith(base + '-')) ?? 'en-US';
}

export function prefsFrom(saved: Partial<VoicePrefs>, ui: string): VoicePrefs {
  const lang = saved.lang && LANG_NAMES[saved.lang] ? saved.lang : defaultLang(ui);
  const fallbackTo = lang === 'en-US' ? (defaultLang(ui) === 'en-US' ? 'zh-TW' : defaultLang(ui)) : 'en-US';
  return {
    mode: saved.mode && MODES.includes(saved.mode) ? saved.mode : 'command',
    lang,
    to: saved.to && LANG_NAMES[saved.to] && saved.to !== lang ? saved.to : fallbackTo,
    continuous: saved.continuous === true,
  };
}

function iconButton(t: VoiceDeps['t'], key: string, svg: string, cls = 'icon small'): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.title = t(key);
  b.dataset.tip = t(key);
  b.setAttribute('aria-label', t(key));
  b.innerHTML = svg;
  return b;
}

const SVG = {
  keep: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
  cancel: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
  loop: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 12a7 7 0 0 1 12-5l2 2M20 12a7 7 0 0 1-12 5l-2-2M18 4v5h-5M6 20v-5h5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  insert: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 5h16M4 19h16M12 8v8M8 12l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  copy: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  use: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 12l16-8-6 16-2-7z" fill="currentColor"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
};

const INSERT_NOTE: Record<InsertResult, string> = {
  ok: 'dictInserted',
  none: 'dictNoField',
  private: 'dictPrivate',
  signin: 'dictSignin',
  off: 'dictSiteOff',
};

const END_NOTE: Partial<Record<EndReason, string>> = {
  denied: 'voiceDenied',
  unsupported: 'voiceUnsupported',
  network: 'voiceNetwork',
  error: 'voiceError',
};

export class Voice {
  prefs: VoicePrefs;
  private session: ListenSession | null = null;
  private heard: string[] = [];
  private card: HTMLElement | null = null;
  private translator: SegmentTranslator;
  private pressedAt = 0;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private opts: HTMLElement;
  private live: HTMLElement;
  private partial: HTMLElement;
  private clock: HTMLElement;
  private menu: HTMLElement | null = null;

  constructor(private d: VoiceDeps) {
    this.prefs = prefsFrom({}, d.uiLang);
    this.translator = new SegmentTranslator(d.translate, {
      to: () => this.prefs.to,
      from: () => this.prefs.lang,
      onResult: (r) => this.showTranslation(r),
    });
    d.mic.title = d.t('voiceStart');
    d.mic.dataset.tip = d.t('voiceStart');
    d.mic.setAttribute('aria-label', d.t('voiceStart'));
    d.mic.setAttribute('aria-pressed', 'false');
    d.bar.hidden = true;
    d.bar.replaceChildren();
    this.opts = document.createElement('div');
    this.opts.className = 'voice-opts';
    this.live = document.createElement('div');
    this.live.className = 'voice-live';
    this.live.hidden = true;
    this.live.setAttribute('aria-live', 'polite');
    const dot = document.createElement('span');
    dot.className = 'rec';
    this.clock = document.createElement('span');
    this.clock.className = 'clock';
    this.partial = document.createElement('span');
    this.partial.className = 'partial';
    const keep = iconButton(d.t, 'voiceStop', SVG.keep, 'icon small primary');
    keep.addEventListener('click', () => this.stop());
    const cancel = iconButton(d.t, 'voiceCancel', SVG.cancel);
    cancel.addEventListener('click', () => this.cancel());
    this.live.append(dot, this.clock, this.partial, keep, cancel);
    d.bar.append(this.opts, this.live);
    this.renderOpts();

    if (!d.speech.available()) {
      d.mic.disabled = true;
      d.mic.title = d.t('voiceUnsupported');
      d.mic.dataset.tip = d.mic.title;
    }
    d.mic.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (this.session) return this.stop();
      this.pressedAt = Date.now();
      this.start();
    });
    d.mic.addEventListener('pointerup', () => {
      if (this.session && this.pressedAt && Date.now() - this.pressedAt > HOLD_MS) this.stop();
      this.pressedAt = 0;
    });
    // Keyboard: Enter or Space start and stop.
    d.mic.addEventListener('click', (e) => {
      if (e.detail !== 0) return;
      if (this.session) this.stop();
      else this.start();
    });
    d.load().then(
      (p) => {
        this.prefs = prefsFrom(p, d.uiLang);
        this.renderOpts();
      },
      () => undefined,
    );
  }

  get listening(): boolean {
    return this.session !== null;
  }

  /** Starts listening with the current settings. */
  start(): void {
    if (this.session || !this.d.speech.available()) return;
    this.closeMenu();
    this.d.bar.hidden = false;
    this.heard = [];
    this.card = null;
    this.translator.reset();
    this.setListening(true);
    this.session = this.d.speech.listen({
      lang: this.prefs.lang,
      continuous: this.prefs.continuous,
      onPartial: (text) => {
        this.partial.textContent = text || (this.heard.length ? '' : this.d.t('voiceListening'));
      },
      onFinal: (text) => this.onFinal(text),
      onEnd: (why) => this.onEnd(why),
    });
    this.partial.textContent = this.d.t('voiceListening');
    this.clock.textContent = formatDuration(0);
    const started = this.session.startedAt;
    this.ticker = setInterval(() => (this.clock.textContent = formatDuration(Date.now() - started)), 500);
  }

  /** Stops and keeps what was said. */
  stop(): void {
    this.session?.stop();
  }

  /** Stops and drops what was not finished. */
  cancel(): void {
    this.session?.cancel();
  }

  private setListening(on: boolean): void {
    this.d.mic.classList.toggle('on', on);
    this.d.mic.setAttribute('aria-pressed', String(on));
    const key = on ? 'voiceStop' : 'voiceStart';
    this.d.mic.title = this.d.t(key);
    this.d.mic.dataset.tip = this.d.mic.title;
    this.d.mic.setAttribute('aria-label', this.d.mic.title);
    this.live.hidden = !on;
    for (const b of this.opts.querySelectorAll('button')) b.disabled = on;
  }

  private onFinal(text: string): void {
    this.heard.push(text);
    if (this.prefs.mode === 'dictation') this.dictationCard().querySelector('.said')!.textContent = this.heard.join(' ');
    if (this.prefs.mode === 'translation') this.translator.push(text);
  }

  private onEnd(why: EndReason): void {
    clearInterval(this.ticker);
    this.session = null;
    this.setListening(false);
    this.partial.textContent = '';
    const text = this.heard.join(' ').trim();
    const note = END_NOTE[why];
    if (note) this.note(note, why === 'denied');
    else if (!text && why === 'silence') this.note('voiceNothing');
    if (this.prefs.mode === 'translation') {
      if (why === 'cancelled') this.translator.reset();
      else void this.translator.flush();
      return;
    }
    if (this.prefs.mode === 'dictation') {
      if (this.card) this.cardActions(this.card, text, false);
      return;
    }
    // Command: the words go into the message box and, unless the person
    // cancelled or Hibi is still busy, are sent.
    if (!text || why === 'cancelled') return;
    const box = this.d.input;
    box.value = box.value.trim() ? `${box.value.trim()} ${text}` : text;
    if (!this.d.busy() && (why === 'stopped' || why === 'silence' || why === 'limit')) this.d.send();
    else box.focus();
  }

  private dictationCard(): HTMLElement {
    if (this.card) return this.card;
    const card = document.createElement('div');
    card.className = 'msg voicecard';
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = this.d.t('voiceDictation');
    const said = document.createElement('div');
    said.className = 'said';
    card.append(label, said);
    this.d.log.append(card);
    card.scrollIntoView?.({ block: 'end' });
    this.card = card;
    return card;
  }

  private showTranslation(r: Translated): void {
    const card = document.createElement('div');
    card.className = 'msg voicecard';
    card.lang = r.to;
    const said = document.createElement('div');
    said.className = 'source';
    said.lang = r.from;
    said.textContent = r.source;
    const out = document.createElement('div');
    out.className = 'said';
    card.append(said, out);
    if (r.error) {
      out.textContent = this.d.t('translateFailed');
      out.classList.add('failed');
    } else {
      out.textContent = r.text;
      this.cardActions(card, r.text, true);
    }
    this.d.log.append(card);
    card.scrollIntoView?.({ block: 'end' });
  }

  /** Insert, copy and (for translations) send-as-message, or discard. */
  private cardActions(card: HTMLElement, text: string, translated: boolean): void {
    if (!text) {
      card.remove();
      return;
    }
    const row = document.createElement('div');
    row.className = 'voice-actions';
    const status = document.createElement('span');
    status.className = 'status';
    const insert = iconButton(this.d.t, 'dictInsert', SVG.insert);
    insert.addEventListener('click', async () => {
      const res = await this.d.insert(text).catch((): InsertResult => 'none');
      status.textContent = this.d.t(INSERT_NOTE[res]);
      card.dataset.state = res === 'ok' ? 'inserted' : '';
    });
    const copy = iconButton(this.d.t, 'dictCopy', SVG.copy);
    copy.addEventListener('click', async () => {
      await this.d.copy(text);
      status.textContent = this.d.t('dictCopied');
    });
    row.append(insert, copy);
    if (translated) {
      const use = iconButton(this.d.t, 'dictUse', SVG.use);
      use.addEventListener('click', () => {
        this.d.input.value = text;
        this.d.input.focus();
      });
      row.append(use);
    } else {
      const drop = iconButton(this.d.t, 'dictDiscard', SVG.cancel);
      drop.addEventListener('click', () => card.remove());
      row.append(drop);
    }
    row.append(status);
    card.append(row);
  }

  private note(key: string, withSetup = false): void {
    const n = document.createElement('div');
    n.className = 'msg note';
    n.textContent = this.d.t(key);
    if (withSetup) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'link';
      b.textContent = this.d.t('voiceAllowMic');
      b.addEventListener('click', () => this.d.micSetup());
      n.append(' ', b);
    }
    this.d.log.append(n);
    n.scrollIntoView?.({ block: 'end' });
  }

  private set(p: Partial<VoicePrefs>): void {
    this.prefs = { ...this.prefs, ...p };
    if (this.prefs.to === this.prefs.lang) this.prefs.to = prefsFrom({ lang: this.prefs.lang }, this.d.uiLang).to;
    void this.d.save(this.prefs).catch(() => undefined);
    this.renderOpts();
  }

  private renderOpts(): void {
    const t = this.d.t;
    const group = document.createElement('div');
    group.className = 'modes';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', t('voiceModeLabel'));
    for (const m of MODES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mode';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(this.prefs.mode === m));
      b.textContent = t(MODE_KEY[m]);
      b.title = t(MODE_KEY[m] + 'Tip');
      b.dataset.tip = b.title;
      b.addEventListener('click', () => this.set({ mode: m }));
      group.append(b);
    }
    const langs = document.createElement('div');
    langs.className = 'langs';
    langs.append(this.langButton('voiceLang', this.prefs.lang, (lang) => this.set({ lang })));
    if (this.prefs.mode === 'translation') {
      const arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = '→';
      arrow.setAttribute('aria-hidden', 'true');
      langs.append(arrow, this.langButton('voiceTo', this.prefs.to, (to) => this.set({ to })));
    }
    const loop = iconButton(t, 'voiceKeepListening', SVG.loop);
    loop.setAttribute('aria-pressed', String(this.prefs.continuous));
    loop.classList.toggle('on', this.prefs.continuous);
    loop.addEventListener('click', () => this.set({ continuous: !this.prefs.continuous }));
    const close = iconButton(t, 'voiceClose', SVG.close);
    close.addEventListener('click', () => {
      this.cancel();
      this.closeMenu();
      this.d.bar.hidden = true;
    });
    langs.append(loop, close);
    this.opts.replaceChildren(group, langs);
    for (const b of this.opts.querySelectorAll('button')) b.disabled = this.listening;
  }

  /** A language button that opens a short list (no native select). */
  private langButton(key: string, value: string, pick: (lang: string) => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lang';
    b.textContent = LANG_NAMES[value] ?? value;
    b.title = this.d.t(key);
    b.dataset.tip = b.title;
    b.setAttribute('aria-label', `${this.d.t(key)}: ${b.textContent}`);
    b.setAttribute('aria-haspopup', 'listbox');
    b.addEventListener('click', () => {
      const open = this.menu?.dataset.for === key;
      this.closeMenu();
      if (open) return;
      const list = document.createElement('div');
      list.className = 'langmenu';
      list.dataset.for = key;
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', this.d.t(key));
      for (const l of SPEECH_LANGS) {
        const o = document.createElement('button');
        o.type = 'button';
        o.setAttribute('role', 'option');
        o.setAttribute('aria-selected', String(l === value));
        o.lang = l;
        o.textContent = LANG_NAMES[l];
        o.addEventListener('click', () => {
          this.closeMenu();
          pick(l);
        });
        list.append(o);
      }
      this.menu = list;
      this.d.bar.append(list);
      (list.querySelector('[aria-selected="true"]') as HTMLElement | null)?.focus();
    });
    return b;
  }

  private closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
  }
}
