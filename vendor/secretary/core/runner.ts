// One question: the model answers or asks for tools; the runner checks
// each call against the policy, asks the user to approve a change, runs
// the tool and sends the result back, until the model answers in words.
// The state is saved before every action, so a click that loads a new
// page (a form post, a link) carries on after the load.

import { isImageResult, repairInput, resultText, toolSpecs } from './tools';
import { compare, describeDiff, Progress, type Action, type PageState, type ProgressState, type Stuck } from './progress';
import { DEFAULT_TOOL_TIMEOUT, type Block, type Message, type Summary, type Tool, type TurnResult } from './types';

/** Tool calls one question may make. */
export const MAX_STEPS = 60;

/** Messages kept in the conversation sent to the model. */
export const MAX_HISTORY = 60;

export interface TurnRequest {
  messages: Message[];
  tools: ReturnType<typeof toolSpecs>;
  page: { url: string; title: string };
  locale: string;
  mode: '' | 'auto';
  /** The model mode the person picked (auto, economy, balanced, performance); '' = the workspace's. */
  model_mode?: string;
  task_id: string;
  decisions: { approved: number; declined: number; auto: number };
  steps?: AuditStep[];
  stop?: boolean;
  /** The task goes nowhere (progress.ts): the server says so to the model, or moves to a stronger one. */
  stuck?: Stuck;
}

export interface Transport {
  turn(req: TurnRequest, signal: AbortSignal): Promise<TurnResult>;
}

/**
 * Where a task is: planning (waiting for the model), executing (a tool
 * runs), waiting_approval (a change waits for the person), then completed
 * (the model answered in words), failed or cancelled. The panel and a
 * paired phone show it; paused and recovering are the panel's (a page load
 * resumes, a failed action is retried by the model).
 */
export type TaskState = 'planning' | 'executing' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';

/** Identical calls in a row that are refused as repeats (the model is stuck). */
export const MAX_REPEATS = 3;

/**
 * Times the same action may fail in one question before it is refused,
 * even with page reads in between (click, fail, read, click, fail, read…).
 */
export const MAX_FAILURES = 2;

export type StepState = 'running' | 'waiting' | 'done' | 'failed' | 'declined' | 'refused';

export interface Step {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  state: StepState;
  error?: string;
  auto?: boolean;
}

/** One step for the workspace's audit log (internal/secretary TaskStep). */
export interface AuditStep {
  tool: string;
  target?: string;
  outcome: 'done' | 'approved' | 'declined' | 'refused' | 'failed';
  by?: 'desk' | 'phone' | 'auto';
  fields?: string[];
}

/** What survives a page load. */
export interface RunState {
  messages: Message[];
  taskId: string;
  /** How the task moves (progress.ts). */
  progress?: ProgressState;
  /** Set while tools run: the results so far and the call in progress. */
  pending?: { action?: Action; results: Block[]; current: string; rest: string[]; url: string; decisions?: { approved: number; declined: number; auto: number } };
}

export interface RunHooks {
  transport: Transport;
  tools: () => Tool[];
  auto: () => boolean;
  page: () => { url: string; title: string };
  /** The page's address and lines, read before and after an action; null when it can't be read. */
  state?: () => Promise<PageState | null>;
  locale: () => string;
  approve: (tool: Tool, input: Record<string, unknown>, summary: Summary, signal: AbortSignal) => Promise<boolean>;
  onMessages: (messages: Message[]) => void;
  onStep: (step: Step) => void;
  /** The audit log's steps that ended since the last turn, taken. */
  audit?: () => AuditStep[];
  onTurn?: (out: TurnResult) => void;
  /** The task's state as it moves (TaskState). */
  onState?: (state: TaskState) => void;
  /** The model mode the person picked ('' = the workspace's). */
  modelMode?: () => string;
  save: (state: RunState) => void;
  signal: AbortSignal;
}

/** Drops the oldest turns so a long conversation still starts with a question. */
export function trimHistory(ms: Message[], max = MAX_HISTORY): Message[] {
  if (ms.length <= max) return ms;
  let i = ms.length - max;
  while (i < ms.length && !(ms[i].role === 'user' && ms[i].content.some((b) => b.type === 'text'))) i++;
  return ms.slice(i);
}

/** The messages without their images (each says it was seen). */
export function dropImages(ms: Message[]): Message[] {
  return ms.map((m) => (m.content.some((b) => b.type === 'image') ? { ...m, content: m.content.map((b) => (b.type === 'image' ? { type: 'text' as const, text: '(an image you looked at earlier)' } : b)) } : m));
}

/** Asks a new question. */
export async function ask(state: RunState, question: string, h: RunHooks): Promise<RunState> {
  const s: RunState = { messages: [...dropImages(trimHistory(state.messages, MAX_HISTORY - 2)), { role: 'user', content: [{ type: 'text', text: question }] }], taskId: '' };
  h.onMessages(s.messages);
  return loop(s, h);
}

