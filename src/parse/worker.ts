// Parses files off the main thread, so a large log never freezes the page.
import { MAX_BYTES, parseText, readText, transferables } from './index';
import type { ParseResult } from '../model/types';

interface Job { id: number; file: File }

const post = (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage.bind(self);

/** Reads one file and sends its result back; it never fails. */
async function handle({ id, file }: Job): Promise<void> {
  let res: ParseResult;
  try {
    if (file.size > MAX_BYTES) res = { ok: false, file: file.name, error: 'tooBig' };
    else res = parseText(await readText(file), file.name, file.size);
  } catch {
    res = { ok: false, file: file.name, error: 'unreadable' };
  }
  try {
    post({ id, res }, transferables(res));
  } catch {
    // A result that can't be sent (something in it can't be copied): the file counts as unreadable.
    post({ id, res: { ok: false, file: file.name, error: 'unreadable' } }, []);
  }
}

// One file at a time: a file's text is asked for only once the file before it has been sent back. Started as they
// arrive, every file waiting would have its whole text in memory at once.
let queue: Promise<void> = Promise.resolve();
self.addEventListener('message', (e: MessageEvent<Job>) => {
  // A file that fails in a way `handle` doesn't catch mustn't hold up the files after it. (The promise handed back is
  // for the tests, which wait for the file to be done with.)
  queue = queue.then(() => handle(e.data)).catch(() => undefined);
  return queue;
});

// Loaded: from here on a failure is this worker crashing on a file, not its code failing to load (see client.ts).
post({ ready: true }, []);
