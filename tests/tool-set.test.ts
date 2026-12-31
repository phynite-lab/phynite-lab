import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { WorkflowNode } from '../lib/project-workflow.ts';
import { changeLocalTools, parseLocalTools } from '../lib/tools-sdk-registry.ts';
import { runLocalTools } from '../lib/tools-sdk-run.ts';
import { exportToolSet, projectToolSet, reviewToolSet, toolSetLimit } from '../lib/tool-set.ts';

const definition = (name:string) => readFileSync(new URL('../examples/tools/' + name + '.json', import.meta.url),'utf8');
const cell = '\uFEFF' + definition('cell-volume').replaceAll('\n','\r\n');
const scale = definition('volume-scale');
const convert = definition('energy');
const hash = (text:string) => createHash('sha256').update(text).digest('hex');
const node = (source:string): WorkflowNode => ({
  id:'private', kind:'tool', name:'Private name', position:{x:30,y:40}, resources:[],
  configuration:{source,sha256:hash(source),values:{},...(source === convert ? {scalar:'5.117240031'} : {})},
});

test('portable definitions pin exact bytes, omit project content and reproduce a scalar chain offline', async () => {
  const pack = projectToolSet([node(scale),node(cell),node(cell),node(convert)]);
  assert.equal(pack,exportToolSet([cell,convert,scale]));
  assert.ok(!/private|5\.117240031/i.test(pack));
  const review = reviewToolSet(pack,[]);
  assert.equal(review.missing.length,3);
  assert.equal(review.blocked,false);
  assert.equal(review.sha256, hash(JSON.stringify(review.entries.map(({manifest,source}) =>
    [manifest.id + '@' + manifest.version,hash(source)]))));
  const saved = changeLocalTools(null,{action:'install-set',source:pack});
  const installed = parseLocalTools(saved)!;
  assert.deepEqual(installed.map(item => item.enabled),[true,true,true]);
  assert.equal(reviewToolSet(pack,installed).missing.length,0);
  const sources = [cell,scale].map(s => installed.find(item => item.source === s)!.source);
  const input = {format:'POSCAR' as const, text:'Al\n1\n2 0 0\n0 3 0\n0 0 4\nAl\n1\nDirect\n0 0 0'};
  const result = await runLocalTools(sources,input);
  assert.deepEqual(result.steps.map(step=>[step.value,step.manifest.outputs[0].unit]),[['24','Å³'],['0.024','nm³']]);
  assert.equal(result.steps[0].sha256,hash(cell));
});

test('review and atomic install preserve disabled versions, reject conflicts and unsupported versions', () => {
  const enabled = changeLocalTools(null,{action:'install',source:scale});
  const previous = changeLocalTools(enabled,{action:'disable',source:scale});
  const installed = parseLocalTools(previous)!;
  const pack = exportToolSet([cell,scale]);
  assert.ok(reviewToolSet(pack,installed).entries.some(entry=>entry.state === 'disabled'));
  const next = changeLocalTools(previous,{action:'install-set',source:pack});
  assert.deepEqual(parseLocalTools(next)!.map(item=>item.enabled),[false,true]);
  for (const source of [scale + '\n', JSON.stringify({...JSON.parse(scale),minAppVersion:'999.0.1'})]) {
    const file = exportToolSet([cell, source]);
    assert.equal(reviewToolSet(file,installed).blocked,true);
    assert.throws(()=>changeLocalTools(previous,{action:'install-set',source:file}));
  }
  const full = parseLocalTools(JSON.stringify(Array.from({length:64},(_,i) => ({
    enabled:true,source:JSON.stringify({...JSON.parse(scale),version:'90.0.'+i}),
  }))))!;
  assert.ok(reviewToolSet(pack,full).full);
  assert.throws(()=>exportToolSet([scale,scale+' ']));
});

test('a changed checksum, ambiguous envelope or malformed node cannot be added to a set', () => {
  const pack = exportToolSet([cell,scale]);
  const data = JSON.parse(pack);
  const corrupt = node(scale);
  corrupt.configuration.sha256 = hash(scale+' ');
  assert.throws(()=>projectToolSet([corrupt]));
  for (const text of [pack.replace('Cell volume', 'Edited'),pack.replace('{','{"sour\\u0063es":[],'), ' '.repeat(toolSetLimit+1),
    ...[{uri:'file:///local'}, {sources:[null]}, {sources:[scale,scale]}, {sources:[scale+'{}']}, {sources:[]},
      {sources:[JSON.stringify({...JSON.parse(scale),command:'invalid'})]}, {sources:['\ud800']},
      {sources:Array(65).fill(scale)}, {sha256:'0'.repeat(64)}, {schema:'phynite-tool-set-v1'}]
      .map(change => JSON.stringify({...data,...change}))]) {
    assert.throws(()=>changeLocalTools(null,{action:'install-set',source:text}));
  }
});
