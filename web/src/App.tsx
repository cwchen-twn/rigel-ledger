import { createRouter, useLocation, useParams, type RouteSectionProps } from '@solidjs/router';
import { createEffect, createSignal, Errored, Loading, Match, Show, Switch, type Element, type ParentComponent } from 'solid-js';
import { AppShell } from '~/components/AppShell';
import { setNewBuildHandler } from '~/api/client';
import { LoadBoundary, LoadError } from '~/components/LoadBoundary';
import { Redirect } from '~/components/Redirect';
import { Toaster } from '~/components/ui/toast';
import { I18nProvider, useI18n } from '~/i18n';
import Accounts from '~/pages/Accounts';
import BookSettings from '~/pages/BookSettings';
import Admin from '~/pages/admin/Admin';
import Home from '~/pages/Home';
import Invite from '~/pages/Invite';
import Login from '~/pages/Login';
import Register from '~/pages/Register';
import Connections from '~/pages/Connections';
import Imports from '~/pages/Imports';
import Reports from '~/pages/Reports';
import RequestAccess from '~/pages/RequestAccess';
import SetupMFA from '~/pages/SetupMFA';
import VerifyLink from '~/pages/VerifyLink';
import Welcome from '~/pages/Welcome';
import NotFound from '~/pages/NotFound';
import Onboarding from '~/pages/Onboarding';
import Overview from '~/pages/Overview';
import Transactions from '~/pages/Transactions';
import UserSettings from '~/pages/UserSettings';
import { BookProvider, useBook } from '~/stores/book';
import { SessionProvider, useSession } from '~/stores/session';

/** Providers that need the router (navigation on 401) wrap every route. */
function Root(props: RouteSectionProps) {
  return (
    <SessionProvider>
      {props.children}
      <NewVersionBanner />
      <Toaster />
    </SessionProvider>
  );
}

/**
 * A tab left open across a deploy keeps running the old bundle, whatever the
 * cache does. The API names the current build; when it differs, offer a
 * reload instead of letting old code misread new answers (a blank page once).
 */
function NewVersionBanner() {
  const { t } = useI18n();
  const [show, setShow] = createSignal(false);
  setNewBuildHandler(() => setShow(true));
  return (
    <Show when={show()}>
      <div role="status" class="fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
        <div class="flex items-center gap-3 rounded-lg border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-md">
          <span>{t('app.new_version')}</span>
          <button type="button" class="rounded-md bg-primary px-3 py-1 text-primary-foreground hover:bg-primary/90" onClick={() => location.reload()}>
            {t('app.reload')}
          </button>
          <button type="button" class="text-muted-foreground hover:text-foreground" onClick={() => setShow(false)}>
            {t('app.later')}
          </button>
        </div>
      </div>
    </Show>
  );
}

/**
 * Wait for the session; send anonymous visitors to /login, and anyone who
 * has not finished the first-login wizard to /welcome (the API refuses them
 * everything else anyway).
 */
const RequireUser: ParentComponent = (props) => {
  const { user, refresh } = useSession();
  const location = useLocation();
  const pending = () => {
    const u = user();
    return !!u && (!u.initialized || u.password_must_change);
  };
  // Two-factor sign-in is required and this session has not passed one.
  const needsMFA = () => {
    const u = user();
    return !!u && !pending() && !!u.mfa_required && (u.session_aal ?? 2) < 2;
  };
  return (
    <Errored
      fallback={(err, reset) => (
        <LoadError
          error={err()}
          onRetry={() => {
            void refresh();
            reset();
          }}
        />
      )}
    >
      <Loading fallback={null}>
        <Switch>
          <Match when={user() === null}>
            <Redirect href="/login" />
          </Match>
          <Match when={pending() && location.pathname !== '/welcome'}>
            <Redirect href="/welcome" />
          </Match>
          <Match when={needsMFA() && location.pathname !== '/setup-2fa'}>
            <Redirect href="/setup-2fa" />
          </Match>
          <Match when={user()}>{props.children}</Match>
        </Switch>
      </Loading>
    </Errored>
  );
};

