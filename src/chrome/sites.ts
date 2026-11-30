// Where Hibi may work. The extension asks for no site at install. The first
// time the person uses Hibi on a website, one Chrome prompt grants it all
// websites (optional host permissions), so there is no step per site after
// that. The person can still turn Hibi off for a site; that site goes on a
// list Hibi checks before every action. Grants made one site at a time by
// earlier versions keep working.

export const ALL_SITES = ['https://*/*', 'http://*/*'];
const BLOCKED_KEY = 'hibiOffSites';

export function originPattern(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.protocol}//${u.host}/*`;
  } catch {
    return null;
  }
}

async function blocked(): Promise<string[]> {
  const v = await chrome.storage.local.get(BLOCKED_KEY);
  return Array.isArray(v[BLOCKED_KEY]) ? (v[BLOCKED_KEY] as string[]) : [];
}

/** Whether Chrome lets Hibi into the site (all websites, or this one). */
export async function granted(url: string): Promise<boolean> {
  const p = originPattern(url);
  return p ? chrome.permissions.contains({ origins: [p] }) : false;
}

/** Whether the person turned Hibi off for the site. */
export async function isOff(url: string): Promise<boolean> {
  const p = originPattern(url);
  return !!p && (await blocked()).includes(p);
}

/** Whether Hibi may work on the site now. */
export async function isOn(url: string): Promise<boolean> {
  return (await granted(url)) && !(await isOff(url));
}

/**
 * Lets Hibi work on the site: takes it off the off list, and when Chrome
 * has not granted websites yet, asks once for all of them. Must run inside
 * the click that asked for it (a user gesture).
 */
export async function turnOn(url: string): Promise<boolean> {
  const p = originPattern(url);
  if (!p) return false;
  // Ask first, while the click still counts as a user gesture.
  const ok = (await granted(url)) || (await chrome.permissions.request({ origins: ALL_SITES }));
  if (!ok) return false;
  const list = await blocked();
  if (list.includes(p)) await chrome.storage.local.set({ [BLOCKED_KEY]: list.filter((x) => x !== p) });
  return true;
}

/** Turns Hibi off for one site; other websites stay on. */
export async function turnOff(url: string): Promise<boolean> {
  const p = originPattern(url);
  if (!p) return false;
  const list = await blocked();
  if (!list.includes(p)) await chrome.storage.local.set({ [BLOCKED_KEY]: [...list, p] });
  // A grant for this site alone (earlier versions) can go too.
  await chrome.permissions.remove({ origins: [p] }).catch(() => false);
  return true;
}
