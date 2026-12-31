import { Activity, Check, CircleAlert, CircleDashed, CircleSlash, Clock3, PencilLine } from 'lucide-react';

// The last run on Projects and the same run on Runs and Compute use the
// Research monitor's symbols. Local-only aliases share their reported state.
export function ResearchStatusIcon({ status }: { status: string }) {
  const Icon = status === 'COMPLETED' ? Check : status === 'RUNNING' ? Activity
    : ['FAILED','ERROR','REVIEW','STALE'].includes(status) ? CircleAlert
    : ['QUEUED', 'PREPARING', 'CANCEL_REQUESTED', 'HELD', 'VERIFYING', 'AWAITING', 'FINISHING'].includes(status) ? Clock3
    : status === 'DRAFT' || status === 'IDLE' ? PencilLine
    : status === 'CANCELLED' ? CircleSlash : CircleDashed;
  return <Icon size={13} aria-hidden="true" />;
}
