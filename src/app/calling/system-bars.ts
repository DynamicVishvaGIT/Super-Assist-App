import { applySystemBars } from '../theme';

/** Colours the phone's status / navigation bars to match the call screen, and back again. */
const CALL = { top: '#0f4d3a', bottom: '#061d18', darkIcons: false };
// OLD: const APP = { top: '#ffffff', bottom: '#ffffff', darkIcons: true };

export function setCallBars(inCall: boolean): void {
  // after a call the bars go back to the app theme (light or dark)
  if (!inCall) { applySystemBars(document.documentElement.classList.contains('sa-dark')); return; }
  const w = window as any;
  const c = CALL;
  try {
    if (w.cordova?.platformId === 'android') {
      w.cordova.exec(null, null, 'EdgeInsets', 'setSystemBars', [c.top, c.bottom, c.darkIcons]);
    } else if (w.StatusBar) {
      // iOS: the screen already reaches behind the bars, only the text colour changes
      if (inCall) { w.StatusBar.styleLightContent(); } else { w.StatusBar.styleDefault(); }
    }
  } catch { /* plugin unavailable */ }
}
