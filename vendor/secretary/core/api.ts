// The HTTP transport to Hibira (/secretary/v1): a session token from the
// site's server, or the public key with a visitor ID for sites without one.

import type { Transport, TurnRequest } from './runner';
import type { PanelInfo, TurnResult } from './types';
import type { DoorbellConfig } from './doorbell';

export interface Auth {
  /** The workspace's public key (pk_...), from the script tag. */
  key?: string;
  /** Returns a session token (sst_...) the site's server got for the signed-in user. */
  session?: () => Promise<string>;
}

/** A new hand-off: the phone's link and its QR code (a PNG data URL). */
export interface HandoffStart {
  id: string;
  url: string;
  qr: string;
  expires_at: string;
  /** The code must be scanned by then. */
  pair_by?: string;
  /** Where the doorbell rings (doorbell.ts), when Realtime is set up. */
  realtime?: DoorbellConfig;
}

/** The phone that scanned the code: none yet, waiting for approval, or approved. */
export interface HandoffPairing {
  state: 'open' | 'waiting' | 'paired';
  /** "iPhone · Safari", from the phone's browser. */
  phone?: string;
}

/** What the phone asks for. */
export interface HandoffCommand {
  seq: number;
  type: 'ask' | 'approve' | 'decline' | 'stop' | 'insert';
  text?: string;
  ref?: string;
}

/** The hand-off calls (a transport may leave them out: no hand-off then). */
export interface HandoffTransport {
  startHandoff(): Promise<HandoffStart>;
  syncHandoff(id: string, state: unknown, after: number): Promise<{ commands: HandoffCommand[]; phone: boolean; pairing?: HandoffPairing }>;
  endHandoff(id: string): Promise<void>;
  /** Approves (or declines, which ends the hand-off) the phone that scanned. */
  pairHandoff?(id: string, allow: boolean): Promise<void>;
}

export class SecretaryError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

const VISITOR = 'hibira-secretary-visitor';

function visitorID(): string {
  try {
    let v = localStorage.getItem(VISITOR);
    if (!v) {
      v = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(VISITOR, v);
    }
    return v;
  } catch {
    return 'session-' + Math.random().toString(16).slice(2, 14);
  }
}

export class HttpTransport implements Transport, HandoffTransport {
  private token = '';
  private tokenAt = 0;

  constructor(private endpoint: string, private auth: Auth) {}

  private async headers(fresh = false): Promise<Record<string, string>> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.auth.session) {
      if (fresh || !this.token || Date.now() - this.tokenAt > 30 * 60_000) {
        this.token = await this.auth.session();
        this.tokenAt = Date.now();
      }
      h.Authorization = 'Bearer ' + this.token;
    } else if (this.auth.key) {
      h['X-Secretary-Key'] = this.auth.key;
      h['X-Secretary-Visitor'] = visitorID();
    } else {
      throw new SecretaryError('Secretary needs a public key (data-key) or a session.', 401, 'secretary_key');
    }
    return h;
  }

  private async call<T>(method: string, path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(this.endpoint + path, { method, headers: await this.headers(attempt > 0), body: body === undefined ? undefined : JSON.stringify(body), signal, credentials: 'omit' });
      if (res.status === 401 && this.auth.session && attempt === 0) continue;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new SecretaryError(data.error || `Secretary error ${res.status}`, res.status, data.code || '');
      return data as T;
    }
  }

  me(): Promise<PanelInfo> {
    return this.call('GET', '/me', undefined);
  }

  turn(req: TurnRequest, signal: AbortSignal): Promise<TurnResult> {
    return this.call('POST', '/turn', req, signal);
  }

  /** Translates a finished piece of speech or text (internal/secretary translate.go). */
  translate(req: { text: string; to: string; from?: string }, signal?: AbortSignal): Promise<{ text: string; from: string; to: string }> {
    return this.call('POST', '/translate', req, signal);
  }

  startHandoff(): Promise<HandoffStart> {
    // The phone that scans must be approved here before it sees anything.
    return this.call('POST', '/handoff', { approve_phone: true });
  }

  async pairHandoff(id: string, allow: boolean): Promise<void> {
    await this.call('POST', '/handoff/' + encodeURIComponent(id) + '/pair', { allow });
  }

  syncHandoff(id: string, state: unknown, after: number): Promise<{ commands: HandoffCommand[]; phone: boolean; pairing?: HandoffPairing }> {
    return this.call('POST', '/handoff/' + encodeURIComponent(id), { state, after });
  }

  async endHandoff(id: string): Promise<void> {
    await this.call('POST', '/handoff/' + encodeURIComponent(id) + '/end', undefined);
  }
}
