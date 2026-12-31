import { buildComputePlan, type ComputePlan, type ComputePlanInput } from './compute-plan.ts';
import { isHpcComputeSelection } from './compute-selection.ts';
import type { ProjectWorkflow, WorkflowNode, WorkflowPlan } from './project-workflow.ts';
import { workflowComputeSelection } from './workflow-compute.ts';
import { workloadForNode } from './workspace-resource-metrics.ts';

export type WorkflowRuntimeState = {
  runtime?: { transportAvailable?: boolean; installed?: Record<string, unknown>; isolation?: { available?: boolean } };
  capabilities?: { solver?: string[] };
  resources?: ComputePlanInput['resources'];
};

/** Retained results, inputs and figure preparation do not start a scientific runtime. */
export function workflowComputeRequirements(graph: ProjectWorkflow, plan: WorkflowPlan) {
  const local: WorkflowNode[] = [], hpc: WorkflowNode[] = [], cloud: WorkflowNode[] = [];
  for (const item of plan.nodes) {
    if (item.action !== 'run') continue;
    const node = graph.nodes.find(node => node.id === item.nodeId);
    if (!node || !['scf', 'relax', 'bands', 'dos', 'phonon', 'btp2', 'md', 'md-analysis', 'extract-frame'].includes(node.kind)) continue;
    const target = workflowComputeSelection(node).computeTarget;
    if (node.kind === 'md' && target === 'hpc' && isHpcComputeSelection(workflowComputeSelection(node).hpc)) hpc.push(node);
    else if (workloadForNode(node) !== 'qe' || target === 'personal' || !target) local.push(node);
    else if (target === 'hpc') hpc.push(node);
    else cloud.push(node);
  }
  return { local, hpc, cloud };
}

/** Review the server's frozen HPC receipt without treating local QE as a prerequisite. */
export function buildWorkflowComputePlan(graph: ProjectWorkflow, plan: WorkflowPlan, input: {
  runtime?: WorkflowRuntimeState;
  inputSaved: boolean;
  runtimeLabel?: string;
}): ComputePlan {
  const { local, hpc, cloud } = workflowComputeRequirements(graph, plan);
  const destinations = [local.length, hpc.length, cloud.length].filter(Boolean).length;
  const destination = destinations > 1 ? 'mixed' : hpc.length ? 'hpc' : cloud.length ? 'cloud' : 'local';
  const { runtime } = input;
  const installed = runtime?.runtime?.installed;
  const solverList = runtime?.capabilities?.solver ?? [];
  const workloads = local.map(workloadForNode);
  const runtimeInstalled = runtime === undefined ? undefined : workloads.every(workload => workload === 'qe' ? Boolean(installed?.dft) : workload === 'md-analysis' ? Boolean(installed?.md || installed?.analysis) : Boolean(installed?.md));
  const result = buildComputePlan({
    destination, inputSaved: input.inputSaved, runtimeRequired: local.length > 0 || cloud.length > 0,
    runtimeLabel: input.runtimeLabel,
    runtimeInstalled: !local.length && cloud.length ? true : runtimeInstalled,
    solverCapability: !local.length && cloud.length ? true : runtime === undefined ? undefined : workloads.every(workload => solverList.includes(workload)),
    isolationAvailable: !local.length && cloud.length ? true : runtime?.runtime?.isolation?.available,
    potentialsReady: plan.errors.length ? undefined : graph.nodes.filter(node => plan.order.includes(node.id)).every(node => !Array.isArray(node.configuration.missingInputs) || node.configuration.missingInputs.length === 0),
    ...(local.length ? { resources: runtime?.resources } : {}),
    cloudTransferReviewed: destination === 'cloud',
  });
  result.checks[0] = { ...result.checks[0], label: 'Saved workflow', detail: input.inputSaved ? 'The reviewed workflow revision is saved.' : 'Save the exact workflow before submitting.' };
  const kinds = plan.order.map(id => graph.nodes.find(node => node.id === id)?.kind);
  if (kinds.includes('tool') && kinds.every(kind => kind === 'tool' || kind === 'structure')) {
    result.checks = result.checks.filter(check => check.id !== 'potentials');
    result.checks.push({ id: 'tools', label: 'Tool definitions and inputs', status: plan.errors.length ? 'blocked' : 'ready',
      detail: plan.errors.length ? 'Resolve the input errors before running.' : 'Manifest checksums, fields and port units match.' });
  }
  for (const check of result.checks) if (local.length && ['runtime', 'solver', 'isolation'].includes(check.id)) {
    check.detail += ` Required on Your computer for: ${local.map(node => node.name).join(', ')}.`;
  }
  if (local.some(node => node.kind === 'btp2')) {
    const transport = runtime?.runtime?.transportAvailable;
    result.checks.push({
      id: 'transport', label: 'BoltzTraP2',
      status: transport === undefined ? 'unknown' : transport ? 'ready' : 'blocked',
      detail: transport ? 'The DFT interpreter can load the transport adapter.'
        : transport === false ? 'BoltzTraP2 is unavailable in the local DFT runtime.'
        : 'The local DFT runtime has not reported BoltzTraP2 support.',
    });
  }
  for (const node of hpc) {
    const item = plan.nodes.find(item => item.nodeId === node.id)!;
    const selection = workflowComputeSelection(node).hpc;
    const receipt = item.compute;
    const affinity = receipt?.executionAffinity;
    const qualified = node.kind !== 'md' || /^[a-f0-9]{64}$/.test(receipt?.mdEnvironmentSha256 ?? '');
    const verified = qualified && !item.error && isHpcComputeSelection(selection) && receipt?.target === 'hpc' && receipt.clusterId === selection.clusterId
      && receipt.computeTarget === 'personal' && affinity && ['slurm', 'pbs'].includes(affinity.scheduler)
      && /^[a-f0-9]{64}$/.test(affinity.profileSha256) && (!selection.profileSha256 || selection.profileSha256 === affinity.profileSha256)
      && receipt.vcpus === selection.nodes * selection.ranksPerNode && Number.isSafeInteger(receipt.memoryMiB) && receipt.memoryMiB > 0
      && (selection.memoryMiBPerNode === undefined || receipt.memoryMiB === selection.nodes * selection.memoryMiBPerNode);
    result.checks.push({ id: `hpc:${node.id}`, label: `HPC submission · ${node.name}`, status: verified ? 'ready' : 'blocked',
      detail: verified ? `${affinity!.scheduler.toUpperCase()} · ${receipt!.vcpus} MPI ranks · ${receipt!.memoryMiB / 1024} GiB RAM. Profile ${affinity!.profileSha256.slice(0, 12)}. ${node.kind === 'md'
        ? 'The selected cluster receives the structure, workflow and potential files. Check the model license before submitting.'
        : 'QE runs on the selected cluster.'}`
        : item.error || 'Resolve the node inputs and review a valid cluster profile and allocation before submitting.',
    });
  }
  const chained = hpc.filter(node => plan.nodes.find(item => item.nodeId === node.id)?.sourceScfNodeId);
  if (chained.length) result.checks.push({
    id: 'hpc:scf-reuse', label: 'Shared SCF state', status: 'ready',
    detail: 'Downstream stages wait for verified SCF results and use separate scheduler jobs. Retained cluster state can avoid repeat uploads only when its bundle checksum matches.',
  });
  if (plan.errors.length) result.checks.push({ id: 'modules', label: 'Node inputs', status: 'blocked', detail: 'Resolve the node errors below before starting a run.' });
  result.ready = result.checks.every(check => check.status === 'ready');
  return result;
}
