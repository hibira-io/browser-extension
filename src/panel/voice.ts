// Voice in the side panel, like Claude in Chrome: two buttons next to the
// message box.
//   Dictate       (mic) the words appear in the message box as they are
//                 heard. It keeps listening through pauses until the person
//                 stops it or presses Send (sending stops the mic). Nothing
//                 is sent on its own.
//   Talk to Hibi  (waveform) a spoken conversation: when the person stops
//                 talking for a moment, what they said is sent; Hibi says its
//                 reply out loud and then listens again, until the person
//                 ends the conversation. Approvals still need a click.
// The speech language follows Chrome's language; the person can pick another
// one in the bar, and that choice is remembered.

import { formatDuration, SPEECH_LANGS, type EndReason, type ListenSession, type SpeechProvider } from '../../vendor/secretary/core/speech';

export type VoiceKind = 'dictate' | 'talk';

export interface VoicePrefs {
  /** A speech language the person picked, or '' to follow Chrome. */
  lang: string;
}

export interface Speaker {
  available(): boolean;
  /** Says the text; resolves when it is done or was cut off. */
  speak(text: string, lang: string): Promise<void>;
  /** Stops speaking now. */
  cancel(): void;
}

export interface VoiceDeps {
  t: (key: string, ...subs: string[]) => string;
  speech: SpeechProvider;
  speaker: Speaker;
  /** Chrome's UI language, for the speech language. */
  uiLang: string;
  input: HTMLTextAreaElement;
  log: HTMLElement;
  bar: HTMLElement;
  mic: HTMLButtonElement;
  talk: HTMLButtonElement;
  /** The small arrow next to the mic: picks the speech language. */
  langBtn: HTMLButtonElement;
  /** Where the language list opens (the message box). */
  menuHost: HTMLElement;
  /** Sends text to Hibi as the person's message; resolves when Hibi is done. */
  ask: (text: string) => Promise<void>;
  /** Whether Hibi is working on a task now. */
  busy: () => boolean;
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

/** Listening ends on its own only after this long. */
const LISTEN_MAX_MS = 15 * 60_000;
/** Talk to Hibi: this much quiet after speech ends the person's turn. */
export const TURN_PAUSE_MS = 1400;
/** Talk to Hibi: the conversation ends after this long with nothing said. */
const TALK_IDLE_MS = 60_000;

/** The speech language that fits a UI language ("zh-TW" for zh-Hant, "en-US" otherwise). */
export function defaultLang(ui: string): string {
  const [base, region] = ui.split(/[-_]/);
  if (base === 'zh') return region === 'CN' || region === 'SG' || region === 'Hans' ? 'zh-CN' : 'zh-TW';
  return SPEECH_LANGS.find((l) => l.startsWith(base + '-')) ?? 'en-US';
}

export function prefsFrom(saved: Partial<VoicePrefs>): VoicePrefs {
  return { lang: saved.lang && LANG_NAMES[saved.lang] ? saved.lang : '' };
}

/** Text to read out loud: no Markdown marks, links or code blocks. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_`#>|~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The browser's own speech (speechSynthesis). */
export class BrowserSpeaker implements Speaker {
  available(): boolean {
    return typeof speechSynthesis !== 'undefined';
  }
  speak(text: string, lang: string): Promise<void> {
    if (!this.available() || !text) return Promise.resolve();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      speechSynthesis.speak(u);
    });
  }
  cancel(): void {
    if (this.available()) speechSynthesis.cancel();
  }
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
};

const END_NOTE: Partial<Record<EndReason, string>> = {
  denied: 'voiceDenied',
  unsupported: 'voiceUnsupported',
  network: 'voiceNetwork',
  error: 'voiceError',
};

type TalkState = 'listening' | 'working' | 'speaking';

