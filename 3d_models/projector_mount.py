"""
Phone mount for the Nebula Capsule Air projector: a collar that slides over the top of the
projector, and a phone holder on an adjustable hinge on top of it.

Run with CadQuery (https://cadquery.readthedocs.io):  python projector_mount.py
It writes STEP files (open them in Fusion) and STL files (for PrusaSlicer) next to this file.

Axes, as in the Blender sketch: the projector stands along Z with its top at z = 0, the lens
faces +X, and the phone lies along Y (landscape) with its camera end towards +Y.
All sizes are in millimetres.

Printed in PLA:
  collar.stl       upright, open end on the bed. The top bridges across; that's fine.
  holder.stl       lying on its back (the flat side), no supports.
  test_ring_*.stl  print these first and keep the size that slides on snugly.
Hardware: one M4 x 30 bolt, one M4 nut (it sits in the hex pocket on the holder), one M4 washer.
"""

import math
import os

import cadquery as cq

# --- Projector ------------------------------------------------------------------------
PROJECTOR_D = 68.0
# Inner diameter of the collar. Print the test rings and set this to the one that fits.
COLLAR_BORE = 68.6
WALL = 2.4
COLLAR_LENGTH = 60.0  # down from the top of the projector
CAP_T = 3.0  # the top, resting on the projector's flat top

# Front: a window for the lens, which runs 13 to 48 mm down from the top and is about 40 wide.
# Below it the collar is a closed ring again.
LENS_FROM_TOP = 13.0
LENS_TO_TOP = 48.0
LENS_WIDTH = 40.0
LENS_MARGIN = 2.0  # extra all round, so the edge of the light isn't clipped

# Back: the vent runs 5 to 30 mm down from the top and is about 60 mm wide.
VENT_FROM_TOP = 3.0
VENT_TO_TOP = 32.0
VENT_WIDTH = 64.0

# --- Hinge ----------------------------------------------------------------------------
# One toothed joint, like a camera tripod head: an ear on the collar and a knuckle on the
# holder meet face to face at y = 0, both with radial teeth, clamped by one M4 bolt. The teeth
# lock the angle in steps, so a knock can't move it. To adjust: loosen the bolt a couple of
# turns, pull the holder about 1 mm sideways off the teeth, turn it, push it back, tighten.
BOLT_HOLE_D = 4.4  # M4
NUT_AF = 7.3  # M4 nut is 7.0 across the flats
NUT_DEPTH = 3.4
HINGE_R = 10.0  # radius of the toothed discs
TEETH = 36  # 360 / 36 = 10° steps. Finer teeth would be too small for a 0.4 mm nozzle.
TOOTH_H = HINGE_R * math.sin(math.pi / TEETH)  # 45° flanks: about 0.9 mm high at the rim
TOOTH_CLEAR = 0.25  # play between the teeth before the bolt is tightened
EAR_T = 12.0  # the collar's ear, on the -Y side of the joint
# The ear widens towards the base: the collar prints upright, so loads bend it across the
# layers, and a wide base keeps PLA from cracking there.
EAR_BASE_HALF = 13.0
KNUCKLE_W = 12.0  # the holder's knuckle, on the +Y side of the joint
PIVOT_X = -6.0  # a little behind the centre, so the phone's weight sits over the projector
PIVOT_Z = CAP_T + HINGE_R + 1.0  # the knuckle clears the top by 1 mm at every angle

# --- Phone: Xiaomi 14 without a case --------------------------------------------------
PHONE_L = 152.8
PHONE_W = 71.5
PHONE_T = 8.2
PHONE_CLEAR = 0.6  # free play in the holder, in thickness and height
# Camera bump on the back of the phone, which faces forward (+X) like the lens. Measured from
# the camera end and from the top edge, as in the Blender sketch.
BUMP_FROM_END = (7.2, 50.9)
BUMP_FROM_TOP = (6.5, 45.8)
BUMP_H = 3.2

# --- Holder ---------------------------------------------------------------------------
PLATE_T = 3.0  # back plate, behind the screen
LEDGE_T = 3.0  # the phone stands on this
LIP_T = 2.0  # lips in front of the phone
LIP_OVER = 2.5  # how far lips reach over the front of the phone
BOTTOM_LIP_H = 3.0
# The plate stops this far from the USB-C end, so the cable plugs in freely.
USB_END_FREE = 16.4
# Top hooks: where along the top edge, measured from the camera end. The power and volume
# buttons are on the top edge; keep the hooks clear of them (check on your phone!).
TOP_HOOKS_FROM_CAMERA_END = [(0.0, 14.0), (116.0, 134.0)]
HOOK_T = 2.4
END_STOP_T = 3.0
END_STOP_H = 20.0
# Tilt range to check for collisions, in degrees. 0 = camera looks the same way as the lens,
# positive = camera looks further up (top of the phone leans back). The teeth allow every
# multiple of 360 / TEETH.
TILT_RANGE = (-10, 50)

