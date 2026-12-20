/**
 * A top-down tidy tree for the organisation graph (A-78), after the
 * prototype's layout: leaves sit side by side in visiting order; a parent is
 * centred over its first and last child. Several roots sit side by side
 * (a forest). Pure, so it is tested without a browser.
 */

export type LayoutInput = {
  roots: string[];
  /** Expanded nodes; others show no children even if they have some. */
  open: ReadonlySet<string>;
  /** The node's children as loaded; undefined while not loaded. */
  childrenOf: (id: string) => readonly string[] | undefined;
  nodeWidth: number;
  nodeHeight: number;
  /** Horizontal space between neighbouring nodes. */
  gapX: number;
  /** Vertical space between levels. */
  gapY: number;
};

export type Placed = { id: string; x: number; y: number; depth: number };

export type Layout = {
  nodes: Placed[];
  /** Parent and child, for every drawn connector. */
  links: [string, string][];
  width: number;
  height: number;
  parentOf: ReadonlyMap<string, string>;
};

export function layoutTree(input: LayoutInput): Layout {
  const { roots, open, childrenOf, nodeWidth, nodeHeight, gapX, gapY } = input;
  const nodes: Placed[] = [];
  const links: [string, string][] = [];
  const parentOf = new Map<string, string>();
  const seen = new Set<string>();
  let cursor = 0;
  let maxDepth = 0;

  function walk(id: string, depth: number): number {
    // A node reached twice (bad data) is drawn once only.
    seen.add(id);
    maxDepth = Math.max(maxDepth, depth);
    const y = depth * (nodeHeight + gapY);
    const kids = open.has(id)
      ? (childrenOf(id) ?? []).filter((kid) => !seen.has(kid))
      : [];
    if (kids.length === 0) {
      const x = cursor;
      cursor += nodeWidth + gapX;
      nodes.push({ id, x, y, depth });
      return x;
    }
    const xs = kids.map((kid) => {
      parentOf.set(kid, id);
      links.push([id, kid]);
      return walk(kid, depth + 1);
    });
    const x = (xs[0] + xs[xs.length - 1]) / 2;
    nodes.push({ id, x, y, depth });
    return x;
  }

  for (const root of roots) {
    if (!seen.has(root)) walk(root, 0);
  }
  return {
    nodes,
    links,
    width: Math.max(cursor - gapX, nodeWidth),
    height: maxDepth * (nodeHeight + gapY) + nodeHeight,
    parentOf,
  };
}

/** The node and everything above it, top first: the line of sight. */
export function pathToRoot(
  id: string,
  parentOf: ReadonlyMap<string, string>,
): string[] {
  const path = [id];
  let current = parentOf.get(id);
  while (current !== undefined && !path.includes(current)) {
    path.unshift(current);
    current = parentOf.get(current);
  }
  return path;
}

/**
 * A rounded elbow from a parent's bottom centre to a child's top centre:
 * down to a shared bus, across, and down again.
 */
export function elbowPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string {
  if (Math.abs(x1 - x2) < 0.5) return `M${x1} ${y1}V${y2}`;
  const mid = y1 + (y2 - y1) / 2;
  const dir = x2 > x1 ? 1 : -1;
  const r = Math.min(14, Math.abs(x2 - x1) / 2, (y2 - y1) / 2);
  return (
    `M${x1} ${y1}V${mid - r}` +
    `Q${x1} ${mid} ${x1 + dir * r} ${mid}` +
    `H${x2 - dir * r}` +
    `Q${x2} ${mid} ${x2} ${mid + r}V${y2}`
  );
}