/** Carries on after a page load interrupted a tool (state.pending). */
export async function resume(state: RunState, h: RunHooks): Promise<RunState> {
  const p = state.pending;
  if (!p) return state;
  const now = h.page().url;
  const results: Block[] = [
    ...p.results,
    { type: 'tool_result', tool_use_id: p.current, content: now !== p.url ? `Done; the page changed to ${now}. Read the page to see it.` : 'Done; the page reloaded. Read the page to see it.' },
    ...p.rest.map((id) => ({ type: 'tool_result' as const, tool_use_id: id, content: 'Not run: the page changed first.', is_error: true })),
  ];
  // The step the page load interrupted ended there: report it.
  const last = [...state.messages].reverse().find((m) => m.role === 'assistant');
  const use = last?.content.find((b) => b.type === 'tool_use' && b.id === p.current);
  if (use && use.type === 'tool_use') h.onStep({ id: p.current, tool: use.name ?? '', input: (use.input ?? {}) as Record<string, unknown>, state: 'done' });
  const s: RunState = { messages: [...state.messages, { role: 'user', content: results }], taskId: state.taskId };
  h.onMessages(s.messages);
  const progress = new Progress(state.progress);
  if (p.action) {
    const after = await readState(h);
    if (after) progress.after(p.action, after);
  }
  return loop(s, h, p.decisions, progress);
}

async function loop(s: RunState, h: RunHooks, carried?: { approved: number; declined: number; auto: number }, progress = new Progress()): Promise<RunState> {
  try {
    const out = await run(s, h, progress, carried);
    h.onState?.('completed');
    return out;
  } catch (err) {
    h.onState?.((err as Error).name === 'AbortError' ? 'cancelled' : 'failed');
    throw err;
  }
}

/** Runs tool with its timeout, failing the call (not the task) when it takes too long. */
function withTimeout<T>(p: Promise<T>, ms: number, name: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} took longer than ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** The page now, or null when it can't be read (or takes too long). */
async function readState(h: RunHooks): Promise<PageState | null> {
  if (!h.state) return null;
  return withTimeout(h.state(), 5000, 'reading the page').catch(() => null);
}

/** An effect the page shows late (an answer from its server) still counts as the action's. */
const LATE_MS = 700;

/** What the action changed, for its result. */
async function outcome(h: RunHooks, progress: Progress, a: Action, before: PageState): Promise<string> {
  let now = await readState(h);
  if (!now) return SEE;
  let d = compare(before, now);
  if (!d.moved && !d.added.length && !d.gone.length && !d.reordered) {
    await new Promise((r) => setTimeout(r, LATE_MS));
    now = await readState(h);
    if (!now) return SEE;
    d = compare(before, now);
  }
  const changed = progress.after(a, now, d);
  const said = describeDiff(d, before, now);
  return changed || (!d.added.length && !d.gone.length) ? said : `Only what the page updates by itself changed. ${said}`;
}

const SEE = 'Read the page to see what changed.';

/** The call as a key, to notice the model repeating itself. */
function callKey(name: string, input: Record<string, unknown>): string {
  try {
    return name + ' ' + JSON.stringify(input);
  } catch {
    return name;
  }
}

