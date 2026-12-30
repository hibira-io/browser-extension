// What the model sees of a page: its text and controls in reading order, one
// line each, with a ref (e1, e2...) for every control. Nothing on the page is
// dropped silently: repeated text stays (two orders can both be "Paid"), a
// table row is one line with its column names, and a page too long for one
// answer is read in parts. Hidden parts, data-secretary="private" areas,
// secrets and robot checks are never read.

import { frameBody, INTERACTIVE, isAnchor, isBlock, isHtml, isPicture, isSelect, nameOf, pageSignals, roleOf, squash, states, valueOf, visible, type Refs } from './dom';

export interface Line {
  text: string;
  /** The heading it is under. */
  under: string;
  /** It has a control. */
  control: boolean;
}

export interface ReadOptions {
  /** Which part of a long page, from 1. */
  part?: number;
  /** Read only inside this element. */
  ref?: string;
  controlsOnly?: boolean;
}

/** A part's size: in characters, and in UTF-8 bytes (Chinese takes three a character; the server takes tool results up to 32 KB). */
const PART_CHARS = 14_000;
const PART_BYTES = 28_000;
/** Reading stops here: no one asks about a page this long as a whole. */
const MAX_CHARS = 1_000_000;

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'OBJECT', 'EMBED', 'HEAD', 'META', 'LINK']);
const DIALOG = '[role=dialog][aria-modal=true],dialog[open],.fi-modal-open';
/** A table cell with more lines than this is part of the page's layout, not data. */
const CELL_LINES = 6;

/** The visible text in el, without controls' values. */
function plainText(el: Element): string {
  if (SKIP.has(el.tagName.toUpperCase()) || !visible(el)) return '';
  let s = '';
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) s += n.textContent;
    else if (n.nodeType === Node.ELEMENT_NODE) s += ' ' + plainText(n as Element) + ' ';
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** A table's rows, its cells' column names, and which rows are headers. */
interface Grid {
  rows: Set<Element>;
  names: Map<Element, string>;
}

function gridOf(table: Element): Grid {
  const html = table.localName === 'table';
  const rowSel = html ? 'tr' : '[role=row]';
  const own = (el: Element) => el.closest(html ? 'table' : '[role=table],[role=grid],[role=treegrid]') === table;
  const rows = Array.from(table.querySelectorAll(rowSel)).filter(own);
  const cellsOf = (r: Element) => (html ? Array.from(r.children).filter((c) => /^T[DH]$/.test(c.tagName)) : Array.from(r.querySelectorAll('[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]')).filter((c) => c.closest('[role=row]') === r));
  const isHead = (c: Element) => (html ? c.tagName === 'TH' : c.getAttribute('role') === 'columnheader');
  const names = new Map<Element, string>();
  const heads: string[][] = [];
  // Cells spanning rows push the next rows' cells to the right.
  const taken: number[] = [];
  let body = false;
  for (const r of rows) {
    const cells = cellsOf(r);
    const head = !body && cells.length > 0 && (r.parentElement?.tagName === 'THEAD' || cells.every(isHead));
    if (!head && cells.length) body = true;
    let col = 0;
    const next: [number, number][] = [];
    for (const c of cells) {
      while ((taken[col] ?? 0) > 0) col++;
      const at = Number(c.getAttribute('aria-colindex'));
      if (at > 0) col = at - 1;
      const wide = Math.max(1, Math.min(200, (c as HTMLTableCellElement).colSpan || 1));
      const tall = Math.max(1, (c as HTMLTableCellElement).rowSpan || 1);
      const text = head ? squash(plainText(c), 60) : '';
      if (!head) names.set(c, Array.from(new Set(heads[col] ?? [])).join(' / '));
      for (let k = 0; k < wide; k++) {
        if (text) (heads[col + k] ??= []).push(text);
        if (tall > 1) next.push([col + k, tall]);
      }
      col += wide;
    }
    for (let k = 0; k < taken.length; k++) if (taken[k]) taken[k]--;
    for (const [k, n] of next) taken[k] = n - 1;
  }
  return { rows: new Set(rows), names };
}

