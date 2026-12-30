import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultCanvasView, parseCanvasView, singlePaneEditor, timelineLayout } from '../lib/workflow-canvas-view.ts';
import { restoreWorkflowEditor, workflowEditorSearch, workflowNotesTab } from '../lib/workflow-editor-state.ts';
import { emptyProjectWorkflow, type ProjectWorkflow } from '../lib/project-workflow.ts';
import { layoutWorkflow } from '../lib/workflow-auto-layout.ts';

test('legacy chat and split links restore the scientific view and camera only', () => {
  const saved = { tabs: ['a','tool:ai'], viewport: { x: 32, y: 120, zoom: 0.8 }, snapToGrid: false };
  const old = restoreWorkflowEditor(saved, ['a'], 'tab=tool:ai&beside=a&layout=split');
  const fresh = singlePaneEditor(old);
  assert.equal(fresh.activeTab, 'a');
  assert.equal(fresh.layout, 'full');
  assert.deepEqual(fresh.tabs, ['a']);
  assert.deepEqual(fresh.viewport, saved.viewport);
  assert.equal(fresh.snapToGrid, false);
  assert.equal(old.layout, 'split');
  assert.equal(workflowEditorSearch('?chat=aic_123&beside=a&layout=split', fresh), '?layout=full&tab=a');
  assert.equal(singlePaneEditor(restoreWorkflowEditor(null, [], 'tab=tool:notes')).activeTab, workflowNotesTab);
});

test('canvas preferences only accept supported presentation values', () => {
  assert.deepEqual(parseCanvasView(null), defaultCanvasView);
  assert.deepEqual(parseCanvasView({ corners:'soft', direction:'vertical', stroke:'bold', surface:'bad', arrows:{ foo:'purple', bar:'url(external)' } }),
    { ...defaultCanvasView, corners:'soft', direction:'vertical', stroke:'bold', arrows:{ foo:'purple' } });
});

test('direction controls arrange prerequisites without touching inputs or provenance', async () => {
  const graph: ProjectWorkflow = {
    ...emptyProjectWorkflow('prj_canvas'),
    nodes: [
      { id:'a', name:'SCF', kind:'scf', position:{ x:10, y:20 }, configuration:{ cutoff:64 }, resources:[] },
      { id:'b', name:'Cell', kind:'structure', position:{ x:10, y:25 }, configuration:{}, resources:[] },
    ], edges:[{ id:'e', source:'b', target:'a', port:'structure' }],
  };
  const old = structuredClone(graph);
  const vertical = await layoutWorkflow(graph, [], 'all', {}, 'vertical'), timeline = timelineLayout(graph);
  assert.ok(vertical.nodes[1].position.y < vertical.nodes[0].position.y);
  assert.ok(timeline.nodes[1].position.x < timeline.nodes[0].position.x);
  for (const next of [vertical, timeline]) {
    assert.deepEqual(next.edges, old.edges);
    assert.deepEqual(next.nodes.map(n => n.configuration), old.nodes.map(n => n.configuration));
  }
  assert.deepEqual(graph, old);
});
