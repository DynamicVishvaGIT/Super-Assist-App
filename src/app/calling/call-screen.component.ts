import { Component, OnDestroy, OnInit } from '@angular/core';
import { Platform } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { CallInfo, SipService } from './sip.service';
import { setCallBars } from './system-bars';
import { unlockRinger } from './ringer';

/** Full-screen in-call view. Lives in app.component so it stays up across page changes. */
@Component({
  selector: 'app-call-screen',
  templateUrl: './call-screen.component.html',
  styleUrls: ['./call-screen.component.scss'],
  standalone: false,
})
export class CallScreenComponent implements OnInit, OnDestroy {

  view: CallInfo | null = null;   // kept while the screen slides out
  open = false;
  readonly bars = [0, 1, 2, 3, 4];

  private sub?: Subscription;
  private backSub?: Subscription;
  private removeTimer: any;

  constructor(private sip: SipService, private platform: Platform) {}

  private phoneTimer: any;
  private readonly onVisibility = () => this.sip.syncPhone();

  ngOnInit() {
    this.sip.syncPhone();
    this.phoneTimer = setInterval(() => this.sip.syncPhone(), 5000);
    document.addEventListener('visibilitychange', this.onVisibility);
    document.addEventListener('touchstart', unlockRinger, { once: true });
    this.sub = this.sip.call$.subscribe(info => info.state === 'idle' ? this.hide() : this.show(info));
  }

  ngOnDestroy() {
    clearInterval(this.phoneTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.sub?.unsubscribe();
    this.backSub?.unsubscribe();
    clearTimeout(this.removeTimer);
  }

  get live(): boolean {
    return this.view?.state === 'connecting' || this.view?.state === 'ringing' || this.view?.state === 'connected';
  }

  get initials(): string {
    const parts = (this.view?.name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) { return '?'; }
    return (parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : '')).toUpperCase();
  }

  get duration(): string {
    const total = this.view?.seconds || 0;
    const pad = (n: number) => String(n).padStart(2, '0');
    const h = Math.floor(total / 3600);
    return (h ? `${h}:` : '') + `${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
  }

  toggleMute() { this.sip.toggleMute(); }

  hangUp() { this.sip.hangUp(); }

  accept() { this.sip.accept(); }

  decline() { this.sip.decline(); }

  private show(info: CallInfo) {
    clearTimeout(this.removeTimer);
    this.view = info;
    if (!this.open) {
      this.open = true;
      setCallBars(true);
      (document.activeElement as HTMLElement | null)?.blur();   // close the keyboard
      // Android back button must not leave the app or the page in the middle of a call
      this.backSub = this.platform.backButton.subscribeWithPriority(10000, () => {});
    }
  }

  private hide() {
    if (!this.open) { return; }
    this.open = false;
    setCallBars(false);
    this.backSub?.unsubscribe();
    this.removeTimer = setTimeout(() => (this.view = null), 350);
  }
}
