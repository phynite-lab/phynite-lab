'use client';

import { Search } from 'lucide-react';
import { useMemo } from 'react';
import { useLocale } from '@/app/locale-provider';
import { workflowModuleTree } from '@/lib/workflow-navigation';
import type { ProjectWorkflow } from '@/lib/project-workflow';
import { useResearchShell } from './ResearchShellContext';
import { WorkflowModuleIcon } from './WorkflowStartTab';

export function WorkflowProjectSidebar({ graph, activeTab, selectedNodeIds, statuses, onOpen, disabled }: {
  graph: ProjectWorkflow; activeTab: string; selectedNodeIds?: string[]; statuses: Record<string, string>;
  onOpen: (id: string) => void; disabled: boolean;
}) {
  const { t } = useLocale(), shell = useResearchShell();
  const query = (shell?.projectQuery ?? '').trim().toLocaleLowerCase();
  const entries = useMemo(() => workflowModuleTree(graph), [graph]);
  const highlighted = new Set(selectedNodeIds ?? [activeTab]);
  const rows = entries.filter(({ node }) => node.name.toLocaleLowerCase().includes(query));
  return <div className="canvas-sidebar" aria-busy={disabled}>
    {shell?.projectSearchOpen && <label id="workflow-project-search" className="workflow-project-search">
      <Search size={14} /><input autoFocus type="search" aria-label={t('Search nodes', 'Cari node')} placeholder={t('Search nodes', 'Cari node')}
        value={shell.projectQuery} onChange={event => shell.setProjectQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (shell.projectQuery) shell.setProjectQuery(''); else shell.closeSidebarSearch(); }
        }} />
    </label>}
    <h2>{t('Nodes', 'Node')}</h2>
    <nav aria-label={t('Project nodes', 'Node project')} onKeyDown={event => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = Array.from(event.currentTarget.querySelectorAll('button'));
      const index = items.indexOf(event.target as HTMLButtonElement);
      event.preventDefault();
      items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }}>
      {rows.map(({ node }) => <button type="button" key={node.id} data-node-id={node.id} title={node.name}
        disabled={disabled} aria-current={activeTab === node.id ? 'page' : undefined} data-selected={highlighted.has(node.id)}
        onClick={() => { onOpen(node.id); shell?.closeMobileNavigation(); }}>
        <WorkflowModuleIcon kind={node.kind} size={13} /><span>{node.name}</span>
        {['running','queued','failed','blocked'].includes(statuses[node.id]) && <small>{statuses[node.id]}</small>}
      </button>)}
      {!!query && !rows.length && <p>{t('No matching nodes.', 'Tidak ada node yang cocok.')}</p>}
    </nav>
  </div>;
}