# --- Test rings -----------------------------------------------------------------------
TEST_BORES = [68.0, 68.2, 68.4, 68.6, 68.8]
TEST_RING_H = 6.0

HERE = os.path.dirname(os.path.abspath(__file__))
R_IN = COLLAR_BORE / 2
R_OUT = R_IN + WALL


def teardrop(diameter, length, axis_y_up='Z', point='up'):
    """A hole along Y, with a 45° point so it prints without support. `point` is the print's
    'up' direction: '+Z' for the collar (printed upright), '+X' for the holder (printed on its back)."""
    r = diameter / 2
    tip = r * math.sqrt(2)
    wp = cq.Workplane('XZ')
    profile = wp.circle(r).extrude(length / 2, both=True)
    # A square turned 45°, whose corner makes the point.
    side = r * math.sqrt(2)
    diamond = cq.Workplane('XZ').rect(side, side).extrude(length / 2, both=True).rotate((0, 0, 0), (0, 1, 0), 45)
    keep = cq.Workplane('XY').box(4 * r, length + 1, 4 * r)
    if point == '+Z':
        keep = keep.translate((0, 0, 2 * r))
    else:
        keep = keep.translate((2 * r, 0, 0))
    return profile.union(diamond.intersect(keep))


def tooth_ring():
    """Radial teeth on a disc of radius HINGE_R, centred on the origin, rising from the plane
    y = 0 towards +Y. Each tooth is a wedge whose ridge runs from the centre to the rim, so the
    teeth keep the same shape at every radius and mesh with a copy of themselves turned by any
    multiple of 360 / TEETH."""
    step = 2 * math.pi / TEETH
    reach = HINGE_R / math.cos(step / 2) + 0.5  # a little past the rim; trimmed below

    def at(r, a, h=0.0):
        return cq.Vector(r * math.cos(a), h, r * math.sin(a))

    def face(*points):
        return cq.Face.makeFromWires(cq.Wire.makePolygon(list(points), close=True))

    teeth = []
    for k in range(TEETH):
        o = cq.Vector(0, 0, 0)
        a = at(reach, k * step)
        b = at(reach, (k + 1) * step)
        m = at(reach * math.cos(step / 2), (k + 0.5) * step, reach * math.sin(step / 2))
        shell = cq.Shell.makeShell([face(o, a, b), face(o, a, m), face(o, m, b), face(a, b, m)])
        teeth.append(cq.Solid.makeSolid(shell).fix())
    ring = cq.Workplane('XY').add(teeth[0].fuse(*teeth[1:]).clean())
    disc = cq.Workplane('XZ').circle(HINGE_R).extrude(TOOTH_H + 1, both=True)
    return ring.intersect(disc)


def collar():
    body = (
        cq.Workplane('XY')
        .workplane(offset=-COLLAR_LENGTH)
        .circle(R_OUT)
        .extrude(COLLAR_LENGTH + CAP_T)
        .faces('>Z')
        .edges()
        .fillet(1.0)
    )
    bore = cq.Workplane('XY').workplane(offset=-COLLAR_LENGTH - 1).circle(R_IN).extrude(COLLAR_LENGTH + 1)
    body = body.cut(bore)
    # Ease the open end so it slides on.
    body = body.cut(
        cq.Workplane('XY').workplane(offset=-COLLAR_LENGTH).circle(R_IN + 1.0).workplane(offset=1.0).circle(R_IN).loft()
    )
    # Front: a window for the lens.
    lens_top = LENS_FROM_TOP - LENS_MARGIN
    lens_h = LENS_TO_TOP - LENS_FROM_TOP + 2 * LENS_MARGIN
    lens = (
        cq.Workplane('XY')
        .box(R_OUT + 5, LENS_WIDTH + 2 * LENS_MARGIN, lens_h)
        .edges('|X')
        .fillet(4.0)
        .translate(((R_OUT + 5) / 2, 0, -lens_top - lens_h / 2))
    )
    body = body.cut(lens)
    # Back: window for the vent.
    vent_h = VENT_TO_TOP - VENT_FROM_TOP
    vent = (
        cq.Workplane('XY')
        .box(R_OUT + 5, VENT_WIDTH, vent_h)
        .edges('|X')
        .fillet(4.0)
        .translate((-(R_OUT + 5) / 2, 0, -VENT_FROM_TOP - vent_h / 2))
    )
    body = body.cut(vent)
    # The hinge ear on top, with teeth on its +Y face.
    ear = (
        cq.Workplane('XZ')
        .moveTo(PIVOT_X - EAR_BASE_HALF, CAP_T - 0.5)
        .lineTo(PIVOT_X + EAR_BASE_HALF, CAP_T - 0.5)
        .lineTo(PIVOT_X + HINGE_R, PIVOT_Z)
        .threePointArc((PIVOT_X, PIVOT_Z + HINGE_R), (PIVOT_X - HINGE_R, PIVOT_Z))
        .close()
        .extrude(EAR_T / 2, both=True)
        .translate((0, -EAR_T / 2, 0))
    )
    body = body.union(ear).union(tooth_ring().translate((PIVOT_X, 0, PIVOT_Z)))
    # Bolt hole, pointed upward (the collar prints upright). The bolt head sits on the -Y face.
    body = body.cut(teardrop(BOLT_HOLE_D, 2 * (EAR_T + 2), point='+Z').translate((PIVOT_X, 0, PIVOT_Z)))
    return body


