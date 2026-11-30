// Puts dictated or translated text into the field the person chose on the
// page (the one with focus), only when they press Insert. It types; it never
// presses Enter or submits. Password, card and one-time-code fields are
// refused, like everywhere else in Hibi.

import { isOn } from './sites';

export type InsertResult = 'ok' | 'none' | 'private' | 'signin' | 'off';

/**
 * Runs in the page (chrome.scripting injects it on its own), so it must not
 * use anything from outside its body.
 */
export function insertFocused(text: string): 'ok' | 'none' | 'private' | 'signin' {
  // Sign-in pages are the person's (policy.authPage, kept short here).
  if (document.querySelector('input[type="password"]') || /\/(login|log-in|signin|sign-in|sign_in|signup|sign-up|register|password|forgot|2fa|otp|auth)(\/|$)/i.test(location.pathname)) return 'signin';
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  if (!el || el === document.body || el.tagName === 'IFRAME') return 'none';
  const auto = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  if (/(^|\s)(cc-|one-time-code|current-password|new-password)/.test(auto)) return 'private';
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el instanceof HTMLInputElement) {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'password') return 'private';
      if (!['text', 'search', 'email', 'url', 'tel'].includes(type)) return 'none';
    }
    if (el.readOnly || el.disabled) return 'none';
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    el.setRangeText(text, start, end, 'end');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  }
  if (el.isContentEditable) {
    // execCommand keeps the page's own undo and editors' listeners working.
    if (document.execCommand('insertText', false, text)) return 'ok';
    el.append(document.createTextNode(text));
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return 'ok';
  }
  return 'none';
}

/** Inserts into the focused field of the tab, if Hibi may work on its site. */
export async function insertIntoPage(tabId: number, url: string, text: string): Promise<InsertResult> {
  if (!(await isOn(url))) return 'off';
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: insertFocused, args: [text] });
  return (res?.result as InsertResult | undefined) ?? 'none';
}
