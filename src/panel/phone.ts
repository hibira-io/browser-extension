// "Continue on your phone" in the side panel: a QR code the phone scans,
// then the phone follows the task and sends instructions, approvals,
// dictation and Stop, while the work keeps running in this browser
// (pusher-server internal/secretary/handoff.go, pairing.go).
//
// The code works once, for one phone, for 10 minutes. A phone that scans
// it shows up here as "iPhone · Safari wants to connect" and sees nothing
// until the person presses Allow. While this panel is closed, the phone
// shows Hibi as paused. The hand-off is kept for the browser session, so
// reopening the panel carries on with the same phone.

import type { HandoffCommand, HandoffPairing, HandoffStart, HandoffTransport } from '../../vendor/secretary/core/api';
import { SecretaryError } from '../../vendor/secretary/core/api';
import { listenDoorbell, type Doorbell, type DoorbellConfig } from '../../vendor/secretary/core/doorbell';
import type { PanelSnapshot } from '../../vendor/secretary/core/panel';

export interface PhoneState {
  id: string;
  url: string;
  qr: string;
  after: number;
  realtime?: DoorbellConfig;
}

export interface PhoneDeps {
  t: (key: string, ...subs: string[]) => string;
  transport: Required<HandoffTransport>;
  /** Where the hand-off card goes (above the conversation). */
  mount: HTMLElement;
  button: HTMLButtonElement;
  snapshot: () => PanelSnapshot;
  run: (c: HandoffCommand) => void;
  load: () => Promise<PhoneState | null>;
  save: (s: PhoneState | null) => Promise<void>;
  doorbell?: typeof listenDoorbell;
}

export class Phone {
  private ho: PhoneState | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private bell: Doorbell | null = null;
  private pairing: HandoffPairing = { state: 'open' };
  private lastState = '';

  constructor(private d: PhoneDeps) {
    const tip = d.t('phoneStart');
    d.button.title = tip;
    d.button.dataset.tip = tip;
    d.button.setAttribute('aria-label', tip);
    d.button.addEventListener('click', () => (this.ho ? this.end() : void this.start()));
    d.load().then(
      (s) => s && this.follow(s),
      () => undefined,
    );
  }

  get active(): boolean {
    return this.ho !== null;
  }

  /** Makes a new code and shows it. */
  async start(): Promise<void> {
    if (this.ho) return;
    try {
      const h: HandoffStart = await this.d.transport.startHandoff();
      this.follow({ id: h.id, url: h.url, qr: h.qr, after: 0, realtime: h.realtime });
    } catch (e) {
      this.render((e as Error).message);
    }
  }

  /** Ends the hand-off on both sides. */
  end(): void {
    const ho = this.ho;
    this.stop();
    if (ho) this.d.transport.endHandoff(ho.id).catch(() => undefined);
  }

