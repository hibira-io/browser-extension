// One conversation per Chrome window, like a person's chat with a helper
// sitting next to them: it carries on when they switch tabs, move to another
// website, or close and reopen the side panel. It lives in session storage,
// so it is gone when Chrome quits, and the service worker drops a window's
// conversation when the window closes.

import { dropImages } from '../../vendor/secretary/core/runner';
import type { Message } from '../../vendor/secretary/core/types';

/** A line in the panel's log that is shown again when the panel reopens. */
export interface Line {
  who: 'hibi' | 'me' | 'note';
  text: string;
}

export interface Conversation {
  messages: Message[];
  taskId: string;
  lines: Line[];
}

const MAX_LINES = 200;

export const conversationKey = (windowId: number): string => `hibiChat:${windowId}`;

export async function loadConversation(windowId: number): Promise<Conversation | null> {
  const v = await chrome.storage.session.get(conversationKey(windowId)).catch(() => ({}) as Record<string, unknown>);
  const c = v[conversationKey(windowId)] as Partial<Conversation> | undefined;
  if (!c || !Array.isArray(c.messages) || !Array.isArray(c.lines)) return null;
  return { messages: c.messages, taskId: typeof c.taskId === 'string' ? c.taskId : '', lines: c.lines };
}

/** Saves the conversation. Pictures Hibi looked at are left out (the next
 *  question drops them anyway), and the log keeps its last lines. */
export async function saveConversation(windowId: number, c: Conversation): Promise<void> {
  const keep: Conversation = { messages: dropImages(c.messages), taskId: c.taskId, lines: c.lines.slice(-MAX_LINES) };
  await chrome.storage.session.set({ [conversationKey(windowId)]: keep }).catch(() => undefined);
}

export async function clearConversation(windowId: number): Promise<void> {
  await chrome.storage.session.remove(conversationKey(windowId)).catch(() => undefined);
}
