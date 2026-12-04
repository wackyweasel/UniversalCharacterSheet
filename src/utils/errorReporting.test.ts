import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clipText, installErrorReporting } from './errorReporting';
import { useTelemetryStore } from '../store/useTelemetryStore';

describe('error reporting', () => {
  const listeners: Record<string, (event: unknown) => void> = {};
  const recordEvent = vi.fn();

  beforeEach(() => {
    recordEvent.mockClear();
    vi.stubGlobal('window', { addEventListener: (type: string, listener: (event: unknown) => void) => { listeners[type] = listener; } });
    vi.spyOn(useTelemetryStore, 'getState').mockReturnValue({ recordEvent } as never);
    installErrorReporting();
  });

  it('reports uncaught errors and rejections with session ids redacted', () => {
    listeners.error({ error: new Error('bad ucs-abcdefghij0123456789 link'), message: '' });
    listeners.unhandledrejection({ reason: 'nope' });

    expect(recordEvent).toHaveBeenCalledTimes(2);
    expect(recordEvent.mock.calls[0][0].metadata.message).toBe('bad [id] link');
    expect(recordEvent.mock.calls[1][0].source).toBe('unhandled_rejection');
  });

  it('ignores noise, drops repeats, and caps the total', () => {
    listeners.error({ message: 'ResizeObserver loop completed with undelivered notifications.' });
    listeners.error({ error: new Error('x'), message: '', filename: 'chrome-extension://abc/content.js' });
    expect(recordEvent).not.toHaveBeenCalled();

    const repeated = new Error('same');
    listeners.error({ error: repeated, message: '' });
    listeners.error({ error: repeated, message: '' });
    expect(recordEvent).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 20; i += 1) listeners.error({ error: new Error(`distinct ${i}`), message: '' });
    expect(recordEvent).toHaveBeenCalledTimes(10);
  });

  it('clips text', () => {
    expect(clipText('a\nb\nc', 2, 100)).toBe('a | b');
    expect(clipText('abcdef', 5, 3)).toBe('abc');
  });
});
