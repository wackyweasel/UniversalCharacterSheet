import { useTelemetryStore } from '../store/useTelemetryStore';

const MAX_REPORTS_PER_LOAD = 10;
const IGNORED_MESSAGES = [/ResizeObserver loop/i, /^Script error\.?$/i];
const EXTENSION_SOURCE = /^(chrome|moz|safari-web)-extension:/i;

/** Keeps the first lines of a text, trimmed, capped, with session ids (the secret of a join link) redacted. */
export function clipText(text: string | null | undefined, lines: number, max: number): string {
  return (text ?? '')
    .split('\n')
    .slice(0, lines)
    .map((line) => line.trim())
    .join(' | ')
    .replace(/ucs-[a-z0-9]+/gi, '[id]')
    .slice(0, max);
}

interface ErrorDetails {
  name: string;
  message: string;
  stack?: string;
  source?: string;
}

function isIgnored({ message, stack, source }: ErrorDetails): boolean {
  if (IGNORED_MESSAGES.some((pattern) => pattern.test(message))) return true;
  return EXTENSION_SOURCE.test(source ?? '') || /(chrome|moz|safari-web)-extension:/i.test(stack ?? '');
}

function toDetails(value: unknown, fallbackMessage = ''): ErrorDetails {
  if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
  return { name: typeof value, message: typeof value === 'string' ? value : fallbackMessage };
}

/**
 * Reports uncaught errors and unhandled promise rejections that the render error boundary cannot see.
 * Repeats are dropped and the total is capped, so one broken loop cannot flood the telemetry sheet.
 */
export function installErrorReporting(): void {
  const seen = new Set<string>();

  const report = (kind: 'error' | 'unhandled_rejection', details: ErrorDetails) => {
    try {
      if (seen.size >= MAX_REPORTS_PER_LOAD || isIgnored(details)) return;
      const message = clipText(details.message, 2, 200);
      const stack = clipText(details.stack, 6, 600);
      const key = `${details.name}|${message}|${stack.slice(0, 120)}`;
      if (seen.has(key)) return;
      seen.add(key);
      useTelemetryStore.getState().recordEvent({
        eventName: 'app_error',
        category: 'app',
        source: kind,
        metadata: { errorName: details.name, message, stack },
      });
    } catch {
      // Reporting must never cause another error.
    }
  };

  window.addEventListener('error', (event) => {
    report('error', { ...toDetails(event.error, event.message), source: event.filename });
  });
  window.addEventListener('unhandledrejection', (event) => {
    report('unhandled_rejection', toDetails(event.reason, 'Unhandled promise rejection'));
  });
}
