"""Render the mesh prepared by place_render.py using Blender's Python runtime."""

import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector
import numpy as np

DATUM = 770.0


def material(name: str, rgb: tuple[float, float, float], roughness: float = 0.75):
    paint = bpy.data.materials.new(name)
    paint.diffuse_color = (*rgb, 1.0)
    paint.use_nodes = True
    shader = paint.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1.0)
    shader.inputs["Roughness"].default_value = roughness
    return paint


def mesh(name, vertices, faces, materials, indices):
    model = bpy.data.meshes.new(name)
    model.from_pydata(vertices, [], faces)
    model.update()
    for paint in materials:
        model.materials.append(paint)
    model.polygons.foreach_set("material_index", indices)
    obj = bpy.data.objects.new(name, model)
    bpy.context.collection.objects.link(obj)
    return obj


def terrain(source: Path) -> None:
    with np.load(source / "ground.npz") as data:
        ground, depth, coverage = data["ground"], data["depth"], data["coverage"]
        west, north = float(data["west"]), float(data["north"])
    # Build corner elevations from adjoining samples so the depth classes align with exact 10 m cells.
    padded = np.pad(ground, 1, mode="edge")
    corners = (padded[:-1, :-1] + padded[:-1, 1:] + padded[1:, :-1] + padded[1:, 1:]) * 0.25
    corners = np.nan_to_num(corners, nan=DATUM) - DATUM
    rows, cols = ground.shape
    x, y = np.meshgrid(west + 10 * np.arange(cols + 1), north - 10 * np.arange(rows + 1))
    vertices = np.column_stack((x.ravel(), y.ravel(), corners.ravel()))
    cells = np.arange((rows + 1) * (cols + 1), dtype=int).reshape(rows + 1, cols + 1)[:-1, :-1].ravel()
    faces = np.column_stack((cells, cells + cols + 1, cells + cols + 2, cells + 1))
    colours = [
        material("Ground", (0.23, 0.28, 0.22)),
        material("Lake Tanganyika", (0.025, 0.12, 0.19)),
        material("Yellow · 0.10–0.50 m", (0.96, 0.65, 0.06)),
        material("Orange · 0.50–1.50 m", (0.94, 0.24, 0.04)),
        material("Red · ≥1.50 m", (0.73, 0.055, 0.038)),
        material("Outside scenario coverage", (0.18, 0.19, 0.19)),
    ]
    classes = np.select(
        [ground <= DATUM + 0.01, ~coverage, depth >= 1.5, depth >= 0.5, depth >= 0.1],
        [1, 5, 4, 3, 2], default=0,
    ).astype(np.int32)
    mesh("10 m terrain and scenario depth classes", vertices.tolist(), faces.tolist(), colours, classes.ravel())


def buildings(source: Path) -> None:
    vertices, faces, indices = [], [], []
    for ring, base, height in json.loads((source / "buildings.json").read_text()):
        offset, count = len(vertices), len(ring)
        bottom = base - DATUM - 0.85
        vertices.extend((x, y, bottom) for x, y in ring)
        vertices.extend((x, y, bottom + height) for x, y in ring)
        faces.append(tuple(offset + count + i for i in range(count)))
        indices.append(0)
        for i in range(count):
            a, b = offset + i, offset + (i + 1) % count
            faces.append((a, b, b + count, a + count))
            indices.append(1)
    roof = material("Modelled roof", (0.65, 0.64, 0.58))
    wall = material("Modelled wall", (0.35, 0.34, 0.30))
    mesh("Open building footprints", vertices, faces, [roof, wall], indices)


def crossing_marker(source: Path) -> None:
    with np.load(source / "ground.npz") as data:
        row = int(float(data["north"]) / 10)
        col = int(-float(data["west"]) / 10)
        ground = float(data["ground"][row, col]) - DATUM
    if not np.isfinite(ground):
        raise ValueError("The mapped crossing has no ground reference")
    dark = material("Crossing marker", (0.03, 0.12, 0.23))
    white = material("Marker rim", (1.0, 1.0, 1.0))
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=2, depth=24, location=(0, 0, ground + 12))
    bpy.context.object.data.materials.append(white)
    for radius, height, color in ((13, 25, white), (9, 27, dark)):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=radius, location=(0, 0, ground + height))
        bpy.context.object.scale.z = 0.45
        bpy.context.object.data.materials.append(color)


def render(source: Path) -> None:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    terrain(source)
    buildings(source)
    crossing_marker(source)

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.world.color = (0.26, 0.26, 0.26)
    scene.view_settings.view_transform = "Standard"
    bpy.ops.object.light_add(type="SUN", rotation=(0.55, -0.4, -0.3))
    bpy.context.object.data.energy = 2.1
    bpy.context.object.data.angle = 0.12
    bpy.ops.object.camera_add(location=(-620, -490, 630))
    camera = bpy.context.object
    camera.rotation_euler = (Vector((10, 25, 10)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 720
    camera.data.clip_end = 2400
    scene.camera = camera
    scene.render.resolution_x = 1000
    scene.render.resolution_y = 640
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(source / "still.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    render(Path(sys.argv[sys.argv.index("--") + 1]))
