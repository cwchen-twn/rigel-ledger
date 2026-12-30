import { createMemo, Errored, Loading, Show } from 'solid-js';
import { api } from '~/api/client';
import { LoadError } from '~/components/LoadBoundary';
import { Redirect } from '~/components/Redirect';
import { reload } from '~/lib/reload';
import { useSession } from '~/stores/session';

/** "/" goes to the default book, else the first book, else onboarding. */
export default function Home() {
  const { user } = useSession();
  const books = createMemo(() => api.books());
  const target = () => {
    const bs = books();
    const def = user()?.default_book_id;
    if (def && bs.some((b) => b.id === def)) return `/b/${def}`;
    return bs.length ? `/b/${bs[0].id}` : '/onboarding';
  };
  return (
    // Before: any failure here left the page empty (an old bundle meeting a
    // new API rendered nothing at all).
    <Errored
      fallback={(err, reset) => (
        <LoadError
          error={err()}
          onRetry={() => {
            void reload(books).catch(() => {});
            reset();
          }}
        />
      )}
    >
      <Loading fallback={null}>
        {/* Read here, not in Redirect's effect: a failed load must reach the boundary. */}
        <Show when={target()}>{(to) => <Redirect href={to()} />}</Show>
      </Loading>
    </Errored>
  );
}
