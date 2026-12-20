export interface Job { stop(): void }

/** Run `fn` every `ms`. Errors (sync or async) are logged, never thrown; the timer never keeps the process alive. */
export function every(ms: number, name: string, fn: () => void | Promise<void>): Job {
  const timer = setInterval(() => {
    try {
      Promise.resolve(fn()).catch((err) => console.error(`[job:${name}]`, err));
    } catch (err) {
      console.error(`[job:${name}]`, err);
    }
  }, ms);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
