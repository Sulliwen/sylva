"""Small end-to-end checks using only the Python standard library."""
import csv
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

EXE = Path(sys.argv.pop(1)).resolve()


class Workflow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.out = Path(temp.name) / "résultats test"

    def wood(self, *args, valid=True):
        result = subprocess.run([EXE, *args, "--out", self.out], text=True, capture_output=True)
        if not valid:
            self.assertEqual(result.returncode, 1, result.stdout)
            self.assertIn("Erreur", result.stderr)
            return
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads((self.out / "run.json").read_text())

    def test_scenes(self):
        for scene in ("slam", "pad", "dent", "punch", "panel", "wedge"):
            with self.subTest(scene=scene):
                meta = self.wood(scene, "--level", "0", "--ms", ".012", "--frames", "4")
                self.assertEqual(meta["scene"], scene)
                self.assertEqual(meta["thickness"], .012 if scene == "panel" else .036)
                self.assertAlmostEqual(meta["duration"], 12e-6)
                with (self.out / "history.csv").open() as f:
                    rows = list(csv.DictReader(f))
                self.assertEqual(len(rows), meta["steps"] + 1)
                self.assertTrue(all(math.isfinite(float(x)) for row in rows for x in row.values()))
                self.assertEqual(float(rows[0]["t_s"]), 0)
                self.assertAlmostEqual(float(rows[-1]["t_s"]), meta["duration"])
                self.assertGreater(meta["minJ"], 0)
                with (self.out / "frames.syl").open("rb") as f:
                    self.assertEqual(f.read(4), b"SYL1")
                    cells = 1
                    for _ in range(3):
                        n, = struct.unpack("<I", f.read(4))
                        cells *= n - 1
                        f.seek(4*n, 1)
                    self.assertEqual(cells, meta["cells"])
                    last = -1
                    for _ in range(4):
                        t, _, nodes, cracks = struct.unpack("<ffII", f.read(16))
                        self.assertGreater(t, last)
                        last = t
                        size = 12*nodes + 48*cells + 8*cracks
                        self.assertEqual(len(f.read(size)), size)
                    self.assertAlmostEqual(last, meta["duration"])
                    self.assertEqual(f.read(), b"")
                piece = ET.parse(self.out / "final.vtu").find("UnstructuredGrid/Piece")
                self.assertEqual(int(piece.get("NumberOfCells")), cells)
                self.assertEqual(int(piece.get("NumberOfPoints")), nodes)

    def test_reuse_and_invalid_input(self):
        self.wood("panel", "--ms", ".006", "--frames", "2")
        before = (self.out / "run.json").read_bytes()
        for args in (("bad",), ("--ms", "0"), ("--frames", "1"), ("--cfl", ".61"),
                     ("--threads", "0"), ("--thickness", "0"), ("--level", "4"),
                     ("--speed-scale", "1e250"), ("--rings", "nan"), ("--speed-scale", "-1")):
            self.wood(*args, valid=False)
            self.assertEqual((self.out / "run.json").read_bytes(), before)
        meta = self.wood("panel", "--ms", ".01", "--thickness", "36", "--frames", "0",
                         "--no-vtk", "--no-rate", "--no-fracture", "--speed-scale", "0")
        self.assertEqual(meta["thickness"], .036)
        self.assertFalse(meta["fracture"] or meta["rate"] or meta["vtk"])
        self.assertEqual({p.name for p in self.out.iterdir()}, {"run.json", "history.csv"})

    def test_parallel_replay(self):
        args = ["panel", "--ms", ".25", "--level", "0", "--frames", "7", "--no-vtk"]
        meta = self.wood(*args)
        self.assertGreater(meta["peakForce_N"], 0)
        self.assertLess(meta["maxError_J"], meta["initialEnergy"]*.01)
        first = (self.out / "frames.syl").read_bytes()
        self.assertEqual(self.wood(*args, "--threads", "2"), meta)
        self.assertEqual(first, (self.out / "frames.syl").read_bytes())


if __name__ == "__main__":
    unittest.main()