# The holder is built with its back (the side that lies on the print bed) at x = 0 and the
# phone standing up to +Z, then turned and moved onto the hinge.
PHONE_X0 = PLATE_T  # the screen rests here
SLOT_DEPTH = PHONE_T + PHONE_CLEAR
LIP_X0 = PHONE_X0 + SLOT_DEPTH
FRONT_X = LIP_X0 + LIP_T
# The pivot in the holder's own coordinates: the knuckle disc sits just in front of the flat
# back, so the holder still prints on its back.
H_PIVOT = (HINGE_R, HINGE_R)
# Bottom edge of the phone: far enough above the pivot that it clears the ear at every angle.
PHONE_Z0 = H_PIVOT[1] + HINGE_R + 1.5
PHONE_Z1 = PHONE_Z0 + PHONE_W
HOOK_Z0 = PHONE_Z1 + PHONE_CLEAR
PLATE_TOP = HOOK_Z0 + HOOK_T
CAMERA_END_Y = PHONE_L / 2
USB_END_Y = -PHONE_L / 2
PLATE_Y0 = USB_END_Y + USB_END_FREE
PLATE_Y1 = CAMERA_END_Y + 0.5 + END_STOP_T


def box(x0, x1, y0, y1, z0, z1):
    return cq.Workplane('XY').box(x1 - x0, y1 - y0, z1 - z0).translate(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))


def holder():
    ledge_z0 = PHONE_Z0 - LEDGE_T
    plate = box(0, PLATE_T, PLATE_Y0, PLATE_Y1, ledge_z0, PLATE_TOP)
    ledge = box(0, FRONT_X, PLATE_Y0, PLATE_Y1, ledge_z0, PHONE_Z0)
    bottom_lip = box(LIP_X0, FRONT_X, PLATE_Y0, PLATE_Y1, ledge_z0, PHONE_Z0 + BOTTOM_LIP_H)
    end_stop = box(0, FRONT_X, CAMERA_END_Y + 0.5, PLATE_Y1, ledge_z0, PHONE_Z0 + END_STOP_H)
    part = plate.union(ledge).union(bottom_lip).union(end_stop)
    for start, end in TOP_HOOKS_FROM_CAMERA_END:
        y1 = CAMERA_END_Y - start
        y0 = CAMERA_END_Y - end
        if start == 0:
            y1 = PLATE_Y1  # joins the end stop
        part = part.union(box(0, FRONT_X, y0, y1, HOOK_Z0, PLATE_TOP))
        part = part.union(box(LIP_X0, FRONT_X, y0, y1, PHONE_Z1 - LIP_OVER, PLATE_TOP))
    # Lighter: a window in the back plate (the screen faces it; nothing needs to see through).
    win = box(-1, PLATE_T + 1, PLATE_Y0 + 12, CAMERA_END_Y - 12, PHONE_Z0 + 12, PHONE_Z1 - 12).edges('|X').fillet(6)
    part = part.cut(win)
    # Knuckle: a disc on the +Y side of the joint, joined up into the ledge. Below the pivot it's
    # round, so nothing reaches further than HINGE_R as it turns.
    kx, kz = H_PIVOT
    y0 = TOOTH_CLEAR
    knuckle = (
        cq.Workplane('XZ')
        .center(kx, kz)
        .circle(HINGE_R)
        .extrude((KNUCKLE_W - y0) / 2, both=True)
        .translate((0, (KNUCKLE_W + y0) / 2, 0))
        .union(box(0, FRONT_X, y0, KNUCKLE_W, kz, ledge_z0 + 0.5))
    )
    part = part.union(knuckle)
    part = part.cut(box(-10, 0, -100, 100, -50, 200))  # keep the back flat
    # Room for the collar's ear at every angle: on its side of the joint, nothing within reach of
    # any part of it (its flared base reaches furthest from the pivot).
    ear_reach = math.hypot(EAR_BASE_HALF, PIVOT_Z - (CAP_T - 0.5)) + 1.0
    clear = cq.Workplane('XZ').center(kx, kz).circle(ear_reach).extrude((EAR_T + 1.5) / 2, both=True)
    part = part.cut(clear.translate((0, -(EAR_T + 1.5) / 2 + y0, 0)))
    # Sockets for the ear's teeth: the teeth themselves, pushed TOOTH_CLEAR further in.
    part = part.cut(tooth_ring().translate((kx, y0, kz)))
    # Bolt hole, pointed towards +X (the holder prints on its back), and the nut pocket on the
    # knuckle's outer face.
    part = part.cut(teardrop(BOLT_HOLE_D, 2 * (KNUCKLE_W + 2), point='+X').translate((kx, 0, kz)))
    nut = (
        cq.Workplane('XZ')
        .center(kx, kz)
        .polygon(6, NUT_AF / math.cos(math.radians(30)))
        .extrude(NUT_DEPTH / 2 + 0.5, both=True)
        .translate((0, KNUCKLE_W - NUT_DEPTH / 2 + 0.5, 0))
    )
    part = part.cut(nut)
    return part


