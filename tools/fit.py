#!/usr/bin/env python3
"""Reproduce the two effective material fits. Never edits solver parameters."""
from pathlib import Path
import argparse
import hashlib
import numpy as np
from scipy.optimize import least_squares

ROOT = Path(__file__).resolve().parents[1]
# Merhar & Moutou Pitti (2025), untreated spruce A, RH 76% and 44%, LR then LT.
FREQUENCIES = np.array([[2686, 5833, 9038, 2658, 5618, 8617],
                        [2673, 5770, 9041, 2698, 5793, 9060]])
DAMPING = np.array([[.0063, .0078, .0088, .0056, .0080, .0096],
                    [.0050, .0056, .0074, .0050, .0070, .0080]])


def resample(book, dest):
    """Regenerate the distributed derivative from Zenodo's original workbook."""
    import openpyxl
    if hashlib.md5(book.read_bytes()).hexdigest() != "adf563b72de561e92245e3b90995fcc7":
        raise ValueError("Le classeur ne correspond pas à Zenodo 5721130, version 3")
    wb = openpyxl.load_workbook(book, read_only=True, data_only=True)
    records = np.array([[row[k] for k in (1, 2, 5, 6, 9, 10)]
                        for row in wb.active.iter_rows(min_row=12, values_only=True)], dtype=float)
    grid = np.arange(400)*.05
    values = []
    for j in range(3):
        x, y = records[:, j*2:j*2+2].T
        use = np.isfinite(y)
        values.append(np.interp(grid, np.maximum.accumulate(x[use]), y[use]))
    np.savetxt(dest, np.column_stack([grid]+values), fmt=["%.2f"]+["%.7g"]*3,
               delimiter=",", header="displacement_mm,force_1_kN,force_2_kN,force_3_kN", comments="")


def fit():
    data = np.loadtxt(ROOT / "data/aalto.csv", delimiter=",", skiprows=1)
    # First specimen only. Preload at the origin retained in the measurements.
    d, force = data[data[:, 0] <= 12, :2].T
    strain = d/80.85
    stress = force*1000/(39.85*40.89)
    p = np.linspace(0, .3, 10000)

    def residual(params):
        E, y0, q, b, H = params
        y = y0+q*(1-np.exp(-b*p))+H*p
        curve = np.interp(strain, np.r_[0, p+y/E], np.r_[0, y])
        return curve-stress

    res = least_squares(residual, [180, 1.3, 1.4, 170, 3], bounds=(0, np.inf))
    print("Compression (MPa)    E, Y0, Q, b, H =", res.x)
    times = np.array([.0015, .00016, .000013])
    s = 2j*np.pi*FREQUENCIES[0, :, None]*times

    def modal(weights):
        # Fixed slow arm. Two faster weights fitted to the six high-frequency observations.
        E = 1+np.sum(s/(1+s)*np.r_[.017, weights], axis=1)
        return .5*E.imag/E.real - DAMPING[0]

    res = least_squares(modal, [.012, .025], bounds=(0, .06))
    print("Maxwell             g2, g3 =", res.x)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xlsx", type=Path, help="Fichier Load-Disp History.xlsx, Zenodo 5721130")
    parser.add_argument("--dest", type=Path, default=ROOT/"data/aalto.csv")
    args = parser.parse_args()
    if args.xlsx:
        resample(args.xlsx, args.dest)
    fit()
