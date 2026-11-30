// Puts dictated or translated text into the field the person chose on the
// page (the one with focus), only when they press Insert. It types; it never
// presses Enter or submits. Password, card and one-time-code fields are
// refused, like everywhere else in Hibi.

import { insertFocused } from '../../vendor/secretary/core/dom';
import { isOn } from './sites';

export { insertFocused };

export type InsertResult = 'ok' | 'none' | 'private' | 'signin' | 'off';

/** Inserts into the focused field of the tab, if Hibi may work on its site. */
export async function insertIntoPage(tabId: number, url: string, text: string): Promise<InsertResult> {
  if (!(await isOn(url))) return 'off';
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: insertFocused, args: [text] });
  return (res?.result as InsertResult | undefined) ?? 'none';
}
