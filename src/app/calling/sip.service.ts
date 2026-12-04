import { Injectable, NgZone } from '@angular/core';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { CallApi } from './call-api';
import { CallLogStatus, CallState, DialInfo, SIP_FALLBACK, SipCredentials } from './call.models';
import { ensureMicrophone } from './microphone';
import { startRinging, stopRinging } from './ringer';

export interface CallInfo {
  state: CallState;
  name: string;
  number: string;
  seconds: number;
  muted: boolean;
  message: string;   // text for the status pill
}

const IDLE: CallInfo = { state: 'idle', name: '', number: '', seconds: 0, muted: false, message: '' };

/**
 * false = the app does not REGISTER, it only places the call (INVITE with password).
 * All agents share one SIP user and the web phone is registered with it, so registering
 * here could cut the web phone off. Set true only if Asterisk refuses unregistered calls.
 */
const REGISTER_BEFORE_CALL = false;

const CONNECT_TIMEOUT_MS = 12000;
const RESULT_VISIBLE_MS = 2500;

/** Everything belonging to one call, so a late event of an old call cannot touch a new one. */
interface ActiveCall {
  ua?: any;
  session?: any;
  audio?: HTMLAudioElement;
  timer?: any;
  logId: Promise<number | null>;
  logChain: Promise<unknown>;
  cancelled: boolean;
  finished: boolean;
}

/** Outgoing WhatsApp voice calls over SIP (same flow as the web app's sip_call.js). */
@Injectable({ providedIn: 'root' })
export class SipService {

  private readonly info$ = new BehaviorSubject<CallInfo>(IDLE);
  readonly call$ = this.info$.asObservable();

  private active: ActiveCall | null = null;
  private resetTimer: any;

  // incoming (only while the app is open)
  private phone: any;                 // registered SIP agent that receives calls
  private phoneStarting = false;
  private phoneRetryAt = 0;
  private wantPhone = false;

  constructor(private api: CallApi, private zone: NgZone) {}

  get enabled(): boolean { return environment.callingEnabled; }

  get busy(): boolean { return this.active !== null; }

  async start(convId: number | string, contactName = ''): Promise<void> {
    if (!this.enabled || this.busy) { return; }

    clearTimeout(this.resetTimer);
    const call: ActiveCall = {
      logId: Promise.resolve(null), logChain: Promise.resolve(), cancelled: false, finished: false,
    };
    this.active = call;
    this.info$.next({ ...IDLE, state: 'connecting', name: contactName, message: 'Connecting…' });

    try {
      // the microphone must be allowed before the call is placed
      if (!(await ensureMicrophone())) {
        return this.finish(call, 'failed', 'Microphone is blocked. Allow it in phone Settings → Apps → Super Assist → Permissions.');
      }
      if (call.cancelled) { return; }

      const dial = await firstValueFrom(this.api.dialInfo(convId));
      if (call.cancelled) { return; }
      this.patch({ name: dial.name || contactName, number: dial.dial_to });

      // password stays in this local variable and inside the SIP agent only
      const creds = await firstValueFrom(this.api.sipCredentials());
      if (call.cancelled) { return; }

      // loaded only when a call is made, so a disabled feature never loads the library
      const lib: any = await import('jssip');
      const JsSIP = lib.default ?? lib;

      await this.connect(call, JsSIP, creds);
      if (call.cancelled) { return; }

      this.startLog(call, convId);
      this.dial(call, JsSIP, creds, dial);
    } catch (error) {
      if (call.cancelled) { return; }
      const fallback = error instanceof Error ? error.message : undefined;
      this.report(call, 'failed');
      this.finish(call, 'failed', this.api.errorMessage(error, fallback));
    }
  }