/**
 * Every line of the page, or of root. others says what becomes of embedded
 * pages of other sites, which the browser keeps closed to this script.
 */
export function collect(refs: Refs, root?: Element, others = "Hibi can't read inside it here"): Line[] {
  const top = root ?? document.body;
  let lines: Line[] = [];
  let under = '';
  let size = 0;
  let full = false;
  const push = (depth: number, text: string, control = false) => {
    if (full) return;
    size += text.length + 1;
    if (size > MAX_CHARS) {
      full = true;
      text = '(the page goes on, but it is too long to read further; use its own search or filters)';
    }
    lines.push({ text: '  '.repeat(Math.min(depth, 6)) + text, under, control });
  };
  /** What fn adds, on its own. */
  const inside = (fn: () => void): Line[] => {
    const keep = lines;
    const was = under;
    lines = [];
    fn();
    const got = lines;
    lines = keep;
    under = was;
    return got;
  };
  const grids = new Map<Element, Grid>();
  let skip: Element | null = null;

  const kids = (el: Element, depth: number) => {
    if (el.shadowRoot) for (const c of Array.from(el.shadowRoot.children)) walk(c, depth);
    for (const c of Array.from(el.children)) walk(c, depth);
  };
  const ownText = (el: Element) => {
    let own = '';
    for (const n of Array.from(el.childNodes)) if (n.nodeType === Node.TEXT_NODE) own += n.textContent;
    return own.replace(/\s+/g, ' ').trim();
  };

  /** A data table's row as one line; false when it is layout, to be walked as usual. */
  const row = (el: Element, grid: Grid, depth: number): boolean => {
    const cells = el.localName === 'tr' ? Array.from(el.children) : Array.from(el.querySelectorAll('[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]')).filter((c) => c.closest('[role=row]') === el);
    if (!cells.length) return false;
    const parts: string[] = [];
    let control = false;
    for (const c of cells) {
      if (!visible(c)) continue;
      if (c.querySelector('table,h1,h2,h3,h4,form')) return false;
      const got = inside(() => walk(c, 0));
      if (got.length > CELL_LINES) return false;
      control ||= got.some((l) => l.control);
      const text = got.map((l) => l.text.trim()).join(' · ');
      const name = grid.names.get(c);
      if (text || name) parts.push(name ? `${name}: ${text || '(empty)'}` : text);
    }
    if (parts.length) {
      const ref = isBlock(el) ? `[${refs.add(el)}] row: ` : '';
      push(depth, ref + parts.join(' | '), control || !!ref);
    }
    return true;
  };

  const walk = (el: Element, depth: number) => {
    if (full || el === skip) return;
    if (SKIP.has(el.tagName.toUpperCase()) && !isPicture(el)) return;
    if (!visible(el)) return;
    if (el !== top && isPicture(el)) {
      const name = squash(el.getAttribute('alt') || el.getAttribute('aria-label') || el.querySelector?.('title')?.textContent || '', 120);
      push(depth, `[${refs.add(el)}] image${name ? ` "${name}"` : ''}`, true);
      return;
    }
    if (el.localName === 'iframe') return frame(el as HTMLIFrameElement, depth);
    const block = isBlock(el);
    if (el !== top && !block && el.matches(INTERACTIVE) && el.tagName !== 'LABEL') return control(el, depth);
    if (el !== top && block && el.localName !== 'tr' && el.getAttribute('role') !== 'row') {
      const text = plainText(el);
      const inner = el.querySelector(INTERACTIVE);
      // A box drawn around one control is that control.
      if (!inner || !text || nameOf(inner) !== text) {
        const ref = refs.add(el);
        if (!inner && text.length <= 160 && !el.querySelector('img,canvas,svg,iframe,table')) {
          const name = text || nameOf(el);
          push(depth, `[${ref}] clickable${name ? ` "${name}"` : ''}`, true);
          return;
        }
        if (text || inner || nameOf(el)) push(depth++, `[${ref}] clickable:`, true);
      }
    }
    if (/^H[1-6]$/.test(el.tagName)) {
      const t = squash((el as HTMLElement).innerText, 500);
      if (t) {
        under = t;
        push(0, `${'#'.repeat(Number(el.tagName[1]))} ${t}`);
      }
      for (const c of Array.from(el.children)) if (c.matches(INTERACTIVE) || c.querySelector(INTERACTIVE)) walk(c, depth + 1);
      return;
    }
    if (el.localName === 'table' || /^(table|grid|treegrid)$/.test(el.getAttribute('role') ?? '')) grids.set(el, gridOf(el));
    if (el.localName === 'tr' || el.getAttribute('role') === 'row') {
      const g = Array.from(grids.values()).find((x) => x.rows.has(el));
      if (g && row(el, g, depth)) return;
    }
    const own = ownText(el);
    if (own) push(depth, own);
    kids(el, /^(TR|LI|FORM|TABLE)$/.test(el.tagName) ? depth + 1 : depth);
  };

  const control = (el: Element, depth: number) => {
    const text = isHtml(el) && !el.getAttribute('aria-label') && !isSelect(el) ? squash(el.innerText, 1000) : '';
    const named = nameOf(el);
    // A card that is one big link says more than a name's 80 characters.
    const name = named.endsWith('…') && text.startsWith(named.slice(0, -1)) ? text : named;
    const val = valueOf(el);
    const st = states(el);
    let line = `[${refs.add(el)}] ${roleOf(el)}${name ? ` "${name}"` : ''}`;
    if (val) line += ` = "${val}"`;
    if (isSelect(el) && el.options.length <= 30) line += ` options: ${Array.from(el.options).map((o) => squash(o.text, 40)).join(' | ')}`;
    if (isAnchor(el) && el.href && new URL(el.href, location.href).origin === location.origin) line += ` → ${new URL(el.href).pathname}`;
    if (st.length) line += ` (${st.join(', ')})`;
    push(depth, line, true);
    // A control's own text is its name; still look inside composite widgets.
    if (!/^(BUTTON|A|SELECT|TEXTAREA|INPUT|SUMMARY)$/.test(el.tagName)) {
      for (const c of Array.from(el.children)) if (c.matches(INTERACTIVE)) walk(c, depth + 1);
    }
  };

  const frame = (el: HTMLIFrameElement, depth: number) => {
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) return;
    const title = squash(el.title || el.getAttribute('aria-label') || el.name, 80);
    const body = frameBody(el);
    if (body) {
      const got = inside(() => walk(body, depth + 1));
      if (!got.length) return;
      push(depth, `Embedded page${title ? ` "${title}"` : ''}:`);
      lines.push(...got);
      return;
    }
    let host = '';
    try {
      const u = new URL(el.src);
      host = u.origin === location.origin ? '' : u.host;
    } catch {
      return;
    }
    if (host) push(depth, `(embedded page from ${host}${title ? ` "${title}"` : ''}: ${others})`);
  };

  if (!root) {
    const sig = pageSignals();
    push(0, `Page: ${document.title} (${location.pathname}${location.search ? '?…' : ''})`);
    if (sig.password) push(0, 'Note: this page has a password field. Signing in or up is for the person.');
    if (sig.captcha) push(0, 'Note: this page shows a robot check. The person must complete it.');
    const dialog = Array.from(document.querySelectorAll(DIALOG)).find(visible);
    if (dialog) {
      push(0, 'Note: a dialog is open; its content is listed first.');
      walk(dialog, 0);
      skip = dialog;
      under = '';
    }
  } else {
    // A row alone still gets its column names.
    const t = root.closest('table,[role=table],[role=grid],[role=treegrid]');
    if (t) grids.set(t, gridOf(t));
  }
  if (top) walk(top, 0);
  return lines;
}

