"""Stopping rules for verified, ordered samples. Never infer physical convergence."""
import math
from statistics import fmean, stdev

MESH = ('cutoff', 'density-cutoff', 'k-grid')
CELL = ('volume', 'isotropic', 'strain-a', 'strain-b', 'strain-c', 'biaxial-ab', 'ca-ratio')
MD = ('velocity-seed', 'target-temperature')
UNITS = {'energy': 'eV/atom', 'tempK': 'K', 'pressureBar': 'bar', 'potentialEnergyEv': 'eV'}


def number(value):
    return type(value) in (int, float) and abs(value) < 2**53 and math.isfinite(value)


def quadratic(x, y, volume_per_atom=None):
    # Local quadratic interpolation of E(x), not a bulk equation of state extrapolation.
    if len(x) < 5 or len(x) != len(y) or len(set(x)) < len(x):
        return {'fit': 'insufficient'}
    # Fit differences, not the large, arbitrary absolute energy of the cell.
    # A flat series on an asymmetric grid can otherwise acquire a false minimum.
    resolution = 8 * max(math.ulp(value) for value in y)
    baseline = min(y)
    y = [value - baseline for value in y]
    if max(y) <= resolution:
        return {'fit': 'unresolved'}
    center, scale = fmean(x), max(x) - min(x)
    z = [(a - center) / scale for a in x]
    m = [[math.fsum(t**(i+j) for t in z) for j in range(3)] +
         [math.fsum(b*t**i for t, b in zip(z, y))] for i in range(3)]
    for i in range(3):
        k = max(range(i, 3), key=lambda r: abs(m[r][i]))
        m[i], m[k] = m[k], m[i]
        if abs(m[i][i]) < 1e-12:
            return {'fit': 'ill-conditioned'}
        m[i] = [a/m[i][i] for a in m[i]]
        for k in range(3):
            if k != i:
                m[k] = [a-m[k][i]*b for a,b in zip(m[k], m[i])]
    c, b, a = (row[-1] for row in m)
    if a <= 0:
        return {'fit': 'non-convex'}
    optimum = center - scale*b/(2*a)
    if min(y[x.index(min(x))], y[x.index(max(x))]) <= resolution or not min(x) < optimum < max(x):
        return {'fit': 'unbracketed'}
    rmse = math.sqrt(fmean((a*t*t + b*t + c - value)**2 for t,value in zip(z, y)))
    result = {'fit': 'quadratic', 'minimumAt': optimum, 'rmseEvPerAtom': rmse}
    if number(volume_per_atom) and volume_per_atom > 0 and optimum > -100:
        # x is the volume change in percent, z=(x-center)/scale.
        # B = V d²(E/atom)/d(V/atom)². 1 eV/Å³ = 160.2176634 GPa.
        volume = volume_per_atom * (1 + optimum/100)
        factor = 100/scale/volume_per_atom
        modulus = volume * 2*a * factor * factor * 160.2176634
        if not math.isfinite(modulus) or modulus <= 0:
            return {'fit': 'ill-conditioned'}
        result.update(volumePerAtomA3=volume, bulkModulusGPa=modulus)
    return result


def reference_volume(cell):
    if not cell or cell.get('periodic') != [True,True,True]:
        return None
    a,b,c = cell['vectors']
    volume = abs(sum(a[i]*(b[(i+1)%3]*c[(i+2)%3]-b[(i+2)%3]*c[(i+1)%3]) for i in range(3)))
    return volume if number(volume) and volume > 1e-9 else None


def evaluate(axis, rows, tolerance, cell=None):
    if not rows or any(not number(r.get('value')) or not number(r.get('x')) for r in rows):
        return {'status': 'missing-evidence'}
    if any(r.get('warning') for r in rows):
        return {'status': 'review-warnings'}
    x, y = [r['x'] for r in rows], [r['value'] for r in rows]
    result = {'status': 'recorded', 'delta': y[-1] - y[0]}
    if axis in MESH:
        if any(a >= b for a, b in zip(x, x[1:])):
            return {'status': 'unordered'}
        if len(y) >= 3:
            spread = max(y[-3:]) - min(y[-3:])
            result.update(spread=spread, status='within-tolerance' if spread <= tolerance else 'outside-tolerance')
    if axis in CELL:
        volume = reference_volume(cell) if axis == 'volume' else None
        atoms = rows[0].get('atoms')
        per_atom = volume/atoms if volume and type(atoms) is int and atoms > 0 else None
        result.update(quadratic(x, y, per_atom))
        if result.get('fit') == 'quadratic':
            result['fitQuality'] = 'within-tolerance' if result['rmseEvPerAtom'] <= tolerance else 'check-residuals'
            if result['fitQuality'] != 'within-tolerance':
                result.pop('bulkModulusGPa', None)
    if axis == 'velocity-seed':
        if len(set(x)) != len(y):
            return {'status': 'duplicate-seed'}
        if len(y) >= 3:
            result.update(mean=fmean(y), standardError=stdev(y) / math.sqrt(len(y)))
    return result
