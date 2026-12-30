// Messages between the side panel and the content script.

import type { PageAdapter } from '../../vendor/secretary/core/page';
import type { Line } from '../../vendor/secretary/core/read';

export type PageMethod = Exclude<keyof PageAdapter, 'screen' | 'refAt'>;

/** The PageAdapter methods the content script runs; nothing else. */
export const PAGE_METHODS: readonly PageMethod[] = [
  'describe', 'formFields', 'click', 'type', 'choose', 'scroll', 'navigate', 'back', 'point', 'unpoint', 'settle', 'signals',
  'hover', 'doubleClick', 'pressKey', 'waitFor', 'extract', 'verify',
];

export interface PageCall {
  hibi: 'page';
  method: PageMethod;
  args: unknown[];
}

/** What one frame of the tab shows, line by line; the panel puts the page and
 *  the pages embedded in it together. Refs of an embedded page start with prefix. */
export interface LinesCall {
  hibi: 'lines';
  ref?: string;
  prefix: string;
}
export interface LinesReply {
  lines: Line[];
  /** Hosts of embedded pages the person can't see, or that are private. */
  hidden: string[];
}

/** What is at a point of the window, for ref_at (LocalPage.at). */
export interface AtCall {
  hibi: 'at';
  x: number;
  y: number;
}

/** A file for attach (no PageAdapter method: the extension's own). */
export interface AttachCall {
  hibi: 'attach';
  ref: string;
  file: { name: string; type: string; data: string };
}

/** An image for the look tool: its pixels when the page may read them, or
 *  else where it is on screen, for the panel to crop from a tab capture. */
export interface ImageCall {
  hibi: 'image';
  ref: string;
}
export type ImageReply = { kind: 'data'; media_type: string; data: string } | { kind: 'rect'; x: number; y: number; w: number; h: number; dpr: number };

export type PageReply = { ok: true; value: unknown } | { ok: false; error: string };

/** Gets an element ready for real (debugger) input: scrolled into view and
 *  outlined, and for typing focused with its text selected (clear) or the
 *  caret at the end. Replies with an Aim; mode text replies with the
 *  field's current text, to check what typing did. */
export interface AimCall {
  hibi: 'aim';
  ref: string;
  mode: 'point' | 'focus' | 'select' | 'end' | 'text';
}
