// Playback clock. Processor cycles are far too fast to watch, so the clock maps screen time
// to cycles with a fixed scale:
//
//     at speed 1x:  1 second on screen = 500 clock cycles
//
// The clock does no drawing. Each animation frame the page calls advance(seconds).

export const CYCLES_PER_SECOND = 500;               // at speed 1x
export const CLOCK_PERIOD_NS = 10;                  // 100 MHz, from the trace header
export const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4, 10, 25, 100];
export const DEFAULT_SPEED_INDEX = 4;               // 2x

export class Clock {
  constructor(total = 0) {
    this.total = total;
    this.cycle = 0;
    this.playing = false;
    this.speedIndex = DEFAULT_SPEED_INDEX;
    this.loop = null;          // {start, end}: when the end is reached the clock jumps back to the start
    this.loops = 0;            // how many times it has jumped back
  }

  get speed() {
    return SPEEDS[this.speedIndex];
  }

  get cyclesPerSecond() {
    return CYCLES_PER_SECOND * this.speed;
  }

  load(total, loop = null) {
    this.total = total;
    this.cycle = 0;
    this.playing = false;
    this.loop = loop;
    this.loops = 0;
  }

  // Time since the start including the repeats: belts and counters go on smoothly across a repeat
  elapsed() {
    return this.loop ? this.cycle + this.loops * (this.loop.end - this.loop.start) : this.cycle;
  }

  setSpeedIndex(i) {
    this.speedIndex = Math.max(0, Math.min(SPEEDS.length - 1, Math.round(i)));
  }

  play() {
    if (this.cycle >= this.total) this.cycle = 0;      // play after the end restarts
    this.playing = true;
  }

  pause() {
    this.playing = false;
  }

  restart() {
    this.cycle = 0;
    this.loops = 0;
  }

  seek(cycle) {
    this.cycle = Math.max(0, Math.min(this.total, cycle));
    this.loops = 0;
  }

  // move forward by `seconds` of screen time while playing
  advance(seconds) {
    if (!this.playing) return;
    this.cycle += seconds * this.cyclesPerSecond;
    if (this.loop && this.cycle >= this.loop.end) {
      const length = this.loop.end - this.loop.start;
      const over = this.cycle - this.loop.end;
      this.loops += 1 + Math.floor(over / length);
      this.cycle = this.loop.start + (over % length);
      return;
    }
    if (this.cycle >= this.total) {
      this.cycle = this.total;
      this.playing = false;
    }
  }
}

// text for the screen: what one second of screen time means
export function scaleText(speed) {
  const cycles = CYCLES_PER_SECOND * speed;
  const microseconds = (cycles * CLOCK_PERIOD_NS) / 1000;
  return `1 s on screen = ${formatNumber(cycles)} clock cycles = ${formatNumber(microseconds)} µs of processor time (10 ns clock)`;
}

// short form for the control bar
export function scaleShort(speed) {
  return `1 s = ${formatNumber(CYCLES_PER_SECOND * speed)} clock cycles`;
}

export function cyclesToMicroseconds(cycles) {
  return (cycles * CLOCK_PERIOD_NS) / 1000;
}

function formatNumber(n) {
  if (n >= 100) return Math.round(n).toLocaleString("en-US");
  return String(Math.round(n * 100) / 100);
}
