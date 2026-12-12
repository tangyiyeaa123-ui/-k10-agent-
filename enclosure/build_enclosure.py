"""
UNIHIKER K10 Landscape 3D-Printable Enclosure
PURE SCREWLESS SNAP-FIT + DETACHED-SCREEN SAFE EDITION

Built in Blender 5.2 Python (bmesh + exact booleans) using exact measurements
from DFRobot's official DFR0992_STL.stl CAD model.

Key Features:
  - 100% Screwless: 4 long (12.1 mm) compliant cantilevered snap-fit clips with
    45-deg lead-in & release ramps (prints 100% support-free, snaps with a crisp click,
    and can be reopened via sleek side release windows).
  - Detached-Screen Safe: Precision 4-edge LCD cradle + FPC ribbon relief channel +
    4 rear PCB perimeter clamping pads sandwich the detached 2.8" screen rock-solid
    with ZERO glue and ZERO tape.
  - 100% Support-Free Printing for all 4 STL parts.

Parts exported (ready-to-slice, flat on Z=0 bed, units = mm):
  1. 01_front_bezel.stl   - Prints face-down; LCD cradle + 4 snap-catch windows + RGB slots
  2. 02_rear_shell.stl    - Prints back-down; 4 compliant snap arms + PCB clamping pads + vents/cam
  3. 03_desk_stand.stl    - Prints on its side; 68-deg tilted desktop stand
  4. 04_buttons_ab.stl    - Prints flat; pair of captive tactile push-button caps (A & B)
"""

import os
import math
import bpy
import bmesh
from mathutils import Vector, Matrix

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
STL_DIR = os.path.join(OUT_DIR, "stl")
PREVIEW_DIR = os.path.join(OUT_DIR, "previews")
REF_K10_STL = os.path.join(OUT_DIR, "ref", "k10_stl", "DFR0992_STL.stl")

os.makedirs(STL_DIR, exist_ok=True)
os.makedirs(PREVIEW_DIR, exist_ok=True)

# ============================================================================
# Exact Dimensions (mm) from Official DFR0992_STL.stl
# ============================================================================
TOL = 0.35  # Friendly FDM clearance per side

# K10 PCB (Landscape, matching SCREEN_DIR = 1)
PCB_W = 83.00
PCB_H = 51.40
PCB_Z_BACK  = 1.00
PCB_Z_FRONT = 2.65

# Detached 2.8" LCD Screen Module
LCD_X_MIN = -36.54
LCD_X_MAX =  34.34
LCD_CX    = (LCD_X_MIN + LCD_X_MAX) / 2.0  # -1.10
LCD_W     = LCD_X_MAX - LCD_X_MIN          # 70.88
LCD_H     = 51.09
LCD_Z_MAX = 6.35

# Front Display Window (Active area 57.6 x 43.2 mm -> window 63.0 x 45.6 mm)
WIN_W = 63.0
WIN_H = 45.6

# Outer Enclosure Body (clean screwless rounded mini-monitor)
CASE_W = 98.0   # X: [-49.0, +49.0]
CASE_H = 58.0   # Y: [-29.0, +29.0]
CASE_R = 5.0

Z_FRONT_OUT =  8.35
Z_SPLIT     =  0.80
Z_BACK_OUT  = -7.80
BACK_WALL   =  2.00
Z_REAR_IN   = Z_BACK_OUT + BACK_WALL  # -5.80

# 4 Compliant Cantilever Snap-Fit Clips (completely outside PCB ±41.5, clear of USB-C & RGB!)
SNAP_YS        = [-18.0, 18.0]
SNAP_ARM_W     = 10.0   # Wide arm for strong shear resistance
SNAP_ARM_X_IN  = 44.20  # Inner face of arm (2.7 mm clear of PCB edge 41.50!)
SNAP_ARM_X_OUT = 46.00  # Outer face of arm (thickness = 1.80 mm)
SNAP_BARB_X    = 47.00  # Barb tip (+1.00 mm snap engagement!)
SNAP_Z_RAMP0   = 3.40   # Bottom of 45-deg overhang ramp on rear shell (support-free!)
SNAP_Z_CREST0  = 4.40   # Bottom of barb crest (locks against Front Bezel catch bar at Z=4.05)
SNAP_Z_CREST1  = 5.30   # Top of barb crest
SNAP_Z_TIP     = 6.30   # Tip of 45-deg entry lead-in ramp

