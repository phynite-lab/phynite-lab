import { localRequest } from './local-api.ts';

// The sidebar, Personal switcher and profile share a single read. Never write
// a Research photo to the device profile or to browser storage.
type PhotoState = {
  photo: string;
  listeners: Set<() => void>;
  refresh: () => void;
  checked: number;
};
const active = new Map<string, PhotoState>();

export function accountPhoto(account: string) {
  return active.get(account)?.photo ?? '';
}

export function refreshPhotoOnReturn(account: string) {
  const state = active.get(account);
  if (state) state.checked = 0;
}

export function subscribeToPhoto(account: string, listener: () => void) {
  if (!account) return () => {};
  let state = active.get(account);
  if (!state) {
    const current: PhotoState = { photo: '', listeners: new Set(), checked: 0, refresh };
    let revision = 0;
    async function refresh() {
      if (Date.now() - current.checked < 60_000) return;
      // Returning from the editor can supersede a slow first request.
      const request = ++revision;
      current.checked = Date.now();
      try {
        const { userId, photo } = await localRequest<{ userId: string; photo: string }>('cloud/photo');
        if (active.get(account) !== current || request !== revision || userId !== account) return;
        if (typeof photo !== 'string' || photo.length > 300_000 ||
            (photo && !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(photo))) return;
        if (current.photo !== photo) {
          current.photo = photo;
          current.listeners.forEach(notify => notify());
        }
      } catch {
        // An unavailable photo should never interrupt the workspace.
      }
    }
    state = current;
    active.set(account, current);
    window.addEventListener('focus', refresh);
    void refresh();
  }
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
    if (state.listeners.size) return;
    window.removeEventListener('focus', state.refresh);
    active.delete(account);
  };
}