const bytesOf = (s: string) => new TextEncoder().encode(s).length;

/** The lines cut into parts, each an index range. A line too long for one part is split first. */
function split(lines: Line[]): Line[][] {
  const parts: Line[][] = [[]];
  let chars = 0;
  let bytes = 0;
  const add = (l: Line) => {
    const b = bytesOf(l.text) + 1;
    if (parts[parts.length - 1]!.length && (chars + l.text.length + 1 > PART_CHARS || bytes + b > PART_BYTES)) {
      parts.push([]);
      chars = bytes = 0;
    }
    parts[parts.length - 1]!.push(l);
    chars += l.text.length + 1;
    bytes += b;
  };
  for (const l of lines) {
    const chunk = Math.floor(PART_BYTES / 4);
    if (l.text.length <= chunk) add(l);
    else for (let i = 0; i < l.text.length; i += chunk) add({ ...l, text: l.text.slice(i, i + chunk) });
  }
  return parts;
}

/** One part of the page as text, saying how to get the rest. */
export function partOf(lines: Line[], opts: ReadOptions = {}): string {
  let use = lines;
  if (opts.controlsOnly) {
    use = [];
    let head = '';
    for (const l of lines) {
      if (!l.control) continue;
      if (l.under !== head) {
        head = l.under;
        if (head) use.push({ text: `# ${head}`, under: head, control: false });
      }
      use.push(l);
    }
    if (!use.length) return 'No controls here.';
  }
  const parts = split(use);
  const n = Math.max(1, Math.floor(opts.part ?? 1));
  if (n > parts.length) return parts.length === 1 ? 'There is only 1 part: read_page without part shows all of it.' : `There are only ${parts.length} parts.`;
  const got = parts[n - 1]!;
  const out = got.map((l) => l.text);
  if (parts.length > 1) {
    if (n > 1) out.unshift(`(part ${n} of ${parts.length}${got[0]?.under ? `, under "${got[0].under}"` : ''})`);
    out.push(n < parts.length ? `… (part ${n} of ${parts.length}: call read_page with part ${n + 1} for the next, or find to search the whole page)` : `(part ${n} of ${parts.length}: the end)`);
  }
  return out.join('\n');
}

