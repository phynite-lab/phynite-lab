'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Maximize2 } from 'lucide-react';
import { Background, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewport, type Node } from '@xyflow/react';
import { useLocale } from '@/app/locale-provider';
import { useSiteTheme } from '@/app/use-site-theme';
import { followCanvas, layoutRevision, moveNode, projectLayout, reconcilePositions, topology, validPoint, type Join, type Layout, type Peer, type Point, type TeamProject } from '@/lib/live-layout';
import type { ProjectWorkflow } from '@/lib/project-workflow';
import { directoryItems, watchDirectories, type Directory, type DirectoryItem } from '@/lib/workspace-directory';
import { ResearchMemory } from './ResearchMemory';
import { useCanvasWorkspace } from './CanvasWorkspace';
import '@xyflow/react/dist/style.css';
import './live-canvas.css';

type Source = {
  name: string;
  graph: ProjectWorkflow;
  latest: RefObject<ProjectWorkflow>;
  transient: Record<string, Point>;
  change: (graph: ProjectWorkflow, history: boolean) => boolean;
};
type Area = RefObject<HTMLDivElement | null>;
type Pointer = Point & { time: number };
const colors = ['#365dcc', '#b23f60', '#06755f', '#8741b3', '#a64d13', '#056895', '#9e326c', '#5955a8'];
function peerColors(peers: Peer[]) {
  const assigned = new Map<string, string>();
  for (const peer of peers) {
    let index = parseInt(peer.id.slice(0, 6), 16) % colors.length;
    while (assigned.size < colors.length && [...assigned.values()].includes(colors[index])) index = (index + 1) % colors.length;
    assigned.set(peer.id, colors[index]);
  }
  return assigned;
}

function Participants({ peers, tones }: { peers: Peer[]; tones: Map<string,string> }) {
  const { t } = useLocale();
  return <div className="live-people" aria-label={t('Participants', 'Peserta')} title={peers.map(p => p.name).join(', ')}>
    {peers.slice(0, 4).map(peer => <span key={peer.id} title={peer.name} style={{ background:tones.get(peer.id) }}>{peer.name[0]?.toUpperCase()}</span>)}
    {peers.length > 4 && <span>+{peers.length - 4}</span>}
  </div>;
}

const same = (a: Point | undefined, b: Point) => a?.x === b.x && a.y === b.y;

