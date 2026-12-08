import { useEffect, useState } from 'react';
import { t } from '../i18n.ts';
import { pendingCount } from '../offline.ts';

/** True while the device has no network. Browsers only know about the device's own connection, not the server. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

/** A slim note at the top of every page while offline, so a short list or missing page doesn't look like lost data. */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  const waiting = pendingCount();
  return (
    <div className="offline-banner" role="status">
      <span aria-hidden>📴</span>
      <span>
        <strong>{t("You're offline.")}</strong>{' '}
        {t('Showing what was saved on this device.')}{' '}
        {waiting === 1 ? t('1 change will sync when you reconnect.')
          : waiting > 1 ? t('{n} changes will sync when you reconnect.', { n: waiting })
          : t('Shopping list changes sync when you reconnect.')}
      </span>
    </div>
  );
}
