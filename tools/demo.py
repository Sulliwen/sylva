#!/usr/bin/env python3
"""Build and check the self-contained six-scene demonstration."""
import argparse
from pathlib import Path
import shutil
import subprocess
from pack import render, ROOT, VIEW

SCENES = ("panel", "slam", "pad", "dent", "punch", "wedge")


def execute(*command, cwd=ROOT):
    print("+", *command, flush=True)
    subprocess.run(command, cwd=cwd, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path, default=ROOT/"build")
    parser.add_argument("--runs", type=Path, default=ROOT/"runs/demo")
    parser.add_argument("--out", type=Path, default=ROOT/"runs/sylva.html")
    parser.add_argument("--threads", type=int, default=1)
    parser.add_argument("--level", type=int, choices=range(4), default=1)
    parser.add_argument("--frames", type=int, default=91)
    parser.add_argument("--repack", action="store_true", help="Réutiliser les six calculs existants")
    args = parser.parse_args()
    build, folder, output = (p.resolve() for p in (args.build, args.runs, args.out))
    if args.frames<2 or args.frames>100000 or not 1<=args.threads<=256:
        parser.error("Il faut 2 à 100000 images et 1 à 256 fils de calcul")
    npm = shutil.which("npm")
    if not npm or not shutil.which("node"):
        parser.error("Installer Node.js et npm pour créer le fichier HTML")
    if not (VIEW/"node_modules/three/LICENSE").is_file() or not (VIEW/"node_modules/esbuild").is_dir():
        execute(npm, "ci", cwd=VIEW)
    execute(npm, "run", "build", cwd=VIEW)
    if not args.repack:
        execute("cmake", "-S", ROOT, "-B", build, "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_TESTING=ON")
        execute("cmake", "--build", build, "--config", "Release", "--parallel", "4")
        execute("ctest", "-C", "Release", "--output-on-failure", cwd=build)
        exe = next(p for d in (build/"Release", build) for p in (d/"wood", d/"wood.exe") if p.is_file())
        for scene in SCENES:
            extra = ["--ms", "3"] if scene=="dent" else []
            execute(exe, scene, "--level", str(args.level), "--threads", str(args.threads),
                    "--frames", str(args.frames), "--out", folder/scene, *extra)
    temp = output.with_name(output.name+".part")
    render([folder/s for s in SCENES], temp)
    execute("node", "dynamics.mjs", cwd=VIEW)
    execute("node", "check.mjs", temp, cwd=VIEW)
    temp.replace(output)
    print("Ouvrir", output)


if __name__ == "__main__":
    main()
