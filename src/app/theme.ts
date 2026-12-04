import { Injectable } from '@angular/core';

export type ThemeMode = 'light' | 'dark' | 'system';

const KEY = 'sa_theme';

/** Light / Dark / Default (follows the phone). The choice is kept on this device. */
@Injectable({ providedIn: 'root' })
export class Theme {

  private readonly media = window.matchMedia('(prefers-color-scheme: dark)');
  mode: ThemeMode = (localStorage.getItem(KEY) as ThemeMode) || 'system';

  constructor() {
    this.media.addEventListener?.('change', () => this.apply());
    // after start-up code that sets a white status bar
    document.addEventListener('deviceready', () => setTimeout(() => this.applyBars(), 800), false);
    this.apply();
  }

  get isDark(): boolean {
    return this.mode === 'dark' || (this.mode === 'system' && this.media.matches);
  }

  set(mode: ThemeMode): void {
    this.mode = mode;
    localStorage.setItem(KEY, mode);
    this.apply();
  }

  private apply(): void {
    document.documentElement.classList.toggle('sa-dark', this.isDark);
    this.applyBars();
  }

  /** Status and navigation bars follow the theme. */
  applyBars(): void {
    applySystemBars(this.isDark);
  }
}

export function applySystemBars(dark: boolean): void {
  const w = window as any;
  const color = dark ? '#12191d' : '#ffffff';
  try {
    if (w.cordova?.platformId === 'android') {
      w.cordova.exec(null, null, 'EdgeInsets', 'setSystemBars', [color, color, !dark]);
    } else if (w.StatusBar) {
      w.StatusBar.backgroundColorByHexString(color);
      if (dark) { w.StatusBar.styleLightContent(); } else { w.StatusBar.styleDefault(); }
    }
  } catch { /* plugin unavailable */ }
}
