#!/usr/bin/env python3
"""Independent assembly of modal matrices, comparison with published measurements."""
import argparse
import json
import os
from pathlib import Path
import subprocess

os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np
from scipy import sparse
from scipy.integrate import trapezoid
from scipy.sparse.linalg import eigsh
from fit import FREQUENCIES, DAMPING

ROOT = Path(__file__).resolve().parents[1]
# Ducceschi et al., Applied Acoustics 220 (2024), tables 11 & 14.
MEASURED = np.array([52., 98., 310., 337., 398., 637.])
COMSOL = np.array([51., 100., 315., 335., 394., 629.])


def assembly(path):
    nx, ny, nz, lump = np.loadtxt(path, max_rows=1)
    nx, ny, nz = map(int, (nx, ny, nz))
    ke = np.loadtxt(path, skiprows=1)
    symmetry = np.max(abs(ke - ke.T)) / np.max(abs(ke))
    if symmetry > 1e-6:
        raise ValueError(f"Tangent asymétrique {symmetry}")
    # Ordering of the nodes follows sylva::Grid. The tangent was evaluated at rest.
    stride = np.array([1, nx+1, (ny+1)*(nx+1)])
    origin = np.indices((nx, ny, nz)).reshape((3, -1)).T @ stride
    corner = ((np.arange(8)[:, None] >> np.arange(3)) & 1) @ stride
    nodes = origin[:, None] + corner
    dofs = (nodes[:, :, None]*3 + np.arange(3)).reshape(-1, 24)
    row = np.repeat(dofs, 24, axis=1).ravel()
    col = np.tile(dofs, (1, 24)).ravel()
    data = np.tile((ke + ke.T).ravel()*.5, len(dofs))
    K = sparse.coo_matrix((data, (row, col))).tocsr()
    M = np.bincount(dofs.ravel())*lump
    return K, M, nx, ny, nz


