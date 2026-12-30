'use client';

import { useEffect, useState } from 'react';
import { useLocale } from '../locale-provider';
import { useUnsavedSettings } from '../use-unsaved-settings';
import { SettingsSection } from '@/components/SettingsPage';
import { localRequest } from '@/lib/local-api';

type Budget = { vcpus: number; memoryMiB: number; maxParallelJobs: number };
type Resources = Budget & { cpuCapacity: number; memoryCapacityMiB: number; memoryEnforcement?: string };
type Response = { resources: Resources };

export function LocalComputeBudget() {
  const { t, intlLocale } = useLocale();
  const [saved, setSaved] = useState<Resources>();
  const [draft, setDraft] = useState<Partial<Record<keyof Budget, string>>>({});
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const dirty = Object.keys(draft).length > 0;
  useUnsavedSettings(dirty);

  useEffect(() => {
    let current = true;
    void localRequest<Response>('resources').then(({ resources }) => {
      if (current) setSaved(resources);
    }).catch(reason => { if (current) setError(reason.message); });
    return () => { current = false; };
  }, [attempt]);

  const save = async () => {
    if (!saved || !dirty || busy) return;
    setBusy(true);
    setError('');
    try {
      const { resources } = await localRequest<Response>('resources', 'PUT', {
        vcpus: Number(draft.vcpus ?? saved.vcpus),
        memoryMiB: Number(draft.memoryMiB ?? saved.memoryMiB),
        maxParallelJobs: Number(draft.maxParallelJobs ?? saved.maxParallelJobs),
      });
      setSaved(resources);
      setDraft({});
      setConfirmed(true);
      window.dispatchEvent(new Event('phynite:compute-target-change'));
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  };
  const field = (key: keyof Budget, label: string) => {
    if (!saved) return null;
    const memory = key === 'memoryMiB';
    return <label>{label}
      <input type="number" min={memory ? Math.min(1024, saved.memoryCapacityMiB) : 1}
        max={memory ? saved.memoryCapacityMiB : saved.cpuCapacity} step={1} required
        disabled={busy} value={draft[key] ?? saved[key]} onChange={event => {
          const next = { ...draft, [key]: event.target.value };
          if (event.target.value === String(saved[key])) delete next[key];
          setDraft(next); setConfirmed(false); setError('');
        }} />
    </label>;
  };
  return <SettingsSection id="compute-defaults" title={t('This computer', 'Komputer ini')}
    actions={saved && <span className="compute-capacity">{saved.cpuCapacity.toLocaleString(intlLocale)} {t('logical cores','core logis')} · {(saved.memoryCapacityMiB / 1024).toLocaleString(intlLocale, { maximumFractionDigits: 2 })} GiB RAM</span>}>
    {saved ? <form className="compute-budget" data-settings-dirty={dirty || undefined} onSubmit={event => { event.preventDefault(); void save(); }}>
      {field('vcpus', 'CPU')}
      {field('memoryMiB', 'RAM (MiB)')}
      {field('maxParallelJobs', t('Parallel jobs', 'Job paralel'))}
      <button className="v6-button" disabled={!dirty || busy}>{busy ? t('Saving…','Menyimpan…') : t('Save budget','Simpan anggaran')}</button>
      <p>{confirmed && <span role="status">{t('Saved. ', 'Tersimpan. ')}</span>}
        {t('Limits apply to new jobs.', 'Batas berlaku untuk job baru.')}
        {saved.memoryEnforcement === 'rss-watchdog' && t(' Phynite stops jobs that exceed the RAM budget. The OS does not enforce a hard limit.', ' Phynite menghentikan job yang melebihi anggaran RAM. OS tidak menerapkan batas keras.')}
      </p>
    </form> : !error && <p role="status" className="settings-group-content">{t('Reading resources…', 'Memeriksa sumber daya…')}</p>}
    {error && <p role="alert" className="settings-group-content">{error} {!saved && <button className="v6-button" onClick={() => {
      setError(''); setAttempt(value => value + 1);
    }}>{t('Retry', 'Coba lagi')}</button>}</p>}
  </SettingsSection>;
}
