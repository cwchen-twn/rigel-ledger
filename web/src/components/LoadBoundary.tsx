import { Errored, Loading, type Element } from 'solid-js';
import { Button } from '~/components/ui/button';
import { ErrorState, Skeleton } from '~/components/ui/misc';
import { useI18n } from '~/i18n';
import { cn } from '~/lib/cn';

function Failed(props: { error: unknown; onRetry: () => void }) {
  const { t, te } = useI18n();
  return <ErrorState title={t('error.load_failed')} message={te(props.error)} retryLabel={t('common.retry')} onRetry={props.onRetry} />;
}

/** A failed load in place of the whole page, when there is no shell to hold it. */
export function LoadError(props: { error: unknown; onRetry: () => void }) {
  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <div class="w-full max-w-md">
        <Failed error={props.error} onRetry={props.onRetry} />
      </div>
    </div>
  );
}

/**
 * The boundary for what reads async data: a skeleton until the first load,
 * then why it failed with a retry, never an empty page. Retry runs again what
 * failed inside; `onRetry` also reloads the sources read from above.
 * A change of `on` shows the skeleton again instead of the old content.
 */
export function LoadBoundary(props: { children: Element; onRetry?: () => void; fallback?: Element; on?: unknown }) {
  return (
    <Errored
      fallback={(err, reset) => (
        <Failed
          error={err()}
          onRetry={() => {
            props.onRetry?.();
            reset();
          }}
        />
      )}
    >
      <Loading fallback={props.fallback ?? <Skeleton class="h-40 w-full" />} on={props.on}>
        {props.children}
      </Loading>
    </Errored>
  );
}

/**
 * For a button or a note that needs loaded data: nothing (or `fallback`) until
 * it is there, and nothing on a failure, which a boundary nearby reports.
 */
export function Quiet(props: { children: Element; fallback?: Element }) {
  return (
    <Errored fallback={() => props.fallback}>
      <Loading fallback={props.fallback}>{props.children}</Loading>
    </Errored>
  );
}

/**
 * The boundary for one control: a failed list leaves a retry in its place, not
 * an error over the whole page.
 */
export function FieldBoundary(props: { children: Element; onRetry: () => void; class?: string }) {
  const { t } = useI18n();
  return (
    <Errored
      fallback={(_, reset) => (
        <Button
          variant="outline"
          class={cn('w-full', props.class)}
          onClick={() => {
            props.onRetry();
            reset();
          }}
        >
          {t('common.retry')}
        </Button>
      )}
    >
      <Loading fallback={<Skeleton class={cn('h-9 w-full', props.class)} />}>{props.children}</Loading>
    </Errored>
  );
}
