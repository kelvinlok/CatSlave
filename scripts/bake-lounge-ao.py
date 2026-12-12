"""Bake short-range diffuse visibility for the shipped meshes, without re-exporting them.

    blender -b --factory-startup --python-exit-code 1 -P scripts/bake-lounge-ao.py

Run after rebuilding lounge.glb. Blender's importer splits/merges vertices, so read
the exported attributes directly and use Blender only for its accelerated BVH.
"""
from collections import defaultdict
import gzip
import hashlib
import json
from math import cos, pi, sin, sqrt
from pathlib import Path
import struct

import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree


MODELS = Path(__file__).resolve().parents[1] / "public/models"
SAMPLES = 64
RADIUS = 0.74  # metres


def mesh_groups(glb):
    size = struct.unpack_from("<I", glb, 12)[0]
    scene = json.loads(glb[20:20 + size])
    binary = memoryview(glb)[28 + size:]

    def read(index):
        accessor = scene["accessors"][index]
        view = scene["bufferViews"][accessor["bufferView"]]
        dtype = {5123: "<u2", 5125: "<u4", 5126: "<f4"}[accessor["componentType"]]
        width = {"SCALAR": 1, "VEC3": 3}[accessor["type"]]
        assert "byteStride" not in view
        offset = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return np.frombuffer(binary, dtype, accessor["count"] * width, offset).reshape(-1, 3)

    groups = defaultdict(list)

    def visit(index, transform, group):
        node = scene["nodes"][index]
        x, y, z, w = node.get("rotation", [0, 0, 0, 1])
        assert "matrix" not in node
        world = transform @ Matrix.LocRotScale(node.get("translation", (0, 0, 0)),
            Quaternion((w, x, y, z)), node.get("scale", (1, 1, 1)))
        extras = node.get("extras", {})
        # No lighting from a movable item may remain on a neighbour when moved.
        group = extras.get("furnitureId", group)
        if extras.get("catWheelRotor"):
            group = "rotor"
        for child in node.get("children", []):
            visit(child, world, group)
        if "mesh" not in node or extras.get("contactShadow"):
            return
        primitive, = scene["meshes"][node["mesh"]]["primitives"]
        material = scene["materials"][primitive["material"]]
        # Glazing transmits light. Planks and prints have their own shading.
        if (material.get("alphaMode", "OPAQUE") != "OPAQUE"
                or "KHR_materials_transmission" in material.get("extensions", {})
                or material["name"].startswith(("Exterior |", "Oak plank tone", "Cat photo |",
                    "Cat mural", "Warm cove LED", "Frosted partition", "Logo |"))):
            return
        attributes = primitive["attributes"]
        points = read(attributes["POSITION"]) @ np.array(world.to_3x3()).T + np.array(world.translation)
        normals = read(attributes["NORMAL"]) @ np.array(world.to_3x3().inverted())
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-7)
        groups[group].append((node["name"], points, normals, read(primitive["indices"]).astype(np.int32)))

    for node in scene["scenes"][scene["scene"]]["nodes"]:
        visit(node, Matrix.Identity(4), "architecture")
    return groups


# A fixed cosine-weighted Fibonacci hemisphere avoids speckle between neighbouring vertices.
def hemisphere():
    for i in range(SAMPLES):
        r = sqrt((i + 0.5) / SAMPLES)
        angle = i * pi * (3 - sqrt(5))
        yield Vector((r * cos(angle), r * sin(angle), sqrt(1 - r * r)))


RAYS = tuple(hemisphere())
Z = Vector((0, 0, 1))


def visibility(cast, position, normal, rays=RAYS):
    n = Vector(normal)
    origin = Vector(position) + n * 0.0015
    direction = Z.rotation_difference(n).to_matrix()
    blocked = 0.0
    for ray in rays:
        distance = cast(origin, direction @ ray, RADIUS)[3]
        if distance is not None:
            blocked += (1 - distance / RADIUS) ** 2
    return 1 - 0.84 * blocked / len(rays)


def make_cast(meshes):
    vertices, faces = [], []
    for _, points, _, indices in meshes:
        faces.extend((indices + len(vertices)).tolist())
        vertices.extend(points.tolist())
    return BVHTree.FromPolygons(vertices, faces, all_triangles=True).ray_cast


