// Graphics quality. Integrated GPUs differ a lot, so the page measures how long its frames take and lowers
// the quality step by step when they are too slow (and raises it again when there is plenty of time).
// No browser functions here: the controller only sees frame times, so it can be tested with Node.

// What each level means for the renderer
export const LEVELS = [
  { name: "low",    scale: 0.70, reflection: 0,    shadows: 0,    msaa: 0 },
  { name: "medium", scale: 0.85, reflection: 0.33, shadows: 512,  msaa: 0 },
  { name: "high",   scale: 1.00, reflection: 0.5,  shadows: 1024, msaa: 4 },
];

export const FRAME_SLOW_MS = 30;      // average slower than this (about 33 frames per second): go one level down
export const FRAME_FAST_MS = 14;      // average faster than this (more than 70 frames per second): may go one level up
const WINDOW = 45;                    // frames that are averaged
const COOLDOWN_FRAMES = 90;           // frames to wait after a change before judging again

export class QualityController {
  // start: level index 0..2. auto: false keeps the level fixed (set by the user)
  constructor(start = 1, auto = true) {
    this.level = start;
    this.auto = auto;
    this.times = [];
    this.cooldown = COOLDOWN_FRAMES;
    this.maxLevel = LEVELS.length - 1;      // after a step down the machine never goes above the level it moved to
  }

  get settings() {
    return LEVELS[this.level];
  }

  setLevel(level) {
    this.level = Math.max(0, Math.min(LEVELS.length - 1, level));
    this.times = [];
    this.cooldown = COOLDOWN_FRAMES;
  }

  // Call once per drawn frame with its duration in milliseconds. Returns the new level index if it changed.
  sample(frameMs) {
    if (!this.auto) return null;
    if (!(frameMs > 0) || frameMs > 250) return null;      // a hidden tab or a pause is not a slow frame
    if (this.cooldown > 0) { this.cooldown--; return null; }
    this.times.push(frameMs);
    if (this.times.length < WINDOW) return null;
    if (this.times.length > WINDOW) this.times.shift();
    const mean = this.times.reduce((a, b) => a + b, 0) / this.times.length;

    if (mean > FRAME_SLOW_MS && this.level > 0) {
      this.setLevel(this.level - 1);
      this.maxLevel = this.level;                           // the level we just left was too slow: do not try it again
      return this.level;
    }
    if (mean < FRAME_FAST_MS && this.level < this.maxLevel) {
      this.setLevel(this.level + 1);
      return this.level;
    }
    return null;
  }
}

// "auto" or a level name or index from the address bar / the settings
export function parseQuality(text) {
  if (text === null || text === undefined || text === "auto" || text === "") return { level: 1, auto: true };
  const byName = LEVELS.findIndex((l) => l.name === text);
  if (byName >= 0) return { level: byName, auto: false };
  const n = Number(text);
  if (Number.isInteger(n) && n >= 0 && n < LEVELS.length) return { level: n, auto: false };
  return { level: 1, auto: true };
}
