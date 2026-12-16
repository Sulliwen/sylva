#!/usr/bin/env python3
"""Compare mesh refinement and time step reduction on the same physical test."""
import argparse
import csv
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def study(exe, out, scene, levels, threads, duration):
    rows = []
    for level in levels:
        for cfl in (.48, .24):
            folder = out / f"{scene}-L{level}-cfl{cfl:.2f}"
            command = [str(exe.resolve()), scene, "--level", str(level), "--threads", str(threads),
                       "--cfl", str(cfl), "--frames", "0", "--no-vtk", "--out", str(folder)]
            if duration is not None:
                command.extend(["--ms", str(duration)])
            subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
            meta = json.loads((folder/"run.json").read_text())
            with (folder/"history.csv").open() as f:
                last = list(csv.DictReader(f))[-1]
            row = dict(level=level, cfl=cfl, cells=meta["cells"], dt_us=meta["dt"]*1e6,
                       peak_N=meta["peakForce_N"], displacement_mm=float(last["probe_z_m"])*1e3,
                       error_pct=100*meta["maxError_J"]/meta["initialEnergy"], min_J=meta["minJ"],
                       fracture_J=float(last["fracture_J"]), detached_g=1000*meta["detachedMass"])
            print("  ".join(f"{k}={v:.6g}" for k, v in row.items()), flush=True)
            rows.append(row)
    with (out / f"{scene}.csv").open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scene", choices=["slam", "pad", "dent", "panel", "punch", "wedge"])
    parser.add_argument("--exe", type=Path, default=ROOT/"build/wood")
    parser.add_argument("--out", type=Path, default=ROOT/"runs/refinement")
    parser.add_argument("--levels", type=int, nargs="+", choices=range(4), default=[0, 1])
    parser.add_argument("--ms", type=float)
    parser.add_argument("--threads", type=int, default=1)
    args = parser.parse_args()
    study(args.exe, args.out, args.scene, args.levels, args.threads, args.ms)
