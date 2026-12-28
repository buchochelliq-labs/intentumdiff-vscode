/**
 * Where the boxes and arrows of the impact graph go. A box's column is its distance from the
 * nearest change, so an arrow leads to the next column, stays in its own or goes back; it never
 * passes behind a column in between. Kept free of the `vscode` module, like impactGraph.ts.
 */
import { importFails, type ImpactGraph, type ImpactNode, type ImpactUse } from "./impactGraph";

export const BOX = { width: 260, height: 46, columnGap: 90, rowGap: 14 };
/** More boxes than this are not readable as a drawing; the list has them all. */
export const MAX_BOXES = 150;
/** The most boxes shown before anyone unfolds one. */
const COMFORTABLE = 40;

export interface DiagramBox {
  node: ImpactNode;
  step: number;
  x: number;
  y: number;
  height: number;
  /** The nearest use that leads here; none for a change. */
  use?: ImpactUse;
  /** It imports a name that is gone. */
  fails: boolean;
  /** How many other places use it. */
  users: number;
  /** Its users are not drawn from here. */
  folded: boolean;
}

export interface DiagramArrow {
  from: number;
  to: number;
  fails: boolean;
}

export interface Diagram {
  boxes: DiagramBox[];
  arrows: DiagramArrow[];
  width: number;
  height: number;
  /** Unfolded places that did not fit in {@link MAX_BOXES}. */
  left: number;
}

export interface DiagramOptions {
  /** Which boxes someone folded or unfolded. */
  folded?: (id: string) => boolean | undefined;
  /** What an opened box needs below its title. */
  extraHeight?: (id: string) => number;
}

/** What the change deleted, renamed or re-signed and something else uses. */
export function usedChanges(graph: ImpactGraph): ImpactNode[] {
  return graph.changed.filter((node) => usersOf(graph, node.id).length > 0);
}

function usersOf(graph: ImpactGraph, id: string): ImpactUse[] {
  return graph.usesOf(id).filter((use) => use.node.id !== id);
}

/** Every place that can be reached without passing a folded one, nearest first. */
function reach(graph: ImpactGraph, folded: (id: string) => boolean): DiagramBox[] {
  // The use that breaks is the one to show, whichever change leads to its place first.
  const broken = new Map(graph.changed.flatMap((node) => usersOf(graph, node.id)).filter(importFails).map((use) => [use.node.id, use]));
  const box = (node: ImpactNode, step: number, use?: ImpactUse): DiagramBox => {
    const users = new Set(usersOf(graph, node.id).map((user) => user.node.id)).size;
    return { node, step, x: 0, y: 0, height: BOX.height, use, fails: use !== undefined && importFails(use), users, folded: users > 0 && folded(node.id) };
  };
  const boxes = usedChanges(graph).map((node) => box(node, 0));
  const met = new Set(boxes.map(({ node }) => node.id));
  for (const { node, step, folded: closed } of boxes) {
    for (const use of closed ? [] : usersOf(graph, node.id)) {
      if (!met.has(use.node.id)) {
        met.add(use.node.id);
        boxes.push(box(use.node, step + 1, broken.get(use.node.id) ?? use));
      }
    }
  }
  return boxes;
}

/** The places folded at first, so that a large graph opens with its nearest steps. */
function foldedAtFirst(graph: ImpactGraph): Set<string> {
  const all = reach(graph, () => false);
  let steps = all.at(-1)?.step ?? 0;
  while (steps > 1 && all.filter((box) => box.step <= steps).length > COMFORTABLE) steps -= 1;
  return new Set(all.filter((box) => box.step >= steps && box.users > 0 && steps < (all.at(-1)?.step ?? 0)).map((box) => box.node.id));
}

