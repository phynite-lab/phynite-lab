import './workspace-empty.css';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function WorkspaceEmpty({ icon: Icon, title, description, children }: {
  icon: LucideIcon; title: string; description: string; children: ReactNode;
}) {
  return <div className="p6-empty">
    <Icon aria-hidden size={24} />
    <h2>{title}</h2>
    <p>{description}</p>
    {children}
  </div>;
}
