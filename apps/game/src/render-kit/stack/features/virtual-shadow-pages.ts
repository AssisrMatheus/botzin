// spec: docs/modern-rendering/lighting-shadows.md#virtual-shadow-pages

/** Width and height of one physical depth page. */
export const PAGE_TEXELS = 128;

/** The atlas holds a four-by-four window into an unbounded virtual page grid. */
export const POOL_SIDE = 4;

/** Toroidal page address, including world coordinates on the negative side of either light-space axis. */
export const pageSlot = (x: number, y: number) =>
  (((y % POOL_SIDE) + POOL_SIDE) % POOL_SIDE) * POOL_SIDE +
  (((x % POOL_SIDE) + POOL_SIDE) % POOL_SIDE);

/** Residency for one light projection. The page coordinates distinguish virtual pages sharing an atlas slot. */
export class VirtualShadowPages {
  private readonly x = new Float64Array(POOL_SIDE * POOL_SIDE);
  private readonly y = new Float64Array(POOL_SIDE * POOL_SIDE);

  /** The cache initially owns no pages. */
  constructor() {
    this.invalidate();
  }

  /** A new light projection or caster set makes every depth page stale. */
  invalidate() {
    this.x.fill(Number.NaN);
  }

  /** Requests the nearest missing page in the window about (u,v), expressed in virtual page units. */
  request(
    u: number,
    v: number,
    draw: (x: number, y: number, slot: number) => void
  ) {
    const startX = Math.round(u) - POOL_SIDE / 2;
    const startY = Math.round(v) - POOL_SIDE / 2;
    let nearest = Infinity;
    let pageX = 0;
    let pageY = 0;
    let slot = -1;
    for (let y = startY; y < startY + POOL_SIDE; y += 1) {
      for (let x = startX; x < startX + POOL_SIDE; x += 1) {
        const index = pageSlot(x, y);
        if (this.x[index] === x && this.y[index] === y) continue;
        const d = (x + 0.5 - u) ** 2 + (y + 0.5 - v) ** 2;
        if (d < nearest) {
          nearest = d;
          pageX = x;
          pageY = y;
          slot = index;
        }
      }
    }
    if (slot >= 0) {
      draw(pageX, pageY, slot);
      this.x[slot] = pageX;
      this.y[slot] = pageY;
    }
  }
}
