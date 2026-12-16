#!/usr/bin/env python3
"""Read a Sylva run. Test for unoccluded normal rays through deformed wood."""
import argparse
import json
from pathlib import Path
import numpy as np


def frames(path):
    def read(dtype, n):
        if n*np.dtype(dtype).itemsize > length-source.tell():
            raise EOFError(f"Incomplete frame in {path}")
        a = np.fromfile(source, dtype=dtype, count=n)
        if len(a) != n:
            raise EOFError(f"Incomplete frame in {path}")
        return a

    file = path / "frames.syl"
    length = file.stat().st_size
    with file.open("rb") as source:
        if source.read(4) != b"SYL1":
            raise ValueError("Format de résultats non reconnu")
        grid = [read("<f4", int(read("<u4", 1)[0])) for _ in range(3)]
        if any(len(a)<2 or not np.isfinite(a).all() or not (np.diff(a)>0).all() for a in grid):
            raise ValueError(f"{path}: invalid grid")
        dims = [len(a)-1 for a in grid]
        cells = int(np.prod(dims))
        previous, faces = -1., np.empty(0, dtype=np.uint32)
        while source.peek(1):
            t, nose = read("<f4", 2)
            n, nc = read("<u4", 2)
            x = read("<f4", 3*n).reshape(-1, 3)
            ids = read("<u4", 8*cells).reshape(-1, 8)
            field = read("<f4", 4*cells).reshape(-1, 4)
            splits = read([("face", "<u4"), ("damage", "<f4")], nc)
            if not (t>previous and np.isfinite([t, nose]).all() and np.isfinite(x).all()
                    and np.isfinite(field).all() and ids.max()<n
                    and np.array_equal(faces, splits["face"][:len(faces)])
                    and ((splits["damage"]>=0) & (splits["damage"]<=1)).all()):
                raise ValueError(f"{path}: invalid frame at {t} s")
            new = splits["face"][len(faces):]
            stride = 1
            for k, size in enumerate(dims):
                cell = new[new%3 == k]//3
                if (cell >= cells).any() or (cell//stride%size == size-1).any():
                    raise ValueError(f"{path}: invalid interior face")
                stride *= size
            previous, faces = t, splits["face"]
            yield grid, t, nose, x, ids, field, splits


def boundaries(grid, ids, splits):
    nx, ny, nz = [len(a)-1 for a in grid]
    cells = np.arange(len(ids)).reshape(nz, ny, nx)
    for k, stride in enumerate([1, nx, nx*ny]):
        face = splits["face"]
        cut = face[face % 3 == k] // 3
        for side in [0, 1]:
            external = cells.take(-side, axis=2-k).ravel()
            patch = np.r_[external, cut + stride*(1-side)]
            corners = [side << k | (p & 1) << ((k+1) % 3) | (p >> 1) << ((k+2) % 3)
                       for p in (0, 1, 3, 2)]
            yield ids[patch][:, corners]


def aperture(frame, pitch=.0005, span=.25):
    """Project *all* external and separated faces, including any flying debris.

    A normal ray with zero intersections misses every wooden surface. A ray
    remains blocked if a fragment is still in line, even outside the panel.
    """
    from scipy import ndimage
    grid, _, _, x, ids, _, cracks = frame
    center = np.array([(a[0]+a[-1])/2 for a in grid[:2]])
    n = round(span/pitch)
    covered = np.zeros((n, n), dtype=bool)
    pts = (x[:, :2].astype(float) - center)/pitch + (n-1)*.5
    for faces in boundaries(grid, ids, cracks):
        for tri in ([0, 1, 2], [0, 2, 3]):
            t = pts[faces[:, tri]]
            low = np.maximum(0, np.ceil(t.min(axis=1)).astype(int))
            high = np.minimum(n-1, np.floor(t.max(axis=1)).astype(int))
            for idx in np.flatnonzero((low <= high).all(axis=1)):
                x0, y0 = low[idx]
                x1, y1 = high[idx]+1
                block = covered[y0:y1, x0:x1]
                if block.all():
                    continue
                a, b, c = t[idx]
                v, w = b-a, c-a
                det = v[0]*w[1] - v[1]*w[0]
                if abs(det) < 1e-10:
                    continue
                X = np.arange(x0, x1)-a[0]
                Y = np.arange(y0, y1)[:, None]-a[1]
                u = (X*w[1]-Y*w[0])/det
                v = (Y*v[0]-X*v[1])/det
                block |= (u >= -1e-8) & (v >= -1e-8) & (u+v <= 1+1e-8)
    labels, count = ndimage.label(~covered)
    # Discard regions that run out of the inspection window.
    border = np.unique(np.r_[labels[0], labels[-1], labels[:, 0], labels[:, -1], 0])
    sizes = np.bincount(labels.ravel(), minlength=count+1)
    sizes[border] = 0
    size = int(sizes.max())
    clear = np.zeros_like(covered) if not size else labels == sizes.argmax()
    return dict(clear_mm2=float((~covered).sum()*(pitch*1000)**2),
                enclosed_mm2=float(size*(pitch*1000)**2),
                diameter_mm=float(2*ndimage.distance_transform_edt(clear).max()*pitch*1000),
                pitch_mm=pitch*1000, span_mm=span*1000)


def inspect(path):
    cfg = json.loads((path/"run.json").read_text())
    hist = np.genfromtxt(path/"history.csv", delimiter=",", names=True)
    name = cfg["scene"]
    results = dict(scene=name, cells=cfg["cells"], steps=cfg["steps"],
                   max_error_pct=100*cfg.get("maxError_J", max(abs(hist["error_J"])))/max(cfg["initialEnergy"], 1e-10),
                   min_J=cfg.get("minJ", float(hist["min_J"].min())),
                   peak_force_N=cfg.get("peakForce_N", max(hist["stop_N" if name == "slam" else "tool_N"])),
                   max_compaction_pct=100*max(hist["max_plastic"]), detached_g=1000*cfg["detachedMass"],
                   fracture_J=hist["fracture_J"][-1], crush_J=hist["crush_J"][-1],
                   separated=int(hist["separated"][-1]))
    if cfg["frames"]:
        count = 0
        for count, frame in enumerate(frames(path), 1):
            pass
        if count != cfg["frames"] or not np.isclose(frame[1], cfg["duration"]):
            raise ValueError(f"Incomplete run {path}")
        results.update(aperture(frame))
    return results


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("runs", type=Path, nargs="+")
    for run in p.parse_args().runs:
        print(run, json.dumps(inspect(run), indent=2))
