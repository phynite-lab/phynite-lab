import type { PhyniteStructure } from './phynite-api';
import type { ProjectWorkflow } from './project-workflow';
import { createWorkflowModule } from './workflow-module-factory.ts';
import { structureFormula } from './structure-formula.ts';
import { cellVectorsFromLattice, parseStructureText, type ParsedStructure } from './structure-parsers.ts';

export type MaterialProject = { id: string; name: string; href: string };
export type SavedMaterial = PhyniteStructure & { project: MaterialProject };
export type MaterialSort = { key: 'name' | 'atomCount' | 'project' | 'updatedAt'; descending: boolean };
type Source = { filename: string; content: string; sha256: string };
export type MaterialDocument = ParsedStructure & {
  periodic?: [boolean, boolean, boolean];
  sourceData?: Source;
  geometryProvenance?: Array<Record<string, unknown>>;
};

export function sortedMaterials(list: SavedMaterial[], search: string, sort: MaterialSort) {
  const query = search.trim().toLowerCase();
  const value = (row: SavedMaterial) => {
    if (sort.key === 'project') return row.project.name;
    if (sort.key === 'updatedAt') return Date.parse(row.updatedAt) || 0;
    return row[sort.key];
  };
  return list.filter(row => [row.name, row.formula, row.project.name].some(field => field?.toLowerCase().includes(query))).sort((a,b) => {
    const left = value(a), right = value(b);
    const diff = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' });
    return (sort.descending ? -diff : diff) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
}

export async function readMaterialFile(file: File) {
  if (file.size > 5_000_000) throw new Error('Choose a structure file smaller than 5 MB.');
  const bytes = await file.arrayBuffer();
  // Keep the BOM, original newlines and precision in the evidence. Never store an OS path.
  const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const structure = parseStructureText(content.replace(/^\uFEFF/, ''), file.name);
  const formula = structureFormula(structure.atoms);
  if (!formula) throw new Error('Check the element names and occupancies.');
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
  const source = { kind: 'local-file', filename: file.name, content, sha256 };
  const payload = { ...structure, formula, source: 'Local file', periodic: structure.lattice.periodic, geometryProvenance: [source] };
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 5_000_000) throw new Error('The structure and its source exceed the 5 MB project input limit.');
  return { payload, source };
}

export function unpackMaterial(input: { structure: MaterialDocument | null; text: string | null; filename: string; sha256: string }, expectedSha?: string) {
  if (expectedSha && expectedSha !== input.sha256) throw new Error('Structure checksum changed. Reload the saved materials.');
  const document = input.structure ?? parseStructureText(input.text ?? '', input.filename) as MaterialDocument;
  cellVectorsFromLattice(document.lattice);
  if (!document.atoms.length || document.atoms.some(atom => ![atom.x,atom.y,atom.z].every(Number.isFinite))) throw new Error('Invalid atomic positions.');
  const periodic = document.periodic ?? document.lattice.periodic;
  const lattice = { ...document.lattice, periodic };
  const original = document.sourceData ?? document.geometryProvenance?.find(item => item.kind === 'local-file');
  const source = original && typeof original.filename === 'string' && typeof original.content === 'string' && typeof original.sha256 === 'string'
    ? { filename: original.filename, content: original.content, sha256: original.sha256 }
    : { filename: input.filename, content: input.text ?? JSON.stringify(document, null, 2), sha256: input.sha256 };
  return { atoms: document.atoms, lattice, source, inputSha: input.sha256 };
}

export function hasMaterialNode(workflow: ProjectWorkflow, id: string) {
  return workflow.nodes.some(node => node.kind === 'structure' && node.resources.some(ref => ref.kind === 'structure' && !ref.deviceOnly && ref.id === id));
}

/** Attach a checksum-pinned reference on request. The editor loads the input from the project. */
export function attachMaterial(workflow: ProjectWorkflow, material: PhyniteStructure, sha256: string) {
  if (material.projectId !== workflow.projectId || !sha256 || material.sha256 && material.sha256 !== sha256) throw new Error('Structure does not match this project or checksum.');
  if (hasMaterialNode(workflow, material.id)) return workflow;
  const node = createWorkflowModule(workflow, 'structure', { name: material.name });
  node.configuration = { formula: material.formula };
  node.resources = [{ kind: 'structure', id: material.id, sha256 }];
  return { ...workflow, nodes: [...workflow.nodes, node] };
}
