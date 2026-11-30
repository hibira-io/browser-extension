import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_SITES, isOn, turnOff, turnOn } from '../src/chrome/sites';

let grants: string[] = [];
let store: Record<string, unknown> = {};
const requested: string[][] = [];

beforeEach(() => {
  grants = [];
  store = {};
  requested.length = 0;
  const covers = (o: string) => grants.some((g) => g === o || (ALL_SITES.includes(g) && o.startsWith(g.split('*')[0])));
  vi.stubGlobal('chrome', {
    permissions: {
      contains: async ({ origins }: { origins: string[] }) => origins.every(covers),
      request: async ({ origins }: { origins: string[] }) => {
        requested.push(origins);
        grants.push(...origins);
        return true;
      },
      remove: async ({ origins }: { origins: string[] }) => {
        const before = grants.length;
        grants = grants.filter((g) => !origins.includes(g));
        return grants.length < before;
      },
    },
    storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set: async (v: Record<string, unknown>) => void Object.assign(store, v) } },
  });
});

describe('site access', () => {
  it('asks Chrome once, for all websites', async () => {
    expect(await isOn('https://shop.test/a')).toBe(false);
    await turnOn('https://shop.test/a');
    expect(requested).toEqual([ALL_SITES]);
    expect(await isOn('https://other.test/')).toBe(true);
    await turnOn('https://other.test/');
    expect(requested).toHaveLength(1);
  });

  it('turns one site off without a prompt, and back on', async () => {
    await turnOn('https://shop.test/');
    await turnOff('https://shop.test/x');
    expect(await isOn('https://shop.test/')).toBe(false);
    expect(await isOn('https://other.test/')).toBe(true);
    await turnOn('https://shop.test/');
    expect(await isOn('https://shop.test/')).toBe(true);
    expect(requested).toHaveLength(1);
  });

  it('keeps a grant for one site from earlier versions', async () => {
    grants = ['https://old.test/*'];
    expect(await isOn('https://old.test/page')).toBe(true);
  });
});
