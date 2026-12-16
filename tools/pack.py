#!/usr/bin/env python3
"""Build a self-contained offline HTML viewer from one or several simulations."""
import argparse
import base64
import csv
import gzip
import io
import json
from pathlib import Path
import numpy as np
from inspect_run import frames

ROOT = Path(__file__).resolve().parents[1]
VIEW = ROOT/"viewer"


def encode(a):
    payload = a if type(a) is bytes else a.tobytes()
    return base64.b64encode(gzip.compress(payload, compresslevel=5, mtime=0)).decode("ascii")


def pack(path):
    meta = json.loads((path/"run.json").read_text())
    if meta["frames"] < 2:
        raise ValueError(f"{path}: --frames must be at least 2")
    nframes = 0
    # A vertex may split during a run. Map each final corner back through
    # its cell, so both clones follow their common parent until separation.
    for grid, time, _, x, ids, _, cracks in frames(path):
        nframes += 1
    if nframes != meta["frames"] or len(ids)!=meta["cells"] or not np.isclose(time, meta["duration"]):
        raise ValueError(f"Incomplete run {path}")
    final = ids.copy()
    unique, corner = np.unique(final.ravel(), return_index=True)
    if not np.array_equal(unique, np.arange(len(x))):
        raise ValueError("Orphan nodes in simulation")
    nc, nv, nz = len(ids), len(x), len(cracks)
    pos = np.empty((nframes, nv, 3), dtype=np.float32)
    attr = np.zeros((nframes, nc, 2), dtype=np.uint8)
    damage = np.zeros((nframes, nz), dtype=np.uint8)
    counts, noses, times = [], [], []
    for j, (_, time, nose, x, ids, fields, split) in enumerate(frames(path)):
        times.append(float(time))
        pos[j] = x[ids.ravel()[corner]]
        # Square-root encoding preserves small strains / stresses at 8 bits.
        attr[j, :, 0] = np.rint(255*np.sqrt(np.clip(fields[:, :3].max(axis=1), 0, 1)))
        attr[j, :, 1] = np.rint(255*np.sqrt(np.clip(fields[:, 3]/1e8, 0, 1)))
        counts.append(len(split))
        noses.append(float(nose))
        damage[j, :len(split)] = np.rint(255*split["damage"])
    # Each final vertex has a representative cell and local corner. Use
    # the reference grid even if the first frame already contains splits.
    nx, ny, _ = [len(a)-1 for a in grid]
    cell, p = divmod(corner, 8)
    ix = cell%nx + (p&1)
    iy = cell//nx%ny + ((p>>1)&1)
    iz = cell//(nx*ny) + (p>>2)
    ref = np.column_stack((grid[0][ix], grid[1][iy], grid[2][iz]))
    pos -= ref
    scale = np.maximum(1e-4, np.abs(pos).max(axis=(0, 1)))/32760
    quantized = np.rint(pos/scale).astype("<i2")
    quantized[1:] = np.diff(quantized, axis=0)
    # Plane-major storage and byte de-interleaving improve compression.
    data = b"".join([ref.astype("<f4").tobytes(), final.astype("<u4").tobytes(),
                     cracks["face"].astype("<u4").tobytes(),
                     quantized.transpose(0, 2, 1).copy().view("u1").reshape(nframes, 3, nv, 2)
                     .transpose(0, 1, 3, 2).tobytes(),
                     attr.transpose(0, 2, 1).tobytes(), damage.tobytes()])
    trace = (path/"history.csv").read_bytes()
    rows = list(csv.DictReader(io.StringIO(trace.decode("ascii"))))
    history = np.array([float(r["t_s"]) for r in rows])
    if (times[0]!=0 or len(history)<2 or history[0]!=0 or not (np.diff(history)>0).all()
            or not np.isclose(history[-1], meta["duration"])):
        raise ValueError(f"Inconsistent time history in {path}")
    times[-1] = meta["duration"]
    meta.update(nodes=nv, times=times, dims=[len(a)-1 for a in grid], extent=[float(a[-1]-a[0]) for a in grid],
                scale=scale.tolist(), cracks=counts, noses=noses, trace=encode(trace), data=encode(data),
                maxError=meta.get("maxError_J", max(abs(float(r["error_J"])) for r in rows))/max(meta["initialEnergy"], 1e-10))
    print(path, f"{nv} vertices, {nz} interfaces, {nframes} frames · {len(meta['data'])/1e6:.2f} MB")
    return meta


def render(paths, output):
    bundle = VIEW/"dist/view.js"
    if not bundle.exists():
        raise FileNotFoundError("Run npm ci && npm run build inside viewer/ first")
    template = (VIEW/"index.html").read_text(encoding="utf-8")
    script = bundle.read_text(encoding="utf-8").replace("</script", "<\\/script")
    license_text = (VIEW/"node_modules/three/LICENSE").read_text(encoding="utf-8")
    data = json.dumps([pack(p) for p in paths], separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    output.parent.mkdir(exist_ok=True, parents=True)
    output.write_text(template.replace("/*THREE_LICENSE*/", license_text)
                      .replace("/*VIEWER*/", script).replace("/*RUNS*/", data), encoding="utf-8")
    print(output, f"{output.stat().st_size/1e6:.2f} MB")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", type=Path, nargs="+")
    parser.add_argument("-o", "--out", type=Path, default=ROOT/"runs/sylva.html")
    args = parser.parse_args()
    render(args.paths, args.out)
