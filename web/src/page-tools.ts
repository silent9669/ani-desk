export type Bubble = { x: number; y: number; w: number; h: number; text: string };

// Tall Japanese bubbles are too narrow for Latin text, so widen them around
// their center and pick the largest type that fills the same area.
export function bubbleBox(b: Bubble, [width, height]: [number, number]) {
  const area = b.w * width * b.h * height;
  const font = Math.max(
    width * 0.016,
    Math.min(width * 0.034, Math.sqrt(area / (b.text.length * 0.75))),
  );
  const w = Math.min(width, Math.max(b.w * width, font * 6) + font);
  const rows = Math.ceil((b.text.length * font * 0.56) / (w - font)) + 1;
  const h = Math.max(b.h * height, rows * font * 1.2) + font * 0.5;
  const middle = (at: number, size: number, box: number, limit: number) =>
    Math.max(0, Math.min(limit - box, (at + size / 2) * limit - box / 2));
  return {
    font,
    frame: {
      x: middle(b.x, b.w, w, width),
      y: middle(b.y, b.h, h, height),
      width: w,
      height: h,
    },
  };
}
