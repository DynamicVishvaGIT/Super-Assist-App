/**
 * Asks for the microphone before a call is placed.
 * Android: the Cordova WebView grants web requests but never shows the runtime
 * permission dialog itself, so it is requested with cordova-plugin-android-permissions.
 * iOS and browser: getUserMedia shows the prompt. Permissions are declared in config.xml.
 */
export async function ensureMicrophone(): Promise<boolean> {
  if (!(await requestAndroidMicrophone())) { return false; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach(track => track.stop());
    return true;
  } catch {
    return false;
  }
}

/** true when granted, or when this is not an Android app (nothing to ask here). */
function requestAndroidMicrophone(): Promise<boolean> {
  const permissions = (window as any).cordova?.plugins?.permissions;
  if (!permissions) { return Promise.resolve(true); }
  const mic = 'android.permission.RECORD_AUDIO';
  return new Promise(resolve => {
    permissions.checkPermission(mic, (status: any) => {
      if (status.hasPermission) { return resolve(true); }
      permissions.requestPermission(mic,
        (result: any) => resolve(!!result.hasPermission),
        () => resolve(false));
    }, () => resolve(false));
  });
}
