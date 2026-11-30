// The hand-off doorbell (internal/secretary/pairing.go): a tiny Pusher
// protocol client that listens on the hand-off's public channel. The events
// say only that something changed ({v, type, seq}); whoever hears one
// fetches the new state over HTTPS, as it would on its next poll. If the
// socket can't connect, nothing breaks: polling carries on.

/** Where to listen (from the server's hand-off answers). */
export interface DoorbellConfig {
  key: string;
  host: string;
  port: number;
  tls: boolean;
  channel: string;
}

/** One ring: what changed. Events of other versions are ignored. */
export interface Ring {
  v: number;
  type: 'state' | 'command' | 'paired' | 'ended';
  seq: number;
}

export const DOORBELL_EVENT = 'handoff';
export const DOORBELL_VERSION = 1;

/** Reads a ring from an event's data (a JSON string or object). */
export function parseRing(data: unknown): Ring | null {
  let d = data;
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d);
    } catch {
      return null;
    }
  }
  if (!d || typeof d !== 'object') return null;
  const r = d as Partial<Ring>;
  if (r.v !== DOORBELL_VERSION || typeof r.type !== 'string' || !['state', 'command', 'paired', 'ended'].includes(r.type)) return null;
  return { v: r.v, type: r.type, seq: typeof r.seq === 'number' ? r.seq : 0 };
}

export interface Doorbell {
  /** Whether the socket is subscribed now (callers poll less often then). */
  readonly live: boolean;
  close(): void;
}

type SocketCtor = new (url: string) => WebSocket;

/**
 * Listens for rings until closed, reconnecting with backoff (1 s up to 30 s).
 */
export function listenDoorbell(cfg: DoorbellConfig, onRing: (r: Ring) => void, make: SocketCtor = WebSocket): Doorbell {
  let ws: WebSocket | null = null;
  let live = false;
  let closed = false;
  let wait = 1000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const port = cfg.port && !(cfg.tls && cfg.port === 443) && !(!cfg.tls && cfg.port === 80) ? `:${cfg.port}` : '';
  const url = `${cfg.tls ? 'wss' : 'ws'}://${cfg.host}${port}/app/${encodeURIComponent(cfg.key)}?protocol=7&client=hibi-doorbell&version=1`;
  const connect = () => {
    if (closed) return;
    try {
      ws = new make(url);
    } catch {
      return retry();
    }
    ws.onmessage = (m) => {
      let msg: { event?: string; channel?: string; data?: unknown };
      try {
        msg = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (msg.event === 'pusher:connection_established') {
        ws?.send(JSON.stringify({ event: 'pusher:subscribe', data: { channel: cfg.channel } }));
      } else if (msg.event === 'pusher_internal:subscription_succeeded' && msg.channel === cfg.channel) {
        live = true;
        wait = 1000;
      } else if (msg.event === 'pusher:ping') {
        ws?.send(JSON.stringify({ event: 'pusher:pong', data: {} }));
      } else if (msg.event === DOORBELL_EVENT && msg.channel === cfg.channel) {
        const r = parseRing(msg.data);
        if (r) onRing(r);
      }
    };
    ws.onclose = () => {
      live = false;
      ws = null;
      retry();
    };
    ws.onerror = () => ws?.close();
  };
  const retry = () => {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(connect, wait);
    wait = Math.min(wait * 2, 30_000);
  };
  connect();
  return {
    get live() {
      return live;
    },
    close() {
      closed = true;
      clearTimeout(timer);
      live = false;
      ws?.close();
    },
  };
}