  /** Called regularly: stay registered only while logged in and the app is in front. */
  syncPhone(): void {
    let loggedIn = false;
    try { loggedIn = !!JSON.parse(localStorage.getItem('currentUser') || '{}').SESSION_ID; } catch { /* none */ }
    this.wantPhone = environment.callingEnabled && environment.incomingEnabled && loggedIn && !document.hidden;
    if (this.wantPhone) {
      this.startPhone();
    } else if (this.phone && !this.busy) {
      try { this.phone.stop(); } catch { /* already stopped */ }
      this.phone = undefined;
    }
  }

  private async startPhone(): Promise<void> {
    if (this.phone || this.phoneStarting || Date.now() < this.phoneRetryAt) { return; }
    this.phoneStarting = true;
    try {
      const creds = await firstValueFrom(this.api.sipCredentials());
      const lib: any = await import('jssip');
      const JsSIP = lib.default ?? lib;
      if (!this.wantPhone) { return; }
      const ua = new JsSIP.UA({
        sockets: [new JsSIP.WebSocketInterface(creds.ws_url || SIP_FALLBACK.wsUrl)],
        uri: `sip:${creds.username}@${creds.domain || SIP_FALLBACK.domain}`,
        password: creds.password,
        register: true,
        session_timers: false,
      });
      ua.on('newRTCSession', (e: any) => {
        if (e.originator === 'remote') { this.zone.run(() => this.incoming(JsSIP, e.session)); }
      });
      ua.start();
      this.phone = ua;
    } catch {
      this.phoneRetryAt = Date.now() + 60000;   // e.g. calling not set up for this account
    } finally {
      this.phoneStarting = false;
    }
  }

  private incoming(JsSIP: any, session: any): void {
    // busy: close it on this device only, others keep ringing
    if (this.busy) { session.terminate(); return; }

    clearTimeout(this.resetTimer);
    const number = String(session.remote_identity?.uri?.user || '').replace(/\D/g, '');
    const name = session.remote_identity?.display_name || '';
    const call: ActiveCall = {
      session, logId: Promise.resolve(null), logChain: Promise.resolve(), cancelled: false, finished: false,
    };
    this.active = call;
    call.logId = firstValueFrom(this.api.logStartIn(number)).then(r => r?.id ?? null, () => null);
    call.logChain = call.logId;
    this.info$.next({ ...IDLE, state: 'incoming', name, number, message: 'Incoming call' });
    startRinging();

    // another device may have declined: then end it here too (same rule as web)
    let declinedElsewhere = false;
    const watch = setInterval(async () => {
      if (call.finished || !session.isInProgress()) { clearInterval(watch); return; }
      if (await this.remoteStatus(call) === 'rejected' && session.isInProgress() && !call.finished) {
        declinedElsewhere = true;
        clearInterval(watch);
        session.terminate({ status_code: 603, reason_phrase: 'Decline' });
      }
    }, 800);

    session.on('peerconnection', (e: any) => this.attachRemoteAudio(call, e.peerconnection));
    session.on('accepted', () => this.run(call, () => this.connected(call)));
    session.on('ended', () => this.run(call, () => {
      this.report(call, 'completed', this.info$.value.seconds);
      this.finish(call, 'ended', 'Call ended');
    }));
    session.on('failed', (e: any) => this.run(call, async () => {
      clearInterval(watch);
      stopRinging();
      const reason = e?.message?.getHeader?.('Reason') || '';
      if (/elsewhere|cause\s*=\s*200/i.test(reason)) { return this.finish(call, 'ended', 'Answered on another device'); }
      if (declinedElsewhere) { return this.finish(call, 'ended', 'Declined on another device'); }
      if (e?.cause === JsSIP.C.causes.REJECTED) {
        this.report(call, 'rejected');
        return this.finish(call, 'ended', 'Call declined');
      }
      if (e?.cause === JsSIP.C.causes.CANCELED) {
        // caller hung up, or another device took it: the chat entry is updated a moment later
        for (let i = 0; i < 6; i++) {
          await new Promise(r => setTimeout(r, 300));
          const status = await this.remoteStatus(call);
          if (status === 'connected' || status === 'completed') { return this.finish(call, 'ended', 'Answered on another device'); }
          if (status === 'rejected') { return this.finish(call, 'ended', 'Declined on another device'); }
        }
        this.report(call, 'missed');
        return this.finish(call, 'ended', 'Missed call');
      }
      this.report(call, 'failed');
      this.finish(call, 'failed', 'Call failed');
    }));
  }

