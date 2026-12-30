"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  ACCOUNT_SETTINGS_OWNER_KEY,
  getAccountSettingsSnapshot,
  getServerAccountSettingsSnapshot,
  connectedIdentity,
  resolveProfile,
  type AccountSettings,
  subscribeToAccountSettings,
} from "@/lib/account-settings";
import type { PhyniteSession } from "./auth-client";
import { accountPhoto, subscribeToPhoto } from "@/lib/account-photo";

export function useAccountSettings(session: PhyniteSession | null, profile?: AccountSettings | null) {
  const owner = session?.user.id;
  const identity = useMemo(() => connectedIdentity(session), [session]);
  const { email, photoOwner } = identity;
  const subscribe = useCallback((listener: () => void) => subscribeToPhoto(photoOwner, listener), [photoOwner]);
  const researchPhoto = useSyncExternalStore(subscribe, () => accountPhoto(photoOwner), () => '');
  const snapshot = useCallback(() => {
    if (owner) { try { if (window.localStorage.getItem(ACCOUNT_SETTINGS_OWNER_KEY) !== owner) return ''; } catch { return ''; } }
    return getAccountSettingsSnapshot();
  }, [owner]);
  const rawSettings = useSyncExternalStore(
    subscribeToAccountSettings,
    snapshot,
    getServerAccountSettingsSnapshot,
  );
  const settings = useMemo(
    () => resolveProfile(rawSettings, identity, profile),
    [identity, profile, rawSettings],
  );

  const photo = session?.cloud?.research ? researchPhoto : settings.avatarDataUrl;
  return { settings, photo, email, photoOwner };
}
