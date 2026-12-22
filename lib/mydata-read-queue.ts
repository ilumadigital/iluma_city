import { createHash } from 'node:crypto';
import type { MydataPage } from './mydata-parser.ts';
import { MydataReadError } from './mydata-read-errors.ts';

const spacing = 1_000;
const cacheLifetime = 120_000;
const fallbackDelay = 300_000;

export function retryDelay(header: string | null, now: number) {
  const value = header?.trim() ?? '';
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isSafeInteger(delay) && delay > 0 ? Math.max(spacing, delay) : fallbackDelay;
}

type Lane = { tail: Promise<void>; waiting: number; next: number; blockedUntil: number };
type Read = {
  organization: string; user: string; key: string; url: string; deadline: number;
  firstPage: boolean;
};
const digest = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// One lane per subscription, shared by the standalone server's preview, statements and worker.
// Only complete, single-page AADE reads can be reused. CRM receipts and permissions are always read anew.
export function createMydataQueue(
  now = () => Date.now(),
  sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
) {
  const lanes = new Map<string, Lane>();
  const pending = new Map<string, Promise<MydataPage>>();
  const cache = new Map<string, { expires: number; page: MydataPage }>();

  return async function read(args: Read, load: (onLimit: (header: string | null) => void) => Promise<MydataPage>) {
    const subscription = digest(args.key);
    const id = digest(subscription, args.organization, args.user, args.url);
    const start = now();
    if (args.deadline <= start) throw new MydataReadError('AADE_TIMEOUT');
    for (const [k, item] of cache) if (item.expires <= start) cache.delete(k);
    for (const [k, lane] of lanes)
      if (!lane.waiting && Math.max(lane.next, lane.blockedUntil) <= start) lanes.delete(k);
    const hit = cache.get(id);
    if (hit) return structuredClone(hit.page);
    const active = pending.get(id);
    if (active) return structuredClone(await active);

    const lane = lanes.get(subscription) ?? {tail: Promise.resolve(), waiting: 0, next: 0, blockedUntil: 0};
    lanes.set(subscription, lane);
    lane.waiting++;
    const task = lane.tail.then(async () => {
      if (lane.blockedUntil > now()) throw new MydataReadError('AADE_RATE_LIMITED', 429);
      const wait = lane.next - now();
      if (lane.next >= args.deadline) throw new MydataReadError('AADE_TIMEOUT');
      if (wait > 0) await sleep(wait);
      if (now() >= args.deadline) throw new MydataReadError('AADE_TIMEOUT');
      try {
        const page = await load(header => { lane.blockedUntil = now() + retryDelay(header, now()); });
        if (args.firstPage && !page.continuation && !page.skipped_invoice_elements &&
            !page.unreadable_invoice_elements && !page.unreadable_credit_elements &&
            !page.conflicting_invoice_elements && JSON.stringify(page).length <= 250_000) {
          if (cache.size >= 32) cache.delete(cache.keys().next().value!);
          cache.set(id, { expires: now() + cacheLifetime, page });
        }
        return page;
      } finally {
        lane.next = now() + spacing;
      }
    });
    pending.set(id, task);
    const done = () => { pending.delete(id); lane.waiting--; };
    lane.tail = task.then(done, done);
    return structuredClone(await task);
  };
}
