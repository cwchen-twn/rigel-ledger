import { createMemo } from 'solid-js';
import { LoadBoundary } from '~/components/LoadBoundary';
import { api } from '~/api/client';
import { Card, CardContent, CardHeader, CardTitle } from '~/components/ui/card';
import { EventList } from '~/components/EventList';
import { useI18n } from '~/i18n';
import { keepRows, retry } from '~/lib/reload';

export function Activity() {
  const { t } = useI18n();
  const events = createMemo(keepRows(() => api.admin.events(200)));
  return (
    <Card>
      <CardHeader><CardTitle>{t('admin.tab_activity')}</CardTitle></CardHeader>
      <CardContent>
        <LoadBoundary onRetry={retry(events)}>
          <EventList events={events()} showUser />
        </LoadBoundary>
      </CardContent>
    </Card>
  );
}
