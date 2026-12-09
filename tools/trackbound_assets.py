"""Trackbound — Blender asset builder.

Run headless:

  blender -b --factory-startup -P tools/trackbound_assets.py -- src/games/content/trackbound-assets

Writes one GLB per asset. Every mesh carries its colours as a vertex colour
attribute and gets ambient occlusion baked into it by ray casting, so the game
can draw it with its flat, untextured shader and no extra maps. Units are the
game's: one Blender unit is one game unit, the nose points along -Y (which the
glTF exporter turns into +Z, the game's forward) and +Z is up.

The game never needs the exporter's materials: it reads POSITION, NORMAL and
COLOR_0 out of the GLB and nothing else.
"""

import bpy
import math
import os
import sys

from mathutils import Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv
OUT = argv[argv.index("--") + 1] if "--" in argv else "src/games/content/trackbound-assets"
os.makedirs(OUT, exist_ok=True)


# ---------------------------------------------------------------- helpers
def reset():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.objects):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def paint(obj, color):
    """One flat colour per object, written as a vertex colour attribute."""
    mesh = obj.data
    attribute = mesh.color_attributes.get("Col")
    if attribute is None:
        attribute = mesh.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    for index in range(len(attribute.data)):
        attribute.data[index].color = (color[0], color[1], color[2], 1.0)
    mesh.color_attributes.active_color = attribute
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Col")


def shade_flat(obj):
    for poly in obj.data.polygons:
        poly.use_smooth = False


def box(name, center, half, color):
    bpy.ops.mesh.primitive_cube_add(size=2.0, location=center)
    obj = bpy.context.object
    obj.name = name
    obj.scale = half
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    paint(obj, color)
    shade_flat(obj)
    return obj


def loft(name, sections, color):
    """A hull from cross sections: (y, half width, bottom z, top z).

    Each section is a four point ring (bottom left, bottom right, top right,
    top left), so the result is a hard edged shell like the game's own car.
    """
    verts = []
    faces = []
    for (y, half, low, high) in sections:
        verts.append((-half, y, low))
        verts.append((half, y, low))
        verts.append((half, y, high))
        verts.append((-half, y, high))
    for i in range(len(sections) - 1):
        a = i * 4
        b = (i + 1) * 4
        faces.append((a + 0, b + 0, b + 1, a + 1))     # floor
        faces.append((a + 3, a + 2, b + 2, b + 3))     # roof
        faces.append((a + 1, b + 1, b + 2, a + 2))     # right flank
        faces.append((a + 0, a + 3, b + 3, b + 0))     # left flank
    faces.append((0, 1, 2, 3))                          # rear cap
    last = (len(sections) - 1) * 4
    faces.append((last + 3, last + 2, last + 1, last + 0))  # nose cap
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    paint(obj, color)
    shade_flat(obj)
    return obj


def bevel(obj, width=0.02):
    mod = obj.modifiers.new("bev", "BEVEL")
    mod.width = width
    mod.segments = 1
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    obj = bpy.context.object
    obj.name = name
    return obj


def bake_ao(obj, strength=0.55, samples=14, distance=2.2):
    """Multiply baked ambient occlusion into the vertex colours.

    A hemisphere of rays per face corner, against the object's own geometry, is
    enough at this triangle count and keeps the flat look. Sky is up (+Z).
    """
    mesh = obj.data
    mesh.calc_loop_triangles()
    tree = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    attribute = mesh.color_attributes.get("Col")
    if attribute is None:
        return
    up = Vector((0.0, 0.0, 1.0))
    for poly in mesh.polygons:
        normal = poly.normal.copy()
        origin = poly.center
        if normal.length < 1e-6:
            continue
        tangent = normal.cross(up)
        if tangent.length < 1e-6:
            tangent = normal.cross(Vector((1.0, 0.0, 0.0)))
        tangent.normalize()
        bitangent = normal.cross(tangent)
        hits = 0
        for index in range(samples):
            angle = (index + 0.5) / samples * math.pi * 2.0
            lift = 0.35 + 0.5 * ((index % 3) / 2.0)
            direction = (normal * (0.65 + lift) + tangent * math.cos(angle) * 0.55
                         + bitangent * math.sin(angle) * 0.55).normalized()
            found = tree.ray_cast(origin + normal * 0.01, direction, distance)
            if found[0] is not None:
                hits += 1
        open_sky = 1.0 - hits / samples
        factor = 1.0 - strength + strength * open_sky
        for loop_index in poly.loop_indices:
            color = attribute.data[loop_index].color
            attribute.data[loop_index].color = (
                color[0] * factor, color[1] * factor, color[2] * factor, 1.0)