  /** Sends the state now (after a change in the panel). */
  nudge(): void {
    if (!this.ho) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), 250);
  }

  private stop(): void {
    this.ho = null;
    this.pairing = { state: 'open' };
    this.lastState = '';
    this.bell?.close();
    this.bell = null;
    clearTimeout(this.timer);
    void this.d.save(null).catch(() => undefined);
    this.render();
  }

  private follow(ho: PhoneState): void {
    this.ho = ho;
    void this.d.save(ho).catch(() => undefined);
    this.render();
    this.bell?.close();
    this.bell = ho.realtime
      ? (this.d.doorbell ?? listenDoorbell)(ho.realtime, (r) => {
          if (this.ho !== ho) return;
          if (r.type === 'ended') return this.stop();
          this.nudge();
        })
      : null;
    void this.tick();
  }

  private async tick(): Promise<void> {
    const ho = this.ho;
    if (!ho) return;
    try {
      const snap = this.d.snapshot();
      const out = await this.d.transport.syncHandoff(ho.id, snap, ho.after);
      if (this.ho !== ho) return;
      for (const c of out.commands) {
        ho.after = Math.max(ho.after, c.seq);
        this.d.run(c);
      }
      void this.d.save(ho).catch(() => undefined);
      const pairing = out.pairing ?? { state: out.phone ? 'paired' : 'open' };
      const key = pairing.state + (pairing.phone ?? '');
      if (key !== this.lastState) {
        this.lastState = key;
        this.pairing = pairing;
        this.render();
      }
    } catch (e) {
      if (e instanceof SecretaryError && (e.status === 404 || e.status === 401)) return this.stop();
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), this.bell?.live ? 6000 : 1500);
  }

  private async pair(allow: boolean): Promise<void> {
    const ho = this.ho;
    if (!ho) return;
    try {
      await this.d.transport.pairHandoff(ho.id, allow);
    } catch (e) {
      if (!(e instanceof SecretaryError && e.status === 404)) return this.render((e as Error).message);
    }
    if (!allow) return this.stop();
    this.nudge();
  }

  private render(error = ''): void {
    const t = this.d.t;
    const m = this.d.mount;
    this.d.button.classList.toggle('on', !!this.ho);
    this.d.button.setAttribute('aria-pressed', String(!!this.ho));
    m.replaceChildren();
    m.hidden = !this.ho && !error;
    if (error) {
      const p = document.createElement('p');
      p.className = 'phone-note';
      p.textContent = error;
      m.append(p);
      return;
    }
    if (!this.ho) return;
    const end = document.createElement('button');
    end.type = 'button';
    end.className = 'link';
    end.textContent = t('phoneEnd');
    end.addEventListener('click', () => this.end());
    const p = this.pairing;
    if (p.state === 'waiting') {
      const b = document.createElement('strong');
      b.textContent = t('phoneWaiting', p.phone || '?');
      const row = document.createElement('div');
      row.className = 'row';
      const no = document.createElement('button');
      no.type = 'button';
      no.textContent = t('phoneDecline');
      no.addEventListener('click', () => void this.pair(false));
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.className = 'primary';
      yes.textContent = t('phoneAllow');
      yes.addEventListener('click', () => void this.pair(true));
      row.append(no, yes);
      m.append(b, row, end);
      yes.focus();
    } else if (p.state === 'paired') {
      m.classList.add('on');
      const dot = document.createElement('span');
      dot.className = 'dot';
      const s = document.createElement('span');
      s.textContent = p.phone ? t('phoneOnNamed', p.phone) : t('phoneOn');
      m.append(dot, s, end);
      return;
    } else {
      const b = document.createElement('strong');
      b.textContent = t('phoneScanTitle');
      const img = document.createElement('img');
      img.src = this.ho.qr;
      img.alt = '';
      img.width = 168;
      img.height = 168;
      const hint = document.createElement('p');
      hint.textContent = t('phoneScanHint');
      m.append(b, img, hint, end);
    }
    m.classList.remove('on');
  }
}

/** The panel's conversation as the phone shows it. */
export function snapshotOf(log: HTMLElement, o: { busy: boolean; lang: string; pending: PanelSnapshot['pending'] }): PanelSnapshot {
  const items: PanelSnapshot['items'] = [];
  for (const el of Array.from(log.children) as HTMLElement[]) {
    const text = (el.textContent ?? '').trim();
    if (!text || el.classList.contains('approval') || el.classList.contains('voicecard')) continue;
    if (el.classList.contains('me')) items.push({ k: 'me', text });
    else if (el.classList.contains('hibi')) items.push({ k: 'ai', text });
    else if (el.classList.contains('action')) items.push({ k: 'step', text, s: el.dataset.state || 'running' });
    else if (el.classList.contains('note')) items.push({ k: 'note', text });
  }
  return { name: 'Hibi', lang: o.lang, busy: o.busy, items: items.slice(-60), pending: o.pending, caps: ['insert'] };
}
