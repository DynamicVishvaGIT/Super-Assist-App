import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { Common } from '../common';
import { CallLogStatus, DialInfo, SipCredentials } from './call.models';

/** HTTP side of calling. The auth interceptor adds Authorization and device-type. */
@Injectable({ providedIn: 'root' })
export class CallApi {

  constructor(private http: HttpClient, private common: Common) {}

  private url(path: string): string {
    return this.common.getBaseURL() + path;
  }

  /** Contains the SIP password: keep it in memory only, never store or log it. */
  sipCredentials(): Observable<SipCredentials> {
    return this.http.get<SipCredentials>(this.url('sip_credentials'));
  }

  dialInfo(convId: number | string): Observable<DialInfo> {
    return this.http.get<DialInfo>(this.url('call_dial_info'), {
      params: new HttpParams().set('conv_id', String(convId)),
    });
  }

  /** Creates the "voice call" entry in the chat; returns its id. */
  logStart(convId: number | string): Observable<{ id: number }> {
    const body = new HttpParams().set('action', 'start').set('conv_id', String(convId));
    return this.http.post<{ id: number }>(this.url('call_log'), body);
  }

  /** Chat entry for an incoming call; all devices ringing for it share one entry. */
  logStartIn(number: string): Observable<{ id: number }> {
    const body = new HttpParams().set('action', 'start_in').set('number', number);
    return this.http.post<{ id: number }>(this.url('call_log'), body);
  }

  logStatus(id: number): Observable<{ call_status?: string }> {
    return this.http.get<{ call_status?: string }>(this.url('call_log_status'), {
      params: new HttpParams().set('id', String(id)).set('t', String(Date.now())),
    });
  }

  /** The server gets no webhook for these calls, so the app must report every stage. */
  logUpdate(id: number, status: CallLogStatus, duration = 0): Observable<unknown> {
    const body = new HttpParams()
      .set('action', 'update')
      .set('id', String(id))
      .set('status', status)
      .set('duration', String(duration));
    return this.http.post(this.url('call_log'), body);
  }

  /** Message to show the agent. Prefers the server's own text (e.g. the call-back time limit). */
  errorMessage(error: unknown, fallback = 'Could not start the call.'): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) { return 'No internet connection.'; }
      if (error.error?.message) { return error.error.message; }
      if (error.status === 403) { return 'Calling is not set up for this account.'; }
      if (error.status === 503) { return 'Calling is not configured on the server yet.'; }
    }
    return fallback;
  }
}
