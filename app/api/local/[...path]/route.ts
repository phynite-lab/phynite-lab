import { NextRequest, NextResponse } from 'next/server';
import { accessTokenFrom, authErrorResponse, backendFetch } from '@/lib/auth-server';
import { localAppMode } from '@/lib/local-runtime';
import { mutationFailure, readBodyBytes, requestBodyLimit } from '@/lib/request-security';
import { localAiFetch } from '@/lib/local-ai';
import { checkLocalUpdate } from '@/lib/local-updates';
import { closeCanvasStreams, pruneCanvasHosts } from '@/lib/canvas-bridge';

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  if (!localAppMode()) return NextResponse.json({ error: 'Not found.', code: 'NOT_FOUND' }, { status: 404 });
  try {
    const failure = mutationFailure(request); if (failure) throw failure;
    const { path } = await context.params;
    if (path.length === 2 && path[0] === 'cloud' && path[1] === 'open-research' && request.method === 'POST') {
      const upstream = await localAiFetch('/research/open', { method: 'POST', signal: request.signal });
      return new NextResponse(upstream.body, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    if (path.length === 1 && path[0] === 'updates' && request.method === 'GET') {
      return NextResponse.json(await checkLocalUpdate(process.env.PHYNITE_RELEASE_VERSION), { headers: { 'Cache-Control': 'no-store' } });
    }
    if (path[0] === 'ai' && path.length === 2 && (['status', 'usage'].includes(path[1]) && request.method === 'GET' || ['connect', 'login', 'disconnect', 'models', 'probe'].includes(path[1]) && request.method === 'POST')) {
      const body = request.method === 'GET' ? undefined : await readBodyBytes(request, 16000);
      const upstream = await localAiFetch(`/${path[1]}`, { method: request.method, body, headers: body ? { 'Content-Type': 'application/json' } : undefined, signal: request.signal });
      return new NextResponse(upstream.body, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    if (path.length === 1 && path[0] === 'canvas-workspaces' && ['GET', 'POST'].includes(request.method) && !request.nextUrl.search) {
      const changing = request.method === 'POST';
      const upstream = await backendFetch('/__local/canvas-workspaces', accessTokenFrom(request), {
        method: request.method, body: changing ? await readBodyBytes(request, 512) : undefined,
        headers: { 'Content-Type': 'application/json' },
      }, changing ? 60_000 : 5000);
      const data = await upstream.json();
      if (upstream.ok && changing) pruneCanvasHosts(data);
      return NextResponse.json(data, { status: upstream.status, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!path.length || path.some(part => !/^[A-Za-z0-9_-]+$/.test(part)) || !['session', 'labbook', 'external-skills', 'runtime', 'resources', 'cloud', 'sync', 'projects', 'jobs', 'materials-project', 'crystals', 'hpc', 'mlip', 'orchestration'].includes(path[0])) {
      return NextResponse.json({ error: 'Invalid local route.' }, { status: 404 });
    }
    if (path[0] === 'external-skills' && (!(path.length === 1 || (path.length === 2 && path[1] === 'library')) || !['GET', 'POST'].includes(request.method))) {
      return NextResponse.json({ error: 'Invalid skill operation.' }, { status: 404 });
    }
    if (path[0] === 'orchestration' && !(path.length === 3 && /^aic_[a-z0-9]+$/.test(path[1]) && (path[2] === 'status' && request.method === 'GET' || ['stop', 'retry', 'continue'].includes(path[2]) && request.method === 'POST'))) return NextResponse.json({ error: 'Invalid task operation.' }, { status: 404 });
    if (path[0] === 'mlip' && !(path.length === 1 && request.method === 'GET' || path.length === 2 && path[1] === 'install' && request.method === 'POST')) return NextResponse.json({ error: 'Invalid MLIP operation.' }, { status: 404 });
    if (path[0] === 'crystals' && !(path.length === 2 && path[1] === 'standardize' && request.method === 'POST')) return NextResponse.json({ error: 'Invalid crystal operation.' }, { status: 404 });
    if (path[0] === 'materials-project' && !(
      path.length === 1 && ['GET', 'PUT', 'DELETE'].includes(request.method)
      || path.length === 2 && path[1] === 'test' && request.method === 'POST'
      || path.length === 2 && path[1] === 'search' && request.method === 'GET'
    )) return NextResponse.json({ error: 'Invalid Materials Project operation.' }, { status: 404 });
    if (path[0] === 'jobs' && (path.length !== 3 || !(path[2] === 'recovery' && request.method === 'GET' || path[2] === 'recover' && request.method === 'POST'))) {
      return NextResponse.json({ error: 'Invalid local job operation.' }, { status: 404 });
    }
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await readBodyBytes(request, requestBodyLimit(request.nextUrl.pathname));
    const setupVenv = path.length === 4 && path[0] === 'hpc' && path[1] === 'clusters' && path[3] === 'setup-venv' && request.method === 'POST';
    // A device approval verifies an OAuth exchange and the owner at the
    // authenticated API. Reviewing multiple local snapshots can also take
    // longer than the normal single-request deadline.
    const device = path.length === 3 && path[0] === 'cloud' && ['google', 'monitor'].includes(path[1]) && request.method === 'POST';
    const snapshots = path.length === 2 && path[0] === 'sync' && ['review', 'confirm'].includes(path[1]) && request.method === 'POST';
    const stop = request.method === 'POST' && (path[0] === 'cloud' && path[1] === 'logout' || path[0] === 'sync' && path[2] === 'disable');
    if (request.method === 'POST' && path.join('/') === 'cloud/logout') closeCanvasStreams();
    const upstream = await backendFetch(`/__local/${path.join('/')}${request.nextUrl.search}`, accessTokenFrom(request), {
      method: request.method, body, headers: body ? { 'Content-Type': request.headers.get('Content-Type') ?? 'application/json' } : undefined,
    }, setupVenv ? 400_000 : snapshots ? 300_000 : device || stop ? 100_000 : undefined);
    const headers = new Headers({ 'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json', 'Cache-Control': 'no-store' });
    const disposition = upstream.headers.get('Content-Disposition');
    if (disposition) headers.set('Content-Disposition', disposition);
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch (error) { return authErrorResponse(error); }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const DELETE = proxy;