# Top Buttons A & B
BTN_XS = [-15.49, -28.49]

# Left USB-C Port
USBC_Y = 0.0

# Rear Camera
CAM_X = -20.35
CAM_Y = 0.0

# RGB LEDs zone
RGB_SLOTS_Y = [-7.0, 0.0, 7.0]


# ============================================================================
# Clean BMesh Geometry Helpers
# ============================================================================
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 0.001


def link_obj(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def make_rounded_prism(name, cx, cy, w, h, z0, z1, radius=0.0, segs=10):
    bm = bmesh.new()
    hw, hh = w / 2.0, h / 2.0
    r = min(radius, hw - 0.01, hh - 0.01)

    pts = []
    if r <= 0.01:
        pts = [
            (cx - hw, cy - hh),
            (cx + hw, cy - hh),
            (cx + hw, cy + hh),
            (cx - hw, cy + hh),
        ]
    else:
        corners = [
            (cx + hw - r, cy - hh + r, -math.pi / 2.0, 0.0),
            (cx + hw - r, cy + hh - r, 0.0, math.pi / 2.0),
            (cx - hw + r, cy + hh - r, math.pi / 2.0, math.pi),
            (cx - hw + r, cy - hh + r, math.pi, 3.0 * math.pi / 2.0),
        ]
        for ccx, ccy, a0, a1 in corners:
            for i in range(segs + 1):
                a = a0 + (a1 - a0) * (i / segs)
                pts.append((ccx + r * math.cos(a), ccy + r * math.sin(a)))

    bot_verts = [bm.verts.new((x, y, z0)) for x, y in pts]
    top_verts = [bm.verts.new((x, y, z1)) for x, y in pts]
    bm.faces.new(list(reversed(bot_verts)))
    bm.faces.new(top_verts)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([bot_verts[i], bot_verts[j], top_verts[j], top_verts[i]])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return link_obj(name, mesh)


def make_frustum_rect(name, cx, cy, w0, h0, z0, w1, h1, z1):
    bm = bmesh.new()
    hw0, hh0 = w0 / 2.0, h0 / 2.0
    hw1, hh1 = w1 / 2.0, h1 / 2.0
    b = [
        bm.verts.new((cx - hw0, cy - hh0, z0)),
        bm.verts.new((cx + hw0, cy - hh0, z0)),
        bm.verts.new((cx + hw0, cy + hh0, z0)),
        bm.verts.new((cx - hw0, cy + hh0, z0)),
    ]
    t = [
        bm.verts.new((cx - hw1, cy - hh1, z1)),
        bm.verts.new((cx + hw1, cy - hh1, z1)),
        bm.verts.new((cx + hw1, cy + hh1, z1)),
        bm.verts.new((cx - hw1, cy + hh1, z1)),
    ]
    bm.faces.new(list(reversed(b)))
    bm.faces.new(t)
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new([b[i], b[j], t[j], t[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return link_obj(name, mesh)


def make_cylinder_z(name, cx, cy, r, z0, z1, segs=32):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r,
        radius2=r,
        depth=(z1 - z0),
        matrix=Matrix.Translation((cx, cy, (z0 + z1) / 2.0)),
    )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return link_obj(name, mesh)


def make_profile_extrude_x(name, pts_yz, x0, x1):
    bm = bmesh.new()
    v_left = [bm.verts.new((x0, y, z)) for y, z in pts_yz]
    v_right = [bm.verts.new((x1, y, z)) for y, z in pts_yz]
    bm.faces.new(list(reversed(v_left)))
    bm.faces.new(v_right)
    n = len(pts_yz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([v_left[i], v_left[j], v_right[j], v_right[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return link_obj(name, mesh)


def make_profile_extrude_y(name, pts_xz, y0, y1):
    """Extrude a 2D polygon in the XZ plane along Y from y0 to y1."""
    bm = bmesh.new()
    v_bot = [bm.verts.new((x, y0, z)) for x, z in pts_xz]
    v_top = [bm.verts.new((x, y1, z)) for x, z in pts_xz]
    bm.faces.new(v_bot)
    bm.faces.new(list(reversed(v_top)))
    n = len(pts_xz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([v_bot[j], v_bot[i], v_top[i], v_top[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return link_obj(name, mesh)


def bool_op(target, cutter, operation='DIFFERENCE'):
    mod = target.modifiers.new(name="Bool", type='BOOLEAN')
    mod.operation = operation
    mod.solver = 'EXACT'
    mod.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def check_manifold(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    non_manifold = sum(1 for e in bm.edges if not e.is_manifold)
    non_contig = sum(1 for e in bm.edges if not e.is_contiguous)
    vol = bm.calc_volume()
    bm.free()
    return non_manifold, non_contig, vol


def export_stl_oriented(obj, filepath, rot_euler=(0.0, 0.0, 0.0)):
    dup = obj.copy()
    dup.data = obj.data.copy()
    bpy.context.scene.collection.objects.link(dup)

    dup.rotation_euler = rot_euler
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    dup.select_set(True)
    bpy.context.view_layer.objects.active = dup
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    verts = [v.co for v in dup.data.vertices]
    cx = (min(v.x for v in verts) + max(v.x for v in verts)) / 2.0
    cy = (min(v.y for v in verts) + max(v.y for v in verts)) / 2.0
    zmin = min(v.z for v in verts)
    dup.location = (-cx, -cy, -zmin)
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    bpy.ops.wm.stl_export(filepath=filepath, export_selected_objects=True)
    nm, nc, vol = check_manifold(dup)
    verts2 = [v.co for v in dup.data.vertices]
    dims = (
        max(v.x for v in verts2) - min(v.x for v in verts2),
        max(v.y for v in verts2) - min(v.y for v in verts2),
        max(v.z for v in verts2) - min(v.z for v in verts2),
    )
    print(f"[EXPORT] {os.path.basename(filepath)} | dims={dims[0]:.1f}x{dims[1]:.1f}x{dims[2]:.1f}mm | vol={vol/1000:.2f}cm3 | non_manifold={nm}, non_contig={nc}")
    bpy.data.objects.remove(dup, do_unlink=True)


# ============================================================================
# Part 1: Front Bezel & Detached-LCD Cradle (Screwless Snap-Catch Windows)
# ============================================================================
def build_front_bezel():
    body = make_rounded_prism(
        "01_front_bezel", 0.0, 0.0, CASE_W, CASE_H, Z_SPLIT, Z_FRONT_OUT, radius=CASE_R, segs=12
    )

    # 1. Stepped interlocking perimeter groove (Z = 0.80..2.00)
    rim_outer = make_rounded_prism(
        "tmp_rim_o", 0.0, 0.0, CASE_W + 2.0, CASE_H + 2.0, Z_SPLIT - 0.1, Z_SPLIT + 1.20, radius=0.0
    )
    rim_inner = make_rounded_prism(
        "tmp_rim_i", 0.0, 0.0, CASE_W - 2.6, CASE_H - 2.6, Z_SPLIT - 0.2, Z_SPLIT + 1.40, radius=CASE_R - 1.3, segs=12
    )
    bool_op(rim_outer, rim_inner, 'DIFFERENCE')
    bool_op(body, rim_outer, 'DIFFERENCE')

    # 2. Precision PCB Cavity (83.7 x 52.1 mm)
    pcb_cav = make_rounded_prism(
        "tmp_pcb_cav", 0.0, 0.0, PCB_W + 2 * TOL, PCB_H + 2 * TOL, Z_SPLIT - 0.2, PCB_Z_FRONT + 0.05, radius=1.5, segs=6
    )
    bool_op(body, pcb_cav, 'DIFFERENCE')

    # 3. Precision Detached-LCD Cradle Pocket (71.6 x 51.8 mm)
    lcd_cav = make_rounded_prism(
        "tmp_lcd_cav", LCD_CX, 0.0, LCD_W + 2 * TOL, LCD_H + 2 * TOL, PCB_Z_FRONT - 0.1, LCD_Z_MAX + 0.10, radius=0.8, segs=4
    )
    bool_op(body, lcd_cav, 'DIFFERENCE')

    # 4. Clearance for front-left top components (mic / light sensor / LEDs)
    front_sens = make_rounded_prism(
        "tmp_sens_cav", -39.0, 0.0, 5.2, 49.0, PCB_Z_FRONT - 0.1, 4.40, radius=0.6, segs=4
    )
    bool_op(body, front_sens, 'DIFFERENCE')

    # 5. FPC Ribbon Cable Relief Channel on right edge of LCD
    fpc_relief = make_rounded_prism(
        "tmp_fpc_relief", 35.8, 0.0, 5.0, 32.0, PCB_Z_FRONT - 0.2, 5.20, radius=0.8, segs=4
    )
    bool_op(body, fpc_relief, 'DIFFERENCE')

    # 6. Front Display Viewing Window with 45-deg chamfered inner bezel
    win_cut = make_frustum_rect(
        "tmp_win", LCD_CX, 0.0, WIN_W, WIN_H, LCD_Z_MAX - 0.2, WIN_W + 2.6, WIN_H + 2.6, Z_FRONT_OUT + 0.3
    )
    bool_op(body, win_cut, 'DIFFERENCE')

    # 7. Front-Right Ambient RGB LED Light Slots
    rgb_chan = make_rounded_prism(
        "tmp_rgb_chan", 37.8, 0.0, 5.0, 26.0, PCB_Z_FRONT - 0.2, Z_FRONT_OUT - 1.2, radius=1.0, segs=6
    )
    bool_op(body, rgb_chan, 'DIFFERENCE')
    for idx, sy in enumerate(RGB_SLOTS_Y):
        slot = make_rounded_prism(
            f"tmp_rgb_slot_{idx}", 39.2, sy, 2.2, 4.6, Z_FRONT_OUT - 2.2, Z_FRONT_OUT + 0.3, radius=1.0, segs=8
        )
        bool_op(body, slot, 'DIFFERENCE')

    # 8. Front Light-Sensor / Mic pinhole on left bezel
    mic_hole = make_cylinder_z("tmp_mic", -39.2, 0.0, 1.5, PCB_Z_FRONT, Z_FRONT_OUT + 0.3, segs=20)
    bool_op(body, mic_hole, 'DIFFERENCE')

    # 9. Left USB-C Upper Cutout
    usbc_top = make_rounded_prism(
        "tmp_usbc_f", -CASE_W / 2.0, USBC_Y, 18.0, 15.0, Z_SPLIT - 0.3, 2.40, radius=1.2, segs=6
    )
    bool_op(body, usbc_top, 'DIFFERENCE')

    # 10. Top Edge Button A & B Plunger Slots
    for idx, bx in enumerate(BTN_XS):
        bcut = make_rounded_prism(
            f"tmp_btn_f_{idx}", bx, CASE_H / 2.0 - 1.5, 6.4, 8.0, Z_SPLIT - 0.3, 1.80, radius=0.8, segs=6
        )
        bool_op(body, bcut, 'DIFFERENCE')

    # 11. FOUR SCREWLESS SNAP-FIT RECEIVER CHANNELS & SIDE CATCH WINDOWS
    # For each of the 4 clips at (±X, ±18):
    #   - Inner clearance channel allows the 1.8 mm arm to flex inward cleanly during snap-in
    #   - Outer side catch window (Z = 4.05..6.05) locks the barb AND lets you press to reopen!
    #   - 45-deg entry lead-in bevel at Z = 0.80..1.70 guides the snap barb smoothly!
    win_w = SNAP_ARM_W + 0.8  # 10.8 mm wide (0.4 mm side clearance)
    for side in (-1.0, 1.0):
        for idx_y, sy in enumerate(SNAP_YS):
            y0, y1 = sy - win_w / 2.0, sy + win_w / 2.0

            # Inner arm flex channel (|X| = 42.9..46.25, Z = 0.60..6.80)
            # Has 45-deg entry flare at bottom (Z = 0.60..1.70) for silky snap-in!
            x_in  = side * 42.90
            x_out = side * 46.25
            x_flr = side * 47.00
            pts_chan = [
                (x_in,  Z_SPLIT - 0.2),
                (x_flr, Z_SPLIT - 0.2),
                (x_out, Z_SPLIT + 0.90),
                (x_out, 6.80),
                (x_in,  6.80),
            ]
            if side < 0:
                pts_chan = list(reversed(pts_chan))
            ch = make_profile_extrude_y(f"tmp_snap_ch_{int(side)}_{idx_y}", pts_chan, y0, y1)
            bool_op(body, ch, 'DIFFERENCE')

            # Outer catch & release window (|X| = 46.00..49.80, Z = 4.05..6.05)
            # Leaves a solid 3.25 mm catch bar (Z = 0.80..4.05) that locks behind the barb!
            xw0 = side * 46.00
            xw1 = side * (CASE_W / 2.0 + 1.0)
            pts_win = [
                (xw0, 4.05),
                (xw1, 4.05),
                (xw1, 6.05),
                (xw0, 6.05),
            ]
            if side < 0:
                pts_win = list(reversed(pts_win))
            cw = make_profile_extrude_y(f"tmp_snap_win_{int(side)}_{idx_y}", pts_win, y0, y1)
            bool_op(body, cw, 'DIFFERENCE')

    return body


# ============================================================================
# Part 2: Rear Clamping Shell (4 Compliant Snap Arms, ZERO Screws!)
# ============================================================================
def build_rear_shell():
    body = make_rounded_prism(
        "02_rear_shell", 0.0, 0.0, CASE_W, CASE_H, Z_BACK_OUT, Z_SPLIT, radius=CASE_R, segs=12
    )

    # Interlocking perimeter lip rising from Z_SPLIT (0.80) to Z_SPLIT + 1.05 (1.85)
    lip_o = make_rounded_prism(
        "tmp_lip_o", 0.0, 0.0, CASE_W, CASE_H, Z_SPLIT - 0.1, Z_SPLIT + 1.05, radius=CASE_R, segs=12
    )
    lip_i = make_rounded_prism(
        "tmp_lip_i", 0.0, 0.0, CASE_W - 2.1, CASE_H - 2.1, Z_SPLIT - 0.2, Z_SPLIT + 1.25, radius=CASE_R - 1.05, segs=12
    )
    bool_op(lip_o, lip_i, 'DIFFERENCE')
    bool_op(body, lip_o, 'UNION')

    # Generous rear component cavity (84.0 x 51.8 mm) from Z_REAR_IN (-5.80) up to Z_SPLIT + 1.4
    rear_cav = make_rounded_prism(
        "tmp_rear_cav", 0.0, 0.0, PCB_W + 1.0, PCB_H + 0.4, Z_REAR_IN, Z_SPLIT + 1.4, radius=1.5, segs=6
    )
    bool_op(body, rear_cav, 'DIFFERENCE')

    # Carve clean flex clearance recesses behind the 4 snap arms so they can cantilever all the way from Z_REAR_IN!
    for side in (-1.0, 1.0):
        for idx_y, sy in enumerate(SNAP_YS):
            rec = make_rounded_prism(
                f"tmp_arm_rec_{int(side)}_{idx_y}",
                side * 44.8,
                sy,
                6.2,
                SNAP_ARM_W + 2.4,
                Z_REAR_IN,
                Z_SPLIT + 1.4,
                radius=0.5,
                segs=4,
            )
            bool_op(body, rec, 'DIFFERENCE')

    # Add 4 Long Compliant Cantilever Snap Arms (12.1 mm flex length, 1.8 mm thick, 45-deg support-free barbs!)
    for side in (-1.0, 1.0):
        for idx_y, sy in enumerate(SNAP_YS):
            y0, y1 = sy - SNAP_ARM_W / 2.0, sy + SNAP_ARM_W / 2.0
            xi = side * SNAP_ARM_X_IN
            xo = side * SNAP_ARM_X_OUT
            xb = side * SNAP_BARB_X
            pts_arm = [
                (xi, Z_REAR_IN - 0.3),
                (xo, Z_REAR_IN - 0.3),
                (xo, SNAP_Z_RAMP0),
                (xb, SNAP_Z_CREST0),
                (xb, SNAP_Z_CREST1),
                (xo, SNAP_Z_TIP),
                (xi, SNAP_Z_TIP),
            ]
            if side < 0:
                pts_arm = list(reversed(pts_arm))
            arm = make_profile_extrude_y(f"tmp_snap_arm_{int(side)}_{idx_y}", pts_arm, y0, y1)
            bool_op(body, arm, 'UNION')

    # Add 4 Safe PCB Clamping Standoff Pads on bare perimeter zones of PCB back face
    # Gently presses PCB against detached LCD inside front bezel!
    clamp_pads = [
        ( 39.2,  21.5, 3.6, 5.0),
        ( 39.2, -21.5, 3.6, 5.0),
        (-39.6,  23.2, 3.4, 3.6),
        (-39.6, -23.2, 3.4, 3.6),
    ]
    for idx, (px, py, pw, ph) in enumerate(clamp_pads):
        pad = make_rounded_prism(
            f"tmp_clamp_{idx}", px, py, pw, ph, Z_REAR_IN - 0.2, PCB_Z_BACK - 0.05, radius=0.6, segs=4
        )
        bool_op(body, pad, 'UNION')

    # Left USB-C Port Cutout
    usbc_cut = make_rounded_prism(
        "tmp_usbc_r", -CASE_W / 2.0, USBC_Y, 20.0, 15.0, -4.30, Z_SPLIT + 1.5, radius=1.5, segs=6
    )
    bool_op(body, usbc_cut, 'DIFFERENCE')

    # Top Edge Button A & B Plunger Channels + Captive Pockets
    for idx, bx in enumerate(BTN_XS):
        b_outer = make_rounded_prism(
            f"tmp_btn_ro_{idx}", bx, CASE_H / 2.0 - 1.2, 6.4, 8.0, -3.30, Z_SPLIT + 1.5, radius=0.8, segs=6
        )
        bool_op(body, b_outer, 'DIFFERENCE')
        b_inner = make_rounded_prism(
            f"tmp_btn_ri_{idx}", bx, CASE_H / 2.0 - 4.0, 9.2, 3.0, -3.50, Z_SPLIT + 1.5, radius=0.5, segs=4
        )
        bool_op(body, b_inner, 'DIFFERENCE')

    # Rear Camera Opening (Ø11.0 mm)
    cam_hole = make_cylinder_z("tmp_cam", CAM_X, CAM_Y, 5.5, Z_BACK_OUT - 0.4, Z_REAR_IN + 0.4, segs=32)
    bool_op(body, cam_hole, 'DIFFERENCE')

    # Rear Cooling & Speaker Acoustic Vents
    for idx, vx in enumerate([-4.0, 2.0, 8.0, 14.0, 20.0, 26.0]):
        vent = make_rounded_prism(
            f"tmp_vent_{idx}", vx, -8.0, 2.6, 22.0, Z_BACK_OUT - 0.4, Z_REAR_IN + 0.4, radius=1.2, segs=8
        )
        bool_op(body, vent, 'DIFFERENCE')

    # Rear Ambient RGB Glow Window
    rgb_back = make_rounded_prism(
        "tmp_rgb_back", 32.5, 0.0, 4.0, 24.0, Z_BACK_OUT - 0.4, Z_REAR_IN + 0.4, radius=1.8, segs=8
    )
    bool_op(body, rgb_back, 'DIFFERENCE')

    return body


# ============================================================================
# Part 3: 68-Degree Tilted Landscape Desk Stand (100% Support-Free!)
# ============================================================================
def build_desk_stand():
    tilt_deg = 22.0
    a = math.radians(tilt_deg)
    ca, sa = math.cos(a), math.sin(a)

    slot_w = 16.75
    front_lip_h = 5.0
    back_rest_h = 21.5

    y0, z0 = 4.0, 2.0

    def slot_pt(u, v):
        z = z0 + u * ca - v * sa
        y = y0 + u * sa + v * ca
        return (y, z)

    profile = [
        (0.0,  22.5),
        (9.5,  22.5),
        slot_pt(slot_w + 3.0, front_lip_h),
        slot_pt(slot_w, front_lip_h),
        slot_pt(slot_w, 0.0),
        slot_pt(0.0, 0.0),
        slot_pt(0.0, back_rest_h),
        slot_pt(-4.2, back_rest_h),
        (0.0, -24.0),
    ]

    stand_w = 56.0
    stand = make_profile_extrude_x("03_desk_stand", profile, -stand_w / 2.0, stand_w / 2.0)

    tri_cut = make_profile_extrude_x(
        "tmp_tri",
        [(3.6, -15.5), (3.6, -2.5), (15.5, -8.5)],
        -stand_w / 2.0 - 2.0,
        stand_w / 2.0 + 2.0,
    )
    bool_op(stand, tri_cut, 'DIFFERENCE')
    return stand


# ============================================================================
# Part 4: Captive Top Push-Button Plungers (Button A & B)
# ============================================================================
def build_buttons():
    objs = []
    for idx, bx in enumerate(BTN_XS):
        stem = make_rounded_prism(
            f"btn_stem_{idx}", bx, 28.4, 5.5, 5.0, -2.70, 1.00, radius=1.0, segs=6
        )
        flange = make_rounded_prism(
            f"btn_flange_{idx}", bx, 26.5, 8.2, 1.4, -2.90, 1.15, radius=0.4, segs=4
        )
        bool_op(stem, flange, 'UNION')
        objs.append(stem)

    bool_op(objs[0], objs[1], 'UNION')
    objs[0].name = "04_buttons_ab"
    return objs[0]


def load_k10_landscape():
    bpy.ops.wm.stl_import(filepath=REF_K10_STL)
    k10 = bpy.context.active_object
    k10.name = "REF_UNIHIKER_K10"
    m_trans = Matrix.Translation((0.48, 0.0, 0.0))
    m_rot = Matrix.Rotation(math.radians(90.0), 4, 'Z')
    k10.matrix_world = m_rot @ m_trans
    bpy.context.view_layer.objects.active = k10
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return k10


def setup_render_scene():
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 900
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'OBJECT'
    scene.display.shading.show_cavity = True
    scene.display.shading.cavity_type = 'BOTH'
    scene.display.shading.show_shadows = True

    world = bpy.data.worlds.new("Studio")
    scene.world = world
    world.color = (0.94, 0.95, 0.97)

    cdata = bpy.data.cameras.new("Cam")
    cdata.lens = 62
    cam = bpy.data.objects.new("Cam", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam


def point_cam_yup(cam, loc, target=(0, 30, 0)):
    cam.location = Vector(loc)
    forward = (Vector(target) - Vector(loc)).normalized()
    up = Vector((0, 1, 0))
    right = forward.cross(up).normalized()
    true_up = right.cross(forward).normalized()
    rot_mat = Matrix((
        (right.x, true_up.x, -forward.x, 0),
        (right.y, true_up.y, -forward.y, 0),
        (right.z, true_up.z, -forward.z, 0),
        (0, 0, 0, 1),
    ))
    cam.rotation_euler = rot_mat.to_euler()


def main():
    reset_scene()

    print("=== Building UNIHIKER K10 Screwless Snap-Fit Landscape Enclosure ===")
    front = build_front_bezel()
    rear  = build_rear_shell()
    stand = build_desk_stand()
    btns  = build_buttons()

    export_stl_oriented(front, os.path.join(STL_DIR, "01_front_bezel.stl"), rot_euler=(math.pi, 0.0, 0.0))
    export_stl_oriented(rear,  os.path.join(STL_DIR, "02_rear_shell.stl"),  rot_euler=(0.0, 0.0, 0.0))
    export_stl_oriented(stand, os.path.join(STL_DIR, "03_desk_stand.stl"),  rot_euler=(0.0, math.pi / 2.0, 0.0))
    export_stl_oriented(btns,  os.path.join(STL_DIR, "04_buttons_ab.stl"),  rot_euler=(0.0, 0.0, 0.0))

    front.color = (0.18, 0.22, 0.28, 1.0)
    rear.color  = (0.30, 0.35, 0.42, 1.0)
    stand.color = (0.45, 0.48, 0.54, 1.0)
    btns.color  = (0.95, 0.46, 0.14, 1.0)

    k10 = load_k10_landscape()
    k10.color = (0.12, 0.56, 0.42, 1.0)

    cam = setup_render_scene()
    scene = bpy.context.scene

    # Render 1: EXPLODED VIEW (clearly showing the 4 long snap-fit arms on rear shell + catch windows on front bezel!)
    stand.hide_render = True
    front.location = (0, 0, 28)
    k10.location   = (0, 0, 0)
    btns.location  = (0, 8, -4)
    rear.location  = (0, 0, -28)
    point_cam_yup(cam, (-135, 68, 175), (0, 0, 0))
    scene.render.filepath = os.path.join(PREVIEW_DIR, "01_exploded_assembly.png")
    bpy.ops.render.render(write_still=True)

    # Render 2: ASSEMBLED FRONT 3/4 VIEW ON STAND (shows flush snap windows on side + USB-C + RGB + Screen!)
    front.location = (0, 0, 0)
    k10.location   = (0, 0, 0)
    btns.location  = (0, 0, 0)
    rear.location  = (0, 0, 0)
    stand.hide_render = False

    pivot = bpy.data.objects.new("AssembledCase", None)
    scene.collection.objects.link(pivot)
    for o in (front, rear, btns, k10):
        o.parent = pivot

    a = math.radians(22.0)
    pivot.rotation_euler = (-a, 0.0, 0.0)
    local_corner = Vector((0.0, -29.0, -7.8))
    world_corner = Matrix.Rotation(-a, 3, 'X') @ local_corner
    pivot.location = Vector((0.0, 4.0, 2.0)) - world_corner

    point_cam_yup(cam, (-105, 65, 165), (0, 32, 0))
    scene.render.filepath = os.path.join(PREVIEW_DIR, "02_assembled_front_stand.png")
    bpy.ops.render.render(write_still=True)

    # Render 3: ASSEMBLED BACK 3/4 VIEW (clean screwless back + side snap windows + vents + cam + top buttons!)
    point_cam_yup(cam, (115, 68, -165), (0, 30, -4))
    scene.render.filepath = os.path.join(PREVIEW_DIR, "03_assembled_back_stand.png")
    bpy.ops.render.render(write_still=True)

    # Render 4: CROSS-SECTION CUTAWAY RIGHT THROUGH SNAP CLIP (Y = +18) TO VERIFY BARB ENGAGEMENT & ZERO COLLISION!
    stand.hide_render = True
    for o in (front, rear, btns, k10):
        o.parent = None
        o.location = (0, 0, 0)
        o.rotation_euler = (0, 0, 0)
    # Slice away everything with Y > 18.0 on copies of front & rear to inspect the snap clip engagement!
    f_cut = front.copy(); f_cut.data = front.data.copy(); scene.collection.objects.link(f_cut)
    r_cut = rear.copy();  r_cut.data = rear.data.copy();  scene.collection.objects.link(r_cut)
    front.hide_render = True; rear.hide_render = True; btns.hide_render = True
    slicer1 = make_rounded_prism("sl1", 0, 48.0, 140, 60, -20, 20, radius=0.0)
    slicer2 = make_rounded_prism("sl2", 0, 48.0, 140, 60, -20, 20, radius=0.0)
    bool_op(f_cut, slicer1, 'DIFFERENCE')
    bool_op(r_cut, slicer2, 'DIFFERENCE')
    k10.hide_render = False
    point_cam_yup(cam, (45, 78, 35), (36, 18, 1))
    scene.render.filepath = os.path.join(PREVIEW_DIR, "04_snap_clip_section.png")
    bpy.ops.render.render(write_still=True)

    print("=== ALL SCREWLESS SNAP-FIT STLS & PREVIEWS GENERATED ===")


if __name__ == "__main__":
    main()
