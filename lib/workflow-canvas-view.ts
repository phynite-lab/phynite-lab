import { isWorkflowAiTab, isWorkflowLauncherTab, type WorkflowEditorState } from './workflow-editor-state.ts';
import { workflowOrder, type ProjectWorkflow, type WorkflowKind, type WorkflowPort } from './project-workflow.ts';

export const nodeCodes: Partial<Record<WorkflowKind, string>> = {
  structure: 'ST', trajectory: 'TR', figure: 'FG', relax: 'RX', scf: 'SC', bands: 'BS', dos: 'DS',
  tool: 'TL', phonon: 'PH', btp2: 'BT', md: 'MD', 'md-analysis': 'MA', 'extract-frame': 'EF',
};

export const canvasOptions = {
  direction: ['horizontal', 'vertical', 'timeline'], corners: ['square', 'soft', 'round'],
  surface: ['filled', 'outline', 'compact'], path: ['elbow', 'straight', 'curve'],
  stroke: ['fine', 'bold', 'dashed'], color: ['output', 'neutral'],
} as const;
export type CanvasDirection = typeof canvasOptions.direction[number];
export type CanvasView = { [K in keyof typeof canvasOptions]: typeof canvasOptions[K][number] } & { arrows: Record<string, string> };
export const defaultCanvasView: CanvasView = {
  direction: 'horizontal', corners: 'square', surface: 'filled', path: 'elbow', stroke: 'fine', color: 'output', arrows: {},
};
export const arrowColors = ['green', 'blue', 'orange', 'purple', 'red', 'neutral'];
export const portColors: Record<WorkflowPort, string> = { structure: 'green', electronic: 'blue', dataset: 'orange', trajectory: 'purple', scalar: 'blue' };

export function parseCanvasView(raw: unknown): CanvasView {
  if (!raw || typeof raw !== 'object') return defaultCanvasView;
  const input = raw as Record<string, unknown>, result = { ...defaultCanvasView };
  for (const [name, options] of Object.entries(canvasOptions)) {
    if ((options as readonly unknown[]).includes(input[name])) Object.assign(result, { [name]: input[name] });
  }
  if (input.arrows && typeof input.arrows === 'object' && !Array.isArray(input.arrows)) {
    result.arrows = Object.fromEntries(Object.entries(input.arrows)
      .filter(([key, value]) => key.length <= 200 && arrowColors.includes(value)).slice(0, 10000));
  }
  return result;
}

/** Restore old URLs without remounting an agent or a second pane. Data and chat records are untouched. */
export function singlePaneEditor(state: WorkflowEditorState): WorkflowEditorState {
  const keep = (id: string) => !isWorkflowAiTab(id) && !isWorkflowLauncherTab(id);
  const activeTab = keep(state.activeTab) ? state.activeTab : state.splitTabs?.find(keep) ?? 'canvas';
  return {
    ...state, tabs: state.tabs.filter(keep), pinnedTabs: state.pinnedTabs?.filter(keep), activeTab,
    layout: 'full', tabsHidden: false, aiPanel: undefined, splitTabs: undefined, lastChat: undefined,
    tabPanes: undefined, paneTabsHidden: undefined, autoSplit: undefined,
  };
}

/** Arrange in dependency order. Edges and scientific data are not cloned or rewritten. */
export function timelineLayout(graph: ProjectWorkflow): ProjectWorkflow {
  const order = new Map(workflowOrder(graph).map((id, i) => [id, i]));
  return { ...graph, nodes: graph.nodes.map(node => ({ ...node, position: { x: order.get(node.id)! * 290, y: 0 } })) };
}