function WelcomeRoute() {
  const { user } = useSession();
  return (
    <RequireUser>
      <Show when={!user()?.initialized || user()?.password_must_change} fallback={<Redirect href="/" />}>
        <Welcome />
      </Show>
    </RequireUser>
  );
}

/** Keeps the console error of what a boundary with no message caught. */
function LogError(props: { error: unknown }) {
  createEffect(
    () => props.error,
    (e) => {
      console.error(e);
    },
  );
  return null;
}

/** Signed-out pages: a signed-in visitor goes home instead. */
function SignedOut(props: { page: () => Element }) {
  const { user } = useSession();
  return (
    // A failed /api/me leaves these pages blank.
    <Errored fallback={(err) => <LogError error={err()} />}>
      <Loading fallback={null}>
        <Show when={user()} fallback={props.page()}>
          {/* Straight to the wizard: by way of "/" is a second navigation. */}
          <Redirect href={user()?.initialized && !user()?.password_must_change ? '/' : '/welcome'} />
        </Show>
      </Loading>
    </Errored>
  );
}

/** Signed-in pages outside a book: the shell points at the default book. */
function UserLayout(props: RouteSectionProps) {
  const { user, refetchCommodities } = useSession();
  const location = useLocation();
  return (
    <RequireUser>
      <AppShell bookId={user()?.default_book_id ?? null}>
        <LoadBoundary on={location.pathname} onRetry={refetchCommodities}>
          {props.children}
        </LoadBoundary>
      </AppShell>
    </RequireUser>
  );
}

/** The page inside the shell, so the shell stays while a book loads. */
function BookPage(props: { children: Element }) {
  const book = useBook();
  const { refetchCommodities } = useSession();
  const location = useLocation();
  return (
    <LoadBoundary
      on={location.pathname}
      onRetry={() => {
        refetchCommodities();
        book.refetchBook();
        book.refetchAccounts();
      }}
    >
      {props.children}
    </LoadBoundary>
  );
}

function BookLayout(props: RouteSectionProps) {
  const params = useParams();
  const id = () => Number(params.bookId);
  return (
    <RequireUser>
      <Show when={Number.isInteger(id()) && id() > 0} fallback={<NotFound />}>
        {/* keyed: switching books remounts the providers with fresh data */}
        <Show when={id()} keyed>
          {(bookId) => (
            <BookProvider bookId={bookId}>
              <AppShell bookId={bookId}>
                <BookPage>{props.children}</BookPage>
              </AppShell>
            </BookProvider>
          )}
        </Show>
      </Show>
    </RequireUser>
  );
}

const AppRouter = createRouter({
  routes: [
    { path: '/login', component: () => <SignedOut page={() => <Login />} /> },
    { path: '/register', component: () => <SignedOut page={() => <Register />} /> },
    { path: '/request-access', component: () => <SignedOut page={() => <RequestAccess />} /> },
    // These two sign the visitor in themselves.
    { path: '/invite/:token', component: () => <SignedOut page={() => <Invite />} /> },
    { path: '/verify', component: VerifyLink },
    { path: '/welcome', component: WelcomeRoute },
    { path: '/setup-2fa', component: () => <RequireUser><SetupMFA /></RequireUser> },
    { path: '/', component: () => <RequireUser><Home /></RequireUser> },
    {
      path: '/',
      component: UserLayout,
      children: [
        { path: '/onboarding', component: Onboarding },
        { path: '/settings', component: UserSettings },
        { path: '/connections', component: Connections },
        { path: '/admin/:tab?', component: Admin },
      ],
    },
    {
      path: '/b/:bookId',
      component: BookLayout,
      children: [
        { path: '/', component: Overview },
        { path: '/transactions', component: Transactions },
        { path: '/accounts', component: Accounts },
        { path: '/reports/:tab?', component: Reports },
        { path: '/imports', component: Imports },
        { path: '/settings', component: BookSettings },
      ],
    },
    { path: '*', component: NotFound },
  ],
});

export default function App() {
  return (
    <I18nProvider>
      <AppRouter>{(props) => <Root {...props} />}</AppRouter>
    </I18nProvider>
  );
}
