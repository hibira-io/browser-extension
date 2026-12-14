import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearConversation, loadConversation, saveConversation } from '../src/chrome/conversation';

let store: Record<string, unknown> = {};

beforeEach(() => {
  store = {};
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (k: string) => (k in store ? { [k]: store[k] } : {}),
        set: async (o: Record<string, unknown>) => void Object.assign(store, JSON.parse(JSON.stringify(o))),
        remove: async (k: string) => void delete store[k],
      },
    },
  });
});

describe('conversation', () => {
  it('keeps one conversation per window, without pictures', async () => {
    await saveConversation(7, {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'mark #1042 shipped' }] },
        { role: 'user', content: [{ type: 'image', media_type: 'image/jpeg', data: 'AAAA' }] },
      ],
      taskId: 't1',
      lines: [{ who: 'me', text: 'mark #1042 shipped' }],
    });
    const c = await loadConversation(7);
    expect(c?.taskId).toBe('t1');
    expect(c?.lines).toEqual([{ who: 'me', text: 'mark #1042 shipped' }]);
    expect(JSON.stringify(c?.messages)).not.toContain('AAAA');
    expect(await loadConversation(8)).toBeNull();
    await clearConversation(7);
    expect(await loadConversation(7)).toBeNull();
  });

  it('keeps the last 200 log lines', async () => {
    const lines = Array.from({ length: 250 }, (_, i) => ({ who: 'hibi' as const, text: String(i) }));
    await saveConversation(1, { messages: [], taskId: '', lines });
    const c = await loadConversation(1);
    expect(c?.lines).toHaveLength(200);
    expect(c?.lines[0]?.text).toBe('50');
  });
});
