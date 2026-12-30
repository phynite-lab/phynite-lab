'use client';

import { SidebarExpand } from './ResearchDestinations';
import { BookOpen, ChevronRight, FlaskConical, Folder, History, MoreHorizontal, Workflow, X } from 'lucide-react';
import { useId, useRef, type ReactNode } from 'react';
import { useLocale } from '@/app/locale-provider';
import type { WorkflowNode } from '@/lib/project-workflow';
import { workflowStudyTab, workflowFilesTab, workflowNotesTab } from '@/lib/workflow-editor-state';
import { WorkflowModuleIcon } from './WorkflowStartTab';

type Props = {
  active: string; openTabs: string[]; nodes: WorkflowNode[]; projectName: string; color: string;
  status: string; disabled: boolean; study: boolean; context: boolean;
  onOpen: (tab: string) => void; onContext: () => void; onClose: (tab: string) => void;
  children: ReactNode;
};

export function WorkflowTabBar({ active, openTabs, nodes, projectName, color, status, disabled, study, context, onOpen, onContext, onClose, children }: Props) {
  const { t } = useLocale();
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const activeNode = nodes.find(node => node.id === active);
  const buttons = [
    { id: 'canvas', label: t('Canvas', 'Kanvas'), Icon: Workflow },
    { id: 'context', label: t('Research context', 'Konteks riset'), Icon: History },
    { id: workflowNotesTab, label: 'Labbook', Icon: BookOpen },
    { id: workflowFilesTab, label: t('Files', 'Berkas'), Icon: Folder },
    ...(study ? [{ id: workflowStudyTab, label: t('Studies', 'Studi'), Icon: FlaskConical }] : []),
  ];
  const tabs = openTabs.flatMap(id => nodes.filter(node => node.id === id));
  return <header className="canvas-header">
    <SidebarExpand />
    <button className="canvas-project" disabled={disabled} title={projectName} onClick={() => onOpen('canvas')}>
      <i style={{ backgroundColor: color }} /><span>{projectName}</span><ChevronRight size={12} />
    </button>
    <nav aria-label={t('Project views', 'Tampilan project')} className="canvas-tabs">
      {buttons.map(({ id, label, Icon }) => <button type="button" key={id} disabled={disabled}
        className="v6-button" aria-pressed={id === 'context' ? context : !context && id === active}
        onClick={() => id === 'context' ? onContext() : onOpen(id)}>
        <Icon size={14} /><span className="canvas-tab-label">{label}</span>
      </button>)}
      {activeNode && <button className="v6-button" aria-pressed={!context} title={activeNode.name} onClick={() => onOpen(active)}>
        <WorkflowModuleIcon kind={activeNode.kind} size={14} /><span>{activeNode.name}</span>
      </button>}
    </nav>
    <button type="button" className="v6-button canvas-icon" aria-label={t('Open editors', 'Editor terbuka')} popoverTarget={menuId}><MoreHorizontal size={14} /></button>
    <div id={menuId} ref={menu} popover="auto" className="canvas-popover canvas-editors">
      <p role="status">{status}</p>
      {!tabs.length && <p>{t('Double-click a node to open its editor.', 'Klik dua kali pada node untuk membuka editor.')}</p>}
      {tabs.map(node => <div key={node.id}>
        <button onClick={() => { menu.current?.hidePopover(); onOpen(node.id); }}>
          <WorkflowModuleIcon kind={node.kind} size={14} /><span>{node.name}</span>
        </button>
        <button title={t('Close editor', 'Tutup editor')} aria-label={t('Close', 'Tutup') + ' ' + node.name} onClick={() => onClose(node.id)}><X size={14} /></button>
      </div>)}
    </div>
    <div className="canvas-actions">{children}</div>
  </header>;
}
