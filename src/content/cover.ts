// Hides what a screenshot must not show, in one frame, while it is taken:
// password, card, code and ID number fields, areas the site marked private,
// and, on(true), the whole frame. The panel injects it into every frame of
// the tab (chrome/page.ts, screen). A field is made fully transparent where
// it is, so scrolling or a moving page can't uncover it, unlike a box drawn
// over it; the picture shows its label and an empty place.

import { isCardNumber, nameOf } from '../../vendor/secretary/core/dom';

export interface Cover {
  /** Hides; ok when all of it is transparent. frames is how many frames are embedded here. */
  on(all: boolean): Promise<{ ok: boolean; frames: number }>;
  /** Also hides every embedded frame. */
  frames(): Promise<boolean>;
  /** Everything there is to hide now, new fields too, is hidden, and no frame came or went. */
  still(): boolean;
  off(): void;
}

/** Wider than the core's own list: a field hidden for nothing costs little. */
const SECRET =
  /pass ?(word|code|phrase)|\b(pwd|passwd|pin|otp|totp|mfa|2fa|cvv2?|cvc2?|csc|iban|ssn)\b|one ?time|(verification|security|auth|authentication|sms|login|access|backup|recovery) ?(code|number)|(card|cc|account) ?(num|number|no|nr|exp|csc)\b|\bcc ?exp|\bsecret|(api|private|access) ?key|\btoken|passport|national id|identity (card )?number|social security|tax id|driver'?s licen[cs]e|密碼|密码|驗證碼|验证码|認證碼|安全碼|安全码|卡號|卡号|末三碼|身分證|身份證|身份证|護照|护照|居留證|パスワード|暗証番号|認証(コード|番号)|確認コード|ワンタイム|カード番号|セキュリティコード|マイナンバー|個人番号|旅券番号|パスポート|비밀번호|인증 ?(번호|코드)|보안 ?코드|카드 ?번호|주민등록번호|여권|외국인등록번호|รหัส|หมายเลขบัตร|เลขบัตร|เลขประจำตัว|หนังสือเดินทาง|mật khẩu|mã (xác|bảo|otp|pin)|số thẻ|căn cước|cccd|cmnd|hộ chiếu/i;
const FIELDS = 'input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]';
const PLAIN = /^(checkbox|radio|submit|button|reset|image|range|color|hidden|file)$/;
const FRAMES = 'iframe,frame,object,embed,fencedframe';
/** The page comes back by itself if the panel closed in the middle. */
const LONGEST_MS = 5000;

/** The page and every shadow tree in it, closed ones too (a content script may look). */
function roots(): (Document | ShadowRoot)[] {
  const out: (Document | ShadowRoot)[] = [document];
  for (let i = 0; i < out.length; i++) {
    for (const el of Array.from(out[i]!.querySelectorAll('*'))) {
      const inner = el instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(el) : el.shadowRoot;
      if (inner) out.push(inner);
    }
  }
  return out;
}

function secret(el: Element): boolean {
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  if (type === 'password') return true;
  if (PLAIN.test(type)) return false;
  // One box per digit: a code.
  if (el instanceof HTMLInputElement && el.maxLength === 1) return true;
  if (el instanceof HTMLInputElement && isCardNumber(el.value)) return true;
  const words = ['name', 'id', 'autocomplete', 'placeholder', 'aria-label', 'data-testid'].map((a) => el.getAttribute(a) ?? '');
  // cardNumber, card_number and card-number read "card number".
  return SECRET.test([...words, nameOf(el)].join(' ; ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' '));
}

const hidden = new Map<HTMLElement, { opacity: [string, string]; transition: [string, string] }>();
let whole = false;
let noFrames = false;
/** How many frames were embedded when it hid them; -1 while nothing is hidden. */
let embedded = -1;
let timer: ReturnType<typeof setTimeout> | undefined;

function targets(): { hide: HTMLElement[]; frames: number } {
  const all = roots();
  const pick = (sel: string) => all.flatMap((r) => Array.from(r.querySelectorAll<HTMLElement>(sel)));
  const frames = pick(FRAMES);
  if (whole) return { hide: [document.documentElement], frames: frames.length };
  return { hide: [...pick(FIELDS).filter(secret), ...pick('[data-secretary=private]'), ...(noFrames ? frames : [])], frames: frames.length };
}

function hide(el: HTMLElement) {
  const s = el.style;
  const was = (p: string): [string, string] => [s.getPropertyValue(p), s.getPropertyPriority(p)];
  if (!hidden.has(el)) hidden.set(el, { opacity: was('opacity'), transition: was('transition') });
  // A transition would fade it out slowly, and wins over !important.
  s.setProperty('transition', 'none', 'important');
  s.setProperty('opacity', '0', 'important');
}

const isHidden = (el: HTMLElement) => hidden.has(el) && getComputedStyle(el).opacity === '0';

/** Two frames drawn since the change, or a moment where nothing is drawn (a tab behind another). */
const drawn = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 250))]);

function off() {
  clearTimeout(timer);
  for (const [el, was] of hidden) {
    for (const p of ['opacity', 'transition'] as const) {
      if (was[p][0]) el.style.setProperty(p, was[p][0], was[p][1]);
      else el.style.removeProperty(p);
    }
    if (!el.getAttribute('style')) el.removeAttribute('style');
  }
  hidden.clear();
  whole = noFrames = false;
  embedded = -1;
}

async function apply(): Promise<{ ok: boolean; frames: number }> {
  const t = targets();
  t.hide.forEach(hide);
  embedded = t.frames;
  clearTimeout(timer);
  timer = setTimeout(off, LONGEST_MS);
  await drawn();
  return { ok: t.hide.every(isHidden), frames: t.frames };
}

const cover: Cover = {
  on(all) {
    off();
    whole = all;
    return apply();
  },
  async frames() {
    noFrames = true;
    return (await apply()).ok;
  },
  still() {
    const t = targets();
    return embedded === t.frames && t.hide.every(isHidden);
  },
  off,
};
(globalThis as unknown as { __hibiCover?: Cover }).__hibiCover ??= cover;