def export(objs, filename):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OUT, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_vertex_color="ACTIVE",
        export_materials="NONE",
    )
    print("exported", path, os.path.getsize(path), "bytes")


# ---------------------------------------------------------------- the car
SHELL = (0.76, 0.35, 0.12)
CARBON = (0.13, 0.125, 0.12)
GLASS = (0.55, 0.64, 0.68)
TRIM = (0.9, 0.87, 0.8)


def build_car():
    """An F1 style body in the game's own proportions: narrow tub, low nose,
    a wing high enough to see over the engine cover from the chase camera."""
    # y runs rear (+1.62) to nose (-1.62); half width and z band per section
    sections = [
        (1.58, 0.26, 0.24, 0.40),
        (1.20, 0.34, 0.18, 0.48),
        (0.80, 0.40, 0.14, 0.56),
        (0.30, 0.44, 0.14, 0.72),
        (-0.25, 0.44, 0.14, 0.74),
        (-0.75, 0.36, 0.14, 0.56),
        (-1.20, 0.24, 0.14, 0.40),
        (-1.62, 0.12, 0.16, 0.28),
    ]
    parts = [loft("Body", sections, SHELL)]

    # side pods, low and short, so the wheels still read as the widest thing
    for side in (-1, 1):
        parts.append(box("Pod", (side * 0.54, 0.12, 0.28), (0.08, 0.42, 0.13), CARBON))
        parts.append(box("PodLip", (side * 0.54, -0.2, 0.4), (0.1, 0.2, 0.03), SHELL))

    # front wing, wide and low, with end plates
    parts.append(box("FrontWing", (0.0, -1.58, 0.1), (0.6, 0.16, 0.03), CARBON))
    for side in (-1, 1):
        parts.append(box("EndPlate", (side * 0.58, -1.58, 0.2), (0.03, 0.18, 0.1), SHELL))

    # rear wing on a pylon: thin, and high enough to sit above the cover
    parts.append(box("Wing", (0.0, 1.5, 0.86), (0.5, 0.13, 0.03), CARBON))
    parts.append(box("Pylon", (0.0, 1.44, 0.62), (0.04, 0.07, 0.16), CARBON))
    for side in (-1, 1):
        parts.append(box("WingEnd", (side * 0.52, 1.5, 0.76), (0.025, 0.16, 0.12), SHELL))

    # cockpit surround, halo and roll hoop
    parts.append(box("Cockpit", (0.0, -0.24, 0.77), (0.24, 0.26, 0.03), CARBON))
    parts.append(box("Halo", (0.0, -0.48, 0.82), (0.03, 0.2, 0.03), TRIM))
    parts.append(box("RollHoop", (0.0, 0.22, 0.8), (0.09, 0.05, 0.07), CARBON))

    # a windscreen the camera reads through
    parts.append(box("Screen", (0.0, -0.64, 0.69), (0.16, 0.1, 0.07), GLASS))

    # headlights, so the car has two bright points the way the code car does
    for side in (-1, 1):
        parts.append(box("Lamp", (side * 0.24, -1.44, 0.32), (0.07, 0.03, 0.04), (0.96, 0.98, 1.0)))

    car = join(parts, "Car")
    bevel(car, 0.012)
    bake_ao(car, strength=0.28, distance=2.0)
    export([car], "car.glb")


