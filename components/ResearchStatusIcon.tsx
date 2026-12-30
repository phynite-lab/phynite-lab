import { Activity, Check, CircleAlert, CircleDashed, CircleSlash, Clock3, PencilLine } from 'lucide-react';

// The last run on Projects and the same run on Runs and Compute use the
// Research monitor's symbols. Local-only aliases share their reported state.
export function ResearchStatusIcon({ status }: { status: string }) {
  const Icon = status === 'COMPLETED' ? Check : status === 'RUNNING' ? Activity
    : status === 'FAILED' || status === 'ERROR' ? CircleAlert
    : ['QUEUED', 'PREPARING', 'CANCEL_REQUESTED'].includes(status) ? Clock3
    : status === 'DRAFT' || status === 'IDLE' ? PencilLine
    : status === 'CANCELLED' ? CircleSlash : CircleDashed;
  return <Icon size={13} aria-hidden="true" />;
}
