"""Renders the Outpost station, one light at a time, for the shader in light.ts.

blender -b --factory-startup --python scene.py -- <surface|cutaway> <out dir> <width> <samples> [pass,pass]
"""
import json
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

view, out, width, samples, *rest = sys.argv[sys.argv.index('--') + 1:]
width, samples = int(width), int(samples)
only = rest[0].split(',') if rest else None
DRAFT = width < 1400
rng = np.random.default_rng(7)
random.seed(7)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
root = scene.collection


# Materials ------------------------------------------------------------------
def material(name, color, rough=0.6, metal=0.0, emit=0.0, bump=0.0, scale=3.0, vary=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Metallic'].default_value = metal
    if emit:
        shader.inputs['Emission Color'].default_value = (*color, 1)
        shader.inputs['Emission Strength'].default_value = emit
    if bump or vary:
        where = nodes.new('ShaderNodeNewGeometry')
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = scale
        noise.inputs['Detail'].default_value = 9
        noise.inputs['Roughness'].default_value = 0.62
        links.new(where.outputs['Position'], noise.inputs['Vector'])
        if bump:
            relief = nodes.new('ShaderNodeBump')
            relief.inputs['Strength'].default_value = bump
            relief.inputs['Distance'].default_value = 0.12
            links.new(noise.outputs['Fac'], relief.inputs['Height'])
            links.new(relief.outputs['Normal'], shader.inputs['Normal'])
        if vary:
            wide = nodes.new('ShaderNodeTexNoise')
            wide.inputs['Scale'].default_value = scale * 0.13
            wide.inputs['Detail'].default_value = 7
            links.new(where.outputs['Position'], wide.inputs['Vector'])
            ramp = nodes.new('ShaderNodeMapRange')
            ramp.inputs['From Min'].default_value = 0.3
            ramp.inputs['From Max'].default_value = 0.7
            ramp.inputs['To Min'].default_value = 1 - vary
            ramp.inputs['To Max'].default_value = 1 + vary
            links.new(wide.outputs['Fac'], ramp.inputs['Value'])
            tint = nodes.new('ShaderNodeVectorMath')
            tint.operation = 'SCALE'
            tint.inputs[0].default_value = color
            links.new(ramp.outputs['Result'], tint.inputs['Scale'])
            links.new(tint.outputs['Vector'], shader.inputs['Base Color'])
    return mat


LIGHT = (1.0, 0.95, 0.89)
regolith = material('regolith', (0.125, 0.123, 0.119), 1, bump=0.9, scale=1.5, vary=0.3)
coarse = regolith.node_tree
_n, _l = coarse.nodes, coarse.links
_wide, _relief = _n.new('ShaderNodeTexNoise'), _n.new('ShaderNodeBump')
_wide.inputs['Scale'].default_value, _wide.inputs['Detail'].default_value, _wide.inputs['Roughness'].default_value = 0.055, 13, 0.66
_relief.inputs['Strength'].default_value, _relief.inputs['Distance'].default_value = 0.8, 5
_l.new(next(n for n in _n if n.type == 'NEW_GEOMETRY').outputs['Position'], _wide.inputs['Vector'])
_l.new(_wide.outputs['Fac'], _relief.inputs['Height'])
_l.new(_relief.outputs['Normal'], next(n for n in _n if n.type == 'BUMP' and n != _relief).inputs['Normal'])
stone = material('stone', (0.15, 0.148, 0.143), 0.95, bump=0.5, scale=5, vary=0.2)
hull = material('hull', (0.66, 0.66, 0.645), 0.48, bump=0.05, scale=6, vary=0.07)
panel = material('panel', (0.4, 0.4, 0.4), 0.5, 0.3)
dark = material('dark', (0.035, 0.037, 0.04), 0.5, 0.4)
rubber = material('rubber', (0.02, 0.02, 0.021), 0.85)
solar = material('solar', (0.012, 0.018, 0.035), 0.16, 0.6)
signal = material('signal', (0.62, 0.035, 0.018), 0.5)
glow = material('glow', LIGHT, emit=1)
soft = material('soft', LIGHT, emit=1)
beacon = material('beacon', (1, 0.06, 0.03), emit=1)
door = material('door', LIGHT, emit=1)
glowing = [glow, soft, beacon, door]


# Shapes ---------------------------------------------------------------------
def mesh(name, build, mat, bevel=0.0, smooth=None, at=(0, 0, 0), turn=0.0, parent=None):
    data = bpy.data.meshes.new(name)
    bm = bmesh.new()
    build(bm)
    bm.normal_update()
    bm.to_mesh(data)
    bm.free()
    data.materials.append(mat)
    item = bpy.data.objects.new(name, data)
    root.objects.link(item)
    item.location = at
    item.rotation_euler[2] = turn
    if parent:
        item.parent = parent
    if smooth is not None:
        data.polygons.foreach_set('use_smooth', [True] * len(data.polygons))
        data.set_sharp_from_angle(angle=math.radians(smooth))
    if bevel:
        mod = item.modifiers.new('bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = 3
        mod.limit_method = 'ANGLE'
    return item


def box(size, mat, at=(0, 0, 0), bevel=0.04, turn=0.0, parent=None, tip=0.0):
    def build(bm):
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Rotation(tip, 4, 'X') @ Matrix.Diagonal((*size, 1)))
    return mesh('box', build, mat, bevel, 30, at, turn, parent)


def tube(radius, length, mat, at=(0, 0, 0), axis='Z', turn=0.0, parent=None, bevel=0.03, sides=48, top=None):
    spin = {'Z': Matrix(), 'X': Matrix.Rotation(math.pi / 2, 4, 'Y'), 'Y': Matrix.Rotation(math.pi / 2, 4, 'X')}[axis]
    def build(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=radius, radius2=radius if top is None else top, depth=length, matrix=spin)
    return mesh('tube', build, mat, bevel, 35, at, turn, parent)


def ball(radius, mat, at=(0, 0, 0), parent=None, squash=1.0, detail=48):
    def build(bm):
        bmesh.ops.create_uvsphere(bm, u_segments=detail, v_segments=detail // 2, radius=radius, matrix=Matrix.Diagonal((1, 1, squash, 1)))
    return mesh('ball', build, mat, 0, 180, at, 0, parent)


def torus(radius, thick, mat, at=(0, 0, 0), axis='Z', turn=0.0, parent=None):
    spin = {'Z': Matrix(), 'X': Matrix.Rotation(math.pi / 2, 4, 'Y'), 'Y': Matrix.Rotation(math.pi / 2, 4, 'X')}[axis]
    def build(bm):
        rows = [[bm.verts.new(spin @ Vector(((radius + thick * math.cos(b)) * math.cos(a), (radius + thick * math.cos(b)) * math.sin(a), thick * math.sin(b))))
                 for b in np.linspace(0, math.tau, 12, endpoint=False)] for a in np.linspace(0, math.tau, 72, endpoint=False)]
        for i, row in enumerate(rows):
            ahead = rows[(i + 1) % len(rows)]
            for j in range(12):
                bm.faces.new((row[j], ahead[j], ahead[(j + 1) % 12], row[(j + 1) % 12]))
    return mesh('torus', build, mat, 0, 180, at, turn, parent)


def arch_line(half, rise, steps=28):
    """A doorway: straight sides, round top. `rise` is the height of the straight part."""
    return [(-half, 0.0), *[(-half * math.cos(a), rise + half * math.sin(a)) for a in np.linspace(0, math.pi, steps)], (half, 0.0)]


def arch(half, rise, y0, y1, mat, inner=None, at=(0, 0, 0), bevel=0.03, parent=None, turn=0.0):
    """An arch extruded along Y, hollow when `inner` gives the opening's (half, rise)."""
    def build(bm):
        outer = arch_line(half, rise)
        rings = [outer, arch_line(*inner)] if inner else [outer]
        front, back = [[[bm.verts.new((x, y, z)) for x, z in ring] for ring in rings] for y in (y0, y1)]
        for face, flip in ((front, False), (back, True)):
            if inner:
                for i in range(len(outer) - 1):
                    quad = [face[0][i], face[0][i + 1], face[1][i + 1], face[1][i]]
                    bm.faces.new(quad[::-1] if flip else quad)
            else:
                bm.faces.new(face[0][::-1] if flip else face[0])
        for r in range(len(rings)):
            for i in range(len(outer) - (1 if inner else 0)):
                j = (i + 1) % len(outer)
                bm.faces.new((front[r][i], back[r][i], back[r][j], front[r][j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh('arch', build, mat, bevel, 30, at, turn, parent)


def dome(radius, mat, at=(0, 0, 0), sink=0.12, segments=44, rows=10, gap=0.035, lift=0.05):
    """A paneled dome, cut flat a little below its middle."""
    ball(radius - 0.02, dark, at, detail=64)
    def build(bm):
        low = -math.asin(sink)
        grid = [[bm.verts.new((radius * math.cos(e) * math.cos(a), radius * math.cos(e) * math.sin(a), radius * math.sin(e)))
                 for a in np.linspace(0, math.tau, segments, endpoint=False)] for e in np.linspace(low, math.radians(80), rows)]
        for low_row, high_row in zip(grid, grid[1:]):
            for i in range(segments):
                j = (i + 1) % segments
                bm.faces.new((low_row[i], low_row[j], high_row[j], high_row[i]))
        bm.normal_update()
        bmesh.ops.inset_individual(bm, faces=list(bm.faces), thickness=gap, depth=lift, use_even_offset=True)
    return mesh('dome', build, mat, 0.012 if not DRAFT else 0, 20, at)


# Lights ---------------------------------------------------------------------
lamps = []
def lamp(kind, at, aim, power, size=0.3, color=LIGHT, cone=60, group='lamps', parent=None):
    data = bpy.data.lights.new(kind, kind)
    data.color = color
    data.energy = power
    if kind == 'SPOT':
        data.spot_size = math.radians(cone)
        data.spot_blend = 0.6
        data.shadow_soft_size = size
    elif kind == 'AREA':
        data.shape = 'RECTANGLE'
        data.size, data.size_y = size if isinstance(size, tuple) else (size, size)
    elif kind == 'POINT':
        data.shadow_soft_size = size
    item = bpy.data.objects.new(kind, data)
    root.objects.link(item)
    item.location = at
    item.rotation_euler = (Vector(aim) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    if parent:
        item.parent = parent
    lamps.append((item, group))
    return item


def sun(name, azimuth, height, strength, color):
    """`azimuth` is where the sun stands: 0 is behind the camera, 90 is to its right."""
    data = bpy.data.lights.new(name, 'SUN')
    data.energy, data.color, data.angle = strength, color, math.radians(0.5)
    item = bpy.data.objects.new(name, data)
    root.objects.link(item)
    a, e = math.radians(azimuth), math.radians(height)
    item.rotation_euler = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))).to_track_quat('Z', 'Y').to_euler()
    lamps.append((item, name))


# Ground ---------------------------------------------------------------------
table = rng.permutation(256)
angles = rng.random(256) * math.tau
def noise(x, y):
    xi, yi = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - xi, y - yi
    u, v = fx ** 3 * (fx * (fx * 6 - 15) + 10), fy ** 3 * (fy * (fy * 6 - 15) + 10)
    def corner(i, j):
        a = angles[table[(table[(xi + i) & 255] + yi + j) & 255]]
        return np.cos(a) * (fx - i) + np.sin(a) * (fy - j)
    return (corner(0, 0) * (1 - u) + corner(1, 0) * u) * (1 - v) + (corner(0, 1) * (1 - u) + corner(1, 1) * u) * v


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class Ground:
    """A crater field, dense by the station and coarse at the horizon."""
    def __init__(self, count, near=22, reach=1500, flat=(0, 2, 17)):
        t = np.linspace(-1, 1, count)
        axis = np.sign(t) * (np.abs(t) * near * 3 + np.abs(t) ** 5 * (reach - near * 3))
        self.x, self.y = axis, axis + 0.0
        X, Y = np.meshgrid(self.x, self.y, indexing='ij')
        far = np.hypot(X, Y)
        Z = sum(noise(X / s + k * 9.1, Y / s - k * 5.3) * h for k, (s, h) in enumerate([(160, 9), (62, 3.4), (24, 1.1), (9, 0.36), (3.4, 0.12), (1.3, 0.045)]))
        # Rounded lunar massifs around the far side.
        for cx, cy, wide, high in [(-640, 1050, 330, 175), (-180, 1300, 300, 120), (330, 1180, 260, 150), (820, 900, 340, 230), (1250, 620, 300, 120), (-1150, 900, 320, 170)]:
            d = np.hypot((X - cx) / wide, (Y - cy) / (wide * 0.8))
            Z += high * np.exp(-d ** 2 * 1.5) * (1 + noise(X / 120 + cx, Y / 120) * 0.55 + noise(X / 44, Y / 44 + cy) * 0.26 + noise(X / 17, Y / 17) * 0.1)
        level = 1 - smooth(flat[2], flat[2] * 2.3, np.hypot(X - flat[0], Y - flat[1]))
        Z = Z * (1 - level * 0.94)
        for _ in range(2200 if DRAFT else 6000):
            r = 0.3 * (1 - rng.random()) ** -0.68
            r = min(r, 70)
            spread = 18 + r * 26
            cx, cy = rng.normal(0, spread), rng.normal(8, spread)
            if math.hypot(cx - flat[0], cy - flat[1]) < flat[2] * (0.72 if r < 0.9 else 1) + r * 1.6:
                continue
            i0, i1 = np.searchsorted(self.x, [cx - r * 3, cx + r * 3])
            j0, j1 = np.searchsorted(self.y, [cy - r * 3, cy + r * 3])
            if i1 - i0 < 4 or j1 - j0 < 4:
                continue
            d = np.hypot(X[i0:i1, j0:j1] - cx, Y[i0:i1, j0:j1] - cy) / r
            age = 0.35 + rng.random() * 0.65
            bowl = np.where(d < 1, (d ** 2 - 1) * 0.3 + 0.055, 0.055 * np.maximum(d, 1) ** -3.4) * (1 - smooth(2.2, 3, d))
            Z[i0:i1, j0:j1] += bowl * r * age
        self.z = Z
    def at(self, x, y):
        i = int(np.clip(np.searchsorted(self.x, x) - 1, 0, len(self.x) - 2))
        j = int(np.clip(np.searchsorted(self.y, y) - 1, 0, len(self.y) - 2))
        u, v = (x - self.x[i]) / (self.x[i + 1] - self.x[i]), (y - self.y[j]) / (self.y[j + 1] - self.y[j])
        z = self.z
        return float((z[i, j] * (1 - u) + z[i + 1, j] * u) * (1 - v) + (z[i, j + 1] * (1 - u) + z[i + 1, j + 1] * u) * v)
    def press(self, points, half=0.17, deep=0.05):
        """Wheel tracks: two grooves along a line of points."""
        X, Y = np.meshgrid(self.x, self.y, indexing='ij')
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            span = max(math.hypot(bx - ax, by - ay), 1e-6)
            i0, i1 = np.searchsorted(self.x, [min(ax, bx) - 2, max(ax, bx) + 2])
            j0, j1 = np.searchsorted(self.y, [min(ay, by) - 2, max(ay, by) + 2])
            x, y = X[i0:i1, j0:j1], Y[i0:i1, j0:j1]
            along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / span
            across = np.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / span
            hit = (along >= 0) & (along < span) & (np.abs(across - 0.95) < half)
            self.z[i0:i1, j0:j1] -= np.where(hit, deep * (0.75 + 0.25 * np.sign(np.sin(along * 22))), 0)
    def build(self, cut=None):
        n, m = len(self.x), len(self.y)
        X, Y = np.meshgrid(self.x, self.y, indexing='ij')
        points = np.stack([X, Y, self.z], -1).reshape(-1, 3).astype('f4')
        i, j = np.meshgrid(np.arange(n - 1), np.arange(m - 1), indexing='ij')
        a = (i * m + j).ravel()
        if cut is not None:
            a = a[points[a, 1] >= cut]
        faces = np.stack([a, a + m, a + m + 1, a + 1], -1)
        data = bpy.data.meshes.new('ground')
        data.vertices.add(len(points))
        data.vertices.foreach_set('co', points.ravel())
        data.loops.add(faces.size)
        data.loops.foreach_set('vertex_index', faces.ravel().astype('i4'))
        data.polygons.add(len(faces))
        data.polygons.foreach_set('loop_start', np.arange(0, faces.size, 4, dtype='i4'))
        data.polygons.foreach_set('use_smooth', np.ones(len(faces), dtype=bool))
        data.update(calc_edges=True)
        data.materials.append(regolith)
        item = bpy.data.objects.new('ground', data)
        root.objects.link(item)


def rocks(ground, count, clear=9.0, cut=None, road=()):
    shapes = []
    for k in range(7):
        def build(bm):
            bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1)
            for v in bm.verts:
                c = v.co * 1.3 + Vector((k * 7.1, 0, 0))
                n = float(noise(np.array([c.x + c.z * 0.7]), np.array([c.y - c.z * 0.5]))[0])
                v.co *= 1 + n * 0.75
                v.co.z *= 0.66
        item = mesh('rock', build, stone, 0, 40)
        root.objects.unlink(item)
        shapes.append(item.data)
    for _ in range(count):
        spread = 14 + 70 * random.random() ** 2
        x, y = random.gauss(0, spread), random.gauss(-4, spread)
        if math.hypot(x, y) < clear or y < -44 or (cut is not None and y < cut + 0.6):
            continue
        size = min(0.05 * (1 - random.random()) ** -0.62, 1.5)
        # Nothing big near the camera or on the track.
        if y < -9:
            size = min(size, 0.34)
        if any(math.hypot(x - a, y - b) < 1.5 + size for a, b in road):
            continue
        item = bpy.data.objects.new('rock', random.choice(shapes))
        root.objects.link(item)
        item.location = (x, y, ground.at(x, y) + size * 0.12)
        item.scale = [size * random.uniform(0.7, 1.3) for _ in range(3)]
        item.rotation_euler = (0, 0, random.random() * math.tau)


# Things ---------------------------------------------------------------------
def group(at, turn=0.0):
    item = bpy.data.objects.new('group', None)
    root.objects.link(item)
    item.location = at
    item.rotation_euler[2] = turn
    return item


def station():
    """The logo, built: a dome with one lit doorway."""
    dome(7.4, hull, (0, 0, 0.9))
    tube(7.75, 0.55, panel, (0, 0, 0.2), bevel=0.08, sides=96)
    torus(7.62, 0.045, soft, (0, 0, 0.53))
    # The doorway stands proud of the dome, so its light has somewhere to land.
    arch(2.5, 2.35, -8.9, -4.6, hull, (2.02, 2.35), bevel=0.05)
    arch(2.62, 2.35, -8.98, -8.62, panel, (2.02, 2.35), bevel=0.04)
    arch(2.02, 2.35, -7.62, -7.5, door)
    for z in (0.0, 2.35):
        box((4.04, 0.09, 0.07), dark, (0, -7.72, max(z, 0.05)), 0.01)
    for x in (-0.68, 0.68):
        box((0.07, 0.09, 4.2), dark, (x, -7.72, 2.1), 0.01)
    box((5.6, 3.6, 0.22), panel, (0, -9.6, 0.1), 0.06)
    lamp('AREA', (0, -8.4, 2.5), (0, -14, 0.4), 900, (3.2, 3.4))
    tube(1.45, 0.5, panel, (0, 0, 8.32), bevel=0.08)
    tube(1.1, 0.35, dark, (0, 0, 8.68), bevel=0.05)

    for side, reach, turn in ((-1, 15.2, 0.2), (1, 14.4, -0.26)):
        wing = group((side * reach, 2.6 if side < 0 else 3.4, 2.35), turn)
        tube(2.35, 8.6, hull, (0, 0, 0), 'X', parent=wing, bevel=0.12, sides=64)
        for end in (-1, 1):
            cap = ball(2.35, hull, (end * 4.28, 0, 0), wing, detail=48)
            cap.scale = (0.42, 1, 1)
        for x in (-4.25, -1.5, 1.5, 4.25):
            torus(2.36, 0.09, panel, (x, 0, 0), 'X', parent=wing)
        for x in (-2.9, 0, 2.9):
            tube(0.56, 0.3, panel, (x, -2.2, 0.42), 'Y', parent=wing, bevel=0.03)
            tube(0.43, 0.06, glow, (x, -2.36, 0.42), 'Y', parent=wing, bevel=0)
            torus(0.5, 0.055, dark, (x, -2.36, 0.42), 'Y', parent=wing)
        for x in (-3.2, 3.2):
            box((0.5, 3.6, 1.2), panel, (x, 0, -1.95), 0.06, parent=wing)
        lamp('SPOT', (side * reach, -1.6, 4.9), (side * reach * 0.98, -7, 0), 420, 0.12, cone=105)
        tube(1.35, 7, panel, (side * 8.6, 1.6, 1.9), 'X', bevel=0.05)
        for x in np.linspace(7.4, 10.4, 5):
            torus(1.36, 0.06, dark, (side * x, 1.6, 1.9), 'X')

    # The mast, and the one red light.
    mast = group((9.6, 7.5, 0))
    for x, y in ((-0.35, -0.35), (0.35, -0.35), (0, 0.42)):
        tube(0.055, 17, panel, (x, y, 8.5), parent=mast, bevel=0, sides=10)
    for z in np.arange(0.8, 17, 1.1):
        for a, b in (((-0.35, -0.35), (0.35, -0.35)), ((0.35, -0.35), (0, 0.42)), ((0, 0.42), (-0.35, -0.35))):
            p, q = Vector((*a, z)), Vector((*b, z + 0.8))
            bar = tube(0.022, (q - p).length, panel, (p + q) / 2, parent=mast, bevel=0, sides=6)
            bar.rotation_euler = (q - p).to_track_quat('Z', 'Y').to_euler()
    tube(0.03, 2.6, panel, (0, 0, 18), parent=mast, bevel=0, sides=8)
    ball(0.17, beacon, (0, 0, 19.4), mast, detail=20)
    lamp('POINT', (9.6, 7.5, 19.4), (9.6, 7.5, 0), 900, 0.2, (1, 0.05, 0.02), group='beacon')
    dish = group((9.6, 6.9, 12.4))
    def bowl(bm):
        rows = [[bm.verts.new((r * math.cos(a), -0.32 * r * r - 0.2, r * math.sin(a))) for a in np.linspace(0, math.tau, 40, endpoint=False)] for r in np.linspace(0.05, 1.35, 9)]
        for low, high in zip(rows, rows[1:]):
            for i in range(40):
                bm.faces.new((low[i], high[i], high[(i + 1) % 40], low[(i + 1) % 40]))
    mesh('dish', bowl, hull, 0, 180, (0, 0, 0), 0, dish)
    dish.rotation_euler = (0.5, 0, 0.6)

    # Solar wings, turned to the light.
    for k in range(4):
        x, y = -27 - k * 5.4, 9 + k * 2.3
        stand = group((x, y, 0), 0.32)
        tube(0.09, 3.4, panel, (0, 0, 1.7), parent=stand, sides=12, bevel=0)
        box((4.7, 0.07, 2.9), solar, (0, -0.1, 3.5), 0.02, parent=stand, tip=-0.42)
        for x2 in (-1.57, 0, 1.57):
            box((0.05, 0.1, 2.95), panel, (x2, -0.13, 3.5), 0, parent=stand, tip=-0.42)


def rover(at, turn, lit=True):
    car = group(at, turn)
    box((3.5, 1.5, 0.36), hull, (0, 0, 0.98), 0.1, parent=car)
    box((1.25, 1.36, 0.95), hull, (0.95, 0, 1.6), 0.24, parent=car)
    box((0.07, 1.12, 0.5), dark, (1.58, 0, 1.72), 0.03, parent=car)
    for k, (x, h) in enumerate(((-0.95, 0.72), (-0.2, 0.52))):
        box((0.66, 1.2, h), panel if k else signal, (x, 0, 1.17 + h / 2), 0.05, parent=car)
    for x in (-1.32, 0, 1.32):
        for y in (-0.95, 0.95):
            tube(0.46, 0.36, rubber, (x, y, 0.46), 'Y', parent=car, bevel=0.07)
            tube(0.24, 0.38, panel, (x, y, 0.46), 'Y', parent=car, bevel=0.03)
            torus(0.44, 0.035, dark, (x, y - 0.1, 0.46), 'Y', parent=car)
            torus(0.44, 0.035, dark, (x, y + 0.1, 0.46), 'Y', parent=car)
    tube(0.03, 1.5, panel, (0.5, 0.45, 2.7), parent=car, bevel=0, sides=8)
    tube(0.3, 0.05, hull, (0.5, 0.45, 3.4), parent=car, bevel=0.01, top=0.36)
    for y in (-0.48, 0.48):
        tube(0.12, 0.08, glow, (1.78, y, 1.06), 'X', parent=car, bevel=0.01)
        if lit:
            tube(0.1, 0.12, glow, (1.62, y, 2.2), 'X', parent=car, bevel=0.01)
            lamp('SPOT', (1.75, y, 2.2), (9, y * 2.2, -0.2), 7000, 0.05, cone=52, parent=car)
    return car


# Render ---------------------------------------------------------------------
def setup(ratio, lens, at, shift=(0, 0), ortho=None):
    data = bpy.data.cameras.new('camera')
    data.lens, data.clip_end = lens, 5000
    data.shift_x, data.shift_y = shift
    if ortho:
        data.type, data.ortho_scale = 'ORTHO', ortho
    camera = bpy.data.objects.new('camera', data)
    root.objects.link(camera)
    camera.location = at
    camera.rotation_euler = (math.pi / 2, 0, 0)
    scene.camera = camera
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == 'METAL'
    c = scene.cycles
    c.device, c.samples, c.use_denoising, c.denoiser = 'GPU', samples, True, 'OPENIMAGEDENOISE'
    c.max_bounces, c.sample_clamp_indirect = 5, 4
    scene.render.resolution_x, scene.render.resolution_y = width, round(width / ratio)
    scene.render.film_transparent = True
    scene.render.use_persistent_data = True
    scene.view_settings.view_transform = 'Standard'
    scene.world = bpy.data.worlds.new('sky')
    scene.world.use_nodes = True
    return camera


def shoot(name, fill=0.0, glows=None, exposure=0.0, crop=None):
    """One light at a time: every lamp in `name`'s group on, all others off."""
    if only and name not in only:
        return
    for item, group_name in lamps:
        item.hide_render = group_name != name
    for mat in glowing:
        value = (glows or {}).get(mat.name, 0)
        shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        shader.inputs['Emission Strength'].default_value = value
    sky = next(n for n in scene.world.node_tree.nodes if n.type == 'BACKGROUND')
    sky.inputs['Color'].default_value = (0.62, 0.76, 1, 1)
    sky.inputs['Strength'].default_value = fill
    scene.view_settings.exposure = exposure
    settings = scene.render.image_settings
    settings.file_format, settings.quality = 'WEBP', 92 if not DRAFT else 80
    settings.color_mode = 'RGB'
    render = scene.render
    render.filepath = os.path.join(out, f'{view}-{name}.webp')
    # A crop is rendered at twice the size, for the parts the page zooms into.
    render.use_border = render.use_crop_to_border = bool(crop)
    if crop:
        render.border_min_x, render.border_max_x, render.border_min_y, render.border_max_y = crop
        render.resolution_percentage = 200
    bpy.ops.render.render(write_still=True)
    render.resolution_percentage = 100
    print('SHOT', name, flush=True)


def shoot_mask():
    """White wherever there is ground or station, so the page can put its own sky behind."""
    if only and 'mask' not in only:
        return
    mat = material('mask', (1, 1, 1), emit=1)
    glowing.append(mat)
    bpy.context.view_layer.material_override = mat
    shoot('mask', glows={'mask': 1})
    bpy.context.view_layer.material_override = None


def shoot_depth(near, far):
    """Distance from the camera on a log scale. White is near, and the sky is black."""
    if only and 'depth' not in only:
        return
    mat = bpy.data.materials.new('depth')
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    camera, log, spread = nodes.new('ShaderNodeCameraData'), nodes.new('ShaderNodeMath'), nodes.new('ShaderNodeMapRange')
    log.operation, log.inputs[1].default_value = 'LOGARITHM', math.e
    spread.inputs['From Min'].default_value, spread.inputs['From Max'].default_value = math.log(near), math.log(far)
    spread.inputs['To Min'].default_value, spread.inputs['To Max'].default_value = 1, 0.02
    emission, end = nodes.new('ShaderNodeEmission'), nodes.new('ShaderNodeOutputMaterial')
    links.new(camera.outputs['View Z Depth'], log.inputs[0])
    links.new(log.outputs[0], spread.inputs['Value'])
    links.new(spread.outputs['Result'], emission.inputs['Color'])
    links.new(emission.outputs[0], end.inputs['Surface'])
    bpy.context.view_layer.material_override = mat
    scene.view_settings.view_transform = 'Raw'
    scene.cycles.samples, scene.cycles.use_denoising = 8, False
    shoot('depth')
    bpy.context.view_layer.material_override = None
    scene.view_settings.view_transform = 'Standard'
    scene.cycles.samples, scene.cycles.use_denoising = samples, True


def surface():
    ground = Ground(700 if DRAFT else 1900)
    near = [(14 - 30 * t, -16.5 - 9 * t + math.sin(t * 5) * 1.2) for t in np.linspace(-0.6, 1.4, 60)]
    ground.press(near)
    ground.build()
    rocks(ground, 500 if DRAFT else 4200, clear=11, road=near)
    station()
    x, y = near[42]
    ahead = near[43]
    rover((x, y, ground.at(x, y)), math.atan2(ahead[1] - y, ahead[0] - x) - 0.12)
    camera = setup(16 / 10, 30, (-10, -46, 3.1), (0, 0.145))

    # Where the far rovers drive, as [x, y, depth] on screen, for the page to animate.
    from bpy_extras.object_utils import world_to_camera_view
    bpy.context.view_layer.update()
    routes = []
    for line in ([(-6, -10), (-20, -4), (-36, 6), (-52, 34), (-66, 80), (-60, 150), (-90, 240)], [(18, -8), (30, 6), (40, 34), (44, 80), (70, 150), (110, 260)], [(-3, -12), (-14, -14), (-28, -8), (-50, 4), (-90, 30), (-150, 70)]):
        spots = []
        for (ax, ay), (bx, by) in zip(line, line[1:]):
            for t in np.linspace(0, 1, 9)[:-1]:
                px, py = ax + (bx - ax) * t, ay + (by - ay) * t
                p = world_to_camera_view(scene, camera, Vector((px, py, ground.at(px, py) + 0.9)))
                spots.append([round(p.x, 4), round(1 - p.y, 4), round(p.z, 1)])
        routes.append(spots)
    with open(os.path.join(out, 'routes.json'), 'w') as file:
        json.dump(routes, file, separators=(',', ':'))

    sun('day', -68, 17, 7, (1, 0.985, 0.96))
    sun('dusk', -104, 5, 8, (1, 0.97, 0.93))
    sun('dawn', 82, 9, 7, (1, 0.985, 0.97))
    shoot('day', 0.02)
    shoot('dusk')
    shoot('dawn')
    shoot('fill', 0.35)
    shoot('lamps', glows={'glow': 5, 'soft': 4, 'door': 3.2})
    shoot('beacon', glows={'beacon': 3})
    shoot_mask()
    shoot_depth(18, 1800)


def rounded(x0, x1, z0, z1, r, steps=10):
    points = []
    for cx, cz, a in ((x1 - r, z1 - r, 0), (x0 + r, z1 - r, 90), (x0 + r, z0 + r, 180), (x1 - r, z0 + r, 270)):
        points += [(cx + r * math.cos(t), cz + r * math.sin(t)) for t in np.radians(np.linspace(a, a + 90, steps))]
    return points


def prism(line, y0, y1, mat, bevel=0.0, solid=True, inward=False):
    def build(bm):
        front, back = [[bm.verts.new((x, y, z)) for x, z in line] for y in (y0, y1)]
        for i in range(len(line)):
            j = (i + 1) % len(line)
            bm.faces.new((front[i], front[j], back[j], back[i]))
        bm.faces.new(back)
        if solid:
            bm.faces.new(front)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        if inward:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
    return mesh('prism', build, mat, bevel, 30)


def agent(at, turn=0.0, parent=None):
    """A small worker: rounded body, dark visor, two lit eyes."""
    body = group(at, turn)
    tube(0.36, 0.22, rubber, (0, 0, 0.13), parent=body, bevel=0.06)
    tube(0.42, 0.72, hull, (0, 0, 0.62), parent=body, bevel=0.14, top=0.36)
    ball(0.4, hull, (0, 0, 1.2), body, 0.86, 32)
    visor = ball(0.33, dark, (0, -0.13, 1.22), body, 0.62, 32)
    visor.scale = (1.02, 1, 1)
    for x in (-0.12, 0.12):
        ball(0.045, eyes, (x, -0.45, 1.23), body, 1.5, 12)
    for x in (-0.46, 0.46):
        tube(0.07, 0.6, panel, (x, -0.1, 0.72), parent=body, bevel=0.02, sides=16)
    return body


class Room:
    """One lit chamber in the cut face. Each has its own lights, so the page can switch it on."""
    def __init__(self, name, line, deep=6.5):
        self.name, self.line, self.deep = name, line, deep
        xs, zs = zip(*line)
        self.x0, self.x1, self.floor, self.top = min(xs), max(xs), min(zs), max(zs)
        cx, cz = (self.x0 + self.x1) / 2, (self.floor + self.top) / 2
        self.light = material(name, LIGHT, emit=1)
        self.screen = material(name + '-screen', (0.74, 0.85, 1), emit=1)
        glowing.extend([self.light, self.screen])
        prism(line, 0.0, deep, wall, solid=False, inward=True)
        # A thick collar where the ground was cut.
        def collar(bm):
            grow = 0.34
            outer = [(x + math.copysign(grow, x - cx) * min(1, abs(x - cx) * 3), z + math.copysign(grow, z - cz) * min(1, abs(z - cz) * 3)) for x, z in line]
            rings = [[bm.verts.new((x, y, z)) for x, z in ring] for ring, y in ((line, 0.4), (line, -0.16), (outer, -0.16), (outer, 0.4))]
            for a, b in zip(rings, rings[1:]):
                for i in range(len(line)):
                    j = (i + 1) % len(line)
                    bm.faces.new((a[i], a[j], b[j], b[i]))
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh('collar', collar, hull, 0.04, 30)
    def strip(self, x, wide, power, y=2.6, z=None):
        z = self.top - 0.32 if z is None else z
        box((wide, 0.34, 0.1), self.light, (x, y, z), 0.02)
        lamp('AREA', (x, y - 0.4, z - 0.12), (x, y + 0.2, self.floor), power, (wide, 0.7), group=self.name)


def cutaway():
    """The same station, with the ground cut open to show what is under it."""
    global wall, eyes
    wall = material('wall', (0.42, 0.42, 0.415), 0.6, vary=0.05, scale=2)
    eyes = material('eyes', (0.8, 0.9, 1), emit=1)
    glowing.append(eyes)
    earth = material('earth', (0.05, 0.049, 0.047), 1, bump=1, scale=1.1, vary=0.55)
    # Layers of settled dust, wavering a little.
    en, el = earth.node_tree.nodes, earth.node_tree.links
    place, squash, layer, tone, mul = (en.new(k) for k in ('ShaderNodeNewGeometry', 'ShaderNodeVectorMath', 'ShaderNodeTexNoise', 'ShaderNodeMapRange', 'ShaderNodeVectorMath'))
    squash.operation, squash.inputs[1].default_value = 'MULTIPLY', (0.05, 0, 0.5)
    layer.inputs['Detail'].default_value, layer.inputs['Distortion'].default_value = 6, 0.5
    tone.inputs['From Min'].default_value, tone.inputs['From Max'].default_value, tone.inputs['To Min'].default_value, tone.inputs['To Max'].default_value = 0.3, 0.7, 0.62, 1.4
    mul.operation = 'SCALE'
    base = next(n for n in en if n.type == 'BSDF_PRINCIPLED').inputs['Base Color']
    el.new(base.links[0].from_socket, mul.inputs[0])
    el.new(place.outputs['Position'], squash.inputs[0])
    el.new(squash.outputs[0], layer.inputs['Vector'])
    el.new(layer.outputs['Fac'], tone.inputs['Value'])
    el.new(tone.outputs['Result'], mul.inputs['Scale'])
    el.new(mul.outputs['Vector'], base)
    px = 9.0
    ground = Ground(700 if DRAFT else 1700, flat=(px, 9, 13))
    ground.build(cut=0)
    rocks(ground, 400 if DRAFT else 3200, cut=0)

    # Everything on the surface sits behind the cut.
    before = set(root.objects)
    station()
    shift = group((px, 12.4, 0))
    for item in set(root.objects) - before - {shift}:
        if item.parent is None:
            item.parent = shift

    line = [(x, ground.at(x, 0.0)) for x in np.linspace(-70, 70, 700)] + [(70, -60), (-70, -60)]
    face = prism(line, 0.0, 0.7, earth)
    for v in face.data.polygons:
        v.use_smooth = False
    rooms = {
        'projects': Room('projects', rounded(-21.5, 5.2, -10.2, -3.6, 1.5)),
        'today': Room('today', rounded(12.8, 25.4, -10.2, -3.6, 1.5)),
        'models': Room('models', rounded(-23.5, 5.2, -21.6, -13.2, 1.9), 7.5),
        'code': Room('code', rounded(12.8, 25.4, -20.4, -13.6, 1.5)),
        'memory': Room('memory', [(px + 5.1 * math.cos(a), -28.6 + 5.1 * math.sin(a)) for a in np.linspace(0, math.tau, 72, endpoint=False)]),
    }
    shaft = rounded(px - 1.7, px + 1.7, -23.3, -1.5, 0.6)
    halls = [rounded(5.5, px - 1.65, z, z + 2.7, 0.3) for z in (-9.9, -21.2)] + [rounded(px + 1.65, 12.5, z, z + 2.7, 0.3) for z in (-9.9, -20.1)]
    for shape in [shaft, *halls]:
        prism(shape, 0.0, 3.4, wall, solid=False, inward=True)
    for k, shape in enumerate([shaft, *halls, *[room.line for room in rooms.values()]]):
        cutter = prism(shape, -2, 2.5, dark)
        cutter.hide_render = True
        cutter.location.y = k * 0.0013
        mod = face.modifiers.new('cut', 'BOOLEAN')
        mod.object, mod.operation, mod.solver = cutter, 'DIFFERENCE', 'EXACT'
    for hall in halls:
        (x0, x1), z = (min(hall)[0], max(hall)[0]), max(z for _, z in hall)
        box((x1 - x0 - 0.6, 0.2, 0.08), glow, ((x0 + x1) / 2, 1.8, z - 0.12), 0.01)
        lamp('POINT', ((x0 + x1) / 2, 1.2, z - 0.6), (0, 0, -40), 26, 0.3)
        arch(0.95, 1.1, 3.2, 3.38, panel, (0.78, 1.1), at=((x0 + x1) / 2, 0, z - 2.66), bevel=0.02)
    # Stones left in the cut face, and the odd boulder.
    shapes = [item.data for item in root.objects if item.name.startswith('rock')][:60]
    holes = [(min(p[0] for p in o) - 0.9, max(p[0] for p in o) + 0.9, min(p[1] for p in o) - 0.9, max(p[1] for p in o) + 0.9) for o in [shaft, *halls, *[r.line for r in rooms.values()]]]
    for _ in range(500 if DRAFT else 2600):
        x, z = random.uniform(-30, 32), -0.7 - 36 * random.random()
        size = min(0.05 * (1 - random.random()) ** -0.6, 1.1)
        if any(a - size < x < b + size and c - size < z < d + size for a, b, c, d in holes):
            continue
        item = bpy.data.objects.new('stone', random.choice(shapes))
        root.objects.link(item)
        item.location = (x, size * 0.25, z)
        item.scale = (size * random.uniform(0.9, 1.7), size * 0.8, size)
        item.rotation_euler = (random.random(), random.uniform(-0.4, 0.4), random.random())
    # Lift: two rails and a car, with a light on each landing.
    for x in (px - 1.35, px + 1.35):
        box((0.14, 0.14, 22), panel, (x, 1.6, -12.8), 0.02)
    for z in np.arange(-23, -2, 1.6):
        box((2.7, 0.08, 0.08), panel, (px, 2.6, z), 0)
    box((2.5, 2, 2.7), hull, (px, 1.9, -15.1), 0.18)
    box((1.8, 0.1, 1.9), glow, (px, 0.88, -15.05), 0.02)
    agent((px, 0.35, -16.0))
    for z in (-3.0, -11.6, -22.6):
        box((1.6, 0.12, 0.08), glow, (px, 2.9, z), 0.01)
        lamp('POINT', (px, 0.9, z - 0.3), (px, 0, -30), 60, 0.3)

    # Projects: shelving, one bay per Project.
    room = rooms['projects']
    for x in (-15.5, -8, -0.8):
        room.strip(x, 4.6, 330)
    for bay, x in enumerate((-17.2, -11.6, -6.0, -0.6)):
        for z in (0.12, 1.75, 3.35):
            box((4.7, 1.5, 0.1), panel, (x, 5.2, room.floor + z), 0.02)
            at = x - 2.15
            while at < x + 1.7:
                w = random.choice((0.6, 0.8, 1.1, 1.3))
                h = random.uniform(0.5, 1.25)
                box((w - 0.08, random.uniform(0.7, 1.1), h), signal if (bay, z) == (1, 1.75) and at < x - 1 else random.choice((hull, hull, panel, dark)), (at + w / 2, 5.0, room.floor + z + 0.05 + h / 2), 0.05)
                at += w + random.choice((0, 0, 0.35))
        for side in (-2.4, 2.4):
            box((0.1, 1.5, 4.9), dark, (x + side, 5.2, room.floor + 2.5), 0.01)
    box((5.4, 1.5, 0.12), hull, (-8.9, 2.3, room.floor + 1.05), 0.04)
    for x in (-11.2, -6.6):
        box((0.14, 1.2, 1), dark, (x, 2.3, room.floor + 0.5), 0.02)
    for x, w, h in ((-10.4, 0.9, 0.5), (-9.2, 0.7, 0.75), (-7.4, 1.2, 0.3)):
        box((w, 0.7, h), signal if w == 0.7 else panel, (x, 2.3, room.floor + 1.11 + h / 2), 0.05)
    for x, y, turn in ((-13.4, 2.2, 0.7), (-5.2, 1.8, -0.5), (1.6, 3.2, 0.2)):
        agent((x, y, room.floor), turn)

    # Today: one wall of Todos, some done.
    room = rooms['today']
    for x in (16.4, 21.8):
        room.strip(x, 3.8, 250)
    box((9.4, 0.14, 4.1), dark, (19.1, 6.2, room.floor + 3.4), 0.05)
    for col in range(3):
        for row in range(5):
            x, z = 16.1 + col * 3.0, room.floor + 4.9 - row * 0.76
            done = (col, row) in ((0, 0), (0, 1), (0, 2), (1, 0), (1, 1), (2, 0))
            box((2.6, 0.08, 0.54), panel if done else room.screen, (x, 6.08, z), 0.03)
    box((6.4, 1.4, 0.12), hull, (19.1, 2.8, room.floor + 1.05), 0.04)
    box((5.6, 1, 0.95), panel, (19.1, 3.0, room.floor + 0.5), 0.04)
    for x, turn in ((15.2, 0.9), (23.3, -0.7)):
        agent((x, 2.2, room.floor), turn)

    # Models: a hangar. Each model is its own ship, docked in its own bay.
    room = rooms['models']
    for k, x in enumerate((-19.6, -12.6, -5.6, 1.2)):
        room.strip(x, 4.2, 480, 2.4)
        box((5.4, 4.6, 0.16), panel, (x, 3.9, room.floor + 0.1), 0.05)
        torus(2.3, 0.05, room.light, (x, 3.4, room.floor + 0.2))
        arch(2.3, 2.5, 7.3, 7.45, room.light, (2.18, 2.5), at=(x, 0, room.floor + 0.3), bevel=0)
        z = room.floor + 0.2
        if k == 0:
            tube(1.15, 3.4, hull, (x, 3.6, z + 2.6), bevel=0.2)
            tube(1.15, 1.7, hull, (x, 3.6, z + 5.15), bevel=0.05, top=0.2)
            torus(1.17, 0.07, signal, (x, 3.6, z + 3.5))
        elif k == 1:
            ball(1.75, hull, (x, 3.6, z + 2.9))
            torus(1.78, 0.1, panel, (x, 3.6, z + 2.9))
            tube(0.5, 0.3, dark, (x, 1.9, z + 3.3), 'Y')
            tube(0.38, 0.32, room.light, (x, 1.88, z + 3.3), 'Y')
        elif k == 2:
            for side in (-0.78, 0.78):
                tube(0.68, 4.0, hull, (x + side, 3.6, z + 3.0), bevel=0.22)
                tube(0.68, 0.9, panel, (x + side, 3.6, z + 5.45), bevel=0.1, top=0.3)
            box((2.6, 0.7, 0.5), panel, (x, 3.4, z + 2.4), 0.1)
        else:
            box((2.7, 2.2, 2.3), hull, (x, 3.6, z + 3.0), 0.5)
            box((1.7, 0.2, 0.75), dark, (x, 2.52, z + 3.3), 0.1)
            tube(0.7, 0.8, panel, (x, 3.6, z + 4.5), bevel=0.1)
        for a in (0.6, 2.54, 3.74, 5.68):
            foot = tube(0.09, 1.9, dark, (x + math.cos(a) * 1.25, 3.6 + math.sin(a) * 1.0, z + 0.75), bevel=0, sides=12)
            foot.rotation_euler = (math.sin(a) * -0.4, math.cos(a) * -0.45, 0)
    agent((-16.0, 1.6, room.floor), -0.6)
    agent((-2.2, 1.9, room.floor), 0.8)
    box((1.1, 0.8, 0.7), signal, (-8.9, 1.9, room.floor + 0.36), 0.06)

    # Code: desks and screens.
    room = rooms['code']
    for x in (16.2, 22):
        room.strip(x, 3.6, 170)
    for x in (16.2, 22.0):
        box((4.4, 1.3, 0.12), hull, (x, 3.6, room.floor + 1.05), 0.04)
        for side in (-2, 2):
            box((0.12, 1.1, 1), dark, (x + side, 3.6, room.floor + 0.5), 0.02)
        for k, sx in enumerate((-1.35, 0.1, 1.5)):
            box((1.32, 0.09, 0.98), dark, (x + sx, 3.95, room.floor + 1.95), 0.04)
            for line_no in range(6):
                w = random.uniform(0.25, 0.95)
                box((w, 0.02, 0.065), room.screen, (x + sx - 0.52 + w / 2 + random.choice((0, 0.1)), 3.89, room.floor + 2.28 - line_no * 0.135), 0)
        agent((x - 0.3, 2.3, room.floor), math.pi + 0.25)
    box((9.6, 0.1, 2.3), dark, (19.1, 6.3, room.floor + 4.4), 0.05)
    for row in range(9):
        at = 14.7
        while at < 23:
            w = random.uniform(0.3, 1.7)
            if random.random() < 0.68:
                box((min(w, 23.4 - at), 0.03, 0.09), room.screen, (at + w / 2, 6.22, room.floor + 5.3 - row * 0.22), 0)
            at += w + 0.18

    # Memory: a round vault, everything filed.
    room = rooms['memory']
    cz = -28.6
    for ring, r in enumerate((4.35, 3.35)):
        count = 30 if ring == 0 else 22
        for k in range(count):
            a = k / count * math.tau
            if -2.35 < a - math.tau < -0.8 or 3.93 < a < 5.5:
                continue
            drawer = box((0.72, 0.8, 0.78), hull if (k * 7 + ring) % 5 else panel, (px + r * math.cos(a), 5.6, cz + r * math.sin(a)), 0.05)
            drawer.rotation_euler = (0, -a + math.pi / 2, 0)
            tag = box((0.3, 0.04, 0.07), room.light, (px + r * math.cos(a), 5.18, cz + r * math.sin(a)), 0)
            tag.rotation_euler = drawer.rotation_euler
    floor = cz - 3.35
    box((7.6, 6, 0.16), panel, (px, 3, floor - 0.06), 0.04)
    tube(0.95, 0.5, panel, (px, 3.6, floor + 0.25), bevel=0.08)
    tube(0.62, 2.9, room.light, (px, 3.6, floor + 1.9), bevel=0.05)
    for z in (0.7, 1.9, 3.1):
        torus(0.74, 0.07, dark, (px, 3.6, floor + z))
    tube(0.95, 0.4, panel, (px, 3.6, floor + 3.5), bevel=0.08)
    lamp('POINT', (px, 1.9, floor + 2.4), (px, 5, cz), 420, 0.7, group='memory')
    agent((px - 2.1, 2.2, floor), 0.9)

    setup(0.98, 50, (1, -76, -7.4))
    sun('day', -60, 24, 6, (1, 0.985, 0.96))
    shoot('day', 0.03)
    shoot('fill', 0.4)
    shoot('lamps', glows={'glow': 5, 'soft': 4, 'eyes': 6, 'door': 3.2})
    shoot('beacon', glows={'beacon': 3})
    # Each room's own light, cropped to the room. The page needs to know where the crops go.
    wide, crops = 76 * 36 / 50, {}
    tall = wide / 0.98
    for name, room in rooms.items():
        crop = [0.5 + (room.x0 - 2 - 1) / wide, 0.5 + (room.x1 + 2 - 1) / wide, 0.5 + (room.floor - 2 + 7.4) / tall, 0.5 + (room.top + 2 + 7.4) / tall]
        crops[name] = [round(v, 5) for v in (crop[0], 1 - crop[3], crop[1] - crop[0], crop[3] - crop[2])]
        shoot(name, glows={name: 4, name + '-screen': 2.2}, crop=crop)
    with open(os.path.join(out, 'rooms.json'), 'w') as file:
        json.dump(crops, file, separators=(',', ':'))
    shoot_mask()


def icon():
    """The mark as an object, for the app icon."""
    ground = Ground(700 if DRAFT else 1300, flat=(0, 0, 16))
    ground.build()
    rocks(ground, 900, clear=11)
    dome(7.4, hull, (0, 0, 2.6), sink=0.34, segments=40, rows=11)
    arch(2.75, 3.0, -8.3, -4.4, hull, (2.2, 3.0), bevel=0.08)
    arch(2.2, 3.0, -7.75, -7.5, door)
    torus(7.35, 0.05, soft, (0, 0, 0.12))
    lamp('AREA', (0, -8.0, 3.0), (0, -15, 0.0), 1700, (3.6, 4))
    setup(1, 72, (0, -46, 4.2), (0, 0.055))
    sun('rim', -122, 20, 4.5, (1, 0.985, 0.97))
    for item, _ in lamps:
        item.hide_render = False
    lamps.clear()
    shoot('all', 0.07, glows={'soft': 3, 'door': 6})


{'surface': surface, 'cutaway': cutaway, 'icon': icon}[view]()