def wall_panels(meshes):
    # Large wall faces often have only four corners. Bake each rectangular
    # UV island separately so mouldings and shelves can cast local shadows.
    for name, points, _, indices in meshes:
        if not name.startswith(("Lounge | Warm ivory plaster", "Lounge | Painted off-white joinery",
                                "Lounge | Pale oak furniture", "Lounge | Walnut cubby carcass")):
            continue
        adjacent = defaultdict(set)
        for i, j, k in indices.tolist():
            adjacent[i].update((j, k))
            adjacent[j].update((i, k))
            adjacent[k].update((i, j))
        a, b, c = points[indices].transpose(1, 0, 2)
        cross = np.cross(b - a, c - a)
        areas = np.linalg.norm(cross, axis=1)
        for i in np.argsort(-areas):
            if areas[i] < 0.3:
                break
            # Carry UVs over attached bevels so they never interpolate
            # across unrelated parts of the atlas.
            seed = int(indices[i, 0])
            if seed not in adjacent:
                continue
            pending, island = {seed}, set()
            while pending:
                vertex = pending.pop()
                island.add(vertex)
                pending.update(adjacent.pop(vertex) - island)
            ids = sorted(island)
            positions = points[indices[i]]
            low = positions.min(axis=0)
            size = positions.max(axis=0) - low
            u, v, k = np.argsort(-size)
            normal = np.eye(3)[k] * np.sign(cross[i, k])
            if (size[k] > 1e-4 or size[v] < 0.15 or positions[:, 1].max() <= 0
                    or np.max(np.abs(points[ids, k] - low[k])) > 0.04):
                continue
            # Cull exterior faces of walls and the top of the ceiling.
            if normal[k] * low[k] > [7.9, 5.36, 8.05][k]:
                continue
            density = 13 if k == 1 and low[1] >= 5.3 else 21
            width, height = np.ceil(size[[u, v]] * density).astype(int) + 1
            uv = np.clip((points[ids] - low)[:, [u, v]] / size[[u, v]], 0, 1)
            yield name, ids, width, height, uv, low, np.eye(3)[u]*size[u], np.eye(3)[v]*size[v], normal


def wall_atlas(meshes, cast):
    panels = sorted(wall_panels(meshes), key=lambda p: -p[3])
    atlas = np.full((2048, 512), 255, dtype='u1')
    coords = defaultdict(list)
    x, y, row = 0, 2, 0
    for name, ids, w, h, uv, low, right, up, normal in panels:
        if x + w + 2 > atlas.shape[1]:
            x, y, row = 0, y + row, 0
        positions = low + np.linspace(0, right, w) + np.linspace(0, up, h)[:, None, :]
        pixels = np.array([visibility(cast, p, normal, RAYS[::2]) for p in positions.reshape(-1, 3)]).reshape(h, w)
        # Low-pass the ray estimates and extend edge texels to isolate each island.
        for axis in (0, 1):
            pixels = np.moveaxis(pixels, axis, 0)
            pad = np.pad(pixels, ((1, 1), (0, 0)), mode="edge")
            pixels = np.moveaxis((pad[:-2] + 2 * pixels + pad[2:]) / 4, 0, axis)
        atlas[y:y + h + 2, x:x + w + 2] = np.pad(np.rint(pixels * 255), 1, mode="edge")
        for vertex, (s, t) in zip(ids, uv):
            coords[name].append([int(vertex), int(x + 1 + round(s * (w - 1))), int(y + 1 + round(t * (h - 1)))])
        x += w + 2
        row = max(row, h + 2)
    return atlas[:y + row], coords


def bake(meshes, cast, coords):
    for name, points, normals, indices in meshes:
        raw = np.array([visibility(cast, p, n) for p, n in zip(points, normals)])
        # Long, sparse wall triangles span several metres. Fade the short-range
        # estimate there so a corner's shadow doesn't smear over a whole wall.
        a, b, c = points[indices].transpose(1, 0, 2)
        area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
        largest = np.zeros(len(points))
        np.maximum.at(largest, indices, area[:, None])
        weight = np.clip(1 / (1 + 3 * largest), 0.12, 1.0)
        for vertex, _, _ in coords.get(name, []):
            weight[vertex] = 0
        yield name, np.rint(255 * (1 - weight * (1 - raw))).astype("u1").tobytes()


def main():
    glb = (MODELS / "lounge.glb").read_bytes()
    meshes = []
    data = bytearray()
    groups = mesh_groups(glb)
    architecture = make_cast(groups["architecture"])
    atlas, coords = wall_atlas(groups["architecture"], architecture)
    print(f"Wall atlas {atlas.shape}, {sum(map(len, coords.values()))} corners", flush=True)
    for group, parts in groups.items():
        print(f"Baking {group} ({len(parts)} meshes)", flush=True)
        cast = architecture if group == "architecture" else make_cast(parts)
        for name, values in bake(parts, cast, coords):
            meshes.append((name, len(values)))
            data.extend(values)
    header = json.dumps({"sha256": hashlib.sha256(glb).hexdigest(), "meshes": meshes,
                         "atlas": list(atlas.shape), "corners": coords},
                        separators=(",", ":")).encode()
    output = MODELS / "lounge-ao.bin.gz"
    output.write_bytes(gzip.compress(struct.pack("<I", len(header) + 4) + header + data + atlas.tobytes(), mtime=0))
    print(f"{len(data)} vertices, {output.stat().st_size} bytes")


if __name__ == "__main__":
    main()
