import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ResearchLabbook } from "@/components/ResearchLabbook";
import { ResearchRuns, ResearchCompute } from "@/components/ResearchActivity";
import { ResearchMaterials } from "@/components/ResearchMaterials";
import { ResearchModules } from "@/components/ResearchModules";
import { WorkspaceShell } from "./workspace-shell";
import { ResearchAccessGate } from '../research-access-gate';

export const metadata: Metadata = {
  title: "Workspace — Phynite",
  description: "Organize research projects, prepare material calculations, and compose publication figures in Phynite Lab.",
};

export default async function WorkspacePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  if (params.view === 'projects') {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (key === 'view' || value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) query.append(key, item);
    }
    redirect(`/workspace${query.size ? `?${query}` : ''}`);
  }
  const view = params.view === 'modules' ? <ResearchModules />
    : params.view === 'runs' ? <ResearchRuns />
    : params.view === 'compute' ? <ResearchCompute />
    : params.view === 'materials' ? <ResearchMaterials />
    : params.view === 'labbook' ? <ResearchLabbook />
    : <WorkspaceShell />;
  return <ResearchAccessGate>{view}</ResearchAccessGate>;
}