/** A long line's words around what matched. */
function around(text: string, at: number): string {
  if (text.length <= 600) return text;
  const from = Math.max(0, at - 250);
  return (from ? '…' : '') + text.slice(from, from + 550) + (from + 550 < text.length ? '…' : '');
}

/** The lines that contain query, or else all its words, with where they are. */
export function search(lines: Line[], query: string, limit = 25): string {
  const q = query.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!q) return 'Say what to find.';
  const words = q.split(' ');
  const parts = split(lines);
  const hits = (test: (t: string) => boolean) => parts.flatMap((p, i) => p.filter((l) => test(l.text.toLowerCase())).map((l) => ({ l, part: i + 1 })));
  let found = hits((t) => t.includes(q));
  if (!found.length && words.length > 1) found = hits((t) => words.every((w) => t.includes(w)));
  if (!found.length) return `Nothing on the page matches "${query}".`;
  const out: string[] = [];
  let where = '';
  for (const { l, part } of found.slice(0, limit)) {
    const at = [parts.length > 1 ? `part ${part}` : '', l.under ? `under "${l.under}"` : ''].filter(Boolean).join(', ');
    if (at !== where && at) out.push(`(${at})`);
    where = at;
    const t = l.text.trim();
    out.push(around(t, Math.max(0, t.toLowerCase().indexOf(q))));
  }
  if (found.length > limit) out.push(`… and ${found.length - limit} more; use more exact words.`);
  return out.join('\n');
}

/** The page's first part, for apps that call the reader themselves. */
export function snapshot(refs: Refs, root?: Element): { text: string; truncated: boolean } {
  const lines = collect(refs, root);
  return { text: partOf(lines), truncated: split(lines).length > 1 };
}

/** search over the whole page, for apps that call the reader themselves. */
export function find(refs: Refs, query: string, limit?: number): string {
  return search(collect(refs), query, limit);
}
