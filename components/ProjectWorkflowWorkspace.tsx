'use client';

import { LiveCanvas } from './LiveCanvas';

import { WorkspaceLoading } from '@/components/WorkspaceLoading';
import { WorkflowDraftTransfer } from './WorkflowDraftTransfer';
import { WorkflowModulePicker, type WorkflowPickerPlacement } from './WorkflowModulePicker';
import type { CrystalDatabaseInput } from '@/lib/crystal-database-input';

import { memo, useCallback, useLayoutEffect, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ClipboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { layoutWorkflow } from '@/lib/workflow-auto-layout';
import { defaultCanvasView, parseCanvasView, portColors, timelineLayout, type CanvasDirection, type CanvasView } from '@/lib/workflow-canvas-view';
import { projectColor } from '@/lib/project-list';
import { useResearchModules } from '@/app/use-research-modules';
import { localModuleMissing } from '@/lib/research-modules';
import { ConnectionTools } from './ConnectionTools';
import { CanvasAppearance, CanvasTools, ArrowPalette, type CanvasTool } from './WorkflowCanvasControls';
import { ReactFlow, ReactFlowProvider, Handle, Position, MarkerType, useReactFlow, useNodesInitialized, useUpdateNodeInternals, useNodeConnections, useConnection, type Node, type NodeProps, type NodeChange, type Connection, type EdgeChange, SelectionMode } from '@xyflow/react';
import { Box, Copy, Gauge, ChevronDown, MoreHorizontal, Play, Plus, Trash2, X } from 'lucide-react';
import type { PhyniteSession } from '@/app/auth-client';
import { accountRequest, type AccountResponse } from '@/lib/account-api';
import { LabComputeDestination } from './ComputeDestination';
import { UiSelect } from './UiSelect';
import { WorkspaceResources } from './WorkspaceResources';
import { activeWorkspaceJobs, workloadForNode } from '@/lib/workspace-resource-metrics';
import { workflowComputeSelection, resolvedWorkflowCompute, freezeWorkflowCompute, workflowExecutionCompute, changeWorkflowCompute, commonWorkflowComputeSelection } from '@/lib/workflow-compute';
import type { ComputeSelection } from '@/lib/compute-selection';
import { useLocale } from '@/app/locale-provider';
import { useSiteTheme } from '@/app/use-site-theme';
import { useWorkflowEditor, workflowEditorCamera } from '@/app/use-workflow-editor';
import { workflowStudyTab, workflowFilesTab, workflowNotesTab, vacantWorkflowPosition } from '@/lib/workflow-editor-state';
import { ConnectedFilesWorkspace } from './ConnectedFilesWorkspace';
import { ProjectNotesWorkspace } from './ProjectNotesWorkspace';

import { WorkflowPanelBoundary } from './WorkflowPanelBoundary';

import { createWorkflowModule } from '@/lib/workflow-module-factory';
import { ParameterStudyWorkspace } from './ParameterStudyWorkspace';
import { GuidedTour, useGuidedTour } from './GuidedTour';
import { WorkflowTabBar } from './WorkflowTabBar';
import { WorkflowProjectSidebar } from './WorkflowProjectSidebar';

import { useProjectWorkflow } from '@/app/use-project-workflow';
import { useWorkspaceCloudSync } from '@/app/use-workspace-cloud-sync';
import { projectWorkflowApi } from '@/lib/project-workflow-api';
import { phyniteApi, phyniteProjects, phyniteStructures, type PhyniteProject } from '@/lib/phynite-api';
import { localRequest } from '@/lib/local-api';
import type { ComputePlan } from '@/lib/compute-plan';
import { buildWorkflowComputePlan, workflowComputeRequirements, type WorkflowRuntimeState } from '@/lib/workflow-compute-plan';
import { getCalculationWorkspaceSnapshot, parseCalculationWorkspaceSnapshot } from '@/lib/workspace-storage';
import { openProjectWorkflow, preservedProjectEditorHref } from '@/lib/project-workflow-opening';
import type { JobDraft } from './JobComposer';
import { compileWorkflowDft, workflowSavedQeDraft, workflowQeDraft, workflowCalculationTypes, workflowMaterial, workflowStructure } from '@/lib/project-workflow-compiler';
import { createMdSimulationWorkflowV2, type MdSimulationComponentInstance } from '@/lib/md-simulation-types';
import { copyWorkflowNodes, pasteWorkflowSelection, parseWorkflowClipboard, removeWorkflowNodes, scientificWorkflowConfiguration, stableWorkflowJson, workflowConnectionError, workflowModules, workflowOrder, type ProjectWorkflow, type WorkflowNode, type WorkflowClipboardV2, type ProjectRun, type WorkflowPlan, type WorkflowPort } from '@/lib/project-workflow';
import { nextWorkflowModuleName } from '@/lib/workflow-navigation';
import { workflowCanvasConnection, workflowConnectionAnchors, workflowModuleChoices, workflowNewNodeConnection, type WorkflowConnectionAnchor } from '@/lib/project-workflow-interaction';
import { loadResearch } from '@/lib/research-storage';
import { listMdTrajectories } from '@/lib/md-workspace';
import { workflowDeviceTrajectories } from '@/lib/workflow-md-migration';
import { alignCanvasSelection, canvasSelection, snapCanvasPositions, canvasBounds, type CanvasAlignment, type CanvasGuide } from '@/lib/workflow-canvas';
import { structureFormula } from '@/lib/structure-formula';
import { workflowNodeSummary, workflowPathFocus } from '@/lib/workflow-canvas-presentation';
import { parseStructureFile, type ParsedStructure } from '@/lib/structure-parsers';
import { ResearchSidebarSlot, ResearchWorkspaceHeaderSlot, useResearchNavigation, useResearchShell, useResearchSidebarSearch } from './ResearchShellContext';
import { useLocalTools } from './use-local-tools';
import { latestToolVersions, type LocalTool } from '@/lib/tools-sdk-registry';
import { readNodeTool, sourceHash, compatibleVersion } from '@/lib/tool-node';
import { WorkflowNodeEditor } from './WorkflowNodeEditor';
import { ResearchContextPanel } from './ResearchContextPanel';
import '@xyflow/react/dist/style.css';
import '@/app/project-workflow.css';
import '@/app/workflow-canvas.css';

type FlowNode = Node<{ label?: string; model?: WorkflowNode; unavailable?: boolean; status?: string; emphasis?: 'related' | 'muted'; summary?: ReturnType<typeof workflowNodeSummary>; onMenu?: (node: WorkflowNode, element: HTMLElement) => void }, 'module' | 'group'>;
const id = () => `node_${crypto.randomUUID()}`;
const editableTarget = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="dialog"],[data-workflow-editor]'));
function ModuleNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { t } = useLocale(), node = data.model;
  const updateNodeInternals = useUpdateNodeInternals();
  const connections = useNodeConnections({ id }), connecting = useConnection(connection => connection.inProgress);
  const dragSourcePort = useConnection(connection => {
    if (!connection.inProgress || !connection.fromHandle || connection.fromHandle.type !== 'source') return undefined;
    return connection.fromHandle.id?.replace(/:bottom$/, '') as WorkflowPort | undefined;
  });
  const definition = node ? workflowModules[node.kind] : undefined;
  const incomingPort = connections.find(c => c.target === id)?.targetHandle?.replace(/:top$/, '') as WorkflowPort | undefined;
  const manifest = node?.kind === 'tool' ? readNodeTool(node.configuration) : null;
  const allowedPorts = manifest ? [manifest.inputs[0].type] : definition?.inputs ?? (definition?.input ? [definition.input] : []);
  const targetPort = (dragSourcePort && allowedPorts.includes(dragSourcePort) ? dragSourcePort : undefined)
    ?? (incomingPort && allowedPorts.includes(incomingPort) ? incomingPort : undefined)
    ?? definition?.input
    ?? allowedPorts[0];

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, targetPort, updateNodeInternals]);

  if (!node || !definition) return null;
  const connected = (type: 'source' | 'target', handle: string) => connections.some(connection => connection[type] === id && connection[type === 'source' ? 'sourceHandle' : 'targetHandle'] === handle);
  const deviceOnly = node.resources.some(ref => ref.deviceOnly), summary = data.summary;
  const baseName = node.name.replace(/\s*\(\d+\)\s*$/, '').trim().toLocaleLowerCase();
  const customName = ![definition.en, definition.id, definition.en.split('/')[0].trim()].some(name => name.toLocaleLowerCase() === baseName);
  const portLabel = targetPort === 'electronic'
    ? t('SCF / Electronic input', 'Input SCF / Elektronik')
    : targetPort === 'structure'
      ? t('Crystal structure input', 'Input struktur kristal')
      : targetPort ? `${targetPort} input` : '';

  return <article className="workflow-module-node" data-selected={selected} data-connecting={connecting} data-kind={node.kind} data-status={data.status} data-emphasis={data.emphasis}>
    {targetPort && <>
      <Handle type="target" position={Position.Left} id={targetPort} data-port={targetPort} data-connected={connected('target', targetPort)} aria-label={`${targetPort} input · left`} title={`${portLabel} · ${t('left', 'kiri')}`} />
      <Handle type="target" position={Position.Top} id={`${targetPort}:top`} data-port={targetPort} data-connected={connected('target', `${targetPort}:top`)} aria-label={`${targetPort} input · top`} title={`${portLabel} · ${t('top', 'atas')}`} />
    </>}
    <header>
      <strong title={customName ? `${node.name} · ${t(definition.en, definition.id)}` : node.name}>{node.name}</strong>
      <button className="nodrag nopan" aria-label={t(`Actions for ${node.name}`, `Aksi untuk ${node.name}`)} onClick={event => { event.stopPropagation(); data.onMenu?.(node, event.currentTarget); }}><MoreHorizontal size={14} /></button>
    </header>
    <div className="workflow-node-summary" title={summary?.sources.join(', ')}>
      <span>{summary?.composition ? `${summary.composition.formula} · ${summary.composition.atoms} ${t(summary.composition.atoms === 1 ? 'atom' : 'atoms', 'atom')}`
        : manifest ? manifest.inputs[0].unit + ' → ' + manifest.outputs[0].unit : node.kind === 'figure' ? 'Dataset' : targetPort ? `${targetPort} → ${definition.output}` : definition.output}</span>
    </div>
    {(data.status || deviceOnly || data.unavailable) && <footer>
      {data.status && <span className="workflow-node-status">{data.status}</span>}
      {deviceOnly && <span>{t('Device only', 'Di perangkat')}</span>}
      {data.unavailable && <span>{t('Local tool unavailable', 'Alat lokal belum tersedia')}</span>}
    </footer>}
    {node.kind !== 'figure' && <><Handle type="source" position={Position.Right} id={definition.output} data-port={definition.output} data-connected={connected('source', definition.output)} aria-label={`${definition.output} output · right`} title={t('Output · right', 'Output · kanan')} /><Handle type="source" position={Position.Bottom} id={`${definition.output}:bottom`} data-port={definition.output} data-connected={connected('source', `${definition.output}:bottom`)} aria-label={`${definition.output} output · bottom`} title={t('Output · bottom', 'Output · bawah')} /></>}
  </article>;
}
function WorkflowGroupNode({ data }: NodeProps<FlowNode>) { return <strong className="workflow-group-label">{data.label as string}</strong>; }
const nodeTypes = { module: memo(ModuleNode), group: memo(WorkflowGroupNode) };
const CanvasProjectSidebar = memo(WorkflowProjectSidebar), CanvasTabBar = memo(WorkflowTabBar);

export function ProjectWorkflowWorkspace(props: { owner: string; projectId: string; session: PhyniteSession }) {
  const router = useRouter(), { t } = useLocale();
  const cloud = useWorkspaceCloudSync(props.owner);
  const [resolved, setResolved] = useState('');
  const [error, setError] = useState('');
  const [preservedHref, setPreservedHref] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (resolved) return;
    if (!cloud.ready && (cloud.status !== 'error' || props.projectId.startsWith('legacy-'))) return;
    let live = true;
    // Canonical graphs load independently when the legacy snapshot is unavailable.
    // Never inspect device data until cloud sync has verified its owner.
    const snapshot = cloud.ready ? parseCalculationWorkspaceSnapshot(getCalculationWorkspaceSnapshot()) : null;
    const preservedEditorHref = preservedProjectEditorHref(props.projectId, snapshot);
    void openProjectWorkflow(props.projectId, snapshot, { ...projectWorkflowApi, project: id => phyniteApi<{ project: PhyniteProject }>(`/v1/projects/${encodeURIComponent(id)}`) }).then(result => {
      if (!live) return;
      if (result.legacyHref) { router.replace(result.legacyHref); return; }
      setResolved(result.projectId);
      if (result.projectId !== props.projectId) {
        router.replace(`/projects/${encodeURIComponent(result.projectId)}${window.location.search}${window.location.hash}`);
        window.dispatchEvent(new Event('phynite:project-inventory-change'));
      }
    }).catch(failure => { if (live) { setPreservedHref(preservedEditorHref); setError(failure instanceof Error ? failure.message : t('Project could not be opened.', 'Project belum dapat dibuka.')); } });
    return () => { live = false; };
  }, [cloud.ready, cloud.status, props.projectId, router, t, attempt, resolved]);
  const snapshotFailed = !cloud.ready && cloud.status === 'error' && props.projectId.startsWith('legacy-');
  if (error || snapshotFailed) return <main className="workspace-loading" role="alert"><p>{error || t('Your saved workspace could not be loaded. Keep your browser data and retry.', 'Workspace tersimpan belum dapat dimuat. Pertahankan data browser dan coba lagi.')}</p><button type="button" className="lab-button" onClick={() => { if (snapshotFailed) window.location.reload(); else { setError(''); setAttempt(value => value + 1); } }}>{t('Retry', 'Coba lagi')}</button><a href="/workspace">Home</a>{cloud.ready && preservedHref && <a href={preservedHref}>{t('Open original editor', 'Buka editor awal')}</a>}</main>;
  if (!resolved) return <WorkspaceLoading layout="panel" label={t('Opening your project…', 'Membuka project Anda…')} />;
  return <ReactFlowProvider><WorkflowCanvas key={`${props.owner}:${resolved}`} {...props} projectId={resolved} /></ReactFlowProvider>;
}

