"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";

export type ClientPermissionState = {
  /** False until the first fetch resolves; unknown is treated as "allow". */
  loaded: boolean;
  roleKey: string | null;
  roleName: string | null;
  permissions: ReadonlySet<string>;
};

const UNKNOWN_PERMISSIONS: ClientPermissionState = {
  loaded: false,
  roleKey: null,
  roleName: null,
  permissions: new Set(),
};

const cachedByIdentity = new Map<
  string,
  { state: ClientPermissionState; at: number }
>();
const inflightByIdentity = new Map<string, Promise<ClientPermissionState>>();
const PERMISSION_CACHE_TTL_MS = 15_000;

function parsePermissionState(body: unknown): ClientPermissionState {
  const record = (body ?? {}) as {
    role?: { key?: unknown; name?: unknown } | null;
    permissions?: unknown;
  };
  const permissions = new Set(
    Array.isArray(record.permissions)
      ? record.permissions.filter(
          (key): key is string => typeof key === "string",
        )
      : [],
  );
  return {
    loaded: true,
    roleKey: typeof record.role?.key === "string" ? record.role.key : null,
    roleName: typeof record.role?.name === "string" ? record.role.name : null,
    permissions,
  };
}

async function fetchPermissions(
  identityKey: string,
): Promise<ClientPermissionState> {
  try {
    const res = await fetch("/api/me/permissions", { cache: "no-store" });
    if (!res.ok)
      return cachedByIdentity.get(identityKey)?.state ?? UNKNOWN_PERMISSIONS;
    const state = parsePermissionState(await res.json());
    cachedByIdentity.set(identityKey, { state, at: Date.now() });
    return state;
  } catch {
    return cachedByIdentity.get(identityKey)?.state ?? UNKNOWN_PERMISSIONS;
  } finally {
    inflightByIdentity.delete(identityKey);
  }
}

export function loadClientPermissions(
  force = false,
  identityKey = "anonymous",
): Promise<ClientPermissionState> {
  const cached = cachedByIdentity.get(identityKey);
  if (!force && cached && Date.now() - cached.at < PERMISSION_CACHE_TTL_MS) {
    return Promise.resolve(cached.state);
  }
  let inflight = inflightByIdentity.get(identityKey);
  if (!inflight) {
    inflight = fetchPermissions(identityKey);
    inflightByIdentity.set(identityKey, inflight);
  }
  return inflight;
}

/** Effective RBAC permissions for the signed-in user (cached after first load). */
export function usePermissions(): ClientPermissionState {
  const { data: session } = useSession();
  const identityKey =
    session?.user?.id ??
    session?.user?.email?.trim().toLowerCase() ??
    "anonymous";
  const [stateEntry, setStateEntry] = useState({
    identityKey,
    state: cachedByIdentity.get(identityKey)?.state ?? UNKNOWN_PERMISSIONS,
  });

  useEffect(() => {
    let active = true;
    // Always revalidate when the signed-in identity mounts. A user may have
    // been assigned a different custom role since this tab last used the app.
    void loadClientPermissions(true, identityKey).then((next) => {
      if (active) setStateEntry({ identityKey, state: next });
    });
    const refresh = () => {
      void loadClientPermissions(true, identityKey).then((next) => {
        if (active) setStateEntry({ identityKey, state: next });
      });
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [identityKey]);

  return stateEntry.identityKey === identityKey
    ? stateEntry.state
    : (cachedByIdentity.get(identityKey)?.state ?? UNKNOWN_PERMISSIONS);
}

/**
 * True when the state doesn't know any better yet (fail-open until loaded), or
 * the user holds the key. UI honesty only — APIs enforce permissions server-side.
 */
export function permissionAllows(
  state: ClientPermissionState,
  key: string,
): boolean {
  return !state.loaded || state.permissions.has(key);
}