def modes(path):
    K, M, nx, ny, _ = assembly(path)
    fixed = (np.arange(K.shape[0]) // (3*(nx+1))) % (ny+1) == 0
    free = np.flatnonzero(~fixed)
    K = K[free, :][:, free].tocsc()
    eig, vec = eigsh(K, M=sparse.diags(M[free], format="csc"), k=10,
                     sigma=0., which="LM", v0=np.random.default_rng(42).normal(size=len(free)))
    # Select bending modes by mass-weighted transverse participation.
    z = (free % 3 == 2)
    fraction = (vec[z]**2 * M[free][z, None]).sum(axis=0)
    freq = np.sqrt(eig[fraction > .5])[:6]/(2*np.pi)
    if len(freq) != 6:
        raise ValueError("Nombre de modes de flexion insuffisant")
    return freq



def double_cantilever(path, level):
    """Quasi-static crack growth under displacement control, two symmetry planes.

    Statically condense the 3-D FE bulk to the opening DOFs of the bonded
    plane and to one prescribed displacement at the pin. This is separate
    from the explicit transient integrator used for the door.
    """
    K, _, nx, ny, nz = assembly(path / f"DCB{level}.txt")
    idx = np.arange(K.shape[0]).reshape(nz+1, ny+1, nx+1, 3)
    # x=0: opening symmetry, z=0: width symmetry, y along the grain.
    start = round(ny*.11/.30)  # pin at 10 mm, crack length from pin 100 mm
    seam = idx[:, start:, 0, 0].ravel()
    pin = idx[:, ny//30, nx//2, 0]
    anchors = np.r_[idx[0, :, :, 2].ravel(), idx[0, ny//30, nx//2, 1]]
    keep = np.r_[seam, pin]
    free = np.setdiff1d(np.arange(K.shape[0]), np.r_[anchors, keep])
    solve = sparse.linalg.splu(K[free, :][:, free].tocsc())
    coupling = K[free, :][:, keep]
    schur = K[keep, :][:, keep].toarray()
    for i in range(0, len(keep), 16):
        schur[:, i:i+16] -= coupling.T @ solve.solve(coupling[:, i:i+16].toarray())
    schur = .5*(schur + schur.T)
    A = schur[:-len(pin), :-len(pin)]
    b = schur[:-len(pin), -len(pin):].sum(axis=1)
    c = schur[-len(pin):, -len(pin):].sum()

    # Tensor product Gauss integration of the interface. Shape functions map
    # one half of the relative opening to each quadrature point.
    def interp(n):
        r = (1-1/np.sqrt(3))/2
        data = np.tile([1-r, r, r, 1-r], n)
        ids = (np.arange(n)[:, None]+[0, 1, 0, 1]).ravel()
        return sparse.csr_matrix((data, ids, np.arange(2*n+1)*2), shape=(2*n, n+1))

    N = sparse.kron(interp(nz), interp(ny-start), format="csr")
    area = (.010/nz)*(.300/ny)/4
    gap, stress, _, _ = np.loadtxt(path/"bond.csv", skiprows=1, delimiter=",").T
    slope = np.diff(stress)/np.diff(gap)
    # Reconstruct the kink of the piecewise-linear C++ law, without smoothing
    # it over a Newton step. The elastic unloading slope follows max opening.
    k = slope[0]
    soft = slope[len(slope)//2]
    end = gap[1000] - stress[1000]/soft
    peak = -soft*end/(k-soft)
    history = np.full(N.shape[0], peak)
    u = np.zeros(len(seam))
    response = []
    for load in np.linspace(0, .010, 201):
        amplitude = load/2
        for it in range(60):
            opening = 2*(N @ u)
            trial = np.maximum(history, opening)
            secant = np.maximum(0, soft*(trial-end)/trial)
            modulus = np.where(opening < 0, k, secant)
            tangent = np.where((opening > history) & (opening < end), soft, modulus)
            R = A @ u + b*amplitude + N.T @ (area*modulus*opening)
            if np.linalg.norm(R) < 1e-6:
                break
            J = A + (N.T @ N.multiply((2*area*tangent)[:, None])).toarray()
            du = np.linalg.solve(J, -R)
            # Backtrack if the active set changes too much in one step.
            for j in range(12):
                z = u+du
                g = 2*(N @ z)
                h = np.maximum(history, g)
                m = np.where(g < 0, k, np.maximum(0, soft*(h-end)/h))
                residual = A @ z + b*amplitude + N.T @ (area*m*g)
                if np.linalg.norm(residual) < np.linalg.norm(R):
                    break
                du *= .5
            u += du
        else:
            raise RuntimeError(f"DCB: échec de Newton à {load*1000:.3f} mm")
        history = trial
        force = 2*(c*amplitude + b @ u)
        response.append((load*1e3, force, area*2*np.sum(history >= end)*1e6))
    result = np.array(response)
    np.savetxt(path/f"dcb{level}.csv", result, delimiter=",",
               header="opening_mm,force_N,failed_mm2", comments="")
    peak_disp, peak_force, _ = result[result[:, 1].argmax()]
    print(f"DCB {nx}×{ny}×{nz} (quart)   pic {peak_force:.1f} N à {peak_disp:.2f} mm   "
          f"F(8 mm) {result[160, 1]:.1f} N")
    return dict(peak_mm=peak_disp, peak_N=peak_force, at8mm_N=result[160, 1])


def compare(path):
    lab = np.loadtxt(ROOT / "data/aalto.csv", delimiter=",", skiprows=1)
    sim = np.loadtxt(path / "compression.csv", delimiter=",", skiprows=1)
    h = np.array([80.85, 80.76, 80.76])
    area = np.array([40.89*39.85, 40.83*40.80, 40.92*40.33])
    observed = 1000*lab[:, 1:]/area
    predicted = np.interp(lab[:, :1]/h, sim[:, 0], sim[:, 1])
    metrics = {}
    for mm in (12., 19.95):
        use = lab[:, 0] <= mm
        err = predicted[use] - observed[use]
        rms = np.sqrt((err**2).mean(axis=0))
        bias = trapezoid(err, lab[use, 0], axis=0)/trapezoid(observed[use], lab[use, 0], axis=0)
        metrics[str(mm)] = dict(rmse_MPa=rms.tolist(), work_bias_pct=(100*bias).tolist())
        print(f"Compression 0–{mm:g} mm   RMSE (MPa) {rms.round(4)}   erreur travail (%) {(100*bias).round(2)}")
    return metrics


def damping(path):
    table = np.loadtxt(path/"damping.csv", delimiter=",", skiprows=1)
    values = dict(table)
    result = []
    for label, frequencies, targets in zip(("ajustement", "contrôle"), FREQUENCIES, DAMPING):
        prediction = np.array([values[f] for f in frequencies])
        rmse = float(np.sqrt(np.mean((prediction-targets)**2)))
        print(f"Amortissement · {label}   RMSE ζ {rmse:.6f}")
        result.append(dict(Hz=frequencies.tolist(), zeta=prediction.tolist(),
                           reference=targets.tolist(), rmse=rmse))
    return result


def run(exe, path):
    subprocess.run([str(exe.resolve()), "calibration", "--out", str(path)], check=True)
    compression = compare(path)
    print("Plaque en console · fréquences en Hz")
    print("Essai     ", MEASURED)
    print("COMSOL    ", COMSOL)
    modal = []
    for level in range(1, 5):
        freq = modes(path / f"K{level}.txt")
        dev = 100*(freq/MEASURED-1)
        print(f"{6*level:2}×{12*level}×{level}   ", freq.round(2), f"  écart absolu moyen {abs(dev).mean():.3f} %")
        modal.append(dict(Hz=freq.tolist(), error_pct=dev.tolist()))
    fracture = [double_cantilever(path, level) for level in range(1, 4)]
    result = dict(compression=compression, modes=modal, dcb=fracture, damping=damping(path),
                  measured_Hz=MEASURED.tolist(),
                  reference_FE_Hz=COMSOL.tolist())
    (path/"metrics.json").write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--exe", type=Path, default=ROOT/"build/wood")
    parser.add_argument("--out", type=Path, default=ROOT/"runs/calibration")
    args = parser.parse_args()
    run(args.exe, args.out)
