export interface Rect { x: number; y: number; w: number; h: number }

/** A curve between the facing sides of two boxes. */
export function connect(a: Rect, b: Rect): string {
  const horizontal = b.x >= a.x + a.w || a.x >= b.x + b.w;
  if (horizontal) {
    const right = b.x >= a.x + a.w;
    const [x1, x2] = right ? [a.x + a.w, b.x] : [a.x, b.x + b.w];
    const [y1, y2] = [a.y + a.h / 2, b.y + b.h / 2];
    const mid = (x1 + x2) / 2;
    return `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
  }
  const down = b.y >= a.y + a.h;
  const [y1, y2] = down ? [a.y + a.h, b.y] : [a.y, b.y + b.h];
  const [x1, x2] = [a.x + a.w / 2, b.x + b.w / 2];
  const mid = (y1 + y2) / 2;
  return `M${x1} ${y1} C${x1} ${mid} ${x2} ${mid} ${x2} ${y2}`;
}
