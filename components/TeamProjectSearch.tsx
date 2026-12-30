'use client';

import Link from 'next/link';
import { UsersRound } from 'lucide-react';
import { useCanvasWorkspace, workspaceProjects } from './CanvasWorkspace';
import { useTeamProjects } from './LiveCanvas';
import { useResearchShell } from './ResearchShellContext';

// Only loaded when searching a team from outside the Projects view.
export function TeamProjectSearch() {
  const shell = useResearchShell()!;
  const workspace = useCanvasWorkspace();
  const owned = workspace.projects.filter(item => item.workspace === workspace.selected).map(item => item.code);
  const team = useTeamProjects(workspace.selected, owned);
  const query = shell.projectQuery.trim().toLocaleLowerCase();
  const matches = [...workspaceProjects(shell.projects, workspace), ...team.projects]
    .filter(item => item.name.toLocaleLowerCase().includes(query))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 6);
  return <>
    {matches.map(item => 'code' in item
      ? <button key={item.code} title={item.name} type="button" onClick={() => team.open(item)}><UsersRound size={14} /><span>{item.name}</span></button>
      : <Link key={item.key} href={item.href} title={item.name}><span>{item.name}</span></Link>)}
    {team.board}
  </>;
}
