// What an action did to the page, and whether the task still moves. The
// runner reads the page's lines before and after each action: the model gets
// the lines that came and went instead of having to read the page again, and
// a task that goes nowhere is noticed (Progress), so that it changes method,
// moves to a stronger model or asks the person, instead of spending steps.

/** The page at one moment: its address and the lines read_page would give. */
export interface PageState {
  url: string;
  lines: string[];
}

const REF = /\[f?\d*e\d+\]/g;
/** A line without its refs: a page that redraws itself gives the same control a new one. */
const bare = (l: string) => l.replace(REF, '[]').replace(/\s+/g, ' ').trim();
/** A line without its figures, to know a clock or a countdown again. */
const shape = (l: string) => bare(l).replace(/\d+/g, '#');
const refsIn = (l: string) => l.match(REF) ?? [];
const pathOf = (url: string) => url.replace(/#.*$/, '');

/** Lines of a that b has not (each as often as it is there). */
function minus(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const l of b) left.set(bare(l), (left.get(bare(l)) ?? 0) + 1);
  return a.filter((l) => {
    const k = bare(l);
    const n = left.get(k) ?? 0;
    if (n) left.set(k, n - 1);
    return !n && k;
  });
}

export interface Diff {
  added: string[];
  gone: string[];
  /** Another address (a new page). */
  moved: boolean;
  /** The same lines in another order (a sorted table). */
  reordered: boolean;
}

export function compare(before: PageState, after: PageState): Diff {
  const added = minus(after.lines, before.lines);
  const gone = minus(before.lines, after.lines);
  const reordered = !added.length && !gone.length && before.lines.map(bare).join('\n') !== after.lines.map(bare).join('\n');
  return { added, gone, moved: pathOf(before.url) !== pathOf(after.url), reordered };
}

const MAX_NEW = 25;
const MAX_GONE = 10;
const MAX_LINE = 300;
const MAX_TEXT = 3000;

function list(lines: string[], max: number): string {
  const out: string[] = [];
  let size = 0;
  for (const l of lines) {
    const s = l.trim().length > MAX_LINE ? l.trim().slice(0, MAX_LINE) + '…' : l.trim();
    if (out.length >= max || size + s.length > MAX_TEXT) break;
    out.push(s);
    size += s.length;
  }
  if (lines.length > out.length) out.push(`… and ${lines.length - out.length} more lines`);
  return out.join('\n');
}

/** The difference in words, for the model. */
export function describeDiff(d: Diff, before: PageState, after: PageState): string {
  const same = after.lines.length - d.added.length;
  if (d.moved || (d.added.length > MAX_NEW && same < after.lines.length / 2)) {
    return `${d.moved ? `The page is now ${after.url}` : 'Most of the page changed'}. Read the page before going on. It starts with:\n${list(after.lines, 8)}`;
  }
  // A control that shows something else now is one change, not a loss and a gain.
  const now = new Set(d.added.flatMap(refsIn));
  const gone = d.gone.filter((l) => !refsIn(l).some((r) => now.has(r)));
  const out: string[] = [];
  if (d.added.length) out.push(`New or changed on the page:\n${list(d.added, MAX_NEW)}`);
  if (gone.length) out.push(`Gone from the page:\n${list(gone, MAX_GONE)}`);
  if (d.reordered) out.push('The same lines are in another order now.');
  if (!out.length) return 'Nothing Hibi can read on the page changed.';
  const refs = new Set(after.lines.flatMap(refsIn));
  if (before.lines.flatMap(refsIn).some((r) => !refs.has(r))) out.push('Some refs changed: read the page or use find before using an older one.');
  return out.join('\n');
}

/** Why a task counts as stuck. */
export type StuckWhy = 'no_change' | 'loop' | 'same_target';

/** What the server hears about it (TurnRequest.stuck). */
export interface Stuck {
  why: StuckWhy;
  /** How often in this task: 1 changes method, 2 the model, 3 asks the person. */
  times: number;
}

/** Different actions in a row that changed nothing. */
const MAX_IDLE = 2;
/** Times the same action leads from the same page to the same page. */
const MAX_LOOPS = 3;
/** Failures on the same target, whatever was tried on it. */
const MAX_TARGET = 2;
/** Steps forward that make up for one time stuck. */
const FORGIVE = 6;

/** What Progress keeps over a page load. */
export interface ProgressState {
  times: number;
  idle: string[];
  loops: [string, number][];
  fails: [string, number][];
  moving: string[];
  forward: number;
}

/** An action as the runner saw it: what it was, on what, and from which page. */
export interface Action {
  tool: string;
  /** The tool and its target's line, without refs. */
  target: string;
  /** Also with the rest of its input. */
  key: string;
  from: string;
  /** Changing nothing is normal for it: a hover, or a click that only puts the cursor in a field. */
  quiet: boolean;
}

