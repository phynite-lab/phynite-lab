const phases = ['waiting','held','starting','running','finishing','exited','unknown'] as const;
const reasons = ['priority','resources','hold','reservation','dependency','time-limit','node-limit',
  'partition-down','begin-time','account','policy'] as const;
type Transition = {
  phase:typeof phases[number]; state:string; reason?:typeof reasons[number]; exitCode?:string;
};
export type SchedulerReading = Transition & {
  jobId:string; observedAt:string; history:(Transition & {at:string})[];
};
export type Dispatch = {scheduler?:'slurm'|'pbs'; schedulerStatus?:SchedulerReading;
  verification?:'COLLECTING'|'VERIFIED'|'TRANSFER_REVIEW'|'SCIENCE_REVIEW'};
type Run = Dispatch & { status:string };
const stamp = (value:unknown):value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

function transition(raw:unknown):Transition | undefined {
  const row = raw as Transition;
  if (!row || !phases.includes(row.phase) || typeof row.state !== 'string' || !/^[A-Z_]{1,28}$/.test(row.state)) return;
  return { phase:row.phase,state:row.state,
    ...(row.reason && reasons.includes(row.reason) && {reason:row.reason}),
    ...(row.phase === 'exited' && typeof row.exitCode === 'string' && /^-?\d{1,9}(:\d{1,4})?$/.test(row.exitCode) && {exitCode:row.exitCode}) };
}

export function parseDispatch(run:Record<string,unknown>): Dispatch {
  const scheduler = run.scheduler;
  if (scheduler !== 'pbs' && scheduler !== 'slurm') return {};
  const raw = run.schedulerStatus as (SchedulerReading & Dispatch) | undefined;
  const data = transition(raw);
  if (!raw || !data || raw.scheduler !== scheduler || typeof raw.jobId !== 'string' || !/^\d{1,32}$/.test(raw.jobId)
      || !stamp(raw.observedAt) || !Array.isArray(raw.history)) return {scheduler};
  const history = raw.history.slice(-12).flatMap(row => {
    const event = transition(row);
    return event && stamp(row.at) ? [{...event,at:row.at}] : [];
  });
  const verification = run.verification;
  return {scheduler,...(verification === 'COLLECTING' || verification === 'VERIFIED' ||
    verification === 'TRANSFER_REVIEW' || verification === 'SCIENCE_REVIEW' ? {verification} : {}),schedulerStatus:{...data,jobId:raw.jobId,observedAt:raw.observedAt,history}};
}

// The dispatcher may own a running lease while the cluster is still waiting.
// Keep the lifecycle separate from the last scheduler observation.
export function activityPhase(run:Run, asOf?:string) {
  if (!run.scheduler || run.status !== 'RUNNING') return run.status;
  const reading = run.schedulerStatus;
  if (!reading) return 'AWAITING';
  if (!asOf || !stamp(asOf) || !stamp(reading.observedAt)) return 'UNKNOWN';
  const age = Date.parse(asOf) - Date.parse(reading.observedAt);
  if (age > 120000 || age < -5000) return 'STALE';
  switch (reading.phase) {
    case 'waiting': return 'QUEUED';
    case 'held': return 'HELD';
    case 'starting': return 'PREPARING';
    case 'running': return 'RUNNING';
    case 'finishing': return 'FINISHING';
    case 'exited': return ['0','0:0'].includes(reading.exitCode ?? '') &&
      (run.scheduler === 'slurm' ? reading.state === 'COMPLETED' : ['C','F'].includes(reading.state))
      ? 'VERIFYING' : 'REVIEW';
    default: return 'UNKNOWN';
  }
}