def cylinder(name, center, axis, radius, length, segments, color):
    bpy.ops.mesh.primitive_cylinder_add(vertices=segments, radius=radius, depth=length)
    obj = bpy.context.object
    obj.name = name
    if axis == "X":
        obj.rotation_euler = (0.0, math.radians(90), 0.0)
    obj.location = center
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    paint(obj, color)
    shade_flat(obj)
    return obj


def build_wheel():
    """Radius 0.4 and width 0.34, the numbers the car code already spins."""
    parts = [cylinder("Tyre", (0.0, 0.0, 0.0), "X", 0.4, 0.34, 16, (0.13, 0.13, 0.12))]
    parts.append(cylinder("Rim", (0.0, 0.0, 0.0), "X", 0.24, 0.36, 12, (0.62, 0.6, 0.55)))
    for i in range(6):
        angle = i / 6 * math.tau + 0.4
        parts.append(box("Spoke",
                         (0.0, math.cos(angle) * 0.2, math.sin(angle) * 0.2),
                         (0.19, 0.03, 0.03), (0.26, 0.25, 0.24)))
    parts.append(cylinder("Hub", (0.0, 0.0, 0.0), "X", 0.08, 0.4, 8, (0.9, 0.88, 0.8)))
    wheel = join(parts, "Wheel")
    bake_ao(wheel, strength=0.45, distance=1.2)
    export([wheel], "wheel.glb")


# ---------------------------------------------------------------- props
def build_rock(seed, filename, scale=1.0):
    """A cluster of three stones: one broad base, two shoulders."""
    palette = [(0.56, 0.51, 0.44), (0.48, 0.44, 0.39), (0.61, 0.57, 0.5)]
    parts = []
    for index in range(3):
        angle = seed * 1.7 + index * 2.1
        radius = 0.0 if index == 0 else 0.9 + 0.4 * index
        height = (1.5 - index * 0.35) * scale
        spread = (1.0 - index * 0.18) * scale
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=1.0,
                                              location=(math.cos(angle) * radius * scale,
                                                        math.sin(angle) * radius * scale,
                                                        height * 0.55))
        stone = bpy.context.object
        stone.name = "Stone%d" % index
        stone.scale = (spread, spread * 0.9, height * 0.62)
        stone.rotation_euler = (0.3 * math.sin(seed + index), 0.2 * math.cos(seed * 2 + index), angle)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        paint(stone, palette[index % 3])
        shade_flat(stone)
        parts.append(stone)
    rock = join(parts, "Rock")
    bake_ao(rock, strength=0.75, distance=1.6)
    export([rock], filename)


def build_stand():
    """A small grandstand: a stepped block with a roof, for the start straight."""
    parts = []
    deck = (0.72, 0.71, 0.68)
    roof = (0.86, 0.84, 0.8)
    seat = (0.42, 0.46, 0.52)
    for step in range(5):
        parts.append(box("Step", (0.0, step * 0.9, 0.4 + step * 0.5),
                         (3.2, 0.45, 0.25), deck))
        parts.append(box("Seats", (0.0, step * 0.9 - 0.2, 0.72 + step * 0.5),
                         (3.0, 0.12, 0.1), seat))
    for side in (-1, 1):
        parts.append(box("Post", (side * 3.0, 2.2, 2.2), (0.12, 0.12, 1.6), roof))
    parts.append(box("Roof", (0.0, 2.2, 3.9), (3.3, 2.3, 0.09), roof))
    stand = join(parts, "Stand")
    bake_ao(stand, strength=0.6)
    export([stand], "stand.glb")


def main():
    reset()
    build_car()
    reset()
    build_wheel()
    reset()
    build_rock(3, "rock_a.glb", 1.0)
    reset()
    build_rock(11, "rock_b.glb", 0.7)
    reset()
    build_stand()
    print("ALL TRACKBOUND ASSETS DONE")


main()
