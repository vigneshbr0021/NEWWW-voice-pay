import type {
  BiometricSecurityEvent,
  LivenessVerificationSummary,
  SecurityEventKind,
} from '../../types/security';
import { generateRandomToken } from '../crypto';

/**
 * In-memory security event & liveness audit log for the current VoicePay session.
 * Syncs with `/security/events` when FastAPI backend is configured; never stores
 * raw biometric templates, face frames, or plaintext private keys.
 */
class SecurityEventsStore {
  private events: BiometricSecurityEvent[] = [];
  private lastLivenessSummary: LivenessVerificationSummary | null = null;
  private preferences = {
    requireBiometricBeforePayment: true,
    requireBiometricForSensitiveActions: true,
  };
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  recordEvent(params: {
    userId?: string | null;
    kind: SecurityEventKind;
    outcome: 'SUCCESS' | 'FAILURE' | 'INFO';
    summary: string;
    deviceLabel?: string | null;
    bindingHash?: string | null;
  }): BiometricSecurityEvent {
    const entry: BiometricSecurityEvent = {
      eventId: `sec_evt_${generateRandomToken(8)}`,
      userId: params.userId ?? null,
      kind: params.kind,
      outcome: params.outcome,
      summary: params.summary,
      deviceLabel: params.deviceLabel ?? null,
      bindingHash: params.bindingHash ?? null,
      createdAt: new Date().toISOString(),
    };
    this.events = [entry, ...this.events].slice(0, 120);
    this.emit();
    return entry;
  }

  mergeBackendEvents(backendEvents: BiometricSecurityEvent[]): void {
    const seen = new Set(this.events.map((e) => e.eventId));
    const merged = [...this.events];
    for (const evt of backendEvents) {
      if (!seen.has(evt.eventId)) {
        seen.add(evt.eventId);
        merged.push(evt);
      }
    }
    merged.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    this.events = merged.slice(0, 120);
    this.emit();
  }

  listEvents(userId?: string | null): BiometricSecurityEvent[] {
    if (!userId) return [...this.events];
    return this.events.filter((evt) => !evt.userId || evt.userId === userId);
  }

  countRecentFailures(userId?: string | null): number {
    return this.listEvents(userId).filter((evt) => evt.outcome === 'FAILURE').length;
  }

  setLastLivenessSummary(summary: LivenessVerificationSummary): void {
    this.lastLivenessSummary = summary;
    this.emit();
  }

  getLastLivenessSummary(): LivenessVerificationSummary | null {
    return this.lastLivenessSummary;
  }

  getPreferences() {
    return { ...this.preferences };
  }

  updatePreferences(updates: Partial<typeof this.preferences>): void {
    this.preferences = { ...this.preferences, ...updates };
    this.emit();
  }

  clearForLogout(): void {
    this.lastLivenessSummary = null;
    this.emit();
  }
}

export const securityEventsService = new SecurityEventsStore();
