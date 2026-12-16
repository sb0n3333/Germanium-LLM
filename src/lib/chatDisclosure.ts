import { useCallback, useSyncExternalStore } from "react";

/// Open/closed state for tool groups, thoughts and tool rows, keyed by a
/// stable string ("<conversation>:<message>:<group>:<item>"). Kept outside
/// React so it survives the windowed message slice dropping and remounting a
/// message, and switching between chats. Bounded so a long session cannot grow
/// it forever.
const store = new Map<string, boolean>();
const listeners = new Set<() => void>();
const LIMIT = 5000;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setDisclosure(key: string, open: boolean) {
  if (store.get(key) === open) return;
  if (store.size >= LIMIT && !store.has(key)) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, open);
  emit();
}

export function getDisclosure(key: string) {
  return store.get(key) ?? false;
}

/// `[open, setOpen]` for one key. A null key is always closed and ignores
/// writes, for rows rendered without an identity.
export function useDisclosure(key: string | null): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(subscribe, () => (key ? getDisclosure(key) : false));
  const set = useCallback(
    (next: boolean) => {
      if (key) setDisclosure(key, next);
    },
    [key],
  );
  return [open, set];
}