def phone_dummy():
    body = box(PHONE_X0, PHONE_X0 + PHONE_T, USB_END_Y, CAMERA_END_Y, PHONE_Z0, PHONE_Z1).edges('|X').fillet(8)
    b0, b1 = BUMP_FROM_END
    t0, t1 = BUMP_FROM_TOP
    bump = box(PHONE_X0 + PHONE_T, PHONE_X0 + PHONE_T + BUMP_H, CAMERA_END_Y - b1, CAMERA_END_Y - b0, PHONE_Z1 - t1, PHONE_Z1 - t0)
    return body.union(bump)


def place_on_hinge(shape, tilt_deg):
    """From holder coordinates onto the collar's hinge, tilted. Positive tilt leans the top back."""
    kx, kz = H_PIVOT
    moved = shape.translate((-kx, 0, -kz))
    # Rotating about +Y by a negative angle moves +Z towards -X (leans back).
    moved = moved.rotate((0, 0, 0), (0, 1, 0), -tilt_deg)
    return moved.translate((PIVOT_X, 0, PIVOT_Z))


def projector_dummy():
    return cq.Workplane('XY').workplane(offset=-140).circle(PROJECTOR_D / 2).extrude(140)


def test_ring(bore):
    ring = cq.Workplane('XY').circle(bore / 2 + WALL).circle(bore / 2).extrude(TEST_RING_H)
    # Notches on the outside tell the sizes apart: one per 0.2 mm above 68.0.
    count = int(round((bore - TEST_BORES[0]) / 0.2)) + 1
    for i in range(count):
        a = math.radians(i * 12)
        r = bore / 2 + WALL
        ring = ring.cut(box(-1, 1, -0.6, 0.6, TEST_RING_H - 2.0, TEST_RING_H + 1).translate((r, 0, 0)).rotate((0, 0, 0), (0, 0, 1), math.degrees(a)))
    return ring


if __name__ == '__main__':
    c = collar()
    h = holder()
    cq.exporters.export(c, os.path.join(HERE, 'collar.step'))
    cq.exporters.export(c, os.path.join(HERE, 'collar.stl'), tolerance=0.02, angularTolerance=0.1)
    cq.exporters.export(h, os.path.join(HERE, 'holder.step'))
    # The STL is already lying on its flat back, the way it prints.
    h_print = h.rotate((0, 0, 0), (0, 1, 0), -90)
    cq.exporters.export(h_print, os.path.join(HERE, 'holder.stl'), tolerance=0.02, angularTolerance=0.1)
    for bore in TEST_BORES:
        cq.exporters.export(test_ring(bore), os.path.join(HERE, f'test_ring_{bore:.1f}.stl'), tolerance=0.02, angularTolerance=0.1)
    # The whole thing put together, for a look in Fusion (not for printing).
    assembly = (
        cq.Assembly()
        .add(c, name='collar', color=cq.Color(0.85, 0.35, 0.3))
        .add(place_on_hinge(h, 15), name='holder', color=cq.Color(0.3, 0.6, 0.9))
        .add(place_on_hinge(phone_dummy(), 15), name='phone (reference)', color=cq.Color(0.15, 0.15, 0.15))
        .add(projector_dummy(), name='projector (reference)', color=cq.Color(0.85, 0.85, 0.85))
    )
    assembly.export(os.path.join(HERE, 'assembly_reference.step'))
    print('written to', HERE)
