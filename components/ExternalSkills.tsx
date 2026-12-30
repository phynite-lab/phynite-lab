'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronRight, Copy, RefreshCw } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { SettingsSection } from './SettingsPage';
import { localRequest } from '@/lib/local-api';
import './external-skills.css';

export const agents = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' };
type AgentId = keyof typeof agents;
type SkillState = { guide: string; agents: { id: AgentId; path: string; status: 'installed' | 'disabled' | 'occupied' | 'unsupported' | 'not_installed' }[] };

export function ExternalSkills({ onContinue }: { onContinue?: () => void }) {
  const { t } = useLocale();
  const [result, setResult] = useState<SkillState>();
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<AgentId[]>([]);
  const [selected, setSelected] = useState<AgentId[]>([]);
  const [failed, setFailed] = useState(false);
  const pending = refreshing || busy.length > 0;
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

  async function refresh() {
    if (pending) return;
    setRefreshing(true);
    setFailed(false);
    try { setResult(await localRequest<SkillState>('external-skills')); }
    catch { setFailed(true); }
    finally { setRefreshing(false); }
  }

  async function change(ids: AgentId[], action: 'install' | 'enable' | 'disable' = 'install') {
    if (!ids.length || pending) return;
    setBusy(ids);
    setFailed(false);
    try {
      const next = await localRequest<SkillState>('external-skills', 'POST', action === 'install' ? { agents: ids } : { agents: ids, action });
      setResult(next);
      setSelected([]);
      setFailed(ids.some(id => !next.agents.some(agent => agent.id === id && agent.status === (action === 'disable' ? 'disabled' : 'installed'))));
    } catch { setFailed(true); }
    finally { setBusy([]); }
  }

  if (!onContinue) return <>
    <SettingsSection id="external-skills" title={t('External coding agents', 'Agen pemrograman eksternal')}
      actions={<button type="button" className="v6-button" disabled={pending || (!result && !failed)} onClick={() => void refresh()}>
        <RefreshCw size={13} aria-hidden="true" />{refreshing ? t('Checking…', 'Memeriksa…') : t('Refresh', 'Perbarui')}
      </button>}>
      <div className="agent-list" aria-busy={pending || (!result && !failed)}>
        {!result && !failed && <div role="status" aria-label={t('Checking skill folders…', 'Memeriksa folder skill…')}>
          {[0,1,2].map(index => <div key={index} className="identity-loading" />)}
        </div>}
        {result?.agents.map(agent => <AgentRow key={agent.id} agent={agent} pending={pending} busy={busy.includes(agent.id)}
          change={action => void change([agent.id], action)} />)}
        {failed && <p className="settings-group-content" role="alert">{t('Could not verify the skills. Refresh to check their status.', 'Skill tidak dapat diverifikasi. Perbarui untuk memeriksa statusnya.')}</p>}
      </div>
    </SettingsSection>
    {result && <SettingsSection title={t('Phynite Lab skill', 'Skill Phynite Lab')}>
      <details className="agent-guide">
        <summary><span>{t('View instructions', 'Lihat instruksi')}<small>{t('A text guide for external tools. It grants no project access.', 'Panduan teks untuk alat eksternal. Skill ini tidak memberi akses ke proyek.')}</small></span><ChevronRight size={15} aria-hidden="true" /></summary>
        <pre tabIndex={0}>{result.guide}</pre>
      </details>
    </SettingsSection>}
  </>;

  return <div className="external-skills" aria-busy={pending}>
    <div className="external-choices">
      {t('Supported agents', 'Agen yang didukung')}
      {!!selectable.length && <button type="button" className="v6-button" disabled={pending} onClick={() => setSelected(allSelected ? [] : selectable)}>
        {allSelected ? t('Clear selection', 'Hapus pilihan') : t('Select all', 'Pilih semua')}
      </button>}
    </div>
    {!result && !failed && <small>{t('Checking skill folders…', 'Memeriksa folder skill…')}</small>}
    {result?.agents.map(({ id, path, status }) => {
      const showCheck = status === 'not_installed';
      const Row = showCheck ? 'label' : 'div';
      return <Row className="external-skill" key={id} title={path}>
        <span aria-hidden="true" data-agent={id} style={{ backgroundImage: 'url(/brand/ai/' + id + '.png)' }} />
        <span>{agents[id]}{selected.includes(id) && <small>{path}</small>}</span>
        {showCheck ?
          <input type="checkbox" disabled={pending} aria-label={agents[id]} checked={selected.includes(id)}
            onChange={event => setSelected(event.target.checked ? [...selected, id] : selected.filter(value => value !== id))} /> :
            <span role="status">{status === 'installed' ? <><Check size={13} />{t('Installed', 'Terpasang')}</> :
              status === 'disabled' ? t('Disabled', 'Nonaktif') : status === 'occupied' ? t('In use', 'Terpakai') : t('Unavailable', 'Tak tersedia')}</span>}
      </Row>;
    })}
    {failed && <small role="alert">{t('Could not verify all skills. Check the folders in Settings.', 'Sebagian skill tidak dapat diperiksa. Periksa folder di Pengaturan.')}</small>}
    {result && selected.includes('codex') &&
      <small>{t('Other tools may also read the shared Codex folder. Existing files stay untouched.', 'Folder Codex bisa dibaca alat lain. Berkas yang sudah ada tetap utuh.')}</small>}
      <div className="external-actions">
        {!!selected.length && <button className="v6-button" type="button" disabled={pending} onClick={() => void change(selected)}>
          {pending ? t('Installing…', 'Memasang…') : t('Install selected', 'Pasang pilihan')}
        </button>}
        <button className="v6-button" type="button" disabled={pending} onClick={onContinue}>
          {installed ? t('Continue', 'Lanjutkan') : t('Continue without agents', 'Lanjut tanpa agen')}
        </button>
      </div>
      <small className="external-later">{t('You can set this up later in Settings → AI agents.', 'Anda bisa mengaturnya nanti di Pengaturan → Agen AI.')}</small>
  </div>;
}

