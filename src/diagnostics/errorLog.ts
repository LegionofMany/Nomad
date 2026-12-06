import { scrubSecrets } from './scrub';

/** A tiny in-memory log (never written to disk) of recent errors and timings for diagnostics. */
export type LoggedError = { at: number; source: string; message: string };

const MAX_ERRORS = 10;
let errors: LoggedError[] = [];
let timings: Record<string, number> = {};

export function recordDiagnosticError(source: string, error: unknown, now: number = Date.now()): void {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
  errors.push({ at: now, source: scrubSecrets(source).slice(0, 40), message: scrubSecrets(raw) });
  if (errors.length > MAX_ERRORS) errors = errors.slice(errors.length - MAX_ERRORS);
}

export function recordDiagnosticTiming(name: string, seconds: number): void {
  if (!Number.isFinite(seconds) || seconds < 0) return;
  timings[scrubSecrets(name).slice(0, 40)] = Math.round(seconds * 10) / 10;
}

export function getRecentErrors(): LoggedError[] {
  return errors.map((e) => ({ ...e }));
}

export function getTimings(): Record<string, number> {
  return { ...timings };
}

export function clearDiagnostics(): void {
  errors = [];
  timings = {};
}