function hash(s: string): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = (Math.imul(b, 33) + c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/**
 * Notices a task that goes nowhere. Only what Hibi did counts: not the
 * person declining, not a refusal, and not a page that changes by itself.
 */
export class Progress {
  private s: ProgressState;
  private last: PageState | null = null;
  /** The last action, when figures were all that changed: a counter it raised, or a clock. */
  private doubt: { a: Action; d: Diff } | null = null;
  private fresh: StuckWhy | null = null;

  constructor(saved?: ProgressState) {
    this.s = saved ? { ...saved, idle: [...saved.idle], loops: [...saved.loops], fails: [...saved.fails], moving: [...saved.moving] } : { times: 0, idle: [], loops: [], fails: [], moving: [], forward: 0 };
  }

  state(): ProgressState {
    return { ...this.s, loops: this.s.loops.slice(-60), fails: this.s.fails.slice(-30), moving: this.s.moving.slice(-40) };
  }

  private print(p: PageState): string {
    const moving = new Set(this.s.moving);
    return hash(pathOf(p.url) + '\n' + p.lines.map((l) => (moving.has(shape(l)) ? shape(l) : bare(l))).join('\n'));
  }

  /** The page right before an action. What changed since the last one, the page did by itself. */
  before(p: PageState, tool: string, input: Record<string, unknown>): Action {
    if (this.last && pathOf(this.last.url) === pathOf(p.url)) {
      const d = compare(this.last, p);
      if (d.added.length || d.gone.length) {
        const shapes = (ls: string[]) => ls.map(shape).sort().join('\n');
        // The same lines with other figures: a clock. Others: the last action's effect came late.
        if (shapes(d.added) === shapes(d.gone)) {
          this.s.moving = [...new Set([...this.s.moving, ...d.added.filter((l) => !refsIn(l).length).map(shape)])];
          if (this.doubt && !this.real(this.doubt.d)) this.idle(this.doubt.a);
        } else this.s.idle = [];
      }
    }
    this.doubt = null;
    const ref = typeof input.ref === 'string' ? input.ref : '';
    const line = ref ? p.lines.find((l) => l.includes(`[${ref}]`)) : undefined;
    // The line can show the field's own value, which each try changes: the
    // target is its place, so two buttons of one name stay two targets.
    const target = `${tool} ${hash(pathOf(p.url))} ${line === undefined ? ref : hash(bare(line)) + '#' + p.lines.filter((l) => bare(l) === bare(line)).indexOf(line)}`;
    const { ref: _ref, ...rest } = input;
    return { tool, target, key: `${target} ${hash(JSON.stringify(rest))}`, from: this.print(p), quiet: tool === 'hover' || (tool === 'click' && /\] (textbox|searchbox|combobox|spinbutton)\b/.test(line ?? '')) };
  }

  /** The action ran, and the page is p now. False when it changed nothing. */
  after(a: Action, p: PageState, d?: Diff): boolean {
    this.last = p;
    if (d && !this.real(d)) {
      this.idle(a);
      return false;
    }
    if (d) this.doubt = { a, d };
    this.s.idle = [];
    this.s.fails = this.s.fails.filter(([k]) => k !== a.target);
    const loop = hash(`${a.from} ${a.key} ${this.print(p)}`);
    if (this.bump(this.s.loops, loop) >= MAX_LOOPS) {
      this.s.loops = [];
      this.stuck('loop');
      return true;
    }
    if (this.s.loops.find(([k]) => k === loop)![1] === 1 && ++this.s.forward >= FORGIVE) {
      this.s.forward = 0;
      this.s.times = Math.max(0, this.s.times - 1);
    }
    return true;
  }

  /** Something changed that the page does not change by itself. */
  private real(d: Diff): boolean {
    const moving = new Set(this.s.moving);
    return d.moved || d.reordered || [...d.added, ...d.gone].some((l) => !moving.has(shape(l)));
  }

  private idle(a: Action) {
    if (a.quiet) return;
    if (!this.s.idle.includes(a.key)) this.s.idle.push(a.key);
    if (this.s.idle.length >= MAX_IDLE) this.stuck('no_change');
  }

  /** The action failed (an error, not a refusal or the person's no). */
  failed(target: string) {
    if (this.bump(this.s.fails, target) >= MAX_TARGET) {
      this.s.fails = this.s.fails.filter(([k]) => k !== target);
      this.stuck('same_target');
    }
  }

  private bump(list: [string, number][], key: string): number {
    const at = list.find(([k]) => k === key);
    if (at) return ++at[1];
    list.push([key, 1]);
    return 1;
  }

  private stuck(why: StuckWhy) {
    this.s.idle = [];
    this.s.forward = 0;
    // Several signs in one turn are one time stuck: the model has not heard yet.
    if (!this.fresh) this.s.times++;
    this.fresh = why;
  }

  /** What to tell the server with the next turn, once. */
  take(): Stuck | undefined {
    if (!this.fresh) return undefined;
    const out = { why: this.fresh, times: this.s.times };
    this.fresh = null;
    return out;
  }
}