  private async remoteStatus(call: ActiveCall): Promise<string> {
    const id = await call.logId;
    if (!id) { return ''; }
    return firstValueFrom(this.api.logStatus(id)).then(r => r?.call_status || '', () => '');
  }

  /** Accept button: a call is never answered automatically. */
  async accept(): Promise<void> {
    const call = this.active;
    if (!call?.session || this.info$.value.state !== 'incoming') { return; }
    stopRinging();
    this.patch({ state: 'connecting', message: 'Connecting…' });
    const allowed = await ensureMicrophone();
    if (this.active !== call || !call.session.isInProgress()) { return; }
    if (!allowed) {
      // close it only on this device; the others keep ringing
      call.finished = true;
      call.session.terminate();
      this.finish(call, 'failed', 'Microphone is blocked. Allow it in phone Settings.');
      return;
    }
    call.session.answer({ mediaConstraints: { audio: true, video: false } });
  }

  /** Decline button: 603 ends the call on every device. */
  decline(): void {
    stopRinging();
    this.active?.session?.terminate({ status_code: 603, reason_phrase: 'Decline' });
  }

  /** End button: hangs up a running call or cancels one that is still connecting / ringing. */
  hangUp(): void {
    const call = this.active;
    if (!call) { return; }
    if (call.session && !call.session.isEnded()) {
      call.session.terminate();          // 'ended' or 'failed' follows and finishes the call
      return;
    }
    call.cancelled = true;
    this.report(call, 'cancelled');
    this.finish(call, 'ended', 'Call cancelled');
  }

  toggleMute(): void {
    const session = this.active?.session;
    if (!session || session.isEnded()) { return; }
    const muted = !this.info$.value.muted;
    if (muted) { session.mute({ audio: true }); } else { session.unmute({ audio: true }); }
    this.patch({ muted });
  }

