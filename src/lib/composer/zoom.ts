// Zoom for the composer grid: fixed steps for − and +, fitting to the space
// available, and the level kept in localStorage. Read through
// useSyncExternalStore (useGridZoom), so the server render is always 100% and
// the stored level applies straight after hydration without a mismatch.

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
export const ZOOM_STORAGE_KEY = "lr-composer-zoom";

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

/** The next step up (+1) or down (-1) from any level, including one between steps (after a fit). */
export function stepZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_STEPS.find((s) => s > z + 1e-9) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((s) => s < z - 1e-9) ?? MIN_ZOOM;
}

/** Ctrl+scroll: a smooth factor per wheel notch, clamped. */
export function wheelZoom(z: number, deltaY: number): number {
  return clampZoom(z * Math.exp(-deltaY * 0.0015));
}

/** The level at which `content` fits in `available`, never above 100%. */
export function fitZoom(available: number, content: number): number {
  if (!(available > 0) || !(content > 0)) return 1;
  return clampZoom(Math.min(1, available / content));
}

export function formatZoom(z: number): string {
  return `${Math.round(z * 100)}%`;
}

// --- Stored level -----------------------------------------------------------

const listeners = new Set<() => void>();
/** Fallback when localStorage can't be written. */
let memory: number | null = null;

export function readZoom(): number {
  try {
    const raw = window.localStorage.getItem(ZOOM_STORAGE_KEY);
    return raw === null ? 1 : clampZoom(Number(raw));
  } catch {
    return 1;
  }
}

export function writeZoom(z: number): void {
  try {
    window.localStorage.setItem(ZOOM_STORAGE_KEY, String(clampZoom(z)));
    memory = null;
  } catch {
    // Not stored (private mode, blocked storage): this page still zooms.
    memory = clampZoom(z);
  }
  listeners.forEach((l) => l());
}

export function zoomSnapshot(): number {
  return memory ?? readZoom();
}

export function subscribeZoom(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
