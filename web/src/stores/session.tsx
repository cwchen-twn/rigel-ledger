import { useNavigate } from '@solidjs/router';
import { createContext, createEffect, createMemo, createSignal, flush, onCleanup, useContext, type Accessor, type ParentComponent } from 'solid-js';
import { api, ApiError, setUnauthenticatedHandler } from '~/api/client';
import type { Commodity, CommodityKind, LoginResult, Settings, Theme, User } from '~/api/types';
import { useI18n } from '~/i18n';
import { reload as reloadSource } from '~/lib/reload';

interface Session {
  /** null when signed out. Not ready until /api/me answered; throws if it failed. */
  user: Accessor<User | null>;
  /**
   * Everything an account can hold: currencies, securities, points. Not ready
   * until loaded, and throws if that failed: kind() and decimals() must not
   * guess, so read these under a LoadBoundary.
   */
  commodities: Accessor<Commodity[]>;
  refetchCommodities: () => void;
  /** ISO currencies only: book base, display currency, exchange rates. */
  currencies: () => Commodity[];
  commodity: (code: string) => Commodity | undefined;
  kind: (code: string) => CommodityKind;
  decimals: (code: string) => number;
  /** Signs in, or returns the second step to take. */
  login: (username: string, password: string) => Promise<LoginResult>;
  /** After a finished sign-in (second step, passkey, link). */
  signedIn: (u: User) => void;
  logout: () => Promise<void>;
  saveSettings: (s: Settings) => Promise<User>;
  /** Replace the signed-in user after an update elsewhere (identity change, sign-in by link). */
  setUser: (u: User) => void;
  /** Reload /api/me (e.g. to pick up pending_email or a raised session). */
  refresh: () => Promise<void>;
}

const Ctx = createContext<Session>();

async function fetchMe(): Promise<User | null> {
  try {
    return await api.me();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

/** Put the .dark class on <html> for the chosen theme, following the OS for "system". */
function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark);
}

export const SessionProvider: ParentComponent = (props) => {
  const navigate = useNavigate();
  const { setLocale } = useI18n();
  const [user, setMe] = createSignal<User | null>(() => fetchMe());
  const commodities = createMemo(() => api.commodities());
  const refetchCommodities = () => void reloadSource(commodities).catch(() => {});
  const currencies = () => commodities().filter((c) => c.kind === 'currency');
  const commodity = (code: string) => commodities().find((c) => c.code === code);

  // Flushed at once: a refresh() in the same batch would drop the write, and
  // the route guards would still see the old user when the caller navigates.
  const mutate = (u: User | null) => {
    setMe(u);
    flush();
  };
  /** A failed reload shows in the guard that reads the user. */
  const reload = () => reloadSource(user).then(() => {}, () => {});

  setUnauthenticatedHandler(() => {
    mutate(null);
    navigate('/login', { replace: true });
  });

  // Language and theme apply the moment settings change -- no reload.
  // Signed out, the pages follow the browser's language.
  let theme: Theme = 'system';
  createEffect(() => user(), {
    effect: (u) => {
      if (u === null) {
        theme = 'system';
        const l = navigator.language?.slice(0, 2);
        if (l === 'en' || l === 'zh' || l === 'es') setLocale(l);
        return;
      }
      theme = u.theme;
      setLocale(u.language);
      applyTheme(u.theme);
    },
    // A failed /api/me shows in the guard that reads the user.
    error: () => {},
  });
  const media = matchMedia('(prefers-color-scheme: dark)');
  const onMedia = () => applyTheme(theme);
  media.addEventListener('change', onMedia);
  onCleanup(() => media.removeEventListener('change', onMedia));

  const decimals = (code: string) => commodity(code)?.decimals ?? 2;
  const kind = (code: string): CommodityKind => commodity(code)?.kind ?? 'currency';

  const session: Session = {
    user,
    commodities,
    refetchCommodities,
    currencies,
    commodity,
    kind,
    decimals,
    async login(username, password) {
      const r = await api.login(username, password);
      // Show the user at once; /api/me then adds the session's level.
      if (r.user) {
        mutate(r.user);
        void reload();
      }
      return r;
    },
    signedIn: (u) => {
      mutate(u);
      void reload();
    },
    async logout() {
      try {
        await api.logout();
      } finally {
        mutate(null);
        navigate('/login', { replace: true });
      }
    },
    async saveSettings(s) {
      const u = await api.updateSettings(s);
      mutate(u);
      return u;
    },
    setUser: (u) => mutate(u),
    refresh: reload,
  };

  return <Ctx value={session}>{props.children}</Ctx>;
};

export function useSession(): Session {
  return useContext(Ctx);
}