function useLiveBoard({ workspace, code, host }: Join, area: Area, source?: Source) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [layout, setLayout] = useState<Layout>();
  const [self, setSelf] = useState('');
  const [offline, setOffline] = useState(0);
  const others = useMemo(() => peers.filter(peer => peer.id !== self), [peers, self]);
  const { screenToFlowPosition } = useReactFlow();
  const { renewAccess } = useCanvasWorkspace();
  const socket = useRef<ReturnType<typeof followCanvas> | null>(null);
  const pointers = useRef(new Map<string, Pointer>());
  const pending = useRef(new Map<number, Point>());
  const lastPositions = useRef<Point[]>([]);
  const current = useRef(source);
  useLayoutEffect(() => { current.current = source; });
  useEffect(() => {
    const base = current.current && topology(current.current.graph);
    let id = '', visible = false, undoGroup = '', lastMove = 0;
    let initial: Layout | null = null, ready = false;
    const fail = () => {
      link.close();
      setLayout(undefined);
      pointers.current.clear();
      setOffline(1008);
    };
    const link = followCanvas({ workspace, code, host }, frame => {
      if (frame.type === 'ready') {
        id = frame.id;
        setSelf(id);
        window.dispatchEvent(new CustomEvent('phynite:memory-connected', { detail: { workspace, code } }));
        if (host && current.current && base) {
          const local = current.current;
          initial = projectLayout(local.latest.current);
          if (!initial || base !== topology(local.latest.current)) return fail();
          void layoutRevision(base).then(revision => {
            if (id === frame.id && initial && socket.current === link) {
              link.publish({ ...initial, revision, name:local.name });
            }
          }).catch(fail);
        }
      } else if (frame.type === 'memory') {
        window.dispatchEvent(new Event('phynite:team-memory'));
      } else if (frame.type === 'peers') {
        for (const key of pointers.current.keys()) if (!frame.peers.some(peer => peer.id === key)) pointers.current.delete(key);
        setPeers(frame.peers);
      } else if (frame.type === 'layout') {
        const local = current.current;
        if (host && base && local) {
          const graph = local.latest.current;
          const merged = initial && reconcilePositions(base, initial, frame, graph);
          if (!merged || (merged !== graph && !local.change(merged, false))) return fail();
        }
        ready = true;
        lastPositions.current = frame.nodes.slice();
        setLayout(frame);
        setOffline(0);
      } else if (frame.type === 'cursor' && frame.id !== id) {
        pointers.current.set(frame.id, { x: frame.x, y: frame.y, time: performance.now() });
      } else if (frame.type === 'hide') pointers.current.delete(frame.id);
      else if (frame.type === 'move') {
        const own = pending.current.get(frame.index);
        // A newer local movement is still in flight. The relay echoes in order.
        if (own) {
          if (frame.id === id && same(own, frame)) pending.current.delete(frame.index);
          return;
        }
        if (frame.id === id) return;
        const local = current.current;
        if (local && base) {
          const graph = local.latest.current, node = graph.nodes[frame.index];
          const next = moveNode(base, graph, frame.index, frame);
          if (!next || !node) return;
          lastPositions.current[frame.index] = next.nodes[frame.index].position;
          if (local.transient[node.id] || same(node.position, frame)) return;
          const group = frame.id + '/' + frame.index, now = performance.now();
          if (local.change(next, group !== undoGroup || now - lastMove > 450)) {
            lastMove = now;
            undoGroup = group;
          }
        } else if (!host) setLayout(prev => prev && moved(prev, frame.index, frame));
      } else if (frame.type === 'closed') {
        id = '';
        ready = false;
        initial = null;
        visible = false;
        pointers.current.clear();
        pending.current.clear();
        setLayout(undefined);
        setPeers([]);
        if (host && frame.code === 4003) renewAccess(true);
        if ([4001, 4003, 1008].includes(frame.code)) {
          window.dispatchEvent(new CustomEvent('phynite:memory-revoked', { detail: { workspace, code } }));
        }
        setOffline(frame.code);
      }
    });
    socket.current = link;
    const hide = () => {
      if (id && visible) link.publish({ type:'hide' });
      visible = false;
    };
    const move = (event: PointerEvent) => {
      if (!id || !ready || !(event.target instanceof Element) || !event.target.closest('.react-flow__pane,.react-flow__node,.react-flow__edge')
          || event.target.closest('button,input,textarea,select,[role=dialog],[contenteditable=true]')) return hide();
      const { x, y } = screenToFlowPosition({ x:event.clientX, y:event.clientY }, { snapToGrid:false });
      if (!validPoint({ x,y })) return hide();
      visible = true;
      link.publish({ type:'cursor', x,y });
    };
    const element = area.current;
    element?.addEventListener('pointermove', move, true);
    element?.addEventListener('pointerleave', hide);
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      element?.removeEventListener('pointermove', move, true);
      element?.removeEventListener('pointerleave', hide);
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      link.close();
      socket.current = null;
    };
  }, [workspace, code, host, area, screenToFlowPosition, renewAccess]);

  function send(index: number, { x,y }: Point) {
    lastPositions.current[index] = { x,y };
    pending.current.set(index, { x,y });
    socket.current?.publish({ type:'move', index,x,y });
  }
  // Host changes include intermediate drag coordinates, keyboard moves and undo.
  // Remote changes have already been marked in lastPositions, preventing echoes.
  useLayoutEffect(() => {
    if (!source || !layout) return;
    source.graph.nodes.forEach((node, index) => {
      const position = source.transient[node.id] ?? node.position;
      if (validPoint(position) && !same(lastPositions.current[index], position)) send(index, position);
    });
  }, [source, layout]);

  const tones = useMemo(() => peerColors(peers), [peers]);
  return {
    layout, offline,
    move(index: number, position: Point) {
      if (!layout?.nodes[index] || !validPoint(position)) return;
      send(index, position);
      setLayout(prev => prev && moved(prev, index, position));
    },
    people: layout && <Participants tones={tones} peers={peers}/>,
    cursors: layout && <Cursors tones={tones} peers={others} pointers={pointers}/>,
  };
}

