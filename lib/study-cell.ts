import { cellVolume, validateCell, type CellVectors } from './crystal-cell.ts';

export type StudyCell = { vectors: CellVectors; periodic: [boolean, boolean, boolean] };
export type CellTransform = { latticeScale?: number[]; cartesianDeformation?: CellVectors };

export function variesCell(axis: string) {
  return ['strain-a', 'strain-b', 'strain-c', 'biaxial-ab', 'isotropic', 'volume', 'ca-ratio',
    'shear-xy', 'shear-xz', 'shear-yz'].includes(axis);
}

// Preview and post-run verification must apply exactly the same transform.
export function deformCell({ vectors: sourceVectors, periodic }: StudyCell, axis: string, value: number) {
  if (!variesCell(axis) || !Number.isFinite(value) || cellVolume(validateCell(sourceVectors)) <= 0 ||
      periodic.length !== 3 || periodic.some(item => typeof item !== 'boolean')) throw Error('Invalid reference cell.');
  const transforms: CellTransform = {};
  const axes = axis === 'strain-a' ? [0] : axis === 'strain-b' ? [1] : axis === 'strain-c' ? [2] : axis === 'biaxial-ab' ? [0, 1] : [0, 1, 2];
  if (axis.startsWith('shear-') ? !periodic.every(Boolean) : axes.some(axis => !periodic[axis])) throw new Error('This deformation would change a nonperiodic/vacuum axis. Choose only periodic lattice axes; Cartesian shear requires a fully periodic reference.');
  let vectors: CellVectors;
  if (axis.startsWith('shear-')) {
    if (Math.abs(value) > 100) throw new Error('Use simple shear γ between −100% and 100%.');
    const gamma = value / 100;
    if (axis === 'shear-xy') {
      transforms.cartesianDeformation = [[1, gamma, 0], [0, 1, 0], [0, 0, 1]];
      vectors = sourceVectors.map(([x, y, z]) => [x + gamma * y, y, z]) as CellVectors;
    } else if (axis === 'shear-xz') {
      transforms.cartesianDeformation = [[1, 0, gamma], [0, 1, 0], [0, 0, 1]];
      vectors = sourceVectors.map(([x, y, z]) => [x + gamma * z, y, z]) as CellVectors;
    } else {
      transforms.cartesianDeformation = [[1, 0, 0], [0, 1, gamma], [0, 0, 1]];
      vectors = sourceVectors.map(([x, y, z]) => [x, y + gamma * z, z]) as CellVectors;
    }
  } else {
    if (value <= -100 || value > 100) throw new Error('Use a deformation above −100% and at most 100%; the cell must stay nonsingular.');
    const factor = 1 + value / 100;
    const scale = axis === 'volume' ? [Math.cbrt(factor), Math.cbrt(factor), Math.cbrt(factor)] : axis === 'ca-ratio' ? [factor ** (-1 / 3), factor ** (-1 / 3), factor ** (2 / 3)] : [0, 1, 2].map(axis => axes.includes(axis) ? factor : 1);
    transforms.latticeScale = scale;
    vectors = sourceVectors.map((vector, axis) => vector.map(component => component * scale[axis])) as CellVectors;
  }
  return { vectors, transforms };
}
