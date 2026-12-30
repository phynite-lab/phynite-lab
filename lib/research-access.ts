// A native workspace ID is not proof of Google approval. Only the native
// service can identify an offline profile or validate the bound Research owner.
export type WorkspaceAccess = {
  research?: boolean;
  authenticated?: boolean;
  provider?: string | null;
  accountId?: string | null;
};

export function canOpenLocalWorkspace(cloud?: WorkspaceAccess | null): boolean {
  return cloud?.research === false || Boolean(cloud?.research === true && cloud.authenticated === true
    && cloud.provider === 'google' && typeof cloud.accountId === 'string' && cloud.accountId.trim());
}

export function isSessionEndpoint(method: string, path: string): boolean {
  return (method === 'GET' && path === '/api/auth/session')
    || (method === 'POST' && /^\/api\/local\/cloud\/(?:google\/(?:start|status|cancel)|logout)$/.test(path));
}
