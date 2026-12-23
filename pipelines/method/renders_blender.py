"""Runs inside Blender; see renders.py. blender -b [file] -P renders_blender.py -- block|city WORKDIR TWIN_SCRIPTS"""
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # the twin's folder is only read
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402

mode, work, twin_scripts = sys.argv[sys.argv.index("--") + 1:]
work = Path(work)
TINT = [(0.80, 0.81, 0.83), (0.90, 0.62, 0.05), (0.90, 0.25, 0.03), (0.58, 0.035, 0.025)]  # dry, 0.1, 0.5, 1.5 m


def paint(name, rgb, rough=0.8, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Alpha"].default_value = alpha
    return m


def add(name, verts, faces, mats, index=None, smooth=False):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    for m in mats:
        me.materials.append(m)
    if index is not None:
        me.polygons.foreach_set("material_index", np.asarray(index, np.int32))
    if smooth:
        me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def contour_ground():
    """Pale ground with a line at every metre of height."""
    m = paint("Ground", (0.62, 0.60, 0.52), 0.95)
    nt = m.node_tree
    n, link = nt.nodes, nt.links
    geo, sep = n.new("ShaderNodeNewGeometry"), n.new("ShaderNodeSeparateXYZ")
    link.new(geo.outputs["Position"], sep.inputs[0])
    def calc(op, x, y=None):
        node = n.new("ShaderNodeMath")
        node.operation = op
        for i, v in enumerate((x, y)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                node.inputs[i].default_value = v
            else:
                link.new(v, node.inputs[i])
        return node.outputs[0]

    # horizontal distance to the contour = height to the nearest whole metre / slope, so a flat cell never fills in
    nrm = n.new("ShaderNodeSeparateXYZ")
    link.new(geo.outputs["Normal"], nrm.inputs[0])
    slope = calc("SQRT", calc("SUBTRACT", calc("DIVIDE", 1.0, calc("MULTIPLY", nrm.outputs["Z"], nrm.outputs["Z"])), 0.9999))
    gap = calc("PINGPONG", sep.outputs["Z"], 0.5)
    less = calc("LESS_THAN", calc("DIVIDE", gap, slope), 1.1)
    mix = n.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    colours = [s for s in mix.inputs if s.type == "RGBA"]
    colours[0].default_value, colours[1].default_value = (0.62, 0.60, 0.52, 1), (0.30, 0.27, 0.20, 1)
    link.new(less, next(s for s in mix.inputs if s.type == "VALUE"))
    link.new(next(s for s in mix.outputs if s.type == "RGBA"), n["Principled BSDF"].inputs["Base Color"])
    return m


def block():
    z = np.load(work / "block.npz")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    W, H = (float(v) for v in z["size"])
    fine, datum = z["fine"], float(np.floor(z["fine"].min()))
    ny, nx = fine.shape
    # ground posts at pixel corners
    p = np.pad(fine, 1, mode="edge")
    c = (p[:-1, :-1] + p[:-1, 1:] + p[1:, :-1] + p[1:, 1:]) / 4 - datum
    X, Y = np.meshgrid(np.linspace(-W / 2, W / 2, nx + 1), np.linspace(H / 2, -H / 2, ny + 1))
    a = (np.arange(ny)[:, None] * (nx + 1) + np.arange(nx)).ravel()
    ground = add("Ground", np.column_stack([X.ravel(), Y.ravel(), c.ravel()]), np.column_stack([a, a + nx + 1, a + nx + 2, a + 1]),
                 [contour_ground()], smooth=True)
    # cut faces
    depth = 26.0
    edge = [(0, slice(None)), (slice(None), -1), (-1, slice(None, None, -1)), (slice(None, None, -1), 0)]
    v, f = [], []
    for e in edge:
        x, y, h = X[e], Y[e], c[e]
        o, k = len(v), len(x)
        v += list(zip(x, y, h)) + [(i, j, -depth) for i, j in zip(x, y)]
        f += [(o + i, o + i + 1, o + k + i + 1, o + k + i) for i in range(k - 1)]
    add("Cut", v, f, [paint("Cut", (0.20, 0.24, 0.31), 0.9)])
    # buildings, tinted by the deepest water touching them only on the flood still
    rings, starts = z["rings"], z["starts"]
    v, f, who = [], [], []
    for i in range(len(starts) - 1):
        r = rings[starts[i]:starts[i + 1]]
        o, k = len(v), len(r)
        lo, hi = float(z["base"][i]) - datum - 1.5, float(z["base"][i]) - datum + float(z["high"][i])
        v += [(x, y, lo) for x, y in r] + [(x, y, hi) for x, y in r]
        f.append(tuple(range(o + k, o + 2 * k)))
        f += [(o + j, o + (j + 1) % k, o + k + (j + 1) % k, o + k + j) for j in range(k)]
        who += [i] * (k + 1)
    mats = [paint(f"Building {i}", TINT[i], 0.7) for i in range(4)]
    town = add("Buildings", v, f, mats, np.zeros(len(f)))
    # water: every 10 m cell with 0.1 m or more, at its own level (ground of the cell + peak depth)
    d, g = z["depth"], z["ground"]
    wet = d >= 0.1
    level = np.where(wet, g + d, np.nan) - datum
    pl = np.pad(level, 1, constant_values=np.nan)
    with np.errstate(all="ignore"):
        corner = np.nanmean(np.stack([pl[:-1, :-1], pl[:-1, 1:], pl[1:, :-1], pl[1:, 1:]]), axis=0)
    my, mx = d.shape
    X, Y = np.meshgrid(np.linspace(-W / 2, W / 2, mx + 1), np.linspace(H / 2, -H / 2, my + 1))
    a = (np.arange(my)[:, None] * (mx + 1) + np.arange(mx))[wet]
    shade = np.digitize(d[wet], [0.5, 1.5])
    blues = [paint("Water 0.1", (0.20, 0.52, 0.72), 0.12, 0.62), paint("Water 0.5", (0.05, 0.28, 0.52), 0.12, 0.78), paint("Water 1.5", (0.012, 0.08, 0.24), 0.12, 0.9)]
    water = add("Water", np.column_stack([X.ravel(), Y.ravel(), np.nan_to_num(corner).ravel()]), np.column_stack([a, a + mx + 1, a + mx + 2, a + 1]), blues, shade)
    water.visible_shadow = False
    # the mapped bridge crossing
    pin = float(g[my // 2, mx // 2]) - datum
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=1.6, depth=46, location=(0, 0, pin + 23))
    bpy.context.object.data.materials.append(paint("Pin", (0.02, 0.05, 0.12)))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=8, location=(0, 0, pin + 50))
    bpy.context.object.data.materials.append(paint("Pin head", (0.02, 0.05, 0.12), 0.4))
    s = bpy.context.scene
    s.render.engine = "BLENDER_EEVEE"
    s.eevee.taa_render_samples = 64
    s.eevee.use_raytracing = True
    s.view_settings.view_transform = "Standard"
    s.render.film_transparent = True
    s.world.use_nodes = True
    s.world.node_tree.nodes["Background"].inputs[0].default_value = (0.93, 0.95, 0.97, 1)
    s.world.node_tree.nodes["Background"].inputs[1].default_value = 0.62
    bpy.ops.object.light_add(type="SUN", rotation=(0.75, 0.0, 0.75))
    bpy.context.object.data.energy, bpy.context.object.data.angle = 2.0, 0.03
    eye = Vector((-760, -1080, 900))
    bpy.ops.object.camera_add(location=eye)
    cam = bpy.context.object
    cam.rotation_euler = (Vector((0, -12, -12)) - eye).to_track_quat("-Z", "Y").to_euler()
    cam.data.type, cam.data.ortho_scale, cam.data.clip_end = "ORTHO", 1360, 5000
    s.camera = cam
    s.render.resolution_x, s.render.resolution_y = 1800, 1080
    for name, b, w in (("ground", False, False), ("buildings", True, False), ("flood", True, True)):
        town.hide_render, water.hide_render = not b, not w
        town.data.polygons.foreach_set("material_index", np.asarray(z["cls"])[who].astype(np.int32) if w else np.zeros(len(f), np.int32))
        town.data.update()
        s.render.filepath = str(work / f"block-{name}.png")
        bpy.ops.render.render(write_still=True)
    print("ground faces", len(ground.data.polygons), "wet cells", int(wet.sum()))


def city():
    sys.path.insert(0, twin_scripts)
    import public_twin_common as C
    d = np.load(work / "city.npz")["depth"]           # 2000 x 2000, 10 m, row 0 north
    posts = np.load(C.DATA / "terrain_domain_z.npy")  # the twin's own ground, posts on 10 m lines, above 770 m
    ground = (posts[:-1, :-1] + posts[1:, :-1] + posts[:-1, 1:] + posts[1:, 1:]) / 4
    wet = d >= 0.1
    q = wet[:-1, :-1] | wet[1:, 1:] | wet[:-1, 1:] | wet[1:, :-1]
    loops, starts = C.grid_faces(2000, 2000, q)
    used = np.unique(loops)
    remap = np.full(4_000_000, -1)
    remap[used] = np.arange(len(used))
    X, Y = np.meshgrid(C.DOM[0] + (np.arange(2000) + 0.5) * 10, C.DOM[3] - (np.arange(2000) + 0.5) * 10)
    z = np.where(wet, ground + d, ground - 1.0)
    v = np.column_stack([X.ravel()[used] - C.X0, Y.ravel()[used] - C.Y0, z.ravel()[used]])
    m = paint("S2 peak water", (0.1, 0.4, 0.7), 0.1, 0.9)
    nt = m.node_tree
    at, ramp, span = nt.nodes.new("ShaderNodeAttribute"), nt.nodes.new("ShaderNodeValToRGB"), nt.nodes.new("ShaderNodeMapRange")
    at.attribute_name = "depth"
    span.inputs["From Min"].default_value, span.inputs["From Max"].default_value = 0.1, 2.0
    nt.links.new(at.outputs["Fac"], span.inputs["Value"])
    nt.links.new(span.outputs["Result"], ramp.inputs["Fac"])
    e = ramp.color_ramp.elements
    e[0].color, e[1].color = (0.42, 0.74, 0.86, 1), (0.012, 0.05, 0.22, 1)
    e.new(0.3).color = (0.08, 0.36, 0.62, 1)
    nt.links.new(ramp.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])
    ob = C.mesh_from_arrays("S2 peak water", v, remap[loops], starts, bpy.context.scene.collection, [m])
    ob.data.attributes.new("depth", "FLOAT", "POINT").data.foreach_set("value", np.where(wet, d, 0).ravel()[used].astype(np.float32))
    ob.visible_shadow = False
    # tint buildings by the deepest water in the 3 x 3 cells around their centre, in the map's classes; the twin's
    # material switches colour at 0.15, 0.5 and 1.0, so each class is given a value inside the matching interval
    bld = bpy.data.objects["Public_Buildings"]
    cen = np.load(C.DATA / "buildings.npz")["cen"] + (C.X0, C.Y0)
    pad = np.pad(d, 1)
    near = np.max([pad[1 + i:2001 + i, 1 + j:2001 + j] for i in (-1, 0, 1) for j in (-1, 0, 1)], axis=0)
    c, r = ((cen[:, 0] - C.DOM[0]) / 10).astype(int), ((C.DOM[3] - cen[:, 1]) / 10).astype(int)
    inside = (c >= 0) & (c < 2000) & (r >= 0) & (r < 2000)
    dep = np.zeros(len(cen), np.float32)
    dep[inside] = near[r[inside], c[inside]]
    value = np.select([dep >= 1.5, dep >= 0.5, dep >= 0.1], [1.2, 0.7, 0.3], 0).astype(np.float32)
    bid = np.empty(len(bld.data.polygons), np.int32)
    bld.data.attributes["bid"].data.foreach_get("value", bid)
    bld.data.attributes["depth"].data.foreach_set("value", value[bid])
    bld.data.update()
    s = bpy.context.scene
    s.camera = bpy.data.objects["Camera_Waterways_ntahangwa_city"]
    s.eevee.taa_render_samples = 32
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = 1920, 1080, 100
    s.render.filepath = str(work / "city-flood.png")
    bpy.ops.render.render(write_still=True)
    print("buildings by class", [int((value == k).sum()) for k in np.float32([0, 0.3, 0.7, 1.2])])


{"block": block, "city": city}[mode]()
