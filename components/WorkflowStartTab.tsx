'use client';
import { Atom, Box, ChartNoAxesCombined, FileInput, Waves, type LucideIcon } from 'lucide-react';
import type { WorkflowNode } from '@/lib/project-workflow';

export const workflowModuleSections: {en:string;id:string;kinds:WorkflowNode['kind'][]}[] = [
  {en:'Inputs',id:'Input',kinds:['structure','trajectory']},
  {en:'DFT',id:'DFT',kinds:['relax','scf','bands','dos','phonon','btp2']},
  {en:'Molecular dynamics',id:'Dinamika molekuler',kinds:['md','md-analysis','extract-frame']},
  {en:'Figures',id:'Figure',kinds:['figure']},
];
export function WorkflowModuleIcon({kind,size=18}:{kind:WorkflowNode['kind'];size?:number}) {
  const Icon:LucideIcon=kind==='structure'?Box:kind==='trajectory'?FileInput:['md','md-analysis','extract-frame'].includes(kind)?Waves:['scf','relax','phonon'].includes(kind)?Atom:ChartNoAxesCombined;
  return <Icon size={size} aria-hidden="true"/>;
}