export class Voice {
  prefs: VoicePrefs = { lang: '' };
  /** Which voice is on, if any. */
  kind: VoiceKind | null = null;
  private session: ListenSession | null = null;
  private heard: string[] = [];
  /** Dictate: the message box text from before listening started. */
  private boxBase = '';
  /** Set when sending took over the words; callbacks leave the box alone. */
  private detached = false;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private pause: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private talkState: TalkState | null = null;
  /** Talk to Hibi: replies waiting to be said, and the one being said. */
  private queue: string[] = [];
  private saying: Promise<void> | null = null;
  private live: HTMLElement;
  private status: HTMLElement;
  private partial: HTMLElement;
  private clock: HTMLElement;
  private keepBtn: HTMLButtonElement;
  private menu: HTMLElement | null = null;

  constructor(private d: VoiceDeps) {
    this.label(d.mic, 'voiceDictate');
    this.label(d.talk, 'voiceTalk');
    d.mic.setAttribute('aria-pressed', 'false');
    d.talk.setAttribute('aria-pressed', 'false');
    d.bar.hidden = true;
    d.bar.replaceChildren();
    this.live = document.createElement('div');
    this.live.className = 'voice-live';
    this.live.setAttribute('aria-live', 'polite');
    const dot = document.createElement('span');
    dot.className = 'rec';
    this.clock = document.createElement('span');
    this.clock.className = 'clock';
    this.status = document.createElement('span');
    this.status.className = 'state';
    this.partial = document.createElement('span');
    this.partial.className = 'partial';
    d.langBtn.addEventListener('click', () => this.toggleMenu());
    this.keepBtn = iconButton(d.t, 'voiceStop', SVG.keep, 'icon small primary');
    this.keepBtn.addEventListener('click', () => (this.kind === 'talk' ? this.interrupt() : this.stop()));
    const cancel = iconButton(d.t, 'voiceCancel', SVG.cancel);
    cancel.addEventListener('click', () => this.cancel());
    this.live.append(dot, this.clock, this.status, this.partial, this.keepBtn, cancel);
    d.bar.append(this.live);
    this.renderLang();

    if (!d.speech.available()) {
      for (const b of [d.mic, d.talk]) {
        b.disabled = true;
        this.label(b, 'voiceUnsupported');
      }
    }
    if (!d.speech.available()) d.langBtn.disabled = true;
    if (!d.speaker.available()) d.talk.hidden = true;
    d.mic.addEventListener('click', () => (this.kind === 'dictate' ? this.stop() : this.dictate()));
    d.talk.addEventListener('click', () => (this.kind === 'talk' ? this.cancel() : this.startTalk()));
    d.load().then(
      (p) => {
        this.prefs = prefsFrom(p);
        this.renderLang();
      },
      () => undefined,
    );
  }

  get listening(): boolean {
    return this.kind !== null;
  }

  /** The speech language now: the person's pick, or Chrome's. */
  get lang(): string {
    return this.prefs.lang || defaultLang(this.d.uiLang);
  }

  /** Dictate: words go into the message box until stopped or sent. */
  dictate(): void {
    if (this.kind || !this.d.speech.available()) return;
    this.kind = 'dictate';
    this.detached = false;
    this.boxBase = this.d.input.value.trim();
    this.open();
    this.listen();
  }

  /** Talk to Hibi: a spoken back-and-forth until the person ends it. */
  startTalk(): void {
    if (this.kind || !this.d.speech.available()) return;
    this.kind = 'talk';
    this.queue = [];
    this.open();
    if (this.d.busy()) this.setTalk('working');
    else this.listen();
  }

  /** Dictate: stops and keeps what was said. Talk: ends the person's turn now. */
  stop(): void {
    if (this.kind === 'talk') {
      if (this.talkState === 'listening') this.session?.stop();
      else this.close();
      return;
    }
    this.session?.stop();
  }

  /** Stops everything; dictation puts the message box back as it was. */
  cancel(): void {
    if (this.kind === 'talk') return this.close();
    this.session?.cancel();
  }

  /** The person is sending the message box: stop dictating and leave the
   *  box (which already holds what was said) to the send. */
  detach(): void {
    if (this.kind !== 'dictate' || !this.session) return;
    this.detached = true;
    this.session.cancel();
  }

