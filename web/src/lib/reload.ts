import { flush, refresh, type Refreshable } from 'solid-js';

/**
 * Load an async memo again: every refetch goes through here. A write made in
 * the same batch as refresh() is held until the load lands (a dialog closed
 * after a refetch stayed open and disabled), so flush on both sides: what was
 * written before, and what the caller writes next, show at once.
 *
 * Call it from event handlers and async code, not from an effect's apply,
 * where flush() does nothing. Rejects when the load fails.
 */
export function reload<T>(source: Refreshable<T>) {
  flush();
  const done = refresh(source);
  flush();
  return done;
}

/** onRetry for a boundary: load all of these again; the boundary shows a failure. */
export const retry =
  (...sources: Refreshable<unknown>[]) =>
  () =>
    sources.forEach((s) => void reload(s).catch(() => {}));

/**
 * `next`, with the row from `prev` wherever nothing in it changed, so <For>
 * keeps that row's DOM (an open <details>, what is typed into it).
 */
export function reuseRows<T>(prev: T[], next: T[], key: (row: T) => unknown = (r) => (r as { id?: unknown }).id): T[] {
  const old = new Map(prev.map((r) => [key(r), r]));
  return next.map((r) => {
    const o = old.get(key(r));
    return o !== undefined && JSON.stringify(o) === JSON.stringify(r) ? o : r;
  });
}

/** A list fetcher for createMemo whose unchanged rows stay the same objects. */
export function keepRows<T>(fetch: () => Promise<T[]>, key?: (row: T) => unknown) {
  let prev: T[] = [];
  return () => fetch().then((next) => (prev = reuseRows(prev, next, key)));
}

/**
 * For data that is polled: after a first success, a failed load keeps what is
 * on screen (and is logged), and the next one recovers.
 */
export function keepLast<T>(fetch: () => Promise<T>) {
  let last: { value: T } | undefined;
  return () =>
    fetch().then(
      (value) => (last = { value }).value,
      (e: unknown) => {
        if (!last) throw e;
        console.error(e);
        return last.value;
      },
    );
}
