import { useNavigate } from '@solidjs/router';
import { createEffect } from 'solid-js';

/** Rendering this replaces the current history entry with `href`. */
export function Redirect(props: { href: string }) {
  const navigate = useNavigate();
  createEffect(
    () => props.href,
    (href) => {
      navigate(href, { replace: true });
    },
  );
  return null;
}
