'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { localRequest } from '@/lib/local-api';
import './external-skills.css';

const agents = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' };
type AgentId = keyof typeof agents;
type SkillState = { agents: { id: AgentId; path: string; status: 'installed' | 'occupied' | 'unsupported' | 'not_installed' }[] };

export function ExternalSkills({ onContinue }: { onContinue?: () => void }) {
  const { t } = useLocale();
  const [result, setResult] = useState<SkillState>();
  const [busy, setBusy] = useState<AgentId[]>([]);
  const [selected, setSelected] = useState<AgentId[]>([]);
  const [failed, setFailed] = useState(false);
  const pending = busy.length > 0;
  const selectable = result?.agents.flatMap(agent => agent.status === 'not_installed' ? [agent.id] : []) ?? [];
  const allSelected = selected.length === selectable.length;
  const installed = result?.agents.some(agent => agent.status === 'installed');

  useEffect(() => {
    let active = true;
    void localRequest<SkillState>('external-skills').then(response => {
      if (active) setResult(response);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);

  async function install(ids: AgentId[]) {
    if (!ids.length || pending) return;
    setBusy(ids);
    setFailed(false);
    try {
      const next = await localRequest<SkillState>('external-skills', 'POST', { agents: ids });
      setResult(next);
      setSelected([]);
      setFailed(ids.some(id => !next.agents.some(agent => agent.id === id && agent.status === 'installed')));
    } catch { setFailed(true); }
    finally { setBusy([]); }
  }

  return <div className="external-skills" aria-busy={pending}>
    {onContinue && <div className="external-choices">
      {t('Supported agents', 'Agen yang didukung')}
      {!!selectable.length && <button type="button" className="v6-button" disabled={pending} onClick={() => setSelected(allSelected ? [] : selectable)}>
        {allSelected ? t('Clear selection', 'Hapus pilihan') : t('Select all', 'Pilih semua')}
      </button>}
    </div>}
    {!result && !failed && <small>{t('Checking skill folders…', 'Memeriksa folder skill…')}</small>}
    {result?.agents.map(({ id, path, status }) => {
      const showCheck = !!onContinue && status === 'not_installed';
      const Row = showCheck ? 'label' : 'div';
      return <Row className="external-skill" key={id} title={path}>
        <span aria-hidden="true" data-agent={id} style={{ backgroundImage: 'url(/brand/ai/' + id + '.png)' }} />
        <span>{agents[id]}{(!onContinue || selected.includes(id)) && <small>{path}</small>}</span>
        {showCheck ?
          <input type="checkbox" disabled={pending} aria-label={agents[id]} checked={selected.includes(id)}
            onChange={event => setSelected(event.target.checked ? [...selected, id] : selected.filter(value => value !== id))} /> :
          status === 'not_installed' ?
            <button className="v6-button" type="button" disabled={pending} onClick={() => void install([id])}
              aria-label={t('Install skill for ', 'Pasang skill untuk ') + agents[id]}>
              {busy.includes(id) ? t('Installing…', 'Memasang…') : t('Install', 'Pasang')}
            </button> :
            <span role="status">{status === 'installed' ? <><Check size={13} />{t('Installed', 'Terpasang')}</> :
              status === 'occupied' ? t('In use', 'Terpakai') : t('Unavailable', 'Tak tersedia')}</span>}
      </Row>;
    })}
    {failed && <small role="alert">{t('Could not verify all skills. Check the folders in Settings.', 'Sebagian skill tidak dapat diperiksa. Periksa folder di Pengaturan.')}</small>}
    {result && (!onContinue || selected.includes('codex')) &&
      <small>{t('Other tools may also read the shared Codex folder. Existing files stay untouched.', 'Folder Codex bisa dibaca alat lain. Berkas yang sudah ada tetap utuh.')}</small>}
    {onContinue && <>
      <div className="external-actions">
        {!!selected.length && <button className="v6-button" type="button" disabled={pending} onClick={() => void install(selected)}>
          {pending ? t('Installing…', 'Memasang…') : t('Install selected', 'Pasang pilihan')}
        </button>}
        <button className="v6-button" type="button" disabled={pending} onClick={onContinue}>
          {installed ? t('Continue', 'Lanjutkan') : t('Continue without agents', 'Lanjut tanpa agen')}
        </button>
      </div>
      <small className="external-later">{t('You can set this up later in Privacy & session.', 'Anda bisa mengaturnya nanti di Privasi & sesi.')}</small>
    </>}
  </div>;
}
