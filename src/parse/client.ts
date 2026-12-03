import type { ParseResult } from '../model/types';
import { MAX_BYTES, parseText, readText } from './index';

// A small pool of parsing workers, so several files are read at the same time.
/** loaded: the worker's code has loaded (it says so as it starts). */
interface PoolWorker { w: Worker; busy: number; loaded: boolean }
const pool: PoolWorker[] = [];
let nextId = 1;
const pending = new Map<number, { done: (r: ParseResult) => void; worker: PoolWorker; file: File }>();
/**
 * Set once a worker fails before its code has loaded (a page opened before the
 * app was updated, or offline before the first file): no other worker's will.
 * Every file is then read on this thread, for the rest of the session.
 */
let noWorkers = false;

function poolSize(): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(4, cores - 1));
}

/** Reads a file on this thread. A file that can't be read, or that the reader fails on, is 'unreadable'. */
function readHere(file: File): Promise<ParseResult> {
  if (file.size > MAX_BYTES) return Promise.resolve({ ok: false, file: file.name, error: 'tooBig' });
  return readText(file)
    .then((t) => parseText(t, file.name, file.size))
    .catch((): ParseResult => ({ ok: false, file: file.name, error: 'unreadable' }));
}

/**
 * A worker that failed leaves the pool. One that crashed once loaded (on a file
 * too big for its memory, say: read here, it could freeze the page), or sent a
 * message that couldn't be read, counts each file it was reading as unreadable,
 * and the next file gets a fresh worker. One whose code never loaded
 * (`unstarted`) has its files read again on this thread, as is every file after
 * them (see noWorkers).
 */
function retire(pw: PoolWorker, unstarted: boolean) {
  const at = pool.indexOf(pw);
  if (at < 0) return;
  pool.splice(at, 1);
  pw.w.terminate();
  if (unstarted) noWorkers = true;
  for (const [id, job] of pending) {
    if (job.worker !== pw) continue;
    pending.delete(id);
    if (unstarted) void readHere(job.file).then(job.done);
    else job.done({ ok: false, file: job.file.name, error: 'unreadable' });
  }
}

/** The least busy worker, adding one to the pool while it is below its size. */
function pickWorker(): PoolWorker | null {
  if (noWorkers || typeof Worker === 'undefined') return null;
  let best = pool.reduce<PoolWorker | null>((a, b) => (!a || b.busy < a.busy ? b : a), null);
  if ((!best || best.busy > 0) && pool.length < poolSize()) {
    try {
      const pw: PoolWorker = { w: new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), busy: 0, loaded: false };
      pw.w.addEventListener('message', (e: MessageEvent<{ id: number; res: ParseResult } | { ready: true }>) => {
        pw.loaded = true;
        if ('ready' in e.data) return;
        const job = pending.get(e.data.id);
        if (!job) return;
        pending.delete(e.data.id);
        job.worker.busy--;
        job.done(e.data.res);
      });
      pw.w.addEventListener('error', () => retire(pw, !pw.loaded));
      pw.w.addEventListener('messageerror', () => retire(pw, false));
      pool.push(pw);
      best = pw;
    } catch {
      return best;
    }
  }
  return best;
}

/**
 * Parses one file in a worker, or on this thread where workers aren't
 * available or can't start. Either way it always resolves: a file that can't
 * be read, or that the reader fails on, is 'unreadable', and the other files
 * still load.
 */
export function parseFile(file: File): Promise<ParseResult> {
  const pw = pickWorker();
  if (!pw) return readHere(file);
  const id = nextId++;
  pw.busy++;
  return new Promise((resolve) => {
    pending.set(id, { done: resolve, worker: pw, file });
    pw.w.postMessage({ id, file });
  });
}