export function LiveCanvas({ source, area }: { source: Source; area: Area }) {
  const { t } = useLocale();
  const { projects, account, ready } = useCanvasWorkspace();
  const team = projects.find(project => project.id === source.graph.projectId);
  if (!account || !ready || !team) return null;
  if (!projectLayout(source.graph)) return <span className="live-presence" role="status">
    {t('Outside live canvas limits','Di luar batas kanvas bersama')}</span>;
  return <SharedEditor key={JSON.stringify([account, team.workspace, team.code, topology(source.graph)])}
    source={source} area={area} workspace={team.workspace} code={team.code} />;
}

function SharedEditor({ source, area, workspace, code }: { source: Source; area: Area; workspace: string; code: string }) {
  const { t } = useLocale();
  const { people, offline, cursors } = useLiveBoard({ workspace, code, host:true }, area, source);
  return <>
    <div className="live-presence" role="status">{people || (offline
      ? t('Team offline', 'Tim luring') : t('Connecting…','Menghubungkan…'))}</div>
    {cursors}
  </>;
}

export function useTeamProjects(workspace: string) {
  const { account, spaces, projects: owned, ready, renewAccess } = useCanvasWorkspace();
  const teams = useMemo(() => spaces.filter(space => workspace === 'all' || space.id === workspace), [spaces, workspace]);
  const ids = JSON.stringify(teams.map(team => team.id));
  const scope = account && ready && teams.length ? JSON.stringify([account, workspace, ids]) : '';
  const [snapshot, update] = useState<{ scope: string; directory: Directory }>();
  const [selected, select] = useState<{ scope: string; workspaceId: string; code: string }>();
  useEffect(() => {
    if (!scope) return;
    return watchDirectories(JSON.parse(ids), directory => {
      update({ scope, directory });
      select(item => item?.scope === scope && directory.get(item.workspaceId)?.some(p => p.code === item.code) ? item : undefined);
    }, followCanvas, () => renewAccess(true));
  }, [scope, ids, renewAccess]);
  const directory = scope && snapshot?.scope === scope ? snapshot.directory : undefined;
  const projects = useMemo(() => directory ? directoryItems(directory, teams, owned) : [], [directory, teams, owned]);
  const active = selected?.scope === scope && projects.find(item => item.workspaceId === selected.workspaceId && item.code === selected.code);
  return {
    projects,
    loading: !!scope && !directory?.size,
    offline: teams.some(team => directory?.get(team.id) === null),
    open: (item: DirectoryItem) => select({ scope, workspaceId: item.workspaceId, code: item.code }),
    board: active && createPortal(<GuestCanvas key={scope + active.workspaceId + active.code}
      workspace={active.workspaceId} team={active.workspaceName} project={active} back={() => select(undefined)}/>, document.body),
  };
}

