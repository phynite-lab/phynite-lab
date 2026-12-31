'use client';

import { useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { useAccountSettings } from '@/app/use-account-settings';
import { useLocale } from '@/app/locale-provider';
import { useSession } from '@/app/use-session';
import { ProfileAvatar } from './AccountMenu';
import { LabbookMarkdown } from './LabbookMarkdown';
import './labbook-activity.css';

export type LabbookEvent = {
  id: string; time: string; label: string; body?: string; action?: { label: string; run: () => void };
};

export function LabbookActivity({ events, comment, disabled }: {
  events: LabbookEvent[];
  comment?: (body: string) => Promise<boolean>;
  disabled: boolean;
}) {
  const { session } = useSession();
  const { settings, photo } = useAccountSettings(session);
  const { t, intlLocale } = useLocale();
  const [reply, setReply] = useState('');
  const [all, expand] = useState(false);
  const [posting, submit] = useState(false);
  const name = settings.displayName || t('You', 'Anda');
  const avatar = <ProfileAvatar name={name} photo={photo} />;
  async function send() {
    if (!comment || disabled || posting || !reply.trim()) return;
    submit(true);
    try {
      if (await comment(reply)) setReply(latest => latest === reply ? '' : latest);
    } finally { submit(false); }
  }
  return <section className="lab-activity">
    <h2>{t('Activity', 'Aktivitas')}</h2>
    {events.length > 6 && <button className="lab-older" type="button" aria-expanded={all} onClick={() => expand(!all)}>
      {all ? t('Show recent activity', 'Tampilkan aktivitas terbaru') : t('Show earlier activity', 'Tampilkan aktivitas sebelumnya') + ' (' + (events.length - 6) + ')'}
    </button>}
    <ol>
      {(all ? events : events.slice(-6)).map(event => {
        const time = new Date(event.time);
        return <li key={event.id}>{avatar}<div>
          <div className="lab-event-line">
            <strong>{name}</strong>{event.label && <span>{event.label}</span>}
            {event.action && <button type="button" onClick={event.action.run}>{event.action.label}</button>}
            {Number.isFinite(time.valueOf()) && <time dateTime={event.time} title={time.toLocaleString(intlLocale)}>
              {time.toLocaleString(intlLocale, { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' })}
            </time>}
          </div>
          {event.body && <LabbookMarkdown text={event.body} />}
        </div></li>;
      })}
    </ol>
    {comment && <form className="lab-comment" onSubmit={event => { event.preventDefault(); void send(); }}>
      {avatar}
      <textarea rows={1} maxLength={4000} value={reply} onChange={event => setReply(event.target.value)}
        aria-label={t('Reply', 'Balas')} placeholder={t('Leave a comment…', 'Tambahkan komentar…')}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault(); void send();
          }
        }} />
      <button type="submit" title={t('Send comment', 'Kirim komentar')} aria-label={t('Send comment', 'Kirim komentar')}
        disabled={disabled || posting || !reply.trim()}><ArrowUp size={15} /></button>
    </form>}
  </section>;
}
