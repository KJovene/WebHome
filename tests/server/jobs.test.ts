import { afterEach, describe, expect, it, vi } from 'vitest';
import { every } from '../../server/jobs.js';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('every', () => {
  it('runs the job on each tick until stopped', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const job = every(100, 'x', fn);
    vi.advanceTimersByTime(350);
    expect(fn).toHaveBeenCalledTimes(3);
    job.stop();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('survives sync and async errors and logs them', async () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    let n = 0;
    const job = every(100, 'boom', async () => {
      n++;
      if (n === 1) throw new Error('async fail');
      if (n === 2) throw new Error('second');
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(n).toBe(3);
    expect(err).toHaveBeenCalledTimes(2);
    expect(String(err.mock.calls[0]![0])).toContain('boom');
    job.stop();
  });

  it('catches synchronous throws', () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const job = every(100, 'sync', () => { throw new Error('x'); });
    expect(() => vi.advanceTimersByTime(100)).not.toThrow();
    expect(err).toHaveBeenCalledTimes(1);
    job.stop();
  });
});
