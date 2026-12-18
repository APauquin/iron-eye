const HEIGHT_KEY = "iron-eye:height-cm";

/** The lifter's height is remembered in this browser only. Storage can be unavailable, so never throw. */
export function loadHeightCm(): number | null {
  try {
    const value = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(value) && value >= 100 && value <= 250 ? value : null;
  } catch {
    return null;
  }
}

export function saveHeightCm(value: number | null): void {
  try {
    if (value === null) localStorage.removeItem(HEIGHT_KEY);
    else localStorage.setItem(HEIGHT_KEY, String(value));
  } catch {
    // Not critical: the user just re-enters it next time.
  }
}

const COACH_KEY = "iron-eye:coach-on";

/** Whether coach notes are wanted. On unless the user switched them off on this device. */
export function loadCoachOn(): boolean {
  try {
    return localStorage.getItem(COACH_KEY) !== "false";
  } catch {
    return true;
  }
}

export function saveCoachOn(on: boolean): void {
  try {
    localStorage.setItem(COACH_KEY, String(on));
  } catch {
    // Not critical: it goes back to on next time.
  }
}
