import { createEffect, createSignal, type Accessor } from 'solid-js';

/**
 * Data that only decorates a page (names for a select, a hint beside a row):
 * undefined while it loads, and its readers never suspend or fail. A failed
 * load keeps the last value and is logged. Anything whose loading or failure the user should
 * see is an async memo under a LoadBoundary instead.
 *
 * The fetcher is tracked: the signals it reads synchronously load it again.
 */
export function createAmbient<T>(fetcher: () => Promise<T>): [value: Accessor<T | undefined>, refetch: () => void] {
  const [value, setValue] = createSignal<T | undefined>(undefined);
  const [version, setVersion] = createSignal(0);
  createEffect(
    // The promise is boxed, or the compute would wait for it, and the value
    // would read to Solid as state derived a flush late.
    () => {
      version();
      return { loading: fetcher() };
    },
    {
      effect: ({ loading }) => {
        let stale = false;
        loading.then(
          (v) => {
            if (!stale) setValue(() => v);
          },
          (e) => console.error(e),
        );
        return () => {
          stale = true;
        };
      },
      error: (e) => {
        console.error(e);
      },
    },
  );
  return [value, () => void setVersion((n) => n + 1)];
}
