import type { NodeSpec, Patch } from "./musical-session";
import { controlTop, type MusicalVisual, type Workload } from "./workload";

/** Project an accepted core snapshot and its catalog into the existing scene.
 * This is a read-only visual representation, not a document owner or musical
 * validator. Fail closed on missing identities rather than inventing ports.
 * Allocates only at import/projection time. Node indices are local to it.
 */
export function projectMusicalPatch(patch: Patch, catalog: readonly NodeSpec[]): Workload {
  const specs = new Map(catalog.map(spec => [spec.kind, spec]));
  const indices = new Map<string, number>();
  const nodes: MusicalVisual[] = [];
  const ports: Workload["ports"][number][] = [];
  for (const node of patch.nodes) {
    const spec = specs.get(node.kind);
    if (!spec || indices.has(node.id)) throw new Error("Cannot project node " + node.id);
    indices.set(node.id, nodes.length);
    nodes.push({
      id: node.id, kind: node.kind,
      inputs: spec.inputs.map(port => port.id),
      outputs: spec.outputs.map(port => port.id),
      controls: spec.parameters.map(parameter => ({
        id: parameter.id, min: parameter.min, max: parameter.max,
        value: node.parameters[parameter.id] ?? parameter.default,
      })),
    });
    ports.push({
      inputs: spec.inputs.map(port => ({
        signal: port.signal, cardinality: port.modulation ? "multiple" : "single",
      })),
      outputs: spec.outputs.map(port => port.signal),
    });
  }
  const edges = patch.connections.map(connection => {
    const from = indices.get(connection.from.node), to = indices.get(connection.to.node);
    if (from === undefined || to === undefined) throw new Error("Cannot project connection node");
    const fromPort = nodes[from].outputs.indexOf(connection.from.port);
    const toPort = nodes[to].inputs.indexOf(connection.to.port);
    if (fromPort < 0 || toPort < 0) throw new Error("Cannot project connection port");
    return { from, to, fromPort, toPort };
  });
  // Uniform column width; independent row heights keep nodes nonoverlapping.
  const columns = 3;
  const heights = nodes.map(node => controlTop(node) + node.controls.length * 28 + 12);
  const positions: Workload["positions"][number][] = [];
  let y = 0;
  let width = 1, height = 1;
  for (let start = 0; start < nodes.length; start += columns) {
    let rowHeight = 0;
    for (let i = start; i < Math.min(start + columns, nodes.length); i++) {
      const x = (i - start) * 300;
      positions.push({ x, y, width: 240, height: heights[i] });
      rowHeight = Math.max(rowHeight, heights[i]);
      width = Math.max(width, x + 240);
    }
    height = y + rowHeight;
    y += rowHeight + 44;
  }
  return { positions, edges, ports, musical: nodes, dynamic: false, width, height };
}