  /** Opens the WebSocket (and registers, if switched on). */
  private connect(call: ActiveCall, JsSIP: any, creds: SipCredentials): Promise<void> {
    const ua = new JsSIP.UA({
      sockets: [new JsSIP.WebSocketInterface(creds.ws_url || SIP_FALLBACK.wsUrl)],
      uri: `sip:${creds.username}@${creds.domain || SIP_FALLBACK.domain}`,
      password: creds.password,
      register: REGISTER_BEFORE_CALL,
      session_timers: false,
    });
    call.ua = ua;

    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Could not reach the calling server.')), CONNECT_TIMEOUT_MS);
      const done = (error?: Error) => {
        clearTimeout(timeout);
        if (error) { reject(error); } else { resolve(); }
      };
      ua.on(REGISTER_BEFORE_CALL ? 'registered' : 'connected', () => done());
      ua.on('registrationFailed', () => done(new Error('The calling server refused the login.')));
      ua.on('disconnected', () => {
        done(new Error('Could not reach the calling server.'));
        // connection lost before the call was answered
        if (this.active === call && call.session && !call.session.isEstablished()) {
          this.report(call, 'failed');
          this.finish(call, 'failed', 'Connection lost');
        }
      });
      ua.start();
    });
  }

  private dial(call: ActiveCall, JsSIP: any, creds: SipCredentials, dial: DialInfo): void {
    const target = `sip:${dial.dial_to}@${creds.domain || SIP_FALLBACK.domain}`;

    call.session = call.ua.call(target, {
      mediaConstraints: { audio: true, video: false },
      extraHeaders: [`X-WA-User-Id: ${dial.user_id}`],
      eventHandlers: {
        peerconnection: (e: any) => this.attachRemoteAudio(call, e.peerconnection),
        progress: () => this.run(call, () => this.patch({ state: 'ringing', message: 'Ringing…' })),
        accepted: () => this.run(call, () => this.connected(call)),
        ended: () => this.run(call, () => {
          this.report(call, 'completed', this.info$.value.seconds);
          this.finish(call, 'ended', 'Call ended');
        }),
        failed: (e: any) => this.run(call, () => {
          const result = this.failure(JsSIP, e?.cause);
          this.report(call, result.status);
          this.finish(call, result.state, result.message);
        }),
      },
    });
  }

  private connected(call: ActiveCall): void {
    this.report(call, 'connected');
    this.patch({ state: 'connected', message: 'Connected', seconds: 0 });
    const startedAt = Date.now();
    call.timer = setInterval(() => this.patch({ seconds: Math.floor((Date.now() - startedAt) / 1000) }), 1000);
  }

  private attachRemoteAudio(call: ActiveCall, connection: RTCPeerConnection): void {
    connection.addEventListener('track', (event: RTCTrackEvent) => {
      if (this.active !== call) { return; }
      const audio = call.audio ?? new Audio();
      audio.autoplay = true;
      audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      call.audio = audio;
      audio.play().catch(() => { /* autoplay retries once media arrives */ });
    });
  }

  private failure(JsSIP: any, cause: string): { status: CallLogStatus; state: CallState; message: string } {
    const c = JsSIP.C.causes;
    if (cause === c.CANCELED) { return { status: 'cancelled', state: 'ended', message: 'Call cancelled' }; }
    if (cause === c.REJECTED || cause === c.BUSY) {
      return { status: 'rejected', state: 'declined', message: 'Call declined' };
    }
    if ([c.NO_ANSWER, c.UNAVAILABLE, c.EXPIRES, c.REQUEST_TIMEOUT].includes(cause)) {
      return { status: 'missed', state: 'ended', message: 'No answer' };
    }
    return { status: 'failed', state: 'failed', message: 'Call failed' };
  }

  // ---------- chat entry ----------

  private startLog(call: ActiveCall, convId: number | string): void {
    // the call itself must not fail because the note could not be saved
    call.logId = firstValueFrom(this.api.logStart(convId)).then(res => res?.id ?? null, () => null);
    call.logChain = call.logId;
  }

  /** Updates are sent one after another so their order is never mixed up. */
  private report(call: ActiveCall, status: CallLogStatus, duration = 0): void {
    if (call.finished) { return; }
    call.logChain = call.logChain
      .then(() => call.logId)
      .then(id => id ? firstValueFrom(this.api.logUpdate(id, status, duration)) : null)
      .catch(() => null);
  }

  // ---------- state ----------

  /** JsSIP events: ignore old calls and make sure Angular redraws. */
  private run(call: ActiveCall, work: () => void): void {
    this.zone.run(() => {
      if (this.active === call && !call.finished) { work(); }
    });
  }

  private patch(change: Partial<CallInfo>): void {
    this.info$.next({ ...this.info$.value, ...change });
  }

  private finish(call: ActiveCall, state: CallState, message: string): void {
    if (this.active !== call) { return; }
    call.finished = true;
    this.active = null;
    stopRinging();
    clearInterval(call.timer);
    if (call.audio) { call.audio.pause(); call.audio.srcObject = null; }
    const ua = call.ua;
    // a short delay lets the BYE / CANCEL leave before the socket closes
    if (ua) { setTimeout(() => { try { ua.stop(); } catch { /* already stopped */ } }, 800); }

    this.patch({ state, message, muted: false });
    // errors stay longer so they can be read
    this.resetTimer = setTimeout(() => this.info$.next(IDLE), state === 'failed' ? RESULT_VISIBLE_MS * 2 : RESULT_VISIBLE_MS);
  }
}
