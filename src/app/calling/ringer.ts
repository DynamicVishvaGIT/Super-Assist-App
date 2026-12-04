/** Ringtone (generated, no audio file) and vibration for incoming calls. */
let context: AudioContext | undefined;
let timer: any;

/** Called on a user touch so the sound is allowed to play later. */
export function unlockRinger(): void {
  try {
    context = context || new AudioContext();
    context.resume();
  } catch { /* no audio */ }
}

function beep(): void {
  navigator.vibrate?.([500, 250, 500]);
  unlockRinger();
  const ctx = context;
  if (!ctx) { return; }
  [0, 0.5].forEach(offset => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = ctx.currentTime + offset;
    osc.frequency.value = 620;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.42);
  });
}

export function startRinging(): void {
  stopRinging();
  beep();
  timer = setInterval(beep, 2000);
}

export function stopRinging(): void {
  clearInterval(timer);
  navigator.vibrate?.(0);
}