function WorkflowCanvas({ owner, projectId, session }: { owner: string; projectId: string; session: PhyniteSession }) {
  const { t } = useLocale(), { theme } = useSiteTheme();
  const shell = useResearchShell(), flow = useReactFlow<FlowNode>();
  const nodesInitialized=useNodesInitialized();
  const updateNodeInternals = useUpdateNodeInternals();
  const [canvasMounted,setCanvasMounted]=useState(false),[cameraReady,setCameraReady]=useState(false);
  const state = useProjectWorkflow(owner, projectId), graph = state.workflow, client = state.client;
  const [project, setProject] = useState<PhyniteProject | null>(null);
  const [pendingCompute, setPendingCompute] = useState<ComputeSelection>({});
  const library = useLocalTools();
  const enabledTools = useMemo(() => (library.tools ?? []).filter(item => item.enabled && compatibleVersion(item.manifest)), [library.tools]);
  const modules = useResearchModules(session.mode === 'local', 30_000, pendingCompute);
  const { availableKinds, remoteQe, state: runtime, error: runtimeError } = modules;
  const viewKey = `phynite:canvas-view:${owner}:${projectId}`;
  const [view, setView] = useState(() => {
    try { return parseCanvasView(JSON.parse(localStorage.getItem(viewKey) ?? 'null')); } catch { return defaultCanvasView; }
  });
  const updateView = (next: Partial<CanvasView>) => setView(current => ({ ...current, ...next }));
  useEffect(() => {
    try { localStorage.setItem(viewKey, JSON.stringify(view)); } catch { /* Remains available for this session. */ }
  }, [viewKey, view]);
  const [tool, setTool] = useState<CanvasTool>('select');
  const [connectSource, setConnectSource] = useState('');
  const projectTint = useMemo(() => projectColor(owner, projectId), [owner, projectId]);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);
  const [transientPositions, setTransientPositions] = useState<Record<string, { x: number; y: number }>>({});
  const transient = useRef<Record<string, { x: number; y: number }>>({});
  const [measurements, setMeasurements] = useState<Record<string, { width: number; height: number }>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const selectedModules = useMemo(() => canvasSelection(graph, selected), [graph, selected]);
  const selectedCalculationNodes = useMemo(() => selectedModules
    .map(id => graph.nodes.find(n => n.id === id))
    .filter((n): n is WorkflowNode => Boolean(n && (workflowCalculationTypes[n.kind] || n.kind === 'md' || n.kind === 'md-analysis' || n.kind === 'extract-frame'))),
    [graph.nodes, selectedModules]
  );
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const [comparison,setComparison] = useState<{ md:boolean; study?:{id:string;name:string} }>();
  const [studyReveal, setStudyReveal] = useState<string[]>([]);
  const editor = useWorkflowEditor(owner, projectId, graph, state.status !== 'loading');
  const dispatchEditor = editor.dispatch;
  const { activeTab } = editor.state;
  const [spaceHand, setSpaceHand] = useState(false);
  const root = useRef<HTMLElement>(null), canvasRoot = useRef<HTMLDivElement>(null);
  const hand = spaceHand || tool === 'pan';
  const canvasVisible = activeTab === 'canvas';
  const dispatchWorkspace = dispatchEditor;
  const visibleTabs = [activeTab];
  useResearchSidebarSearch({ label: t('Search nodes', 'Cari node'), controls: 'workflow-project-search' });
  const selectTool = (mode: CanvasTool) => {
    setTool(mode); setConnectSource('');
    requestAnimationFrame(() => canvasRoot.current?.focus({ preventScroll: true }));
  };
  const [picker, setPicker] = useState<{ position: { x: number; y: number }; screen: WorkflowPickerPlacement; trigger: HTMLElement | null; container: HTMLElement; anchor?: WorkflowConnectionAnchor } | null>(null);
  const [pickerError, setPickerError] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId?: string } | null>(null);
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [past, setPast] = useState<ProjectWorkflow[]>([]), [future, setFuture] = useState<ProjectWorkflow[]>([]);
  const [runs, setRuns] = useState<ProjectRun[]>([]), [plan, setPlan] = useState<WorkflowPlan | null>(null), [computePlan, setComputePlan] = useState<ComputePlan | null>(null);
  const canStudy = availableKinds.has('scf') || availableKinds.has('md') || runs.some(run => run.attempts.some(item => item.executedNode)) || graph.nodes.some(node => node.kind === 'scf' || node.kind === 'md');
  const [reviewResourceId, setReviewResourceId] = useState('');
  const [resourceMode, setResourceMode] = useState<'overview' | 'compute'>('overview');
  const pendingComputeKey = `phynite:workflow-compute-draft:${owner}:${projectId}`;
  useEffect(() => {
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      try {
        const raw = sessionStorage.getItem(pendingComputeKey);
        if (raw) setPendingCompute(workflowComputeSelection({ configuration: JSON.parse(raw) } as WorkflowNode));
      } catch { /* Existing scientific drafts remain usable if device storage is unavailable. */ }
    });
    return () => { live = false; };
  }, [pendingComputeKey]);
  const [guides, setGuides] = useState<CanvasGuide[]>([]), [shortcutHelp, setShortcutHelp] = useState(false);
  const dragPointer = useRef<{ x:number; y:number } | null>(null);
  const dragFrame = useRef<number | null>(null), pendingDrag = useRef<{ point: { x: number; y: number }; alt: boolean } | null>(null);
  useEffect(() => () => { if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current); }, []);
  const shortcutDialog = useRef<HTMLDialogElement>(null), dragIds = useRef<string[]>([]), bypassSnap = useRef(false), pointer = useRef<{ x: number; y: number } | null>(null);
  const pasting = useRef(false), pendingImport = useRef<{ signature: string; request: Parameters<typeof projectWorkflowApi.import>[1] } | null>(null);
  const [showRuns, setShowRuns] = useState(false), [showResearchContext, setShowResearchContext] = useState(false), [rerun, setRerun] = useState<string[]>([]);
  const [runKey, setRunKey] = useState('');
  const canPrepareRun = state.status === 'synced' || state.status === 'saving';
  const canLoadRuns = canPrepareRun;
  const unavailableMessage = t('Workflow sync and runs are not available on this server yet. You can continue editing a local draft.', 'Sinkronisasi dan eksekusi workflow belum tersedia di server ini. Anda tetap bisa mengedit draft lokal.');
  const editorNodes = graph.nodes.filter(node => visibleTabs.includes(node.id));
  const runDialog = useRef<HTMLDialogElement>(null);
  const lastDrag = useRef(0), dragSnapshot = useRef<ProjectWorkflow | null>(null);

  const clipboardKey = `phynite:workflow-clipboard:v1:${owner}`;
  const latestGraph = useRef(graph);
  useEffect(() => { latestGraph.current = graph; }, [graph]);
  useEffect(() => { queueMicrotask(() => { setPast([]); setFuture([]); }); }, [state.historyEpoch]);
  const [layingOut, setLayingOut] = useState(false);
  const change = useCallback((next: ProjectWorkflow, history = true) => {
    const previous=latestGraph.current;
    try { client.change(next); } catch (error) { setMessage((error as Error).message); return false; }
    if (history) { setPast(items => [...items.slice(-99), previous]); setFuture([]); }
    latestGraph.current = next; return true;
  }, [client, setMessage]);
  const autoLayout = async (all: boolean, direction: CanvasDirection = view.direction) => {
    if (layingOut) return;
    const base = latestGraph.current, signature = stableWorkflowJson(base);
    if (!base.nodes.length) { updateView({ direction }); return; }
    setLayingOut(true);
    try {
      const next = direction === 'timeline' && all ? timelineLayout(base)
        : await layoutWorkflow(base, selectedModules, all ? 'all' : 'touched', measurements, direction === 'vertical' ? 'vertical' : 'horizontal');
      if (stableWorkflowJson(latestGraph.current) !== signature) throw new Error(t('Canvas changed while arranging. Try again.', 'Kanvas berubah saat ditata. Coba lagi.'));
      if (change(next)) {
        updateView({ direction });
        setStudyReveal(all ? next.nodes.map(node => node.id) : selectedModules);
      }
    } catch (failure) { setMessage((failure as Error).message); }
    finally { setLayingOut(false); }
  };
  const updateNode = (node: WorkflowNode) => {
    const previous=latestGraph.current.nodes.find(item=>item.id===node.id);
    if(Array.isArray(node.configuration.missingInputs)) {
      const replaced=new Set(node.resources.filter(ref=>!ref.deviceOnly&&!previous?.resources.some(old=>old.kind===ref.kind&&old.id===ref.id)).map(ref=>ref.kind));
      const potentials=node.configuration.pseudopotentials as Record<string,unknown>|undefined;
      const missing=node.configuration.missingInputs.filter((value:unknown)=>{
        if(!value||typeof value!=='object'||!('kind' in value)||!('id' in value))return true;
        return !replaced.has(String(value.kind) as WorkflowNode['resources'][number]['kind']) && !(value.kind==='pseudopotential'&&potentials?.[String(value.id)]);
      });
      node={...node,configuration:{...node.configuration,missingInputs:missing}};
    }
    return change({ ...latestGraph.current, nodes: latestGraph.current.nodes.map(item => item.id === node.id ? node : item) });
  };
  const deviceMigrated = useRef(false);
  const deviceMigrationReady = state.status !== 'loading';
  useEffect(() => {
    if (!deviceMigrationReady || deviceMigrated.current) return;
    deviceMigrated.current = true; let live = true;
    const key = `phynite:workflow-md-migration:${owner}:${projectId}`;
    void listMdTrajectories(owner).then(records => {
      if (!live) return;
      let seen: string[] = []; try { seen = JSON.parse(localStorage.getItem(key) ?? '[]'); } catch {}
      const nodes = workflowDeviceTrajectories(latestGraph.current, owner, records, new Set(seen));
      if (nodes.length && !change({ ...latestGraph.current, nodes: [...latestGraph.current.nodes, ...nodes] }, false)) return;
      try { localStorage.setItem(key, JSON.stringify([...new Set([...seen, ...records.filter(record => record.owner === owner && (record.cloud?.projectId ?? record.projectId) === projectId).map(record => record.id)])])); } catch {}
    }).catch(() => { /* Original device files stay available in their existing editor. */ });
    return () => { live = false; deviceMigrated.current = false; };
  }, [owner, projectId, deviceMigrationReady, change]);

  const figuresMigrated = useRef(false);
  useEffect(() => {
    if (!deviceMigrationReady || !project || figuresMigrated.current) return;
    figuresMigrated.current = true; let live = true;
    const key = `phynite:workflow-figure-migration:${owner}:${projectId}`;
    void loadResearch(owner, false).then(({ records }) => {
      if (!live) return;
      let seen: string[] = []; try { seen = JSON.parse(localStorage.getItem(key) ?? '[]'); } catch {}
      const figures = records.filter(record => record.collection === 'figures' && [projectId, project.legacyId].includes(record.document.projectId));
      const nodes: WorkflowNode[] = figures.filter(record => !seen.includes(record.document.id) && !latestGraph.current.nodes.some(node => node.configuration.preservedFigureId === record.document.id)).map((record, index) => ({ id: `legacy_figure_${record.document.id}`, kind: 'legacy', name: record.document.name, position: { x: 680, y: (latestGraph.current.nodes.length + index) * 150 + 60 }, resources: [], configuration: { preservedFigureId: record.document.id }, legacy: { editor: 'figures', localId: record.document.projectId } }));
      if (nodes.length && !change({ ...latestGraph.current, nodes: [...latestGraph.current.nodes, ...nodes] }, false)) return;
      try { localStorage.setItem(key, JSON.stringify([...new Set([...seen, ...figures.map(record => record.document.id)])])); } catch {}
    }).catch(() => {});
    return () => { live = false; figuresMigrated.current = false; };
  }, [owner, projectId, project, deviceMigrationReady, change]);

  const changeInput = (target: WorkflowNode, sourceId: string) => {
    const next = { ...graph, nodes: [...graph.nodes], edges: graph.edges.filter(edge => edge.target !== target.id) };
    if (sourceId === 'new-scf') {
      const source: WorkflowNode = { id: id(), kind: 'scf', name: nextWorkflowModuleName(next.nodes, 'SCF'), position: { x: target.position.x - 300, y: target.position.y }, configuration: {}, resources: [] };
      next.nodes.push(source); sourceId = source.id;
    }
    if (sourceId) {
      const sourceNode = next.nodes.find(n => n.id === sourceId);
      const port = sourceNode ? workflowModules[sourceNode.kind].output : (workflowModules[target.kind].input ?? 'electronic');
      const edge = { id: id(), source: sourceId, target: target.id, port };
      const error = workflowConnectionError(next, edge);
      if (error) { setMessage(error); return; }
      next.edges.push(edge);
      if (target.kind === 'bands') {
        const standalone = port === 'structure';
        next.nodes = next.nodes.map(n => n.id === target.id ? { ...n, configuration: { ...n.configuration, standalone } } : n);
      }
    } else if (target.kind === 'bands') {
      next.nodes = next.nodes.map(n => n.id === target.id ? { ...n, configuration: { ...n.configuration, standalone: undefined } } : n);
    }
    change(next);
  };
  const undo = () => { const previous = past.at(-1); if (previous) { setPast(past.slice(0, -1)); setFuture([graph, ...future]); change(previous, false); } };
  const redo = () => { const next = future[0]; if (next) { setFuture(future.slice(1)); setPast([...past.slice(-99), graph]); change(next, false); } };
  const [historyState, setHistoryState] = useState<'loading'|'loaded'|'unavailable'>('loading');
  const runRevision = useRef(0);
  const invalidateRuns = useCallback(() => { runRevision.current++; }, []);
  const refreshRuns = useCallback(async () => {
    const revision = ++runRevision.current;
    const result = await projectWorkflowApi.runs(projectId);
    if (runRevision.current !== revision) return;
    const active = result.runs.filter(run => ['running', 'pending'].includes(run.status));
    const updates = await Promise.all(active.map(run => projectWorkflowApi.status(projectId, run.id)));
    if (runRevision.current !== revision) return;
    setHistoryState('loaded');
    setRuns(result.runs.map(run => updates.find(item => item.run.id === run.id)?.run ?? run));
  }, [projectId]);
  useEffect(() => {
    let live = true;
    void phyniteApi<{ project: PhyniteProject }>(`/v1/projects/${encodeURIComponent(projectId)}`).then(result => { if (live) setProject(result.project); }).catch(failure => { if (live) setMessage(failure.message); });
    return () => { live = false; };
  }, [projectId]);
  useEffect(() => {
    if (!canLoadRuns) return;
    let live = true;
    let pending = false, dirty = false;
    const refresh = async () => {
      if (pending) { dirty = true; return; }
      if (!live || document.hidden) return;
      pending = true;
      try { await refreshRuns(); }
      catch (failure) {
        if (live) {
          setHistoryState('unavailable');
          if (!client.reportUnavailable(failure)) setMessage((failure as Error).message);
        }
      } finally {
        pending = false;
        if (dirty) { dirty = false; void refresh(); }
      }
    };
    queueMicrotask(refresh);
    const timer = setInterval(() => { if (!pending) void refresh(); }, 5000);
    window.addEventListener('phynite:workflow-result-change', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false;
      invalidateRuns();
      clearInterval(timer);
      window.removeEventListener('phynite:workflow-result-change', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [canLoadRuns, client, refreshRuns, invalidateRuns]);
  useEffect(() => {
    void phyniteProjects.update(projectId, { lastOpenedAt: new Date().toISOString() }).catch(() => {});
  }, [projectId]);
  useEffect(() => {
    if (plan) {
      if (runDialog.current && !runDialog.current.open) {
        runDialog.current.showModal();
      }
      requestAnimationFrame(() => {
        if (runDialog.current) runDialog.current.scrollTop = 0;
      });
    }
  }, [plan]);
  const tour = useGuidedTour('phynite:canvas-tour:' + (session.cloud?.accountId ?? owner), false);
  const replayCanvasTour = useEffectEvent(() => tour.start());
  useEffect(() => { if (shortcutHelp) shortcutDialog.current?.showModal(); }, [shortcutHelp]);
  useEffect(() => {
    const shortcuts = () => setShortcutHelp(true);
    const startTour = () => replayCanvasTour();
    const history = () => { setShowResearchContext(false); setShowRuns(true); };
    window.addEventListener('phynite:open-canvas-tour', startTour);
    window.addEventListener('phynite:open-canvas-shortcuts', shortcuts);
    window.addEventListener('phynite:open-project-runs', history);
    return () => {
      window.removeEventListener('phynite:open-canvas-tour', startTour);
      window.removeEventListener('phynite:open-canvas-shortcuts', shortcuts);
      window.removeEventListener('phynite:open-project-runs', history);
    };
  }, []);
  useLayoutEffect(() => {
    const element = root.current; if (!element) return;
    let frame = 0;
    const fitViewport = () => {
      const viewport = window.visualViewport, bottom = viewport ? viewport.offsetTop + viewport.height : innerHeight;
      const inset = `${Math.max(0, element.getBoundingClientRect().bottom - bottom)}px`;
      if (element.style.getPropertyValue('--workflow-keyboard-inset') !== inset) element.style.setProperty('--workflow-keyboard-inset', inset);
    };
    // Viewport events can arrive before the shell finishes its responsive layout.
    // Recheck its settled box so an ordinary resize cannot leave a keyboard inset.
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fitViewport); };
    const observer = new ResizeObserver(schedule); observer.observe(element);
    fitViewport(); window.addEventListener('resize', schedule); window.visualViewport?.addEventListener('resize', schedule); window.visualViewport?.addEventListener('scroll', schedule);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.removeEventListener('resize', schedule); window.visualViewport?.removeEventListener('resize', schedule); window.visualViewport?.removeEventListener('scroll', schedule); };
  }, []);
  const restoredCamera = useRef(false);
  useEffect(()=>{
    if(canvasMounted||!editor.hydrated||state.status==='loading'||!canvasVisible)return;
    let live=true;queueMicrotask(()=>{if(live)setCanvasMounted(true);});return()=>{live=false;};
  },[canvasMounted,editor.hydrated,state.status,activeTab,canvasVisible]);
  useEffect(() => {
    if (!canvasMounted || !flow.viewportInitialized || !canvasVisible || cameraReady) return;
    // A missed initial ResizeObserver notification must not leave camera restore
    // waiting forever. Measure the mounted nodes explicitly before fitting them.
    updateNodeInternals([...graph.groups, ...graph.nodes].map(node => node.id));
  }, [canvasMounted, flow.viewportInitialized, canvasVisible, cameraReady, graph.groups, graph.nodes, updateNodeInternals]);
  useEffect(() => {
    if (!canvasMounted || !flow.viewportInitialized || graph.nodes.length>0&&!nodesInitialized || !editor.hydrated || restoredCamera.current || state.status === 'loading' || !canvasVisible) return;
    let live=true;
    const frame=requestAnimationFrame(() => {
      const restore=editor.state.viewport ? flow.setViewport(editor.state.viewport) : graph.nodes.length ? flow.fitView({padding:.2,maxZoom:1,duration:0}) : Promise.resolve(true);
      void restore.then(()=>{if(live){restoredCamera.current=true;dispatchEditor({type:'viewport',viewport:flow.getViewport()});setCameraReady(true);}});
    });
    return ()=>{live=false;cancelAnimationFrame(frame);};
  }, [canvasMounted,nodesInitialized,activeTab,canvasVisible,editor.hydrated, editor.state.viewport, graph.nodes.length, flow, state.status,dispatchEditor]);
  useEffect(() => {
    const release = () => { setSpaceHand(false); bypassSnap.current = false; }, keyup = (event:KeyboardEvent) => { if(event.code === 'Space') setSpaceHand(false); if(event.key === 'Alt') bypassSnap.current = false; }; window.addEventListener('blur', release); window.addEventListener('keyup', keyup);
    return () => { window.removeEventListener('blur', release); window.removeEventListener('keyup', keyup); };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const previous = document.activeElement as HTMLElement | null;
    document.querySelector<HTMLElement>('.workflow-context-menu button:not(:disabled)')?.focus();
    const close = (event: PointerEvent) => { if (!(event.target instanceof Element && event.target.closest('.workflow-context-menu'))) setMenu(null); };
    document.addEventListener('pointerdown', close); return () => { document.removeEventListener('pointerdown', close); previous?.focus(); };
  }, [menu]);
  const flushBeforeNavigation = useCallback(async () => { await client.flush(); return false; }, [client]);
  useResearchNavigation('projects', flushBeforeNavigation);

  const openEditor = useCallback((nodeId: string) => {
    dispatchEditor({ type: 'open', id: nodeId });
    setMenu(null); setShowResearchContext(false); setShowRuns(false); setConnectSource('');
    if (nodeId === 'canvas') requestAnimationFrame(() => canvasRoot.current?.focus({ preventScroll: true }));
  }, [dispatchEditor]);
  const visiblePoint = useCallback(() => {
    const viewport=workflowEditorCamera(editor.state);
    return {x:((canvasRoot.current?.clientWidth || root.current?.clientWidth || 600)/2-viewport.x)/viewport.zoom,y:((canvasRoot.current?.clientHeight || root.current?.clientHeight || 600)/2-viewport.y)/viewport.zoom};
  }, [editor.state]);
  const openPicker = useCallback((position: { x: number; y: number }, screen: WorkflowPickerPlacement, trigger: HTMLElement | null, anchor?: WorkflowConnectionAnchor) => {
    const container = root.current?.closest<HTMLElement>('.research-app-shell') ?? root.current;
    if (!container) return;
    setMenu(null); setPickerError(''); setPicker({ position, screen, trigger, container, anchor }); shell?.closeMobileNavigation();
  }, [shell, setMenu, setPickerError, setPicker]);
  const openPalette = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const element = event.currentTarget, rect = element.getBoundingClientRect();
    openPicker(visiblePoint(), { x: rect.left, y: rect.bottom + 6, above: rect.top - 6, element }, element);
  }, [openPicker, visiblePoint]);
  const closePicker = (restoreFocus = false) => {
    const trigger = picker?.trigger;
    setPicker(null);
    if (restoreFocus) requestAnimationFrame(() => {
      const visible = (element: HTMLElement | null | undefined) => element && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible' && !element.closest('[inert],[hidden]');
      const target = visible(trigger) ? trigger : trigger?.closest('details')?.querySelector<HTMLElement>('summary');
      (visible(target) ? target : activeTab === 'canvas' ? canvasRoot.current : document.querySelector<HTMLElement>('.workflow-tabs [aria-selected=true]'))?.focus({ preventScroll: true });
    });
  };
  const statuses = useMemo(() => {
    const result: Record<string, string> = {};
    const inputNodes = new Set(graph.nodes.filter(node => node.kind === 'structure' || node.kind === 'trajectory').map(node => node.id));
    [...runs].reverse().forEach(run => run.attempts.forEach(attempt => {
      if (inputNodes.has(attempt.nodeId)) return;
      result[attempt.nodeId] = attempt.status;
    }));
    return result;
  }, [runs, graph.nodes]);
  const contextMenu = (event: MouseEvent | globalThis.MouseEvent, nodeId?: string) => { event.preventDefault(); setMenu({ x: Math.min(event.clientX, window.innerWidth - 230), y: Math.min(event.clientY, window.innerHeight - 350), nodeId }); };
  const pathFocus = useMemo(() => workflowPathFocus(graph, hoveredNode ? [hoveredNode] : hoveredEdge ? [] : canvasSelection(graph, selected), hoveredEdge ? [hoveredEdge] : selectedEdges), [graph, hoveredNode, hoveredEdge, selected, selectedEdges]);
  const openNodeMenu = useCallback((target: WorkflowNode, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    setMenu({ x: Math.min(rect.left, window.innerWidth - 230), y: Math.min(rect.bottom, window.innerHeight - 350), nodeId: target.id });
  }, []);
  const summaries = useMemo(() => new Map(graph.nodes.map(node => [node.id, workflowNodeSummary(graph, node)])), [graph]);
  // Dragging only changes geometry. Keep node data and untouched node objects
  // stable so their cards, summaries and connection handles can skip rendering.
  const baseFlowNodes = useMemo<FlowNode[]>(() => graph.nodes.map(node => ({ id: node.id, type: 'module', position: node.position, style: { width: 186 }, measured: measurements[node.id], selected: selected.includes(node.id) || node.id === connectSource, data: { model: node, unavailable: node.kind === 'tool' ? !enabledTools.some(item => item.source === node.configuration.source) : localModuleMissing(node, runtime, pendingCompute.computeTarget), status: statuses[node.id], summary: summaries.get(node.id), emphasis: pathFocus.active ? pathFocus.nodes.has(node.id) ? 'related' : 'muted' : undefined, onMenu: openNodeMenu }, ariaLabel: `${node.name}, ${workflowModules[node.kind].en}` })), [graph, selected, statuses, measurements, pathFocus, openNodeMenu, summaries, pendingCompute.computeTarget, runtime, connectSource, enabledTools]);
  const flowNodes = useMemo(() => baseFlowNodes.map(node => transientPositions[node.id] ? { ...node, position: transientPositions[node.id] } : node), [baseFlowNodes, transientPositions]);
  const nodesById = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes]);
  const flowEdges = useMemo(() => graph.edges.map(edge => {
    const source = nodesById.get(edge.source)!, target = nodesById.get(edge.target)!;
    const selected = selectedEdges.includes(edge.id), output = workflowModules[source.kind].output;
    const emphasis = pathFocus.active ? pathFocus.edges.has(edge.id) ? 'related' : 'muted' : 'idle';
    const colorName = view.color === 'neutral' ? 'neutral' : Object.hasOwn(view.arrows, source.id) ? view.arrows[source.id] : portColors[output];
    const color = selected ? 'var(--v6-focus)' : `var(--arrow-${colorName})`;
    const down = view.direction === 'vertical';
    const type = view.path === 'elbow' ? 'step' : view.path === 'curve' ? 'default' : 'straight';
    return { ...edge, type, selected, className: `workflow-edge workflow-edge--${emphasis}${statuses[edge.target] === 'running' ? ' workflow-edge--running' : ''}`,
      style: { '--workflow-edge-color': color } as CSSProperties,
      sourceHandle: down ? `${output}:bottom` : output, targetHandle: down ? `${edge.port}:top` : edge.port,
      markerEnd: { type: MarkerType.Arrow, width: 12, height: 12, markerUnits: 'userSpaceOnUse', color },
      ariaLabel: `${source.name} → ${target.name}` };
  }), [graph.edges, nodesById, selectedEdges, pathFocus, statuses, view]);
  const groupNodes = useMemo<FlowNode[]>(() => graph.groups.map(group => {
    const nodes = group.nodeIds.map(id => nodesById.get(id)!).map(node => ({ ...node, position: transientPositions[node.id] ?? node.position }));
    const left = Math.min(...nodes.map(node => node.position.x)) - 20, top = Math.min(...nodes.map(node => node.position.y)) - 40;
    return { id: group.id, type: 'group', position: { x: left, y: top }, data: { label: group.name }, style: { width: Math.max(...nodes.map(node => node.position.x + (measurements[node.id]?.width ?? 186))) - left + 20, height: Math.max(...nodes.map(node => node.position.y + (measurements[node.id]?.height ?? 60))) - top + 20, zIndex: -1 }, selectable: true, draggable: true, ariaLabel: group.name };
  }), [graph.groups, nodesById, transientPositions, measurements]);
  // React Flow observes the groups too. Resizing them inside the member's
  // observer can trigger an undelivered notification and break study reopen.
  const measurementFrame = useRef(0);
  const pendingMeasurements = useRef(new Map<string, {width:number; height:number}>());
  useEffect(() => () => cancelAnimationFrame(measurementFrame.current), []);
  const onNodesChange = (changes: NodeChange<FlowNode>[]) => {
    for (const change of changes) {
      if (change.type === 'dimensions' && change.dimensions && nodesById.has(change.id) &&
          change.dimensions.width > 0 && change.dimensions.height > 0) {
        pendingMeasurements.current.set(change.id, change.dimensions);
      }
    }
    if (pendingMeasurements.current.size && !measurementFrame.current) {
      measurementFrame.current = requestAnimationFrame(() => {
        measurementFrame.current = 0;
        const dimensions = [...pendingMeasurements.current];
        pendingMeasurements.current.clear();
        setMeasurements(current => dimensions.every(([id, size]) =>
          current[id]?.width === size.width && current[id]?.height === size.height)
          ? current : { ...current, ...Object.fromEntries(dimensions) });
      });
    }
    const selections = changes.filter(item => item.type === 'select');
    if (selections.length) setSelected(current => { const next = new Set(current); selections.forEach(item => { if (item.type === 'select') { if (item.selected) next.add(item.id); else next.delete(item.id); } }); return [...next]; });
    // During a drag, use pointer deltas from its immutable start. Feeding snapped
    // positions back into React Flow's next delta would accumulate rounding drift.
    if (!dragSnapshot.current) {
      const positions = new Map(changes.flatMap(item => item.type === 'position' && item.position ? [[item.id, item.position] as const] : []));
      for (const group of graph.groups) { const moved = positions.get(group.id), before = groupNodes.find(node => node.id === group.id); if (moved && before) for (const memberId of group.nodeIds) { const member = nodesById.get(memberId)!; positions.set(member.id, { x: member.position.x + moved.x - before.position.x, y: member.position.y + moved.y - before.position.y }); } }
      if (positions.size) change({ ...latestGraph.current, nodes: latestGraph.current.nodes.map(node => positions.get(node.id) ? { ...node, position: positions.get(node.id)! } : node) });
    }
    const removed = changes.filter(item => item.type === 'remove').map(item => item.id);
    if (removed.length) { const next = removeWorkflowNodes(latestGraph.current, removed); change({ ...next, nodes: next.nodes.map(node => removed.includes(node.groupId ?? '') ? { ...node, groupId: undefined } : node), groups: next.groups.filter(group => !removed.includes(group.id)) }); }
  };
  const flushDrag = () => {
    dragFrame.current = null;
    const pending = pendingDrag.current;
    pendingDrag.current = null;
    if (!pending || !dragSnapshot.current || !dragPointer.current) return;
    const point = flow.screenToFlowPosition(pending.point);
    const original = dragSnapshot.current, ids = dragIds.current;
    const proposed = Object.fromEntries(original.nodes.filter(node => ids.includes(node.id)).map(node => [node.id, { x: node.position.x + point.x - dragPointer.current!.x, y: node.position.y + point.y - dragPointer.current!.y }]));
    const snapped = snapCanvasPositions(original, ids, proposed, measurements, flow.getZoom(), { grid: editor.state.snapToGrid !== false, guides: editor.state.showGuides !== false }, pending.alt);
    transient.current = snapped.positions; setTransientPositions(snapped.positions); setGuides(snapped.guides);
  };
  const beginNodeDrag = (event: MouseEvent | globalThis.MouseEvent | TouchEvent, nodes: FlowNode[]) => {
    if (dragSnapshot.current) return;
    const point = 'touches' in event ? event.touches[0] ?? event.changedTouches[0] : event;
    if (!point) return;
    if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current);
    pendingDrag.current = null; transient.current = {};
    client.beginInteraction();
    dragSnapshot.current = latestGraph.current;
    dragIds.current = canvasSelection(latestGraph.current, nodes.map(node => node.id));
    dragPointer.current ??= flow.screenToFlowPosition({ x: point.clientX, y: point.clientY });
    bypassSnap.current = event.altKey;
  };
  const dragNodes = (event: MouseEvent | globalThis.MouseEvent | TouchEvent) => {
    if (!dragSnapshot.current || !dragPointer.current) return;
    const pointer = 'touches' in event ? event.touches[0] ?? event.changedTouches[0] : event;
    if (!pointer) return;
    pendingDrag.current = { point: { x: pointer.clientX, y: pointer.clientY }, alt: event.altKey || bypassSnap.current };
    if (dragFrame.current === null) dragFrame.current = requestAnimationFrame(flushDrag);
  };
  const finishNodeDrag = (event: MouseEvent | globalThis.MouseEvent | TouchEvent) => {
    lastDrag.current = Date.now();
    if (!dragSnapshot.current) return;
    dragNodes(event);
    if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current);
    // The final pointer position must be saved even when pointerup arrives before
    // the scheduled frame. One complete drag remains one undoable operation.
    flushDrag();
    const snapshot = dragSnapshot.current;
    const next = { ...latestGraph.current, nodes: latestGraph.current.nodes.map(node => transient.current[node.id] ? { ...node, position: transient.current[node.id] } : node) };
    if (change(next, false) && snapshot.nodes.some(node => transient.current[node.id] && (node.position.x !== transient.current[node.id].x || node.position.y !== transient.current[node.id].y))) {
      setPast(items => [...items.slice(-99), snapshot]); setFuture([]);
    }
    transient.current = {}; setTransientPositions({}); setGuides([]);
    dragIds.current = []; dragPointer.current = null; dragSnapshot.current = null;
    client.endInteraction();
  };
  const onEdgesChange = (changes: EdgeChange[]) => {
    const selections=changes.filter(item=>item.type==='select');
    if(selections.length)setSelectedEdges(current=>{const next=new Set(current);selections.forEach(item=>{if(item.selected)next.add(item.id);else next.delete(item.id);});return [...next];});
    const removed = new Set(changes.filter(item => item.type === 'remove').map(item => item.id));
    if (removed.size) change({ ...graph, edges: graph.edges.filter(edge => !removed.has(edge.id)) });
  };
  const connect = (connection: Connection) => {
    const current = latestGraph.current, edge = workflowCanvasConnection(current, connection);
    const edgeId = id();
    if (edge) {
      let nextNodes = current.nodes;
      const targetNode = current.nodes.find(n => n.id === edge.target);
      if (targetNode && targetNode.kind === 'bands') {
        const isStandalone = edge.port === 'structure';
        nextNodes = current.nodes.map(n => n.id === targetNode.id ? { ...n, configuration: { ...n.configuration, standalone: isStandalone } } : n);
      }
      if (change({ ...current, nodes: nextNodes, edges: [...current.edges, { ...edge, id: edgeId }] })) {
        editor.dispatch({ type: 'edge-anchors', id: edgeId, anchors: workflowConnectionAnchors(connection) });
        selectTool('select');
        setMessage('');
      }
    }
  };
  const connectNode = (nodeId: string) => {
    const node = nodesById.get(nodeId), source = nodesById.get(connectSource);
    if (!node) return;
    if (!source || nodeId === connectSource) {
      if (node.kind === 'figure') return;
      setConnectSource(source ? '' : nodeId); setMessage(''); return;
    }
    const port = workflowModules[source.kind].output;
    const connection = { source: source.id, target: nodeId, sourceHandle: port, targetHandle: port };
    if (!workflowCanvasConnection(graph, connection)) {
      setMessage(t('Choose a compatible, available input.', 'Pilih input yang kompatibel dan tersedia.')); return;
    }
    connect(connection);
  };
  const addNode = (kind: WorkflowNode['kind'], imported?: LocalTool) => {
    if (kind === 'tool' ? !imported || !enabledTools.includes(imported) : !availableKinds.has(kind)) { setPickerError(t('Tool unavailable.', 'Alat belum tersedia.')); return; }
    const current = latestGraph.current;
    const point = picker?.position ?? visiblePoint();
    const position = picker?.anchor ? point : { x: point.x - 93, y: point.y - 30 };
    const node = createWorkflowModule(current, kind, { id: id(), name: nextWorkflowModuleName(current.nodes, imported?.manifest.name ?? t(workflowModules[kind].en, workflowModules[kind].id)), position });
    if (imported) node.configuration = toolConfiguration(imported);
    if (kind === 'md' && modules.remoteMd) node.configuration = { ...node.configuration, computeTarget: 'hpc', hpc: modules.remoteMd };
    if (workflowCalculationTypes[kind]) node.configuration = {
      ...node.configuration, ...pendingCompute,
      ...(remoteQe && kind !== 'btp2' ? { computeTarget: 'hpc', hpc: remoteQe } : {}),
    };
    let next = { ...current, nodes: [...current.nodes, node] };
    let addedEdgeId: string | undefined;
    if (picker?.anchor) {
      const edge = workflowNewNodeConnection(current, node, picker.anchor);
      if (!edge) { setPickerError(t('This connection changed. Close the picker and connect the node again.', 'Koneksi ini telah berubah. Tutup pemilih dan sambungkan node kembali.')); return; }
      addedEdgeId = id();
      if (node.kind === 'bands') {
        node.configuration = { ...node.configuration, standalone: edge.port === 'structure' };
      }
      next = { ...next, edges: [...next.edges, { ...edge, id: addedEdgeId }] };
    }
    if (!change(next)) return;
    if (addedEdgeId) editor.dispatch({ type: 'edge-anchors', id: addedEdgeId, anchors: picker?.anchor?.side === 'bottom' || picker?.anchor?.side === 'top' ? { source: 'bottom', target: 'top' } : { source: 'right', target: 'left' } });
    setMessage(''); setPicker(null); selectTool('select'); setSelected([node.id]); setSelectedEdges([]); dispatchWorkspace({ type: 'open', id: 'canvas' });
    requestAnimationFrame(() => canvasRoot.current?.focus({ preventScroll: true }));
  };
  const snapshotClipboard = (nodeIds: string[]) => {
    const saved = client.getSnapshot();
    return parseWorkflowClipboard({ ...copyWorkflowNodes(saved.workflow, nodeIds, saved.revision, editor.state.edgeAnchors), synchronized: saved.status === 'synced' });
  };
  const storeClipboard = (clipboard: WorkflowClipboardV2) => {
    try { localStorage.setItem(clipboardKey, JSON.stringify(clipboard)); return true; } catch { return false; }
  };
  const finishCopy = (nodeIds: string[], cut: boolean, fallback: boolean) => {
    if (cut && change(removeWorkflowNodes(latestGraph.current, nodeIds))) { setSelected([]); setSelectedEdges([]); }
    setMenu(null);
    setMessage(fallback ? t('System clipboard unavailable. The selection is saved in Phynite’s clipboard for this account.', 'Clipboard sistem tidak tersedia. Pilihan tersimpan di clipboard Phynite untuk akun ini.') : cut ? t('Selection cut. Undo restores it.', 'Pilihan dipotong. Undo mengembalikannya.') : t('Nodes copied. Inputs outside the selection must be reconnected.', 'Node disalin. Input di luar pilihan perlu dihubungkan kembali.'));
  };
  const copy = async (nodeIds: string[], cut = false) => {
    if (!nodeIds.length) return;
    try {
      const clipboard = snapshotClipboard(nodeIds), stored = storeClipboard(clipboard);
      let native = false;
      try { await navigator.clipboard.writeText(JSON.stringify({ phyniteWorkflow: clipboard })); native = true; } catch {}
      if (!native && !stored) throw new Error(t('Clipboard could not be saved. The selection was kept.', 'Clipboard gagal disimpan. Pilihan tetap dipertahankan.'));
      finishCopy(nodeIds, cut, !native);
    } catch (error) { setMessage((error as Error).message); }
  };
  const nativeCopy = (event: ClipboardEvent<HTMLDivElement>, cut = false) => {
    if (editableTarget(event.target) || !selectedModules.length) return;
    event.preventDefault();
    try {
      const clipboard = snapshotClipboard(selectedModules);
      event.clipboardData.setData('text/plain', JSON.stringify({ phyniteWorkflow: clipboard }));
      storeClipboard(clipboard); finishCopy(selectedModules, cut, false);
    } catch (error) { setMessage((error as Error).message); }
  };
  const paste = async (text?: string) => {
    if (pasting.current) return;
    pasting.current = true;
    try {
      let fallback = false;
      if (text === undefined) try { text = await navigator.clipboard.readText(); } catch { text = localStorage.getItem(clipboardKey) ?? ''; fallback = true; }
      const clipboard = parseWorkflowClipboard(JSON.parse(text || 'null'));
      const before = latestGraph.current;
      const preferred = pointer.current ?? visiblePoint();
      const bounds = canvasBounds({ ...before, nodes: clipboard.nodes }, clipboard.nodes.map(node => node.id), measurements)!;
      const point = vacantWorkflowPosition(before.nodes, { x: preferred.x - bounds.width / 2, y: preferred.y - bounds.height / 2 });
      if (clipboard.projectId === projectId) {
        const pasted = pasteWorkflowSelection(before, clipboard, id, point);
        if (!change(pasted.workflow)) return;
        setSelected(Object.values(pasted.nodeIds)); setSelectedEdges([]);
        for (const [id, anchors] of Object.entries(pasted.edgeAnchors)) editor.dispatch({ type: 'edge-anchors', id, anchors });
      } else {
        await client.flush();
        const current = client.getSnapshot();
        if (current.status !== 'synced' || !navigator.onLine) throw new Error(t('Cross-project paste requires a synchronized destination and a connection. The clipboard is kept.', 'Paste antarproject memerlukan tujuan tersinkron dan koneksi. Clipboard tetap tersimpan.'));
        const signature = stableWorkflowJson({ clipboard, projectId });
        const request = pendingImport.current?.signature === signature ? pendingImport.current.request : { sourceProjectId: clipboard.projectId, sourceRevision: clipboard.revision, nodeIds: clipboard.nodes.map(node => node.id), clipboard, point, baseRevision: current.revision, idempotencyKey: crypto.randomUUID() };
        pendingImport.current = { signature, request };
        const saved = await projectWorkflowApi.import(projectId, request);
        pendingImport.current = null;
        if (!client.applyImported(saved, request.baseRevision)) return;
        latestGraph.current = saved.workflow; setPast(items => [...items.slice(-99), before]); setFuture([]);
        const nodes = saved.imported?.nodes ?? Object.fromEntries(saved.workflow.nodes.filter(node => !before.nodes.some(old => old.id === node.id)).map(node => [node.id, node.id]));
        setSelected(Object.values(nodes)); setSelectedEdges([]);
        for (const [edgeId, anchor] of Object.entries(clipboard.edgeAnchors)) if (saved.imported?.edges[edgeId]) editor.dispatch({ type: 'edge-anchors', id: saved.imported.edges[edgeId], anchors: anchor });
      }
      setMenu(null); setMessage(fallback ? t('Pasted from Phynite’s clipboard; system clipboard access was unavailable.', 'Ditempel dari clipboard Phynite; akses clipboard sistem tidak tersedia.') : '');
    } catch (failure) { if ((failure as { status?: number }).status === 409) pendingImport.current = null; setMessage((failure as Error).message); }
    finally { pasting.current = false; }
  };
  const saveStructure = async (node: WorkflowNode) => {
    if (client.getSnapshot().status === 'unavailable') throw new Error(unavailableMessage);
    const raw = node.configuration.structure as (ParsedStructure & Partial<CrystalDatabaseInput>) | undefined;
    if (!raw?.atoms.length) throw new Error(t('Add atoms or import a structure first.', 'Tambahkan atom atau impor struktur terlebih dahulu.'));
    const signature = stableWorkflowJson(raw);
    const existing = node.resources.find(ref => ref.kind === 'structure' && !ref.deviceOnly);
    if (node.configuration.savedStructureSignature === signature && existing) return node;
    const formula = structureFormula(raw.atoms);
    if (!formula) throw new Error(t('Complete element mappings and occupancies before saving.', 'Lengkapi pemetaan elemen dan okupansi sebelum menyimpan.'));
    const cleanedMissing = Array.isArray(node.configuration.missingInputs) ? node.configuration.missingInputs.filter((value: unknown) => !value || typeof value !== 'object' || !('kind' in value) || value.kind !== 'structure') : undefined;
    if (!node.configuration.savedStructureSignature && existing) {
      const currentInput = await projectWorkflowApi.input(projectId, existing.id).catch(() => null);
      const doc = (currentInput?.structure ?? (currentInput?.text ? await parseStructureFile(new File([currentInput.text], currentInput.filename)).catch(() => null) : null)) as (ParsedStructure & { periodic?: [boolean, boolean, boolean] }) | null | undefined;
      if (doc && stableWorkflowJson(scientificWorkflowConfiguration({ structure: raw }, 'structure').structure) === stableWorkflowJson(scientificWorkflowConfiguration({ structure: doc }, 'structure').structure)) {
        const next = { ...node, resources: node.resources.map(ref => ref.kind === 'structure' && ref.id === existing.id && currentInput?.sha256 ? { ...ref, sha256: currentInput.sha256 } : ref), configuration: { ...node.configuration, savedStructureSignature: signature, formula, ...(cleanedMissing !== undefined ? { missingInputs: cleanedMissing } : {}) } };
        if (!updateNode(next)) throw new Error(t('Input could not be added to this workflow. Resolve the save error first.', 'Input belum dapat ditambahkan ke workflow. Selesaikan masalah penyimpanan dahulu.'));
        return next;
      }
    }
    const { structure } = await phyniteStructures.create(projectId, { ...raw, name: node.name, formula, source: raw.source ?? 'workflow-crystal-builder', lattice: raw.lattice, atoms: raw.atoms, periodic: (raw as ParsedStructure & { periodic?: [boolean, boolean, boolean] }).periodic ?? raw.lattice.periodic ?? [true, true, true] });
    const next = { ...node, resources: [{ kind: 'structure' as const, id: structure.id, ...('sha256' in structure ? { sha256: String(structure.sha256) } : {}) }], configuration: { ...node.configuration, savedStructureSignature: signature, formula, ...(cleanedMissing !== undefined ? { missingInputs: cleanedMissing } : {}) } };
    if (!updateNode(next)) throw new Error(t('Input could not be added to this workflow. Resolve the save error first.', 'Input belum dapat ditambahkan ke workflow. Selesaikan masalah penyimpanan dahulu.'));
    return next;
  };
  function missingTool(ids: Set<string>) {
    return latestGraph.current.nodes.find(n => ids.has(n.id) && n.kind === 'tool'
      && !enabledTools.some(item => item.source === n.configuration.source));
  }
  const prepareRun = async (targets: string[], force: string[] = [], reviewOnly = false) => {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const requireChange = (next: ProjectWorkflow) => { if (!change(next, false)) throw new Error(t('Workflow changes could not be saved. Resolve the configuration or size error before running.', 'Perubahan workflow belum dapat disimpan. Selesaikan masalah konfigurasi atau ukuran sebelum menjalankan.')); };
      if (client.getSnapshot().status === 'unavailable') throw new Error(unavailableMessage);
      if (client.getSnapshot().status === 'conflict' || client.getSnapshot().status === 'loading') throw new Error(t('Resolve the saved workflow before running.', 'Selesaikan sinkronisasi workflow sebelum menjalankan.'));
      const { account } = await accountRequest<AccountResponse>();
      const needed = new Set(workflowOrder(latestGraph.current, targets));
      const missing = missingTool(needed);
      if (missing) throw Error(t('Enable the installed version of ', 'Aktifkan versi terpasang dari ') + missing.name + '.');
      for (const node of latestGraph.current.nodes) {
        if (!needed.has(node.id) || (!workflowCalculationTypes[node.kind] && node.kind !== 'md')) continue;
        const target = resolvedWorkflowCompute(node, account, pendingCompute);
        if (target.computeTarget === 'hpc' && !target.hpc) {
          throw new Error(t('Choose a cluster and review the allocation for ', 'Pilih kluster dan tinjau alokasi untuk ') + node.name + '.');
        }
      }
      requireChange({ ...latestGraph.current, nodes: latestGraph.current.nodes.map(node => needed.has(node.id) && (workflowCalculationTypes[node.kind] || node.kind === 'md' || node.kind === 'md-analysis' || node.kind === 'extract-frame') ? freezeWorkflowCompute(node, account, pendingCompute) : node) });
      for (const node of latestGraph.current.nodes) if (needed.has(node.id) && node.kind === 'structure' && (node.configuration.structure as ParsedStructure | undefined)?.atoms.length) await saveStructure(node);
      for (const node of latestGraph.current.nodes) if (needed.has(node.id) && node.kind === 'md') {
        const components = node.configuration.components as MdSimulationComponentInstance[] | undefined;
        if (!components?.length) continue;
        requireChange({ ...latestGraph.current, nodes: latestGraph.current.nodes.map(item => item.id === node.id ? { ...node, configuration: { ...node.configuration, execution: { name: node.name, workflow: createMdSimulationWorkflowV2(components), ...workflowExecutionCompute(resolvedWorkflowCompute(node, account, pendingCompute)), computeTarget: 'personal' } } } : item) });
      }
      const current = latestGraph.current;
      const prepared = { ...current, nodes: current.nodes.map(node => {
        if (!needed.has(node.id) || !workflowCalculationTypes[node.kind]) return node;
        const draft = workflowSavedQeDraft(current, node);
        try { return { ...node, configuration: { ...node.configuration, compilerVersion: 1, draft, configurationError: undefined, execution: compileWorkflowDft(current, node, project?.name ?? '') } }; }
        catch (failure) { return { ...node, configuration: { ...node.configuration, compilerVersion: 1, draft, execution: undefined, configurationError: (failure as Error).message } }; }
      }) };
      requireChange(prepared); await client.flush();
      const saved = client.getSnapshot();
      if (saved.status !== 'synced') throw new Error(saved.error || t('Save the workflow before running.', 'Simpan workflow sebelum menjalankan.'));
      if (reviewOnly) return saved.revision;
      const result = await projectWorkflowApi.plan(projectId, saved.revision, targets, force);
      const requirements = workflowComputeRequirements(saved.workflow, result.plan);
      const requiresDft = requirements.local.some(node => workloadForNode(node) === 'qe');
      const requiresMd = requirements.local.some(node => workloadForNode(node) !== 'qe');
      let runtime: WorkflowRuntimeState | undefined;
      if (session.mode === 'local' && requirements.local.length) {
        try { runtime = await localRequest<WorkflowRuntimeState>('runtime'); } catch { runtime = undefined; }
      }
      setComputePlan(buildWorkflowComputePlan(saved.workflow, result.plan, { runtime, inputSaved: saved.status === 'synced', runtimeLabel: requiresDft && requiresMd ? 'Quantum ESPRESSO + LAMMPS / OVITO' : requiresDft ? 'Quantum ESPRESSO' : 'LAMMPS / OVITO' }));
      setRerun(force); setRunKey(crypto.randomUUID()); setPlan(result.plan);
    } catch (failure) { if (reviewOnly) throw failure; setComputePlan(null); setMessage((failure as Error).message); }
    finally { setBusy(false); }
  };
  const refreshComputePlan = useEffectEvent(() => {
    if (!plan) return;
    const targets = plan.targets; runDialog.current?.close(); setPlan(null);
    void prepareRun(targets, rerun);
  });
  useEffect(() => { const refresh = () => refreshComputePlan(); window.addEventListener('phynite:compute-target-change', refresh); return () => window.removeEventListener('phynite:compute-target-change', refresh); }, []);
  const submitRun = async () => {
    if (!plan || busy) return;
    const missing = missingTool(new Set(plan.order));
    if (missing) {
      runDialog.current?.close();
      setMessage(t('Enable the installed version of ', 'Aktifkan versi terpasang dari ') + missing.name + '.');
      return;
    }
    setBusy(true);
    try {
      const { run } = await projectWorkflowApi.run(projectId, plan.revision, plan.targets, runKey, rerun, plan.compilerSha256 ?? undefined);
      invalidateRuns();
      setRuns(current => [run, ...current.filter(item => item.id !== run.id)]); runDialog.current?.close(); setPlan(null); setComputePlan(null);
      setShowRuns(!run.attempts.some(item => item.nodeId === activeTab && item.result?.scalar));
    } catch (failure) { setMessage((failure as Error).message); }
    finally { setBusy(false); }
  };
  const group = (ids = selectedModules) => {
    if (ids.length < 2) return;
    const groupId = id(), chosen = new Set(ids);
    const next = { ...graph, nodes: graph.nodes.map(node => chosen.has(node.id) ? { ...node, groupId } : node), groups: [...graph.groups.map(item => ({ ...item, nodeIds: item.nodeIds.filter(value => !chosen.has(value)) })).filter(item => item.nodeIds.length), { id: groupId, name: t('Group', 'Grup'), nodeIds: ids }] };
    change(next);
  };
  const expandSelection = (values: string[]) => canvasSelection(graph, values);
  const deleteSelection = () => {
    const next=removeWorkflowNodes(latestGraph.current, selectedModules);
    if(change({...next,edges:next.edges.filter(edge=>!selectedEdges.includes(edge.id))})){setSelected([]);setSelectedEdges([]);}
  };
  const ungroup = (ids = selected) => {
    const groups = new Set(graph.groups.filter(group => ids.includes(group.id) || group.nodeIds.some(id => ids.includes(id))).map(group => group.id));
    if (groups.size) change({ ...graph, groups: graph.groups.filter(group => !groups.has(group.id)), nodes: graph.nodes.map(node => groups.has(node.groupId ?? '') ? { ...node, groupId: undefined } : node) });
  };
  const duplicate = (ids = selectedModules) => {
    if (!ids.length) return;
    const current = latestGraph.current, clipboard = copyWorkflowNodes(current, ids, state.revision, editor.state.edgeAnchors);
    const pasted = pasteWorkflowSelection(current, clipboard, id);
    if (change(pasted.workflow)) { setSelected(Object.values(pasted.nodeIds)); setSelectedEdges([]); for (const [id, anchors] of Object.entries(pasted.edgeAnchors)) editor.dispatch({ type: 'edge-anchors', id, anchors }); }
    setMenu(null);
  };
  const align = (alignment: CanvasAlignment, ids = selected) => { const next = alignCanvasSelection(latestGraph.current, ids, measurements, alignment); if (next !== latestGraph.current) change(next); setMenu(null); };
  useEffect(() => {
    if (activeTab !== 'canvas' || !cameraReady || !studyReveal.length) return;
    const ids = studyReveal.filter(id => nodesById.has(id));
    if (!ids.length || ids.some(id => !flow.getNode(id)?.measured?.width)) return;
    void flow.fitView({ nodes: ids.map(id => ({ id })), padding: .2, maxZoom: 1, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 }).then(() => setStudyReveal([]));
  }, [activeTab, cameraReady, studyReveal, measurements, nodesById, flow]);
  const fit = (selection = false) => { void flow.fitView({ ...(selection && selectedModules.length ? { nodes: selectedModules.map(id => ({ id })) } : {}), padding: .2, maxZoom: 1, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 }); };
  useEffect(() => {
    if (!cameraReady || !canvasVisible || !graph.nodes.length) return;
    // A desktop camera can leave the whole workflow outside a phone viewport.
    const compact = matchMedia('(max-width:600px)');
    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { void flow.fitView({ padding: .2, maxZoom: 1, duration: 0 }); });
    };
    compact.addEventListener('change', refit);
    return () => { compact.removeEventListener('change', refit); cancelAnimationFrame(frame); };
  }, [cameraReady, canvasVisible, graph.nodes.length, flow]);
  const freshScf = (scfId: string) => {
    const targets = graph.edges.filter(edge => edge.source === scfId && edge.port === 'electronic').map(edge => edge.target);
    setMenu(null); void prepareRun(targets.length ? targets : [scfId], [scfId]);
  };
  const contextGroup = graph.groups.find(group => group.id === menu?.nodeId);
  const contextIds = expandSelection(menu?.nodeId ? selected.includes(menu.nodeId) ? selected : [menu.nodeId] : selected);
  const contextNode = graph.nodes.find(node => node.id === menu?.nodeId);
  const contextCalculationNodes = useMemo(() => contextIds
    .map(id => graph.nodes.find(n => n.id === id))
    .filter((n): n is WorkflowNode => Boolean(n && (workflowCalculationTypes[n.kind] || n.kind === 'md' || n.kind === 'md-analysis' || n.kind === 'extract-frame'))),
    [graph.nodes, contextIds]
  );
  const resourceNode = graph.nodes.find(node => (node.id === activeTab || node.id === selectedModules[0]) && (workflowCalculationTypes[node.kind] || node.kind === 'md' || node.kind === 'md-analysis' || node.kind === 'extract-frame'))
    ?? selectedCalculationNodes[0]
    ?? graph.nodes.find(node => workflowCalculationTypes[node.kind] || node.kind === 'md' || node.kind === 'md-analysis' || node.kind === 'extract-frame');
  const activeClusterId = graph.nodes.map(n => workflowComputeSelection(n).hpc?.clusterId).find(Boolean)
    ?? pendingCompute.hpc?.clusterId;
  const commonSelectedCompute = commonWorkflowComputeSelection(selectedCalculationNodes);
  const resourceWorkload = workloadForNode(selectedCalculationNodes.find(node => workloadForNode(node) === 'md-analysis') ?? selectedCalculationNodes.find(node => node.kind === 'md') ?? resourceNode);
  const runSelection = selectedCalculationNodes.length > 1
    ? (commonSelectedCompute ?? {})
    : (resourceNode ? { ...(workloadForNode(resourceNode) === 'qe' ? pendingCompute : {}), ...workflowComputeSelection(resourceNode) } : pendingCompute);
  const reviewResourceNodes = plan ? [...new Set([...plan.targets, ...plan.nodes.map(item => item.nodeId)])].flatMap(id => {
    const node = graph.nodes.find(node => node.id === id);
    return node && (workflowCalculationTypes[node.kind] || node.kind === 'md' || node.kind === 'md-analysis' || node.kind === 'extract-frame') ? [node] : [];
  }) : [];
  const isAllReviewSelected = reviewResourceId === 'all' || (reviewResourceNodes.length > 1 && !reviewResourceId);
  const reviewResourceNode = isAllReviewSelected ? reviewResourceNodes[0] : (reviewResourceNodes.find(node => node.id === reviewResourceId) ?? reviewResourceNodes[0]);
  const commonReviewCompute = commonWorkflowComputeSelection(reviewResourceNodes);
  const reviewWorkload = workloadForNode((isAllReviewSelected ? reviewResourceNodes.find(node => workloadForNode(node) === 'md-analysis') ?? reviewResourceNodes.find(node => node.kind === 'md') : undefined) ?? reviewResourceNode);
  const activeReviewSelection = isAllReviewSelected
    ? (commonReviewCompute ?? {})
    : (reviewResourceNode ? workflowComputeSelection(reviewResourceNode) : {});
  const reviewMaterial = reviewResourceNode ? workflowMaterial(workflowStructure(graph, reviewResourceNode.id), project?.name ?? 'Project') : null;
  const reviewDraft = reviewResourceNode ? (workflowQeDraft(graph, reviewResourceNode) as Partial<JobDraft> | undefined) : undefined;
  const reviewKPoints: [number, number, number] | undefined = reviewDraft && typeof reviewDraft.kPoint === 'number' && typeof reviewDraft.kPointY === 'number' && typeof reviewDraft.kPointZ === 'number' ? [reviewDraft.kPoint, reviewDraft.kPointY, reviewDraft.kPointZ] : undefined;
  const runCompute = plan ? workflowComputeRequirements(graph, plan) : null;
  const runComputeSummary = computePlan?.checks.some(check => check.id === 'tools')
    ? t('Runs locally using the saved definitions. No Quanta required.', 'Berjalan lokal dengan definisi tersimpan. Tidak memakai Quanta.')
    : plan?.compute.hasSharedCompute
    ? t(`Estimated ${plan.compute.estimatedQuanta ?? '—'} Quanta. Actual charges follow the selected profile and measured compute time. MD uses Your computer.`, `Perkiraan ${plan.compute.estimatedQuanta ?? '—'} Quanta. Biaya akhir mengikuti profil terpilih dan waktu compute terukur. MD memakai Komputer Anda.`)
    : runCompute?.hpc.length
      ? runCompute.local.length ? t('HPC and Your computer · 0 Quanta. Each node uses its reviewed destination. Keep this application open.', 'HPC dan Komputer Anda · 0 Quanta. Setiap node memakai tujuan yang ditinjau. Biarkan aplikasi ini terbuka.')
        : t('HPC cluster · 0 Quanta. Each solver runs on the selected cluster. Keep this application open.', 'Kluster HPC · 0 Quanta. Setiap solver berjalan di kluster terpilih. Biarkan aplikasi ini terbuka.')
      : runCompute?.local.length ? t('Your computer · 0 Quanta. Uses your local machine resources.', 'Komputer Anda · 0 Quanta. Memakai sumber daya komputer lokal.')
        : t('No new solver jobs. Saved inputs and valid retained results are reused.', 'Tidak ada job solver baru. Input tersimpan dan hasil yang valid digunakan ulang.');
  const changeRunCompute = (selection: ComputeSelection, node?: WorkflowNode | 'all') => {
    const currentNodes = latestGraph.current.nodes;
    const targetCalcNodes = node === 'all'
      ? (plan ? reviewResourceNodes : currentNodes.filter(n => workflowCalculationTypes[n.kind] || n.kind === 'md' || n.kind === 'md-analysis' || n.kind === 'extract-frame'))
      : !node && selectedCalculationNodes.length > 1
        ? currentNodes.filter(item => selectedCalculationNodes.some(s => s.id === item.id))
        : null;

    if (targetCalcNodes && targetCalcNodes.length > 0) {
      const targetIds = new Set(targetCalcNodes.map(r => r.id));
      if (!change({
        ...latestGraph.current,
        nodes: currentNodes.map(item =>
          targetIds.has(item.id)
            ? { ...item, configuration: changeWorkflowCompute(item.configuration, selection) }
            : item
        )
      })) return;
      if (plan) {
        const targets = plan.targets;
        void prepareRun(targets, rerun);
      }
      return;
    }

    const targetNode = node && node !== 'all' ? node : resourceNode;
    if (targetNode) {
      if (!updateNode({ ...targetNode, configuration: changeWorkflowCompute(targetNode.configuration, selection) })) return;
    } else {
      setPendingCompute(selection);
      try { sessionStorage.setItem(pendingComputeKey, JSON.stringify(selection)); } catch { /* The current selection remains usable. */ }
    }
    if (plan) {
      const targets = plan.targets;
      void prepareRun(targets, rerun);
    }
  };
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const resourceMaterial = resourceNode ? workflowMaterial(workflowStructure(graph, resourceNode.id), project?.name ?? 'Project') : null;
  const resourceDraft = resourceNode ? (workflowQeDraft(graph, resourceNode) as Partial<JobDraft> | undefined) : undefined;
  const resourceKPoints: [number, number, number] | undefined = resourceDraft && typeof resourceDraft.kPoint === 'number' && typeof resourceDraft.kPointY === 'number' && typeof resourceDraft.kPointZ === 'number' ? [resourceDraft.kPoint, resourceDraft.kPointY, resourceDraft.kPointZ] : undefined;
  const resourcePanel = <WorkspaceResources open={resourcesOpen} onOpen={() => { setResourceMode('overview'); setResourcesOpen(true); }} onClose={() => setResourcesOpen(false)} owner={owner} workload={resourceNode ? resourceWorkload : undefined} selection={runSelection} mixedSelection={selectedCalculationNodes.length > 1 && !commonSelectedCompute} onChange={changeRunCompute} jobs={activeWorkspaceJobs(runs, graph.nodes)} scope="project" projectId={projectId} atomCount={resourceMaterial?.atomCount} kPoints={resourceKPoints} calculationType={resourceNode ? workflowCalculationTypes[resourceNode.kind] : undefined} selectedCount={selectedCalculationNodes.length > 1 ? selectedCalculationNodes.length : undefined} initialMode={resourceMode} defaultClusterId={activeClusterId} />;
  const reviewRun = () => {
    if (canPrepareRun && !busy && graph.nodes.length) void prepareRun(selectedModules.length ? selectedModules : graph.nodes.map(node => node.id));
  };
  function toolConfiguration(item: LocalTool) {
    return { source: item.source, sha256: sourceHash(item.source), values: {} };
  }
  function toolChoices(anchor?: WorkflowConnectionAnchor) {
    return latestToolVersions(enabledTools.filter(item => !anchor || workflowNewNodeConnection(graph, {
      id: '__candidate_' + item.manifest.id, name: item.manifest.name, kind: 'tool',
      configuration: toolConfiguration(item), position: { x: 0, y: 0 }, resources: [],
    }, anchor)));
  }
  const compatible = picker ? workflowModuleChoices(graph, picker.anchor) : [];
  const choices = compatible.filter(kind => availableKinds.has(kind));
  const importedChoices = picker ? toolChoices(picker.anchor) : [];
  const needsTool = picker?.anchor && !choices.length && !importedChoices.length;
  const chord = useRef({ key: '', time: 0 });
  return <main ref={root} className="project-workflow" data-theme={theme} data-direction={view.direction} data-corners={view.corners} data-surface={view.surface} data-stroke={view.stroke} onKeyDown={event => {
    if (event.key === 'Escape') setMenu(null);
    if (event.defaultPrevented || event.nativeEvent.isComposing || editableTarget(event.target) || (event.target as Element).closest('button,summary,a,[popover]')) return;
    if (!(event.target instanceof globalThis.Node) || !canvasRoot.current?.contains(event.target)) return;
    if (['Delete','Backspace'].includes(event.key) && (selectedModules.length || selectedEdges.length)) { event.preventDefault(); deleteSelection(); return; }
    const modifier = event.metaKey || event.ctrlKey, key = event.key.toLowerCase();
    if (event.key === 'Alt') bypassSnap.current = true;
    if (!modifier && !event.altKey && !event.repeat) {
      const prefix = event.timeStamp - chord.current.time < 1600 ? chord.current.key : '';
      chord.current = { key: '', time: 0 };
      if (prefix === 'l' && key === 'b') { event.preventDefault(); openEditor(workflowNotesTab); return; }
      if (prefix === 'r' && key === 'c') { event.preventDefault(); setShowRuns(false); setShowResearchContext(true); return; }
      if (prefix === 'm' && key === 'o') { event.preventDefault(); shell?.navigate('projects', '/workspace?view=modules'); return; }
      if (key === 'r' && event.shiftKey) { event.preventDefault(); reviewRun(); return; }
      if (['m', 'l', 'r'].includes(key)) chord.current = { key, time: event.timeStamp };
      if (key === 'n' || key === '/') {
        event.preventDefault();
        const bounds = canvasRoot.current!.getBoundingClientRect();
        const anchor = tool === 'connect' && connectSource ? { nodeId: connectSource, type: 'source' as const } : undefined;
        openPicker(pointer.current ?? visiblePoint(), { x: bounds.x + Math.max(8, (bounds.width - 360) / 2), y: bounds.y + 32 }, canvasRoot.current, anchor);
        return;
      }
      if (key === 'v' || key === 'p' || key === 'c' || key === 'escape') {
        event.preventDefault(); selectTool(key === 'c' ? 'connect' : key === 'p' ? 'pan' : 'select'); return;
      }
      if (key === 'j' || key === 'h' || key === 't') {
        event.preventDefault(); void autoLayout(true, key === 'j' ? 'vertical' : key === 'h' ? 'horizontal' : 'timeline'); return;
      }
    }
    // Native clipboard events retain browser/OS keyboard handling, including denied API access.
    if (modifier && ['c', 'x', 'v'].includes(key)) {
      const apple = /Mac|iPhone|iPad/.test(navigator.platform);
      if (apple ? event.ctrlKey && !event.metaKey : event.metaKey && !event.ctrlKey) {
        event.preventDefault(); if (key === 'v') void paste(); else void copy(selectedModules, key === 'x');
      }
      return;
    }
    if (modifier && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (event.ctrlKey && !event.metaKey && key === 'y') { event.preventDefault(); redo(); }
    else if (modifier && key === 'a') { event.preventDefault(); setSelected(graph.nodes.map(node => node.id)); setSelectedEdges([]); }
    else if (modifier && key === 'd') { event.preventDefault(); duplicate(); }
    else if (modifier && key === 'g') { event.preventDefault(); if (event.shiftKey) ungroup(); else group(); }
    else if (!modifier && !event.altKey && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key) && selectedModules.length) {
      event.preventDefault(); const amount = event.shiftKey ? 24 : 1, dx = event.key === 'ArrowLeft' ? -amount : event.key === 'ArrowRight' ? amount : 0, dy = event.key === 'ArrowUp' ? -amount : event.key === 'ArrowDown' ? amount : 0;
      change({ ...latestGraph.current, nodes: latestGraph.current.nodes.map(node => selectedModules.includes(node.id) ? { ...node, position: { x: node.position.x + dx, y: node.position.y + dy } } : node) }, !event.repeat);
    } else if (!modifier && event.code === 'Digit0') { event.preventDefault(); fit(event.shiftKey); }
    else if (!modifier && event.key === '?') { event.preventDefault(); setShortcutHelp(true); }

  }}>
    <ResearchSidebarSlot section="projects">
      <CanvasProjectSidebar graph={graph} activeTab={activeTab} disabled={!editor.hydrated} selectedNodeIds={canvasVisible ? selectedModules : undefined} statuses={statuses} onOpen={openEditor} />
    </ResearchSidebarSlot>
    <ResearchWorkspaceHeaderSlot>
      <CanvasTabBar projectName={project?.name ?? t('Project', 'Project')} color={projectTint} active={activeTab} context={showResearchContext}
        disabled={!editor.hydrated} nodes={graph.nodes} openTabs={editor.state.tabs} study={canStudy || activeTab === workflowStudyTab}
        onOpen={openEditor} onClose={id => dispatchEditor({ type: 'close', id })}
        onContext={() => { setShowResearchContext(value => !value); setShowRuns(false); }} status={state.status === 'synced' ? t('Saved','Tersimpan') : state.status === 'saving' ? t('Saving…','Menyimpan…') : state.status === 'conflict' ? t('Conflict','Konflik') : state.localSaved ? t('Draft on this device','Draft di perangkat ini') : t('Not synced','Belum sinkron')}>
        {canvasVisible && <>
          <CanvasAppearance view={view} onChange={updateView} onArrange={direction => void autoLayout(true, direction)} disabled={layingOut || !editor.hydrated} />
          <button data-tour="add-node" className="v6-button" disabled={!editor.hydrated} aria-haspopup="dialog" aria-expanded={!!picker} onClick={openPalette}><Plus size={14} />{t('Add node', 'Tambah node')}</button>
          <div className="workflow-run-control"><button className="v6-button" disabled={busy || !graph.nodes.length || !canPrepareRun} onClick={reviewRun}>{selectedModules.length?t(`Run ${selectedModules.length} selected`,`Jalankan ${selectedModules.length} pilihan`):t('Run','Jalankan')}</button><details onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.removeAttribute('open');}} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.currentTarget.removeAttribute('open');event.currentTarget.querySelector('summary')?.focus();}}}><summary aria-label={t('Run options','Pilihan eksekusi')}><ChevronDown size={16}/></summary><div><button disabled={busy||!selectedModules.length||!canPrepareRun} onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');void prepareRun(selectedModules);}}>{t('Run selected','Jalankan pilihan')}</button><button disabled={busy||!selectedModules.length||!canPrepareRun} onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');void prepareRun(selectedModules, selectedModules);}}>{t('Rerun selected (fresh)','Jalankan ulang pilihan (baru)')}</button><button disabled={busy||!graph.nodes.length||!canPrepareRun} onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');void prepareRun(graph.nodes.map(node=>node.id));}}>{t('Run all','Jalankan semua')}</button></div></details></div>
        </>}
      </CanvasTabBar>
    </ResearchWorkspaceHeaderSlot>
    {tour.index !== null && <GuidedTour tour={tour} localize={t} steps={[
      { target: '[data-tour="add-node"], [data-tour="canvas"]', title: t('Build a workflow', 'Susun alur kerja'),
        copy: t('On Canvas, choose Add node or press N. Connect an output to a compatible input. Double-click a node to configure it.',
          'Di Kanvas, pilih Tambah node atau tekan N. Tarik dari output ke input yang cocok. Klik dua kali untuk mengatur node.') },
      canvasVisible ? { target: '.workflow-run-control > button', title: t('Review before running', 'Periksa sebelum menjalankan'),
        copy: t('Select nodes or review the whole workflow. Check dependencies, compute target and cost before choosing Start run.',
          'Pilih node atau tinjau seluruh alur kerja. Periksa dependensi, tujuan komputasi, dan biaya sebelum mulai.') }
        : { target: '.canvas-header .canvas-icon', title: t('Return to an editor', 'Kembali ke editor'),
          copy: t('Find open node editors and the latest save status here. Choose Canvas to see the full workflow.',
            'Cari editor yang terbuka dan status penyimpanan di sini. Pilih Kanvas untuk melihat seluruh alur kerja.') },
      canStudy || activeTab === workflowStudyTab
        ? { target: '[data-tour="' + workflowStudyTab + '"]', title: t('Compare one variable', 'Bandingkan satu variabel'),
          copy: t('Start from SCF or MD, choose one parameter and create cases. After execution, compare them to a baseline with a tolerance in the same units.',
            'Mulai dari SCF atau MD, pilih satu parameter dan buat beberapa kasus. Sesudah dijalankan, bandingkan dengan acuan dan toleransi dalam satuan yang sama.') }
        : { target: '[data-tour="' + workflowFilesTab + '"]', title: t('Check project files', 'Periksa berkas proyek'),
          copy: t('Review the project’s local files. Install a compatible solver in Tools to create parameter studies.',
            'Periksa berkas lokal proyek. Pasang solver yang sesuai di Alat untuk membuat studi parameter.') },
      { target: '[data-tour="context"]', title: t('Trace a run', 'Telusuri simulasi'),
        copy: t('Find a run by ID, inspect a failure or record a decision in the timeline. The ledger export keeps inputs and logs out.',
          'Cari simulasi berdasarkan ID, periksa kegagalan atau catat keputusan di linimasa. Ekspor riwayat tidak menyertakan input dan log.') },
      { target: '[data-tour="' + workflowNotesTab + '"]', title: t('Keep the reasoning', 'Catat pertimbangan'),
        copy: t('Record your research question and which evidence would change your conclusion. Keep references with the project in Labbook.',
          'Catat pertanyaan riset dan bukti yang dapat mengubah kesimpulan. Simpan referensi bersama proyek di Labbook.') },
    ]} />}
    {resourcePanel}
    {message && <div className="workflow-notice" role="status"><span>{message}</span><button onClick={() => setMessage('')} aria-label={t('Dismiss', 'Tutup')}><X size={16} /></button></div>}
    {state.status === 'conflict' && <div className="workflow-conflict" role="alert"><p>{t('Another device saved changes. Your local draft is safe. Compare both versions before choosing which to keep.', 'Perangkat lain menyimpan perubahan. Draft lokal Anda aman. Bandingkan kedua versi sebelum memilih.')}</p><button onClick={() => { const blob = new Blob([JSON.stringify(graph, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'workflow-local-draft.json'; a.click(); URL.revokeObjectURL(url); }}>{t('Download local draft', 'Unduh draft lokal')}</button><details><summary>{t('Compare versions', 'Bandingkan versi')}</summary><div className="workflow-version-comparison"><pre aria-label="Local draft">{JSON.stringify(graph, null, 2)}</pre><pre aria-label="Server version">{JSON.stringify(state.remote?.workflow, null, 2)}</pre></div></details><button onClick={() => void client.resolve('remote')}>{t('Use remote version', 'Gunakan versi server')}</button><button onClick={() => void client.resolve('local')}>{t('Replace with my draft', 'Ganti dengan draft saya')}</button></div>}
    {state.status === 'unavailable' && <div className="workflow-notice workflow-service-notice" role="status"><span>{state.localSaved ? unavailableMessage : state.error}</span><button onClick={() => void client.refresh()}>{t('Check availability', 'Periksa ketersediaan')}</button></div>}
    {state.status === 'offline' && <div className="workflow-notice" role="alert">{state.error}<button onClick={() => void client.refresh()}>{t('Retry sync', 'Coba sinkronkan')}</button></div>}
    <div className="workflow-panes">
    <div ref={canvasRoot} className="workflow-canvas-area" data-pane-tab="canvas" data-ready={cameraReady} aria-busy={!cameraReady} tabIndex={0} aria-label={t('Canvas tools','Tool kanvas')} data-tool={hand ? 'hand' : tool} onPointerDownCapture={event => { if (event.button === 0 && (event.target as Element).closest('.react-flow__node,.react-flow__nodesselection-rect')) dragPointer.current = flow.screenToFlowPosition({ x:event.clientX, y:event.clientY }); }} onCopy={event => nativeCopy(event)} onCut={event => nativeCopy(event, true)} onPaste={event => { if (!editableTarget(event.target)) { event.preventDefault(); void paste(event.clipboardData.getData('text/plain')); } }} onPointerMove={event => { bypassSnap.current = event.altKey; if (!(event.target as Element).closest('.canvas-dock,.workflow-selection-actions')) pointer.current = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }); }} onPointerLeave={() => { pointer.current = null; }} onPointerDown={event=>{if(!(event.target as Element).closest('button,input,textarea,[role=combobox]')) event.currentTarget.focus({preventScroll:true});}} hidden={!canvasVisible} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSpaceHand(false); }} onKeyDown={event => {
      if ((event.target as Element).closest('button,summary,a,[popover]') || editableTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.code === 'Space') { event.preventDefault(); setSpaceHand(true); }
      if (event.key.toLowerCase() === 'v') { event.preventDefault(); setSpaceHand(false); }
      if (event.key === 'Enter' && selectedModules.length === 1) { event.preventDefault(); if (tool === 'connect') connectNode(selectedModules[0]); else openEditor(selectedModules[0]); }
    }}>
      {cameraReady && project && state.status !== 'loading' && state.status !== 'conflict' && <LiveCanvas area={canvasRoot}
        source={{ name: project.name, graph, latest: latestGraph, change, transient: transientPositions }} />}
      {!cameraReady && <WorkspaceLoading className="workflow-canvas-loading" label={t('Loading canvas…', 'Memuat kanvas…')} />}

      {canvasMounted && state.status !== 'loading' && editor.hydrated && <ReactFlow<FlowNode> inert={!cameraReady} nodes={[...groupNodes, ...flowNodes]} edges={flowEdges} nodeTypes={nodeTypes} colorMode={theme} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} isValidConnection={connection => workflowCanvasConnection(latestGraph.current, connection) !== null} onConnect={connect} onEdgeMouseEnter={(_, edge) => setHoveredEdge(edge.id)} onEdgeMouseLeave={() => setHoveredEdge(null)} onNodeMouseEnter={(_, node) => { setHoveredEdge(null); setHoveredNode(node.id); }} onNodeMouseLeave={() => setHoveredNode(null)} onNodeClick={(_, node) => { if (!hand && tool === 'connect' && node.type === 'module') { connectNode(node.id); return; } if (!hand && node.type === 'group' && !_.shiftKey) setSelected(graph.groups.find(group => group.id === node.id)?.nodeIds ?? []); }} onNodeDoubleClick={(event, node) => { if (!hand && tool === 'select' && node.type === 'module' && !(event.target as Element).closest('button,.react-flow__handle') && Date.now() - lastDrag.current > 200) openEditor(node.id); }} onNodeDrag={dragNodes} onNodeDragStart={(event, node, nodes) => beginNodeDrag(event, nodes.length ? nodes : [node])} onSelectionDragStart={(event, nodes) => beginNodeDrag(event, nodes)} onSelectionDrag={dragNodes} onSelectionDragStop={finishNodeDrag} onNodeDragStop={finishNodeDrag} onNodeContextMenu={(event, node) => contextMenu(event, node.id)} onPaneContextMenu={event => contextMenu(event)} onDoubleClick={event => { if ((event.target as Element).classList.contains('react-flow__pane')) { const point = { x: event.clientX, y: event.clientY }; openPicker(flow.screenToFlowPosition(point), { ...point, above: point.y }, canvasRoot.current); } }} onConnectEnd={(event, connection) => {
        lastDrag.current = Date.now();
        const point = 'changedTouches' in event ? event.changedTouches[0] : event;
        if (!connection.isValid && connection.fromNode && connection.fromHandle && !connection.toNode && document.elementFromPoint(point.clientX, point.clientY)?.closest('.react-flow__pane')) {
          const anchor: WorkflowConnectionAnchor = { nodeId: connection.fromNode.id, type: connection.fromHandle.type, side: connection.fromHandle.position };
          setMessage('');
          const screen = { x: point.clientX, y: point.clientY };
          openPicker(flow.screenToFlowPosition(screen), { ...screen, above: screen.y }, canvasRoot.current, anchor);
        }
      }} onMoveStart={() => setPicker(null)} onMoveEnd={(_, viewport) => { if (restoredCamera.current) editor.dispatch({type:'viewport',viewport}); }} multiSelectionKeyCode={['Meta', 'Control', 'Shift']} selectionKeyCode={null} selectionOnDrag={!hand} selectionMode={SelectionMode.Partial} panActivationKeyCode={null} panOnDrag={hand ? [0,1,2] : [1,2]} panOnScroll zoomOnScroll={false} zoomActivationKeyCode={['Meta','Control']} zoomOnPinch zoomOnDoubleClick={false} minZoom={.1} maxZoom={2.5} deleteKeyCode={null} proOptions={{hideAttribution:true}} nodesDraggable={!hand && tool !== 'connect'} nodesConnectable={!hand} elementsSelectable={!hand} defaultViewport={workflowEditorCamera(editor.state)} onlyRenderVisibleElements={cameraReady && !studyReveal.length} aria-label={t('Project workflow canvas', 'Kanvas workflow project')}>

      </ReactFlow>}
      <div className="workflow-snap-guides" aria-hidden="true">{guides.map(guide => { const viewport = flow.getViewport(); return <i key={guide.axis} data-axis={guide.axis} style={guide.axis === 'x' ? { left: guide.position * viewport.zoom + viewport.x } : { top: guide.position * viewport.zoom + viewport.y }} />; })}</div>
      <CanvasTools tool={hand ? 'pan' : tool} choose={selectTool} selected={!!selectedModules.length} fit={fit}
        shortcuts={() => setShortcutHelp(true)} runs={() => { setShowResearchContext(false); setShowRuns(true); }}
        undo={past.length ? undo : undefined} redo={future.length ? redo : undefined}
        arrange={!layingOut && selectedModules.length ? () => void autoLayout(false) : undefined}
        transfer={<WorkflowDraftTransfer graph={graph} owner={owner} name={project?.name ?? 'Project'} onError={setMessage} />} />
      {tool === 'connect' && <div role="status" className="canvas-connect-tip">{connectSource ? t('Select the target or press N to add a node', 'Pilih tujuan atau tekan N untuk menambah node') : t('Select an output node', 'Pilih node keluaran')}</div>}
      {(selectedModules.length>0 || selectedEdges.length>0)&&<div className="workflow-selection-actions" role="toolbar" aria-label={t('Selection actions','Aksi pilihan')}><span>{t(`${selectedModules.length} ${selectedModules.length === 1 ? 'node' : 'nodes'} selected`,`${selectedModules.length} node dipilih`)}{selectedEdges.length>0&&` · ${selectedEdges.length} ${t('connections','koneksi')}`}</span>{selectedCalculationNodes.length > 0 && <button type="button" aria-label={t(`Set compute destination for ${selectedCalculationNodes.length} nodes`, `Atur tujuan compute untuk ${selectedCalculationNodes.length} node`)} title={t('Compute destination', 'Tujuan compute')} onClick={() => { setResourceMode('compute'); setResourcesOpen(true); }}><Gauge size={16} /><span>{t('Compute', 'Compute')}</span></button>}<button aria-label={t('Copy selected','Salin pilihan')} disabled={!selectedModules.length} onClick={()=>void copy(selectedModules)}><Copy size={18}/></button><button aria-label={t('Delete selected','Hapus pilihan')} title="Delete" onClick={deleteSelection}><Trash2 size={18}/></button></div>}
      {!graph.nodes.length && state.status !== 'loading' && <div className="workflow-empty"><Box size={26} /><h1>{project?.name}</h1><p>{t('Start with a structure. Connect the steps of your study.', 'Mulai dari struktur. Hubungkan langkah-langkah riset Anda.')}</p><button className="v6-button" onClick={openPalette}><Plus size={18} />{t('Add node', 'Tambah node')}</button></div>}
    </div>
    <section className="workflow-editor workflow-files-editor" role="tabpanel" aria-label={t('Files', 'Berkas')} data-pane-tab={workflowFilesTab} hidden={activeTab !== workflowFilesTab}>
      <ConnectedFilesWorkspace projectId={projectId} visible={activeTab === workflowFilesTab} />
    </section>
    <section className="workflow-editor workflow-notes-editor" role="tabpanel" aria-label="Labbook" data-pane-tab={workflowNotesTab} hidden={activeTab !== workflowNotesTab}>
      <ProjectNotesWorkspace owner={owner} projectId={projectId} visible={activeTab === workflowNotesTab} />
    </section>
    {editor.state.tabs.includes(workflowStudyTab) && <section className="workflow-editor workflow-study-editor" data-workflow-editor role="tabpanel" aria-label={t('Parameter study','Studi parameter')} data-pane-tab={workflowStudyTab} hidden={!visibleTabs.includes(workflowStudyTab)}><WorkflowPanelBoundary label={t('Parameter study', 'Studi parameter')} onCanvas={() => dispatchWorkspace({ type: 'open', id: 'canvas' })}><ParameterStudyWorkspace key={projectId} visible={visibleTabs.includes(workflowStudyTab)} onPrepare={targets => prepareRun(targets, targets, true)} historyState={canLoadRuns ? historyState : 'unavailable'} comparison={comparison} setComparison={setComparison} availableKinds={availableKinds} onShowCases={ids => { setSelected(ids); setSelectedEdges([]); setStudyReveal(ids); dispatchWorkspace({type:'open',id:'canvas'}); }} graph={graph} attempts={runs.flatMap(run => run.attempts)} disabled={busy || !canPrepareRun} onCanvas={() => dispatchWorkspace({type:'open',id:'canvas'})} onOpen={openEditor} onRun={targets => void prepareRun(targets)} onApply={result => { if (busy || !canPrepareRun || stableWorkflowJson(latestGraph.current) !== result.baseSignature) return false; if (!change(result.workflow)) return false; setSelected(result.nodeIds); setSelectedEdges([]); return true; }} /></WorkflowPanelBoundary></section>}

    {editorNodes.map(editorNode => <section key={editorNode.id} className="workflow-editor workflow-editor--tab" role="tabpanel" aria-label={editorNode.name} data-workflow-editor data-pane-tab={editorNode.id}><WorkflowPanelBoundary label={editorNode.name} onCanvas={() => dispatchWorkspace({ type: 'open', id: 'canvas' })}>{Array.isArray(editorNode.configuration.missingInputs) && editorNode.configuration.missingInputs.length > 0 && <div className="workflow-notice" role="alert"><span>{t('Repair imported inputs before running:','Perbaiki input impor sebelum menjalankan:')} {editorNode.configuration.missingInputs.map((item:unknown)=>typeof item==='object'&&item&&'id' in item?String(item.id):'Input').join(', ')}</span></div>}<WorkflowNodeEditor onCanvas={()=>dispatchWorkspace({type:'open',id:'canvas'})} attempts={runs.flatMap(run => run.attempts)} onOpenSource={openEditor} key={editorNode.id} node={editorNode} attempt={runs.flatMap(run => run.attempts).find(attempt => attempt.nodeId === editorNode.id)} graph={graph} projectName={project?.name ?? ''} owner={owner} onInputChange={sourceId => changeInput(editorNode, sourceId)} onChange={updateNode} onSaveStructure={async node => { await saveStructure(node); await client.flush(); if(client.getSnapshot().status !== 'synced') throw new Error(client.getSnapshot().error || 'Input is saved on this device only.'); }} onSave={async () => { await client.flush(); if (client.getSnapshot().status !== 'synced') throw new Error(client.getSnapshot().error || t('Draft is saved on this device only.','Draft hanya tersimpan di perangkat ini.')); }} saveStatus={state.status} runDisabled={busy || !canPrepareRun} onRun={() => void prepareRun([editorNode.id])} onClose={() => dispatchWorkspace({type:'close',id:editorNode.id})} onError={setMessage} /></WorkflowPanelBoundary></section>)}
    </div>
    {menu && <div className="workflow-context-menu" role="menu" onKeyDown={event => { if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')); const index = items.indexOf(document.activeElement as HTMLButtonElement); items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); } }} style={{ left: menu.x, top: menu.y, maxHeight: Math.max(120, window.innerHeight - menu.y - 8) } as CSSProperties}>{contextGroup && <><button role="menuitem" onClick={() => { const name = window.prompt(t('Group name', 'Nama grup'), contextGroup.name); if (name?.trim()) change({ ...graph, groups: graph.groups.map(group => group.id === contextGroup.id ? { ...group, name: name.trim().slice(0, 200) } : group) }); setMenu(null); }}>{t('Rename group', 'Ubah nama grup')}</button><button role="menuitem" onClick={() => { change({ ...graph, groups: graph.groups.filter(group => group.id !== contextGroup.id), nodes: graph.nodes.map(node => node.groupId === contextGroup.id ? { ...node, groupId: undefined } : node) }); setMenu(null); }}>{t('Ungroup', 'Lepas grup')}</button></>}{contextNode && <><button role="menuitem" onClick={() => openEditor(contextNode.id)}>{t('Open editor', 'Buka editor')}</button>
        {contextNode.kind !== 'figure' && <details><summary>{t('Arrow color', 'Warna panah')}</summary>
          <ArrowPalette value={view.arrows[contextNode.id]} onChange={color => {
            const arrows = { ...view.arrows };
            if (color) arrows[contextNode.id] = color; else delete arrows[contextNode.id];
            updateView({ arrows, color: 'output' }); setMenu(null);
          }} />
        </details>}
        <button role="menuitem" onClick={() => { const name = window.prompt(t('Node name', 'Nama node'), contextNode.name); if (name?.trim()) updateNode({ ...contextNode, name: name.trim().slice(0, 200) }); setMenu(null); }}>{t('Rename', 'Ubah nama')}</button></>}{contextCalculationNodes.length > 0 && <button role="menuitem" onClick={() => { setResourceMode('compute'); setResourcesOpen(true); setMenu(null); }}><Gauge size={16} />{t(contextCalculationNodes.length > 1 ? `Compute destination (${contextCalculationNodes.length})` : 'Compute destination', contextCalculationNodes.length > 1 ? `Tujuan compute (${contextCalculationNodes.length})` : 'Tujuan compute')}</button>}{contextNode?.kind === 'scf' && <button role="menuitem" disabled={!canPrepareRun || busy} onClick={() => freshScf(contextNode.id)}>{t('Run fresh SCF', 'Jalankan SCF baru')}</button>}<button role="menuitem" disabled={!contextIds.length} onClick={() => void copy(contextIds, true)}>{t('Cut', 'Potong')}</button><button role="menuitem" disabled={!contextIds.length} onClick={() => void copy(contextIds)}><Copy size={16} />{t('Copy', 'Salin')}</button><button role="menuitem" onClick={() => void paste()}>{t('Paste', 'Tempel')}</button><button role="menuitem" disabled={!contextIds.length} onClick={() => duplicate(contextIds)}>{t('Duplicate', 'Duplikasi')}</button><button role="menuitem" disabled={!contextIds.length} onClick={() => { change(removeWorkflowNodes(graph, contextIds)); setMenu(null); }}>{t('Delete', 'Hapus')}</button><button role="menuitem" disabled={!contextIds.length || !canPrepareRun} onClick={() => { setMenu(null); void prepareRun(contextIds); }}>{t('Run', 'Jalankan')}</button><button role="menuitem" disabled={!contextIds.length || !canPrepareRun} onClick={() => { setMenu(null); void prepareRun(contextIds, contextIds); }}>{t('Rerun', 'Jalankan ulang')}</button><button role="menuitem" disabled={contextIds.length < 2} onClick={() => { group(contextIds); setMenu(null); }}>{t('Group selected', 'Grupkan pilihan')}</button>{!contextGroup && <button role="menuitem" disabled={!graph.groups.some(group => selected.includes(group.id) || group.nodeIds.some(id => contextIds.includes(id)))} onClick={() => { ungroup(contextIds); setMenu(null); }}>{t('Ungroup selected', 'Lepas grup pilihan')}</button>}
      <details><summary>{t('Align / Distribute', 'Sejajarkan / Ratakan')}</summary>{([['left','Align left','Rata kiri'],['center','Align center','Rata tengah horizontal'],['right','Align right','Rata kanan'],['top','Align top','Rata atas'],['middle','Align middle','Rata tengah vertikal'],['bottom','Align bottom','Rata bawah'],['horizontal','Distribute horizontally','Ratakan horizontal'],['vertical','Distribute vertically','Ratakan vertikal']] as const).map(([value,en,ind]) => <button role="menuitem" key={value} disabled={contextIds.length < (['horizontal','vertical'].includes(value) ? 3 : 2)} onClick={() => align(value, contextGroup ? [contextGroup.id, ...selected.filter(id => !contextGroup.nodeIds.includes(id))] : contextIds)}>{t(en,ind)}</button>)}</details>
      <button role="menuitemcheckbox" aria-checked={editor.state.snapToGrid !== false} onClick={() => editor.dispatch({ type:'snapping', grid:editor.state.snapToGrid === false, guides:editor.state.showGuides !== false })}>{t('Snap to grid', 'Snap ke grid')} · {editor.state.snapToGrid !== false ? t('On','Aktif') : t('Off','Nonaktif')}</button>
      <button role="menuitemcheckbox" aria-checked={editor.state.showGuides !== false} onClick={() => editor.dispatch({ type:'snapping', grid:editor.state.snapToGrid !== false, guides:editor.state.showGuides === false })}>{t('Alignment guides', 'Garis pandu')} · {editor.state.showGuides !== false ? t('On','Aktif') : t('Off','Nonaktif')}</button>
      <button role="menuitem" onClick={() => { fit(); setMenu(null); }}>{t('Fit all', 'Tampilkan semua')}</button><button role="menuitem" onClick={() => { setShortcutHelp(true); setMenu(null); }}>{t('Keyboard shortcuts', 'Pintasan keyboard')}</button></div>}
    {picker && <WorkflowModulePicker placement={picker.screen} container={picker.container} kinds={choices} tools={importedChoices}
      fallback={needsTool ? <ConnectionTools kinds={compatible} modules={modules}
        onManage={id => { closePicker(); shell?.navigate('projects', '/workspace?view=modules&module=' + id); }}
        onSeparate={() => openPicker(picker.position, picker.screen, picker.trigger)} /> : undefined}
      error={pickerError || (runtimeError ? t('Could not check installed tools. Only built-in nodes are shown.', 'Alat terpasang belum dapat diperiksa. Hanya node bawaan yang ditampilkan.') : '')} onAdd={addNode} onStudy={picker.anchor || !canStudy ? undefined : () => { setPicker(null); openEditor(workflowStudyTab); }} onClose={closePicker}>{remoteQe && <span>QE · HPC · {remoteQe.clusterId}</span>}<button onClick={() => { closePicker(); shell?.navigate('projects', '/workspace?view=modules'); }}>{t('Manage tools', 'Kelola alat')}</button></WorkflowModulePicker>}
    <dialog ref={shortcutDialog} className="workflow-shortcut-help" aria-labelledby="workflow-shortcuts-title" onClose={() => { setShortcutHelp(false); canvasRoot.current?.focus(); }}><header><h2 id="workflow-shortcuts-title">{t('Canvas shortcuts','Pintasan kanvas')}</h2><button onClick={() => shortcutDialog.current?.close()} aria-label={t('Close','Tutup')}><X size={18}/></button></header><dl>{[['N or /','Add node · Type its two-letter code, then Enter'],['V / P / C','Select / Pan / Connect'],['J / H / T', 'Arrange vertically / horizontally / timeline'],['L B / R C / M O', t('Labbook / Research context / Tools', 'Labbook / Konteks riset / Alat')],['Shift R', 'Review run'],['Ctrl/Cmd Z / Shift Z · Ctrl Y','Undo / Redo'],['Ctrl/Cmd X / C / V','Cut / Copy / Paste'],['Ctrl/Cmd D / A','Duplicate / Select all'],['Ctrl/Cmd G / Shift G','Group / Ungroup'],['Delete / Backspace','Delete selection'],['Arrow / Shift Arrow','Move 1 / 24 units'],['0 / Shift 0','Fit all / selection'],['Space + drag · Right/middle drag','Pan'],['Alt + drag','Temporarily disable snapping'],['?','Keyboard shortcuts']].map(([keys,action]) => <div key={keys}><dt>{keys}</dt><dd>{action}</dd></div>)}</dl><p>{t('Shortcuts apply to the focused canvas. Text and scientific editors keep their own controls.','Pintasan berlaku pada kanvas yang difokuskan. Teks dan editor ilmiah tetap memakai kontrolnya sendiri.')}</p></dialog>
    <dialog ref={runDialog} className="workflow-run-plan" aria-labelledby="workflow-run-title" onClose={() => { setPlan(null); setComputePlan(null); setReviewResourceId(''); }}><header><h2 id="workflow-run-title">{t('Review run', 'Tinjau eksekusi')}</h2><button onClick={() => runDialog.current?.close()} aria-label={t('Close', 'Tutup')}><X size={18} /></button></header>{plan && <>{reviewResourceNode && <>{reviewResourceNodes.length > 1 && <UiSelect label={t('Resources for node', 'Resource untuk node')} value={isAllReviewSelected ? 'all' : reviewResourceNode.id} options={[{ value: 'all', label: t(`All ${reviewResourceNodes.length} calculation nodes in this run`, `Semua ${reviewResourceNodes.length} node kalkulasi dalam run ini`) }, ...reviewResourceNodes.map(node => ({ value: node.id, label: node.name }))]} onChange={setReviewResourceId} />}{isAllReviewSelected && !commonReviewCompute && <p role="status">{t('Nodes have different allocations. Changes below replace the allocation of every node in this run.', 'Alokasi node berbeda. Perubahan di bawah mengganti alokasi semua node dalam run ini.')}</p>}<LabComputeDestination key={isAllReviewSelected ? 'all' : reviewResourceNode.id} scope="run" selection={activeReviewSelection} onChange={selection => { if (isAllReviewSelected) { changeRunCompute(selection, 'all'); } else { changeRunCompute(selection, reviewResourceNode); } }} disabled={busy} requiredCapability={reviewWorkload} sharedAvailable={reviewWorkload === 'qe'} fixedTarget={reviewWorkload === 'md-analysis' ? 'personal' : undefined} atomCount={reviewMaterial?.atomCount} kPoints={reviewKPoints} calculationType={workflowCalculationTypes[reviewResourceNode.kind]} defaultClusterId={activeClusterId} /></>}<p>{t('Prerequisites are included once. Valid retained results are reused.', 'Prasyarat disertakan sekali. Hasil tersimpan yang valid digunakan ulang.')}</p>{computePlan && <section className="workflow-compute-plan" aria-label={t('Compute plan checklist', 'Checklist rencana compute')}><header><strong>{t('Compute plan', 'Rencana compute')}</strong><span data-status={computePlan.ready ? 'ready' : 'review'}>{computePlan.ready ? t('Ready', 'Siap') : t('Review required', 'Perlu ditinjau')}</span></header><ul>{computePlan.checks.map(item => <li key={item.id} data-status={item.status}><span aria-hidden="true" /> <div><strong>{item.label}</strong><small>{item.detail}</small></div></li>)}</ul>{computePlan.estimate && <p>{t(`Estimated artifact space ${(computePlan.estimate.bytes / 1024 ** 2).toFixed(1)} MiB · ${computePlan.estimate.fits ? 'fits reported disk' : 'exceeds reported disk'}`, `Perkiraan artefak ${(computePlan.estimate.bytes / 1024 ** 2).toFixed(1)} MiB · ${computePlan.estimate.fits ? 'cukup pada disk' : 'melebihi disk'}`)}</p>}</section>}<ol>{plan.nodes.map(item => { const node = graph.nodes.find(n => n.id === item.nodeId); return <li key={item.nodeId}><span>{node?.name}</span><small>{item.sourceScfNodeId && <span>{t('SCF source','Sumber SCF')}: {graph.nodes.find(n => n.id === item.sourceScfNodeId)?.name} · </span>}{item.error || (item.validationDeferred ? t('Validate geometry after prerequisite', 'Validasi geometri setelah prasyarat') : item.action)}</small><div className="workflow-plan-item-actions">{item.error && <button type="button" disabled={busy} onClick={() => { runDialog.current?.close(); openEditor(item.nodeId); }}>{t('Open node', 'Buka node')}</button>}{!['structure', 'trajectory', 'figure', 'legacy', 'tool'].includes(node?.kind ?? '') && !item.error && <button type="button" disabled={busy} aria-pressed={rerun.includes(item.nodeId)} onClick={() => { const targets = plan.targets, next = rerun.includes(item.nodeId) ? rerun.filter(id => id !== item.nodeId) : [...rerun, item.nodeId]; void prepareRun(targets, next); }}>{rerun.includes(item.nodeId) ? t('Automatic reuse', 'Gunakan ulang otomatis') : t('Run fresh', 'Jalankan baru')}</button>}</div></li>; })}</ol><p>{runComputeSummary}</p><footer>{(plan.errors.length > 0 || !computePlan?.ready) && <button disabled={busy} onClick={() => { const targets = plan.targets; void prepareRun(targets, rerun); }}>{t('Refresh checks', 'Periksa ulang')}</button>}<button onClick={() => runDialog.current?.close()}>{t('Cancel', 'Batal')}</button><button className="workflow-primary" disabled={busy || !!plan.errors.length || !computePlan?.ready || client.getSnapshot().revision !== plan.revision} onClick={() => void submitRun()}><Play size={16} />{t('Start run', 'Mulai eksekusi')}</button></footer></>}</dialog>
    {showResearchContext && <ResearchContextPanel key={projectId} projectId={projectId} nodes={graph.nodes} onCompare={editor.hydrated ? md => {
      setComparison({md}); openEditor(workflowStudyTab);
    } : undefined} onStudies={editor.hydrated ? target => {
      setComparison(target); openEditor(workflowStudyTab);
    } : undefined} onClose={() => setShowResearchContext(false)} />}
    {showRuns && <aside className="workflow-run-history" aria-label={t('Run history', 'Histori eksekusi')}><header><strong>{t('Runs', 'Riwayat')}</strong><button onClick={() => setShowRuns(false)} aria-label={t('Close history', 'Tutup histori')}><X size={18} /></button></header>{historyState !== 'loaded' || !runs.length ? <p role="status">{historyState === 'loading' ? t('Loading runs…','Memuat run…') : historyState === 'unavailable' ? t('Run history unavailable.','Riwayat run tidak tersedia.') : t('No runs yet.', 'Belum ada eksekusi.')}</p> : null}{runs.map(run => <article key={run.id}><strong>{new Date(run.createdAt).toLocaleString()}</strong><small>{run.status}</small>{run.attempts.map(attempt => <div key={attempt.nodeId}><span>{graph.nodes.find(node => node.id === attempt.nodeId)?.name ?? attempt.nodeId}</span><small>{attempt.status}</small>{attempt.error && <p role="status">{attempt.error}</p>}{['running', 'queued', 'pending'].includes(attempt.status) && <button onClick={() => void projectWorkflowApi.cancel(projectId, run.id, [attempt.nodeId]).then(() => refreshRuns()).catch(failure => setMessage(failure.message))}>{t('Cancel branch', 'Batalkan cabang')}</button>}</div>)}{['running', 'pending'].includes(run.status) && <button onClick={() => void projectWorkflowApi.cancel(projectId, run.id).then(() => refreshRuns()).catch(failure => setMessage(failure.message))}>{t('Cancel run', 'Batalkan eksekusi')}</button>}</article>)}</aside>}
  </main>;
}
