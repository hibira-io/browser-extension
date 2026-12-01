// Voice in the browser: push-to-talk with the Web Speech API where the
// browser has it (Chrome, Edge, Safari), and answers read aloud with
// speechSynthesis, in the most natural voice the device has. Nothing
// leaves the browser for this but what the browser's own speech service
// hears or reads (its online voices send the answer's text to it); the
// microphone is asked for only when the person presses the mic button.

interface Recognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

type RecognitionCtor = new () => Recognition;

function ctor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const canListen = () => ctor() !== null;
export const canSpeak = () => typeof speechSynthesis !== 'undefined';

/** Listens until the person stops talking; onText gets the words so far. */
export function listen(lang: string, onText: (text: string, final: boolean) => void, onEnd: (err?: string) => void): () => void {
  const C = ctor();
  if (!C) {
    onEnd('unsupported');
    return () => undefined;
  }
  const r = new C();
  r.lang = lang;
  r.interimResults = true;
  r.continuous = false;
  let text = '';
  r.onresult = (e) => {
    text = Array.from(e.results)
      .map((x) => x[0].transcript)
      .join('');
    const last = e.results[e.results.length - 1];
    onText(text, !!last?.isFinal);
  };
  r.onerror = (e) => onEnd(e.error);
  r.onend = () => onEnd();
  r.start();
  return () => r.stop();
}

/** The parts of a SpeechSynthesisVoice that picking one needs. */
export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
}

// Voices that sound like a person: the online neural voices (Edge's
// "Online (Natural)", Chrome's "Google …" voices) and the downloaded
// premium and enhanced voices on macOS and iOS. Compact and eSpeak voices
// are the robotic ones a browser falls back to.
const NATURAL = /natural|neural|online|premium|enhanced|siri/i;
const ROBOTIC = /\b(compact|espeak|robot|novelty|eloquence|whisper|bad news|bells|boing|bubbles|cellos|jester|organ|trinoids|zarvox|albert|fred|junior|ralph|kathy|superstar|grandma|grandpa|rocko|shelley|reed|sandy|flo|eddy)\b/i;

function parts(tag: string): { base: string; region: string } {
  const bits = tag.toLowerCase().replace(/_/g, '-').split('-');
  let base = bits[0] ?? '';
  if (base === 'cmn') base = 'zh';
  let region = '';
  for (const b of bits.slice(1)) {
    if (b === 'hant') region ||= 'tw';
    else if (b === 'hans') region ||= 'cn';
    else if (b.length === 2) region = b;
  }
  return { base, region };
}

/** How well a voice's language fits: 2 exact, 1 usable, 0 not at all. */
function fit(voice: string, want: string): number {
  const v = parts(voice);
  const w = parts(want);
  if (v.base !== w.base) return 0;
  if (v.base === 'zh') {
    // Cantonese voices read Mandarin wrong; any other Mandarin will do.
    if (v.region === 'hk' || v.region === 'mo') return w.region === v.region ? 2 : 0;
    if (!w.region || v.region === w.region) return 2;
    return 1;
  }
  if (!w.region) return v.region === 'us' || !v.region ? 2 : 1;
  return v.region === w.region ? 2 : 1;
}

/** The most natural-sounding installed voice for lang, if any fits. */
export function pickVoice<V extends VoiceInfo>(voices: readonly V[], lang: string): V | undefined {
  let best: V | undefined;
  let bestScore = 0;
  for (const v of voices) {
    const f = fit(v.lang, lang);
    if (!f) continue;
    let score = f * 10;
    if (NATURAL.test(v.name)) score += 6;
    if (/google/i.test(v.name)) score += 4;
    if (!v.localService) score += 2;
    if (ROBOTIC.test(v.name)) score -= 8;
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The answer as speakable pieces: Markdown, links and code left out, cut
 * at sentence ends into pieces of at most max characters. Chrome's online
 * voices stop partway through a long utterance, so each piece is queued
 * on its own.
 */
export function speechChunks(text: string, max = 180): string[] {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_#>|~]/g, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/[ \t]+/g, ' ');
  const sentences = plain
    .split(/(?<=[。！？!?；;])|(?<=\.)\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    for (let i = 0; i < s.length; i += max) {
      const piece = s.slice(i, i + max);
      if (cur && cur.length + piece.length + 1 > max) {
        out.push(cur);
        cur = '';
      }
      cur = cur ? `${cur}${/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]$/.test(cur) ? '' : ' '}${piece}` : piece;
    }
  }
  if (cur) out.push(cur);
  return out;
}

let voices: SpeechSynthesisVoice[] = [];
function loadVoices() {
  if (!canSpeak()) return;
  voices = speechSynthesis.getVoices();
  if (!voices.length && 'addEventListener' in speechSynthesis) {
    speechSynthesis.addEventListener('voiceschanged', () => (voices = speechSynthesis.getVoices()), { once: true });
  }
}

export function speak(text: string, lang: string) {
  if (!canSpeak()) return;
  speechSynthesis.cancel();
  if (!voices.length) loadVoices();
  const voice = pickVoice(voices, lang);
  for (const piece of speechChunks(text)) {
    const u = new SpeechSynthesisUtterance(piece);
    u.lang = voice?.lang ?? lang;
    if (voice) u.voice = voice;
    speechSynthesis.speak(u);
  }
}

export function hush() {
  if (canSpeak()) speechSynthesis.cancel();
}