export function layOut(graph: ImpactGraph, options: DiagramOptions = {}): Diagram {
  const first = foldedAtFirst(graph);
  const all = reach(graph, (id) => options.folded?.(id) ?? first.has(id));
  const boxes = all.slice(0, MAX_BOXES);
  const at = new Map(boxes.map((box, index) => [box.node.id, index]));
  const arrows: DiagramArrow[] = [];
  boxes.forEach((box, from) => {
    box.height += options.extraHeight?.(box.node.id) ?? 0;
    const drawn = new Map<number, DiagramArrow>();
    for (const use of box.folded ? [] : usersOf(graph, box.node.id)) {
      const to = at.get(use.node.id);
      if (to === undefined) continue;
      const arrow = drawn.get(to) ?? { from, to, fails: false };
      arrow.fails ||= importFails(use);
      if (!drawn.has(to)) arrows.push(arrow);
      drawn.set(to, arrow);
    }
  });
  place(boxes, arrows);
  return {
    boxes, arrows,
    // Room for arrows that turn back beside the last column.
    width: Math.max(0, ...boxes.map((box) => box.x + BOX.width)) + BOX.columnGap / 2,
    height: Math.max(0, ...boxes.map((box) => box.y + box.height)),
    left: all.length - boxes.length,
  };
}

/** Puts each box near the ones it is joined to, in an order that crosses few arrows. */
function place(boxes: DiagramBox[], arrows: DiagramArrow[]): void {
  const columns: DiagramBox[][] = [];
  const joined = new Map<DiagramBox, DiagramBox[]>(boxes.map((box) => [box, []]));
  for (const { from, to } of arrows) {
    joined.get(boxes[from])?.push(boxes[to]);
    joined.get(boxes[to])?.push(boxes[from]);
  }
  boxes.forEach((box, index) => {
    box.x = box.step * (BOX.width + BOX.columnGap);
    box.y = index;
    (columns[box.step] ??= []).push(box);
  });

  const settle = (column: DiagramBox[], beside: number): void => {
    const wanted = new Map(column.map((box) => {
      const others = (joined.get(box) ?? []).filter((other) => other.step === beside);
      return [box, others.length > 0 ? others.reduce((sum, other) => sum + other.y, 0) / others.length : box.y];
    }));
    const want = (box: DiagramBox): number => wanted.get(box) as number;
    column.sort((left, right) => want(left) - want(right) || left.y - right.y);
    let next = -Infinity;
    for (const box of column) {
      box.y = Math.max(want(box), next);
      next = box.y + box.height + BOX.rowGap;
    }
    // Pushing apart moves boxes down only, so the column goes back up by as much on average.
    const shift = column.reduce((sum, box) => sum + box.y - want(box), 0) / column.length;
    for (const box of column) box.y -= shift;
  };
  if (columns.length > 0) settle(columns[0], -1);
  for (let round = 0; round < 4; round += 1) {
    for (let step = 1; step < columns.length; step += 1) settle(columns[step], step - 1);
    for (let step = columns.length - 2; step >= 0; step -= 1) settle(columns[step], step + 1);
  }
  const top = Math.min(...boxes.map((box) => box.y));
  for (const box of boxes) box.y = Math.round(box.y - top);
}

/** An SVG path from the title of one box to the title of another. */
export function arrowPath(from: DiagramBox, to: DiagramBox): string {
  const [startX, startY, endY] = [from.x + BOX.width, from.y + BOX.height / 2, to.y + BOX.height / 2];
  if (to.x > from.x) {
    const bend = BOX.columnGap / 2;
    return `M${startX} ${startY} C${startX + bend} ${startY} ${to.x - bend} ${endY} ${to.x - 2} ${endY}`;
  }
  // Same column or back: round the right-hand side.
  const out = startX + BOX.columnGap / 2;
  // Below the middle, where the fold button of the other box is.
  const [endX, low] = [to.x + BOX.width + 2, endY + 14];
  return `M${startX} ${startY} C${out} ${startY} ${out} ${low} ${endX} ${low}`;
}
