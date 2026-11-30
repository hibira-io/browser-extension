import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenOptions, SpeechProvider } from '../vendor/secretary/core/speech';
import { defaultLang, prefsFrom, Voice, type VoiceDeps, type VoicePrefs } from '../src/panel/voice';

class FakeSpeech implements SpeechProvider {
  readonly id = 'fake';
  last: ListenOptions | null = null;
  available() {
    return true;
  }
  listen(o: ListenOptions) {
    this.last = o;
    return { startedAt: Date.now(), stop: () => o.onEnd('stopped'), cancel: () => o.onEnd('cancelled') };
  }
}

let speech: FakeSpeech;
let deps: VoiceDeps;
let sent: string[];
let saved: VoicePrefs | null;

function setup(prefs: Partial<VoicePrefs> = {}, over: Partial<VoiceDeps> = {}) {
  document.body.innerHTML = '<main id="log"></main><section id="bar"></section><textarea id="in"></textarea><button id="mic"></button>';
  speech = new FakeSpeech();
  sent = [];
  saved = null;
  deps = {
    t: (k) => k,
    speech,
    translate: async ({ text, to }) => ({ text: `[${to}] ${text}`, from: 'zh-TW', to }),
    uiLang: 'zh-TW',
    input: document.getElementById('in') as HTMLTextAreaElement,
    log: document.getElementById('log')!,
    bar: document.getElementById('bar')!,
    mic: document.getElementById('mic') as HTMLButtonElement,
    send: () => sent.push(deps.input.value),
    busy: () => false,
    insert: vi.fn(async () => 'ok' as const),
    copy: vi.fn(async () => undefined),
    micSetup: vi.fn(),
    load: async () => prefs,
    save: async (p) => void (saved = p),
    ...over,
  };
  return new Voice(deps);
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => vi.useRealTimers());

describe('voice prefs', () => {
  it('picks the speech language from the UI language', () => {
    expect(defaultLang('zh-TW')).toBe('zh-TW');
    expect(defaultLang('zh_CN')).toBe('zh-CN');
    expect(defaultLang('ja')).toBe('ja-JP');
    expect(defaultLang('th')).toBe('en-US');
    expect(prefsFrom({}, 'zh-TW')).toEqual({ mode: 'command', lang: 'zh-TW', to: 'en-US', continuous: false });
    expect(prefsFrom({ lang: 'en-US', to: 'en-US' }, 'ja').to).toBe('ja-JP');
  });
});

describe('voice in the panel', () => {
  it('command: what was said goes into the message box and is sent', async () => {
    const v = setup();
    await tick();
    v.start();
    expect(speech.last?.lang).toBe('zh-TW');
    expect(deps.mic.getAttribute('aria-pressed')).toBe('true');
    speech.last!.onFinal('幫我把訂單匯出');
    v.stop();
    expect(sent).toEqual(['幫我把訂單匯出']);
    expect(v.listening).toBe(false);
  });

  it('command: cancel sends nothing, and a busy Hibi waits', async () => {
    const v = setup();
    await tick();
    v.start();
    speech.last!.onFinal('hello');
    v.cancel();
    expect(sent).toEqual([]);
    const w = setup({}, { busy: () => true });
    await tick();
    w.start();
    speech.last!.onFinal('next');
    w.stop();
    expect(sent).toEqual([]);
    expect(deps.input.value).toBe('next');
  });

  it('dictation: waits in a card, and inserts only on Insert', async () => {
    const v = setup({ mode: 'dictation' });
    await tick();
    v.start();
    speech.last!.onFinal('first line');
    speech.last!.onFinal('second');
    v.stop();
    const card = deps.log.querySelector('.voicecard')!;
    expect(card.querySelector('.said')!.textContent).toBe('first line second');
    expect(deps.insert).not.toHaveBeenCalled();
    (card.querySelector('[aria-label="dictInsert"]') as HTMLButtonElement).click();
    await tick();
    expect(deps.insert).toHaveBeenCalledWith('first line second');
    expect(card.querySelector('.status')!.textContent).toBe('dictInserted');
    expect(sent).toEqual([]);
  });

  it('translation: finished sentences are translated in order, never sent', async () => {
    const v = setup({ mode: 'translation', lang: 'zh-TW', to: 'ja-JP' });
    await tick();
    v.start();
    speech.last!.onFinal('你好');
    v.stop();
    await tick();
    await tick();
    const card = deps.log.querySelector('.voicecard')!;
    expect(card.querySelector('.source')!.textContent).toBe('你好');
    expect(card.querySelector('.said')!.textContent).toBe('[ja] 你好');
    (card.querySelector('[aria-label="dictUse"]') as HTMLButtonElement).click();
    expect(deps.input.value).toBe('[ja] 你好');
    expect(sent).toEqual([]);
  });

  it('denied microphone offers the setup page', async () => {
    const v = setup();
    await tick();
    v.start();
    speech.last!.onEnd('denied');
    const link = deps.log.querySelector('.note button') as HTMLButtonElement;
    expect(deps.log.querySelector('.note')!.textContent).toContain('voiceDenied');
    link.click();
    expect(deps.micSetup).toHaveBeenCalled();
  });

  it('remembers the chosen mode and language', async () => {
    const v = setup();
    await tick();
    (deps.bar.querySelectorAll('[role="radio"]')[2] as HTMLButtonElement).click();
    expect(saved?.mode).toBe('translation');
    (deps.bar.querySelector('.lang') as HTMLButtonElement).click();
    (deps.bar.querySelector('[role="option"][lang="ko-KR"]') as HTMLButtonElement).click();
    expect(saved?.lang).toBe('ko-KR');
    expect(v.prefs.to).toBe('en-US');
  });
});
