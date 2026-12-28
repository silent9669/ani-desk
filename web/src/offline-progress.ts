// Direct links can contain temporary credentials. Only persist the local download ID.
export function savedPosition(id: string): number {
  try {
    const position = Number(localStorage.getItem("offline-position:" + id));
    return Number.isSafeInteger(position) && position > 0 ? position : 0;
  } catch {
    return 0;
  }
}

export function rememberPosition(id: string, seconds: number) {
  const key = "offline-position:" + id;
  try {
    if (seconds >= 1 && Number.isFinite(seconds)) {
      localStorage.setItem(key, String(Math.floor(seconds)));
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Playback still works with storage disabled or full.
  }
}
