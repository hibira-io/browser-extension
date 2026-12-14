import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenOptions, SpeechProvider } from '../vendor/secretary/core/speech';
import { defaultLang, prefsFrom, speakable, TURN_PAUSE_MS, Voice, type Speaker, type VoiceDeps, type VoicePrefs } from '../src/panel/voice';

class FakeSpeech implements SpeechProvider {
  readonly id = 'fake';
  last: ListenOptions | null = null;
  count = 0;
  available() {
    return true;
  }
  listen(o: ListenOptions) {
    this.last = o;
    this.count++;
    let done = false;
    const end = (why: 'stopped' | 'cancelled') => {
      if (done) return;
      done = true;
      o.onEnd(why);
    };
    return { startedAt: Date.now(), stop: () => end('stopped'), cancel: () => end('cancelled') };
  }
}

class FakeSpeaker implements Speaker {
  said: string[] = [];
  finish: (() => void) | null = null;
  available() {
    return true;
  }
  speak(text: string) {
    this.said.push(text);
    return new Promise<void>((r) => (this.finish = r));
  }
  cancel() {
    this.finish?.();
  }
}

let speech: FakeSpeech;
let speaker: FakeSpeaker;
let deps: VoiceDeps;
let asked: string[];
let busy: boolean;
let saved: VoicePrefs | null;

function setup(prefs: Partial<VoicePrefs> = {}) {
  document.body.innerHTML =
    '<main id="log"></main><section id="bar"></section><form id="f"><textarea id="in"></textarea><button type="button" id="talk"></button><button type="button" id="mic"></button><button type="button" id="lang"></button></form>';
  speech = new FakeSpeech();
  speaker = new FakeSpeaker();
  asked = [];
  busy = false;
  saved = null;
  deps = {
    t: (k, ...s) => [k, ...s].join(':'),
    speech,
    speaker,
    uiLang: 'zh-TW',
    input: document.getElementById('in') as HTMLTextAreaElement,
    log: document.getElementById('log')!,
    bar: document.getElementById('bar')!,
    mic: document.getElementById('mic') as HTMLButtonElement,
    talk: document.getElementById('talk') as HTMLButtonElement,
    langBtn: document.getElementById('lang') as HTMLButtonElement,
    menuHost: document.getElementById('f')!,
    ask: async (text) => {
      asked.push(text);
    },
    busy: () => busy,
    micSetup: vi.fn(),
    load: async () => prefs,
    save: async (p) => void (saved = p),
  };
  return new Voice(deps);
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => vi.useRealTimers());

describe('voice prefs', () => {
  it('follows Chrome’s language unless the person picked one', () => {
    expect(defaultLang('zh-TW')).toBe('zh-TW');
    expect(defaultLang('zh_CN')).toBe('zh-CN');
    expect(defaultLang('ja')).toBe('ja-JP');
    expect(defaultLang('th')).toBe('en-US');
    expect(prefsFrom({})).toEqual({ lang: '' });
    expect(prefsFrom({ lang: 'xx' })).toEqual({ lang: '' });
    expect(prefsFrom({ lang: 'ko-KR' })).toEqual({ lang: 'ko-KR' });
  });

  it('reads replies without Markdown or links', () => {
    expect(speakable('**Done.** See [the order](https://x.test/1) at https://x.test/2\n```js\nx\n```')).toBe('Done. See the order at');
  });
});

describe('dictate', () => {
  it('fills the message box through pauses and never sends', async () => {
    const v = setup();
    await tick();
    deps.input.value = 'Hi';
    deps.mic.click();
    expect(speech.last?.lang).toBe('zh-TW');
    expect(speech.last?.continuous).toBe(true);
    expect(speech.last?.silenceMs).toBeGreaterThan(60_000);
    expect(deps.mic.getAttribute('aria-pressed')).toBe('true');
    speech.last!.onPartial('幫我');
    expect(deps.input.value).toBe('Hi 幫我');
    speech.last!.onFinal('幫我把訂單匯出');
    speech.last!.onFinal('明天出貨');
    expect(deps.input.value).toBe('Hi 幫我把訂單匯出 明天出貨');
    deps.mic.click();
    expect(v.listening).toBe(false);
    expect(deps.input.value).toBe('Hi 幫我把訂單匯出 明天出貨');
    expect(asked).toEqual([]);
  });

  it('cancel puts the box back; sending stops the mic and keeps the words', async () => {
    const v = setup();
    await tick();
    deps.input.value = 'before';
    v.dictate();
    speech.last!.onFinal('hello');
    v.cancel();
    expect(deps.input.value).toBe('before');
    v.dictate();
    speech.last!.onFinal('send me');
    v.detach();
    expect(v.listening).toBe(false);
    expect(deps.input.value).toBe('before send me');
  });

  it('denied microphone offers the setup page', async () => {
    const v = setup();
    await tick();
    v.dictate();
    speech.last!.onEnd('denied');
    expect(v.listening).toBe(false);
    expect(deps.log.querySelector('.note')!.textContent).toContain('voiceDenied');
    (deps.log.querySelector('.note button') as HTMLButtonElement).click();
    expect(deps.micSetup).toHaveBeenCalled();
  });

  it('the arrow picks a speech language and remembers it', async () => {
    const v = setup();
    await tick();
    deps.langBtn.click();
    const auto = deps.menuHost.querySelector('[data-lang="auto"]')!;
    expect(auto.textContent).toBe('voiceLangAuto:繁體中文');
    expect(auto.getAttribute('aria-selected')).toBe('true');
    (deps.menuHost.querySelector('[role="option"][lang="ja-JP"]') as HTMLButtonElement).click();
    expect(saved).toEqual({ lang: 'ja-JP' });
    expect(v.lang).toBe('ja-JP');
    v.dictate();
    expect(speech.last?.lang).toBe('ja-JP');
  });
});

describe('talk to Hibi', () => {
  it('sends after a short quiet, says the reply, then listens again', async () => {
    vi.useFakeTimers();
    const v = setup();
    await vi.advanceTimersByTimeAsync(0);
    deps.talk.click();
    expect(v.kind).toBe('talk');
    expect(deps.talk.getAttribute('aria-pressed')).toBe('true');
    speech.last!.onPartial('訂單');
    speech.last!.onFinal('訂單 1042 出貨了嗎');
    await vi.advanceTimersByTimeAsync(TURN_PAUSE_MS - 100);
    expect(asked).toEqual([]);
    speech.last!.onFinal('今天');
    await vi.advanceTimersByTimeAsync(TURN_PAUSE_MS + 10);
    expect(asked).toEqual(['訂單 1042 出貨了嗎 今天']);
    expect(deps.input.value).toBe('');
    const listens = speech.count;
    v.reply('**已出貨**，追蹤 [連結](https://x.test)');
    expect(speaker.said).toEqual(['已出貨 ，追蹤 連結']);
    await vi.advanceTimersByTimeAsync(0);
    expect(speech.count).toBe(listens);
    speaker.finish!();
    await vi.advanceTimersByTimeAsync(0);
    expect(speech.count).toBe(listens + 1);
    expect(v.kind).toBe('talk');
    deps.talk.click();
    expect(v.listening).toBe(false);
  });

  it('waits while Hibi is busy and ignores replies when off', async () => {
    const v = setup();
    await tick();
    v.reply('not spoken');
    expect(speaker.said).toEqual([]);
    busy = true;
    v.startTalk();
    expect(speech.count).toBe(0);
    v.cancel();
    expect(v.listening).toBe(false);
  });
});
