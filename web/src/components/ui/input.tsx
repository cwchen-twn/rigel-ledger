// Form controls styled after shadcn/ui (MIT). Selects and checkboxes are native
// elements: accessible, keyboard- and mobile-friendly with no extra JS.
import type { ComponentProps, JSX } from '@solidjs/web';
import { children, createContext, createEffect, createUniqueId, omit, useContext } from 'solid-js';
import { cn } from '~/lib/cn';

/**
 * A Field hands its control an id, so the label is tied to it (`for`) and the
 * error or hint describes it: the control gets an accessible name without
 * every caller wiring ids by hand.
 */
interface FieldCtx {
  id: string;
  describedBy: () => string | undefined;
  invalid: () => boolean;
}
// null: a control outside a Field.
const FieldContext = createContext<FieldCtx | null>(null);

/** Props a control inside a Field should carry; explicit props still win. */
export function useFieldProps(): { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: 'true' } {
  const f = useContext(FieldContext);
  if (!f) return {};
  return {
    get id() { return f.id; },
    get 'aria-describedby'() { return f.describedBy(); },
    // The string: Solid 2 writes a true boolean as an empty attribute, which
    // ARIA and the aria-invalid: styles both read as not invalid.
    get 'aria-invalid'() { return f.invalid() ? ('true' as const) : undefined; },
  };
}

const control =
  'w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs transition-[color,box-shadow] ' +
  'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-ring focus-visible:ring-[3px] ' +
  'focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive ' +
  'aria-invalid:ring-destructive/20 dark:bg-input/30';

/**
 * The Field's id and description, unless the caller passed its own: an
 * explicit undefined in a spread would otherwise remove them.
 */
function useFieldAttrs(props: Pick<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid'>) {
  const field = useFieldProps();
  return {
    get id() { return props.id ?? field.id; },
    get 'aria-describedby'() { return props['aria-describedby'] ?? field['aria-describedby']; },
    get 'aria-invalid'() { return props['aria-invalid'] ?? field['aria-invalid']; },
  };
}

export function Input(props: ComponentProps<'input'>) {
  const rest = omit(props, 'class', 'id', 'aria-describedby', 'aria-invalid');
  const field = useFieldAttrs(props);
  return <input {...rest} {...field} class={cn(control, 'h-9 py-1', props.class)} />;
}

export function Textarea(props: ComponentProps<'textarea'>) {
  const rest = omit(props, 'class', 'id', 'aria-describedby', 'aria-invalid');
  const field = useFieldAttrs(props);
  return <textarea {...rest} {...field} class={cn(control, 'min-h-16 py-2', props.class)} />;
}

export function Select(props: ComponentProps<'select'>) {
  const rest = omit(props, 'class', 'children', 'id', 'aria-describedby', 'aria-invalid');
  const field = useFieldAttrs(props);
  let el: HTMLSelectElement | undefined;
  const options = children(() => props.children);
  // The browser drops a `value` set before its option exists: when the options
  // arrive later (currencies, accounts, books all load async) it falls back to
  // the first one -- a USD line showed "AED". Re-apply the value whenever the
  // options or the value change.
  createEffect(() => [options(), props.value] as const, {
    effect: ([, value]) => {
      if (el && value !== undefined) el.value = String(value);
    },
    // A failed load shows in the boundary around the select.
    error: () => {},
  });
  return (
    <select ref={el} {...rest} {...field} class={cn(control, 'h-9 py-1 pr-8', props.class)}>
      {options()}
    </select>
  );
}

export function Checkbox(props: Omit<ComponentProps<'input'>, 'type'> & { label?: JSX.Element }) {
  const rest = omit(props, 'class', 'label');
  return (
    <label class={cn('inline-flex cursor-pointer items-center gap-2 text-sm', props.class as string)}>
      <input type="checkbox" class="size-4 rounded border-input accent-primary" {...rest} />
      {props.label}
    </label>
  );
}

export function Label(props: ComponentProps<'label'>) {
  const rest = omit(props, 'class');
  return <label class={cn('text-sm font-medium leading-none select-none', props.class)} {...rest} />;
}

/** A label, a control and an optional error or hint under it. */
export function Field(props: { label: JSX.Element; error?: string; hint?: JSX.Element; class?: string; children: JSX.Element }) {
  const id = createUniqueId();
  const noteId = `${id}-note`;
  const ctx: FieldCtx = {
    id,
    describedBy: () => (props.error || props.hint ? noteId : undefined),
    invalid: () => !!props.error,
  };
  return (
    <div class={cn('grid content-start gap-1.5', props.class)}>
      <Label for={id}>{props.label}</Label>
      <FieldContext value={ctx}>{props.children}</FieldContext>
      {props.error ? (
        <p id={noteId} class="text-xs text-destructive">{props.error}</p>
      ) : props.hint ? (
        <p id={noteId} class="text-xs text-muted-foreground">{props.hint}</p>
      ) : null}
    </div>
  );
}
