// WhatsApp voice calling - shared types.
// Everything for calling lives in src/app/calling/ so it can be removed in one step.

export interface SipCredentials {
  status: boolean;
  username: string;
  password: string;
  domain?: string;
  ws_url?: string;
}

export interface DialInfo {
  status: boolean;
  dial_to: string;      // country code + number, no "+"
  user_id: string;      // customer's WhatsApp user id
  name: string;
  valid_until: string;  // already formatted by the server
}

export type CallLogStatus =
  'connected' | 'completed' | 'cancelled' | 'rejected' | 'missed' | 'failed';

export type CallState =
  'idle' | 'incoming' | 'connecting' | 'ringing' | 'connected' | 'ended' | 'declined' | 'failed';

/** Same fallbacks as the web app; values from /sip_credentials win. */
export const SIP_FALLBACK = {
  wsUrl: 'wss://sip.superassist.in:8089/ws',
  domain: 'sip.superassist.in',
};