  /** Hibi wrote a reply: in a conversation, say it out loud. */
  reply(text: string): void {
    if (this.kind !== 'talk') return;
    const s = speakable(text);
    if (!s) return;
    this.queue.push(s);
    this.setTalk('speaking');
    void this.drain();
  }

  /** Talk: cuts Hibi off (or ends the person's turn) and listens again. */
  private interrupt(): void {
    if (this.talkState === 'listening') return void this.session?.stop();
    if (this.talkState === 'speaking') {
      this.queue = [];
      this.d.speaker.cancel();
    }
  }

  private async drain(): Promise<void> {
    if (this.saying) return;
    while (this.kind === 'talk' && this.queue.length) {
      this.saying = this.d.speaker.speak(this.queue.shift()!, this.lang);
      await this.saying;
    }
    this.saying = null;
    if (this.kind === 'talk' && this.talkState === 'speaking') {
      if (this.d.busy()) this.setTalk('working');
      else this.listen();
    }
  }

  private open(): void {
    this.closeMenu();
    this.d.bar.hidden = false;
    this.d.bar.dataset.kind = this.kind ?? '';
    const btn = this.kind === 'talk' ? this.d.talk : this.d.mic;
    btn.classList.add('on');
    btn.setAttribute('aria-pressed', 'true');
    this.label(btn, this.kind === 'talk' ? 'voiceTalkEnd' : 'voiceStop');
    this.keepBtn.title = this.d.t(this.kind === 'talk' ? 'voiceTalkNext' : 'voiceStop');
    this.keepBtn.dataset.tip = this.keepBtn.title;
    this.keepBtn.setAttribute('aria-label', this.keepBtn.title);
    const startedAt = Date.now();
    this.clock.textContent = formatDuration(0);
    clearInterval(this.ticker);
    this.ticker = setInterval(() => (this.clock.textContent = formatDuration(Date.now() - startedAt)), 500);
  }

  private close(): void {
    const kind = this.kind;
    this.kind = null;
    this.talkState = null;
    this.queue = [];
    clearInterval(this.ticker);
    clearTimeout(this.pause);
    clearTimeout(this.idle);
    if (kind === 'talk') this.d.speaker.cancel();
    this.session?.cancel();
    this.session = null;
    this.closeMenu();
    this.d.bar.hidden = true;
    this.partial.textContent = '';
    this.status.textContent = '';
    for (const [b, key] of [
      [this.d.mic, 'voiceDictate'],
      [this.d.talk, 'voiceTalk'],
    ] as const) {
      b.classList.remove('on');
      b.setAttribute('aria-pressed', 'false');
      this.label(b, key);
    }
  }

  private setTalk(s: TalkState): void {
    this.talkState = s;
    this.d.bar.dataset.state = s;
    this.status.textContent = this.d.t(s === 'listening' ? 'voiceListening' : s === 'working' ? 'voiceTalkWorking' : 'voiceTalkSpeaking');
    if (s !== 'listening') this.partial.textContent = '';
  }

  private listen(): void {
    this.heard = [];
    if (this.kind === 'talk') {
      this.setTalk('listening');
      clearTimeout(this.idle);
      this.idle = setTimeout(() => this.close(), TALK_IDLE_MS);
    } else this.status.textContent = '';
    this.partial.textContent = this.kind === 'talk' ? '' : this.d.t('voiceListening');
    this.session = this.d.speech.listen({
      lang: this.lang,
      // Pauses never end listening: the person stops it, sends, or (in a
      // conversation) the turn ends after a short quiet.
      continuous: true,
      silenceMs: LISTEN_MAX_MS,
      maxMs: LISTEN_MAX_MS,
      onPartial: (text) => {
        this.partial.textContent = text || (this.heard.length || this.kind === 'talk' ? '' : this.d.t('voiceListening'));
        if (text) this.heardSomething();
        this.fillBox(text);
      },
      onFinal: (text) => {
        this.heard.push(text);
        this.heardSomething();
        this.fillBox();
      },
      onEnd: (why) => this.onEnd(why),
    });
  }

