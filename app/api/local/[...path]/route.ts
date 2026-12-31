import { NextRequest, NextResponse } from 'next/server';
import { accessTokenFrom, authErrorResponse, backendFetch } from '@/lib/auth-server';
import { localAppMode } from '@/lib/local-runtime';
import { mutationFailure, readBodyBytes, readJsonBody, requestBodyLimit } from '@/lib/request-security';
import { localAiFetch } from '@/lib/local-ai';
import { checkLocalUpdate } from '@/lib/local-updates';
import { publicLiterature } from '@/lib/public-literature';
import { AiError } from '@/lib/ai-provider';
import { closeCanvasStreams } from '@/lib/canvas-bridge';

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  if (!localAppMode()) return NextResponse.json({ error: 'Not found.', code: 'NOT_FOUND' }, { status: 404 });
  try {
    const failure = mutationFailure(request); if (failure) throw failure;
    const { path } = await context.params;
    if (path.length === 2 && path[0] === 'cloud' && path[1] === 'open-research' && request.method === 'POST') {
      const upstream = await localAiFetch('/research/open', { method: 'POST', signal: request.signal });
      return new NextResponse(upstream.body, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    if (path.length === 1 && path[0] === 'literature' && request.method === 'POST' && !request.nextUrl.search) {
      const headers = { 'Cache-Control':'no-store' };
      const { public: approved, ...query } = await readJsonBody<Record<string, unknown>>(request, 2048);
      if (approved !== true) return NextResponse.json({error:'Confirm a public search first.'},{status:400,headers});
      // The native service is the session authority. Never forward account or
      // project context, including headers, to an external literature provider.
      const session = await backendFetch('/__local/session', accessTokenFrom(request), {method:'GET'},5000);
      const cloud = session.ok && (await session.json() as { cloud?:{research:boolean; authenticated:boolean} }).cloud;
      if (!cloud || (cloud.research !== false && cloud.authenticated !== true)) {
        return NextResponse.json({error:'Reopen your Phynite workspace.'},{status:401,headers});
      }
      try { return NextResponse.json(await publicLiterature(query,request.signal), {headers}); }
      catch (error) {
        if (error instanceof AiError) return NextResponse.json({error:error.message}, {status:error.status,headers});
        return NextResponse.json({error:'No reference was verified. Try again later.'},{status:503,headers});
      }
    }
    if (path.length === 1 && path[0] === 'updates' && request.method === 'GET') {
      return NextResponse.json(await checkLocalUpdate(process.env.PHYNITE_RELEASE_VERSION), { headers: { 'Cache-Control': 'no-store' } });
    }
    if (path[0] === 'ai' && path.length === 2 && (['status', 'usage'].includes(path[1]) && request.method === 'GET' || ['connect', 'login', 'disconnect', 'models', 'probe'].includes(path[1]) && request.method === 'POST')) {
      const body = request.method === 'GET' ? undefined : await readBodyBytes(request, 16000);
      const upstream = await localAiFetch(`/${path[1]}`, { method: request.method, body, headers: body ? { 'Content-Type': 'application/json' } : undefined, signal: request.signal });
      return new NextResponse(upstream.body, { status: upstream.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    if (path.length === 1 && path[0] === 'canvas-workspaces' && request.method === 'GET' && !request.nextUrl.search) {
      const upstream = await backendFetch('/__local/canvas-workspaces', accessTokenFrom(request), { method: 'GET' }, 5000);
      return NextResponse.json(await upstream.json(), { status: upstream.status, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!path.length || path.some(part => !/^[A-Za-z0-9_-]+$/.test(part)) || !['session', 'labbook', 'studies', 'papers', 'external-skills', 'runtime', 'resources', 'cloud', 'sync', 'projects', 'jobs', 'materials-project', 'crystals', 'hpc', 'mlip', 'orchestration'].includes(path[0])) {
      return NextResponse.json({ error: 'Invalid local route.' }, { status: 404 });
    }
    if (path[0] === 'papers' && (request.method !== 'POST' || request.nextUrl.search ||
        !(path.length === 2 || path.length === 3 && path[2] === 'pdf'))) {
      return NextResponse.json({ error: 'Invalid paper operation.' }, { status: 404 });
    }
    if (path[0] === 'studies' && (path.length !== 2 || request.method !== 'POST' || request.nextUrl.search)) {
      return NextResponse.json({ error: 'Invalid study operation.' }, { status: 404 });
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
    const sshProbe = path[0] === 'hpc' && path.at(-1) === 'probe' && request.method === 'POST';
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
    }, setupVenv ? 400_000 : path[0] === 'papers' ? 90_000 : sshProbe ? 60_000 : snapshots || path[0] === 'studies' ? 300_000 : device || stop ? 100_000 : undefined);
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