function AgentRow({ agent, pending, busy, change }: {
  agent: SkillState['agents'][number]; pending: boolean; busy: boolean;
  change: (action: 'install' | 'enable' | 'disable') => void;
}) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState<'done' | 'failed'>();
  const { id, status, path } = agent;
  const name = agents[id];
  const file = status === 'disabled' ? path.replace(/SKILL[.]md$/, '.phynite-disabled') : path;
  const action = status === 'installed' ? 'disable' : status === 'disabled' ? 'enable' : status === 'not_installed' ? 'install' : null;
  const label = action === 'install' ? t('Install', 'Pasang') : action === 'enable' ? t('Enable', 'Aktifkan') : t('Disable', 'Nonaktifkan');
  const state = {
    installed: t('Installed', 'Terpasang'), disabled: t('Disabled', 'Nonaktif'),
    not_installed: t('Not installed', 'Belum terpasang'), occupied: t('Folder in use', 'Folder terpakai'),
    unsupported: t('Unavailable', 'Tidak tersedia'),
  }[status];
  const hint = status === 'occupied' ? t('The folder contains other or modified files. Phynite Lab leaves them untouched.', 'Folder berisi berkas lain atau yang sudah diubah. Phynite Lab tidak mengubahnya.')
    : status === 'unsupported' ? t('Check folder ownership and permissions on this computer.', 'Periksa pemilik dan izin folder di komputer ini.')
    : status === 'disabled' ? t('Enable to restore SKILL.md for new sessions.', 'Aktifkan untuk memulihkan SKILL.md bagi sesi berikutnya.')
    : id === 'codex' ? t('Other tools may also read this shared folder.', 'Alat lain juga dapat membaca folder bersama ini.')
    : t('Start a new agent session after changing this skill.', 'Mulai sesi agen baru setelah mengubah skill ini.');
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return <div className="agent-entry">
    <div className="external-skill">
      <button type="button" className="agent-summary" aria-expanded={expanded} aria-controls={'agent-' + id}
        onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true" data-agent={id} style={{ backgroundImage: 'url(/brand/ai/' + id + '.png)' }} />
        <span>{name}<small role="status">{state}</small></span>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      {action && <button type="button" className="v6-button" disabled={pending} onClick={() => { setCopied(undefined); change(action); }}
        aria-label={label + t(' skill for ', ' skill untuk ') + name}>{busy ? t('Updating…', 'Memperbarui…') : label}</button>}
    </div>
    <div id={'agent-' + id} className="agent-detail" hidden={!expanded}>
      <div><code>{file}</code>
        <button type="button" className="v6-button" aria-label={t('Copy path for ', 'Salin jalur untuk ') + name} onClick={async () => {
          try { await navigator.clipboard.writeText(file); setCopied('done'); } catch { setCopied('failed'); }
        }}>{copied === 'done' ? <Check size={13} /> : <Copy size={13} />}{copied === 'done' ? t('Copied', 'Disalin') : t('Copy path', 'Salin jalur')}</button>
      </div>
      <small>{hint}</small>
      {copied === 'failed' && <small role="alert">{t('Select the path and copy it manually.', 'Pilih dan salin jalur secara manual.')}</small>}
    </div>
  </div>;
}
