export type Point = [number, number];

export const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
export const mix = (a: number, b: number, amount: number) => a + (b - a) * amount;
export const mixPoint = (a: Point, b: Point, t: number): Point => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

const STEPS = 18;

/** Points along an arrow between two people, which bows gently towards the centre. */
export function curve(a: Point, b: Point, centre: Point, from = 0, to = 1): Point[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy) || 1;
  const bend: Point = [
    mix((a[0] + b[0]) / 2, centre[0], 0.45) - (dy / length) * 10,
    mix((a[1] + b[1]) / 2, centre[1], 0.45) + (dx / length) * 10,
  ];
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = mix(from, to, i / STEPS);
    return mixPoint(mixPoint(a, bend, t), mixPoint(bend, b, t), t);
  });
}

export function lengthOf(line: Point[]): number {
  return line.reduce((sum, point, i) => (i ? sum + distance(line[i - 1]!, point) : 0), 0);
}

/** The part of a line between two distances along it. */
export function slice(line: Point[], start: number, end: number): Point[] {
  const result: Point[] = [];
  let travelled = 0;
  for (let i = 1; i < line.length && end > start; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const step = distance(a, b);
    if (step && travelled + step >= start && travelled <= end) {
      if (!result.length) result.push(mixPoint(a, b, clamp((start - travelled) / step)));
      result.push(mixPoint(a, b, clamp((end - travelled) / step)));
    }
    travelled += step;
  }
  return result;
}
