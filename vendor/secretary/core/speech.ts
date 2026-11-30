// Speech input with a provider in between, so the panel and a paired phone
// can use the browser's own recognition today and a server-side streaming
// one (Amazon Transcribe) later, without changing how they listen.
//
// Three uses of what was said: a command (sent to the agent as the person's
// instruction), dictation (put into the page field the person chose) and
// translation (shown, and optionally used, in another language). Only
// finished segments are translated (SegmentTranslator), so a sentence is
// translated once and the text does not flicker.

/** What the words are for. */
export type VoiceMode = 'command' | 'dictation' | 'translation';

/** Languages offered for speech and translation; more can be passed in. */
export const SPEECH_LANGS = ['zh-TW', 'zh-CN', 'en-US', 'ja-JP', 'ko-KR'] as const;

/** The language part a translation call takes ("ja-JP" → "ja"; Chinese keeps its script). */
export function translationTag(lang: string): string {
  const [base, region] = lang.split('-');
  if (base === 'zh') return region === 'CN' || region === 'SG' || region === 'Hans' ? 'zh-CN' : 'zh-TW';
  return base.toLowerCase();
}

export interface ListenOptions {
  /** BCP 47 language of the speech. */
  lang: string;
  /** Keep listening across pauses (continuous conversation) instead of stopping after one utterance (push-to-talk). */
  continuous: boolean;
  /** Stops after this much silence, in ms (continuous mode; default 8000). */
  silenceMs?: number;
  /** Stops after this long in any case, in ms (default 120000). */
  maxMs?: number;
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onEnd: (reason: EndReason) => void;
}

export type EndReason = 'stopped' | 'cancelled' | 'silence' | 'limit' | 'denied' | 'unsupported' | 'network' | 'error';

export interface ListenSession {
  /** Stops and keeps what was said. */
  stop(): void;
  /** Stops and drops what was not finished. */
  cancel(): void;
  /** When it started (for the duration shown). */
  readonly startedAt: number;
}

export interface SpeechProvider {
  readonly id: string;
  available(): boolean;
  listen(opts: ListenOptions): ListenSession;
}

interface Recognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** The browser's own recognition (Chrome, Edge, Safari). */
export class BrowserSpeech implements SpeechProvider {
  readonly id = 'browser';
  constructor(private make: () => RecognitionCtor | null = recognitionCtor) {}

  available(): boolean {
    return this.make() !== null;
  }

  listen(o: ListenOptions): ListenSession {
    const C = this.make();
    const startedAt = Date.now();
    if (!C) {
      queueMicrotask(() => o.onEnd('unsupported'));
      return { stop: () => undefined, cancel: () => undefined, startedAt };
    }
    let ended = false;
    let wanted: EndReason | null = null;
    let heard = Date.now();
    let r: Recognition;
    const finish = (why: EndReason) => {
      if (ended) return;
      ended = true;
      clearInterval(watch);
      o.onEnd(why);
    };
    const start = () => {
      r = new C();
      r.lang = o.lang;
      r.interimResults = true;
      r.continuous = o.continuous;
      r.onresult = (e) => {
        heard = Date.now();
        let partial = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            if (text.trim()) o.onFinal(text.trim());
          } else partial += text;
        }
        o.onPartial(partial);
      };
      r.onerror = (e) => {
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        wanted = e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'denied' : e.error === 'network' ? 'network' : 'error';
      };
      r.onend = () => {
        // Chrome ends a session after a pause even in continuous mode:
        // start again until the person stops, the silence limit or an error.
        if (!wanted && o.continuous && !ended) {
          try {
            start();
            return;
          } catch {
            wanted = 'error';
          }
        }
        finish(wanted ?? 'stopped');
      };
      r.start();
    };
    const silenceMs = o.silenceMs ?? 8000;
    const maxMs = o.maxMs ?? 120_000;
    const watch = setInterval(() => {
      const now = Date.now();
      if (now - startedAt > maxMs) wanted = 'limit';
      else if (o.continuous && now - heard > silenceMs) wanted = 'silence';
      else return;
      r.stop();
    }, 500);
    try {
      start();
    } catch {
      queueMicrotask(() => finish('error'));
    }
    return {
      startedAt,
      stop: () => {
        wanted = 'stopped';
        r?.stop();
      },
      cancel: () => {
        wanted = 'cancelled';
        o.onPartial('');
        r?.abort();
      },
    };
  }
}

/** One translated segment, in the order it was said. */
export interface Translated {
  seq: number;
  source: string;
  text: string;
  from: string;
  to: string;
  error?: string;
}

export type TranslateFn = (req: { text: string; to: string; from?: string }) => Promise<{ text: string; from: string; to: string }>;

/**
 * Translates finished segments, in order, joining segments that arrive
 * within debounceMs into one call (fewer calls, better sentences). Results
 * come back through onResult in the order the segments were said.
 */
export class SegmentTranslator {
  private seq = 0;
  private pending: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private translate: TranslateFn,
    private opts: { to: () => string; from: () => string; debounceMs?: number; onResult: (t: Translated) => void },
  ) {}

  /** A finished segment. */
  push(text: string): void {
    const s = text.trim();
    if (!s) return;
    this.pending.push(s);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.opts.debounceMs ?? 600);
  }

  /** Sends what is waiting now (when the person stops talking). */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.pending.length) return this.chain;
    const source = this.pending.join(' ');
    this.pending = [];
    const seq = ++this.seq;
    const to = translationTag(this.opts.to());
    const fromLang = this.opts.from();
    const from = fromLang ? translationTag(fromLang) : undefined;
    const call = this.translate({ text: source, to, from }).then(
      (r) => ({ seq, source, text: r.text, from: r.from || from || '', to }),
      (e: unknown) => ({ seq, source, text: '', from: from ?? '', to, error: e instanceof Error ? e.message : String(e) }),
    );
    this.chain = this.chain.then(async () => this.opts.onResult(await call));
    return this.chain;
  }

  /** Drops what was not sent yet. */
  reset(): void {
    clearTimeout(this.timer);
    this.pending = [];
  }
}

/** "1:05" for the recording time. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