  /** Talk: each word heard restarts the short wait that ends the turn. */
  private heardSomething(): void {
    if (this.kind !== 'talk') return;
    clearTimeout(this.idle);
    clearTimeout(this.pause);
    this.pause = setTimeout(() => this.session?.stop(), TURN_PAUSE_MS);
  }

  /** Dictate: shows what was said so far in the message box. */
  private fillBox(partial = ''): void {
    if (this.kind !== 'dictate' || this.detached) return;
    const said = [...this.heard, partial].join(' ').replace(/\s+/g, ' ').trim();
    this.d.input.value = [this.boxBase, said].filter(Boolean).join(' ');
  }

  private onEnd(why: EndReason): void {
    clearTimeout(this.pause);
    this.session = null;
    const text = this.heard.join(' ').replace(/\s+/g, ' ').trim();
    const note = END_NOTE[why];
    if (note) {
      this.note(note, why === 'denied');
      if (this.kind === 'dictate' && !this.detached) this.fillBox();
      return this.close();
    }
    if (this.kind === 'dictate') {
      if (!this.detached) {
        if (why === 'cancelled') this.d.input.value = this.boxBase;
        else {
          this.fillBox();
          this.d.input.focus();
        }
      }
      return this.close();
    }
    if (this.kind !== 'talk' || why === 'cancelled') return;
    if (!text) return this.listen();
    this.setTalk('working');
    this.d.ask(text).then(
      () => this.afterTurn(),
      () => this.afterTurn(),
    );
  }

  /** Talk: Hibi finished; once its reply is said, listen again. */
  private afterTurn(): void {
    if (this.kind !== 'talk') return;
    if (this.saying || this.queue.length) return;
    this.listen();
  }

  private label(b: HTMLButtonElement, key: string): void {
    b.title = this.d.t(key);
    b.dataset.tip = b.title;
    b.setAttribute('aria-label', b.title);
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

  private renderLang(): void {
    const name = LANG_NAMES[this.lang] ?? this.lang;
    const b = this.d.langBtn;
    b.title = `${this.d.t('voiceLang')}: ${name}`;
    b.dataset.tip = b.title;
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-haspopup', 'listbox');
    b.setAttribute('aria-expanded', String(this.menu !== null));
  }

  /** The language list (no native select). "Chrome's language" comes first. */
  private toggleMenu(): void {
    if (this.menu) return this.closeMenu();
    const list = document.createElement('div');
    list.className = 'langmenu';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', this.d.t('voiceLang'));
    const auto = defaultLang(this.d.uiLang);
    const options: [string, string][] = [['', this.d.t('voiceLangAuto', LANG_NAMES[auto] ?? auto)], ...SPEECH_LANGS.map((l): [string, string] => [l, LANG_NAMES[l]])];
    for (const [value, name] of options) {
      const o = document.createElement('button');
      o.type = 'button';
      o.setAttribute('role', 'option');
      o.setAttribute('aria-selected', String(value === this.prefs.lang));
      o.dataset.lang = value || 'auto';
      if (value) o.lang = value;
      o.textContent = name;
      o.addEventListener('click', () => {
        this.closeMenu();
        this.pick(value);
      });
      list.append(o);
    }
    this.menu = list;
    this.d.menuHost.append(list);
    this.d.langBtn.setAttribute('aria-expanded', 'true');
    (list.querySelector('[aria-selected="true"]') as HTMLElement | null)?.focus();
  }

  private pick(lang: string): void {
    const changed = this.lang !== (lang || defaultLang(this.d.uiLang));
    this.prefs = { lang };
    void this.d.save(this.prefs).catch(() => undefined);
    this.renderLang();
    // Listening goes on in the new language.
    if (changed && this.session && (this.kind === 'dictate' || this.talkState === 'listening')) {
      const s = this.session;
      this.session = null;
      if (this.kind === 'dictate') this.boxBase = this.d.input.value.trim();
      const kind = this.kind;
      s.cancel();
      this.kind = kind;
      this.listen();
    }
  }

  private closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
    this.d.langBtn.setAttribute('aria-expanded', 'false');
  }
}