async function run(s: RunState, h: RunHooks, progress: Progress, carried?: { approved: number; declined: number; auto: number }): Promise<RunState> {
  const { signal } = h;
  let lastCall = '';
  let repeats = 0;
  const failures = new Map<string, number>();
  let steps = 0;
  let askPerson = false;
  let decisions = carried ?? { approved: 0, declined: 0, auto: 0 };
  for (;;) {
    const stuck = progress.take();
    h.save({ messages: s.messages, taskId: s.taskId, progress: progress.state() });
    const tools = h.tools();
    h.onState?.('planning');
    const out = await h.transport.turn(
      { messages: s.messages, tools: toolSpecs(tools), page: h.page(), locale: h.locale(), mode: h.auto() ? 'auto' : '', model_mode: h.modelMode?.() || undefined, task_id: s.taskId, decisions, steps: h.audit?.() ?? [], stuck },
      signal,
    );
    decisions = { approved: 0, declined: 0, auto: 0 };
    s.taskId = out.task_id;
    askPerson ||= !!out.ask_person;
    h.onTurn?.(out);
    const reply: Message = { role: 'assistant', content: out.message.content?.length ? out.message.content : [{ type: 'text', text: '…' }] };
    s.messages = [...s.messages, reply];
    h.onMessages(s.messages);
    const uses = reply.content.filter((b) => b.type === 'tool_use');
    if (!uses.length) {
      h.save({ messages: s.messages, taskId: s.taskId });
      return s;
    }
    if (steps >= MAX_STEPS) {
      s.messages = [...s.messages, { role: 'user', content: uses.map((u) => ({ type: 'tool_result' as const, tool_use_id: u.id, content: 'Stopped: too many steps for one question.', is_error: true })) }];
      h.save({ messages: s.messages, taskId: s.taskId });
      await h.transport.turn({ messages: s.messages, tools: [], page: h.page(), locale: h.locale(), mode: '', task_id: s.taskId, decisions, steps: h.audit?.() ?? [], stop: true }, signal).catch(() => undefined);
      return s;
    }
    const results: Block[] = [];
    const images: Block[] = [];
    h.onState?.('executing');
    for (let k = 0; k < uses.length; k++) {
      const u = uses[k];
      steps++;
      const input = repairInput((u.input ?? {}) as Record<string, unknown>);
      const step: Step = { id: u.id ?? String(steps), tool: u.name ?? '', input, state: 'running' };
      const tool = tools.find((t) => t.name === u.name);
      let content: string;
      let isError = false;
      let action: Action | undefined;
      try {
        if (signal.aborted) throw new DOMException('stopped', 'AbortError');
        if (!tool) throw new Error(`there is no tool ${u.name ?? ''} on this page`);
        const key = callKey(tool.name, input);
        repeats = key === lastCall ? repeats + 1 : 1;
        lastCall = key;
        if (repeats >= MAX_REPEATS && tool.risk !== 'observe') {
          h.onStep({ ...step, state: 'refused', error: 'repeated' });
          results.push({ type: 'tool_result', tool_use_id: u.id, content: `Refused: this is the same ${tool.name} call ${repeats} times in a row. Read the page and try another way, or tell the person what is in the way.`, is_error: true });
          continue;
        }
        const failed = tool.risk !== 'observe' ? (failures.get(key) ?? 0) : 0;
        if (failed >= MAX_FAILURES) {
          h.onStep({ ...step, state: 'refused', error: 'repeated' });
          results.push({ type: 'tool_result', tool_use_id: u.id, content: `Refused: this ${tool.name} call already failed ${failed} times. Don't try it again; tell the person what is in the way, or do something else.`, is_error: true });
          continue;
        }
        if (askPerson && tool.risk !== 'observe') {
          h.onStep({ ...step, state: 'refused', error: 'stuck' });
          results.push({ type: 'tool_result', tool_use_id: u.id, content: refusedNote('this task is stuck. Tell the person what you did, what is in the way, and ask how to go on.'), is_error: true });
          continue;
        }
        h.onStep(step);
        const check = tool.check ? await tool.check(input) : { kind: 'run' as const };
        if (check.kind === 'refuse') {
          h.onStep({ ...step, state: 'refused', error: check.why });
          results.push({ type: 'tool_result', tool_use_id: u.id, content: refusedNote(check.why), is_error: true });
          continue;
        }
        if (check.kind === 'ask') {
          if (h.auto()) {
            step.auto = true;
            decisions.auto++;
          } else {
            h.onStep({ ...step, state: 'waiting' });
            h.onState?.('waiting_approval');
            await tool.show?.(input);
            const summary = tool.summary ? await tool.summary(input) : { text: tool.name };
            const ok = await h.approve(tool, input, summary, signal).finally(() => tool.unshow?.());
            if (!ok) {
              decisions.declined++;
              h.onStep({ ...step, state: 'declined' });
              results.push({ type: 'tool_result', tool_use_id: u.id, content: 'The person declined this. Nothing was done.', is_error: true });
              continue;
            }
            decisions.approved++;
            h.onState?.('executing');
            h.onStep({ ...step, state: 'running' });
          }
        }
        const before = tool.acts ? await readState(h) : null;
        if (before) action = progress.before(before, tool.name, input);
        // A page load during the tool picks up from here (resume).
        h.save({ messages: s.messages, taskId: s.taskId, progress: progress.state(), pending: { action, results: [...results], current: u.id ?? '', rest: uses.slice(k + 1).map((x) => x.id ?? ''), url: h.page().url, decisions: { ...decisions } } });
        const out = await withTimeout(tool.run(input, { signal }), tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT, tool.name);
        if (isImageResult(out)) {
          images.push({ type: 'image', media_type: out.image.media_type, data: out.image.data });
          content = out.text;
        } else content = resultText(out);
        if (tool.acts) content += ' ' + (before && action ? await outcome(h, progress, action, before) : SEE);
        h.onStep({ ...step, state: 'done' });
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        content = 'Failed: ' + ((err as Error).message || String(err));
        isError = true;
        if (tool && tool.risk !== 'observe') {
          const key = callKey(tool.name, input);
          failures.set(key, (failures.get(key) ?? 0) + 1);
          if (!signal.aborted) progress.failed(action?.target ?? `${tool.name} ${String(input.ref ?? key)}`);
        }
        h.onStep({ ...step, state: 'failed', error: (err as Error).message });
      }
      results.push({ type: 'tool_result', tool_use_id: u.id, content, is_error: isError || undefined });
    }
    // Images go after the tool results, in the same message; earlier ones
    // are dropped, so each is sent (and kept in the tab) once.
    s.messages = [...dropImages(s.messages), { role: 'user', content: [...results, ...images] }];
    h.onMessages(s.messages);
  }
}

/** A refused step's result. It says plainly that nothing happened, so the
 *  answer never reports a refused click as done ("I clicked … but"). */
export function refusedNote(why: string): string {
  return `Refused, so nothing was done: ${why} When you answer, say this step was not done; never say you did it.`;
}
