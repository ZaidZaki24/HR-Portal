import { describe, expect, it } from "vitest";

import { elbowPath, layoutTree, pathToRoot } from "./graph-layout";

const tree: Record<string, string[]> = {
  root: ["a", "b"],
  a: ["a1", "a2", "a3"],
  b: ["b1"],
};

function lay(open: string[], roots = ["root"]) {
  return layoutTree({
    roots,
    open: new Set(open),
    childrenOf: (id) => tree[id],
    nodeWidth: 100,
    nodeHeight: 50,
    gapX: 20,
    gapY: 40,
  });
}

describe("layoutTree", () => {
  it("shows only the root while nothing is open", () => {
    const layout = lay([]);
    expect(layout.nodes).toEqual([{ id: "root", x: 0, y: 0, depth: 0 }]);
    expect(layout.links).toEqual([]);
  });

  it("puts leaves side by side and centres parents over their children", () => {
    const layout = lay(["root", "a", "b"]);
    const at = Object.fromEntries(layout.nodes.map((n) => [n.id, n]));
    expect([at.a1.x, at.a2.x, at.a3.x, at.b1.x]).toEqual([0, 120, 240, 360]);
    expect(at.a.x).toBe(120);
    expect(at.b.x).toBe(360);
    expect(at.root.x).toBe(240);
    expect(at.a1.y).toBe(180);
    expect(layout.height).toBe(230);
  });

  it("never lets two nodes on one level overlap", () => {
    const layout = lay(["root", "a", "b"]);
    for (const depth of [0, 1, 2]) {
      const xs = layout.nodes
        .filter((n) => n.depth === depth)
        .map((n) => n.x)
        .sort((p, q) => p - q);
      for (let i = 1; i < xs.length; i++) {
        expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(100);
      }
    }
  });

  it("draws a collapsed branch as one node", () => {
    const layout = lay(["root"]);
    expect(layout.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "root"]);
  });

  it("lays several roots side by side", () => {
    const layout = lay([], ["root", "other"]);
    expect(layout.nodes.map((n) => [n.id, n.x])).toEqual([
      ["root", 0],
      ["other", 120],
    ]);
  });

  it("draws a node reached twice only once", () => {
    const looped = layoutTree({
      roots: ["x"],
      open: new Set(["x", "y"]),
      childrenOf: (id) => ({ x: ["y"], y: ["x"] })[id],
      nodeWidth: 10,
      nodeHeight: 10,
      gapX: 0,
      gapY: 0,
    });
    expect(looped.nodes.map((n) => n.id)).toEqual(["y", "x"]);
  });
});

describe("pathToRoot", () => {
  it("lists the node and everything above it, top first", () => {
    const { parentOf } = lay(["root", "a"]);
    expect(pathToRoot("a2", parentOf)).toEqual(["root", "a", "a2"]);
    expect(pathToRoot("root", parentOf)).toEqual(["root"]);
  });
});

describe("elbowPath", () => {
  it("is a straight drop when the child is right below", () => {
    expect(elbowPath(50, 0, 50, 90)).toBe("M50 0V90");
  });

  it("turns twice through a shared bus otherwise", () => {
    const d = elbowPath(0, 0, 100, 80);
    expect(d.startsWith("M0 0V26")).toBe(true);
    expect(d.endsWith("V80")).toBe(true);
  });
});