function GuestCanvas({ workspace, team, project, back }: { workspace:string; team:string; project:TeamProject; back:()=>void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useLocale();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="live-dialog" aria-label={t('Team canvas','Kanvas tim')}
    onCancel={event => { event.preventDefault(); back(); }} onKeyDown={event => event.stopPropagation()}>
    <ReactFlowProvider>
      <GuestBoard workspace={workspace} project={project} team={team} back={back}/>
    </ReactFlowProvider>
  </dialog>;
}

function GuestBoard({ workspace, team, project, back }: { workspace:string; team:string; project:TeamProject; back:()=>void }) {
  const { t } = useLocale();
  const { theme } = useSiteTheme();
  const area = useRef<HTMLDivElement>(null);
  const flow = useReactFlow();
  const { layout, offline, people, cursors, move } = useLiveBoard({ workspace, code:project.code, host:false }, area);
  return <>
    <header>
      <button type="button" className="v6-button" onClick={back}><ArrowLeft size={14}/>{t('Projects','Proyek')}</button>
      <strong>{team} · {project.name}</strong>{people}
      <ResearchMemory workspace={workspace} code={project.code}/>
      {!!layout?.nodes.length && <button type="button" className="v6-button" aria-label={t('Fit layout', 'Paskan tata letak')}
        onClick={() => void flow.fitView({ padding:.2, maxZoom:1.2 })}><Maximize2 size={14}/></button>}
    </header>
    <div className="live-stage" ref={area}>
      {!layout ? <div role="status" className="live-status">{offline ? t('Canvas offline','Kanvas luring') : t('Connecting…', 'Menghubungkan…')}</div>
        : <ReactFlow<Node> colorMode={theme} fitView fitViewOptions={{ padding:.2, maxZoom:1.2 }} minZoom={.01} maxZoom={2}
            nodes={layout.nodes.map((position, i) => ({ id:String(i), position, sourcePosition:Position.Right, targetPosition:Position.Left,
              data:{ label:'Node ' + String(i + 1).padStart(2, '0') } }))}
            edges={layout.edges.map(([a,b], i) => ({ id:String(i), source:String(a), target:String(b),
              type:'smoothstep', markerEnd:{ type:MarkerType.ArrowClosed }, selectable:false }))}
            nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} multiSelectionKeyCode={null}
            onNodesChange={changes => {
              for (const change of changes) {
                if (change.type === 'position' && change.position) move(Number(change.id), change.position);
              }
            }}>
            <Background gap={20} size={1} color="var(--v6-line)"/>
            {cursors}
          </ReactFlow>}
    </div>
  </>;
}

function moved(layout: Layout, index: number, { x,y }: Point) {
  const nodes = layout.nodes.slice();
  nodes[index] = { x,y };
  return { ...layout, nodes };
}

// Keep high-frequency pointer frames out of React's graph render path.
function Cursors({ tones, peers, pointers }: { tones: Map<string,string>; peers: Peer[]; pointers: React.RefObject<Map<string, Pointer>> }) {
  const plane = useRef<HTMLDivElement>(null);
  const { x,y,zoom } = useViewport();
  useEffect(() => {
    const elements = plane.current?.querySelectorAll<HTMLElement>('[data-peer]');
    if (!elements?.length) return;
    const latest = new Map<string,Pointer>();
    let frame = 0;
    function paint() {
      const now = performance.now();
      for (const el of elements!) {
        const key = el.dataset.peer!;
        const p = pointers.current.get(key);
        if (!p || now - p.time > 5000) {
          if (!el.hidden) el.hidden = true;
          continue;
        }
        if (latest.get(key) === p) continue;
        latest.set(key, p);
        el.hidden = false;
        el.style.transform = 'translate3d(' + (x + p.x * zoom) + 'px,' + (y + p.y * zoom) + 'px,0)';
      }
      frame = requestAnimationFrame(paint);
    }
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [x,y,zoom,pointers,peers]);
  return <div ref={plane} className="live-pointers" aria-hidden="true">
    {peers.map(peer => <div key={peer.id} hidden data-peer={peer.id} style={{ color:tones.get(peer.id) }}>
      <svg width="15" height="18" viewBox="0 0 15 18"><path d="M1 1 14 11 8 12 4 17Z" fill="currentColor" stroke="white" strokeWidth="1.4" strokeLinejoin="round"/></svg>
      <span style={{ background:tones.get(peer.id) }}>{peer.name}</span>
    </div>)}
  </div>;
}
