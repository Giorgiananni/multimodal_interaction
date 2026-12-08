# T.A.P.L.E.: interactive projection for hybrid meeting rooms

A remote person draws on a camera view of the meeting table, and a projector shows the drawings on the real table. They can also get people's attention at the table with sounds from a transducer on the table and a vibrating wrist device.

## What's where

| Folder | What it is |
|---|---|
| `frontend/` | The web app: remote view, projector window, phone camera page, and the dev server that also runs Mosquitto and the sound bridge. Start here: [frontend/README.md](frontend/README.md) |
| `vibration_arduino_code/` | `remote_multiplebuttons.ino`: sketch for the M5Core2 vibration device |
| `sound_arduino_code/` | `dfplayer_serial.ino`: sketch for the Arduino Uno + DFPlayer Mini that plays the sounds |
| `3d_models/` | The phone mount for the projector: `collar.stl` and `holder.stl` to print, and `projector_mount.py`, the parametric CadQuery model they are made from. Also `M5StackCore2Watch.stl`, a wrist strap mount for the M5Core2 (a third-party model) |
| `report/` | Drafts and figures for the project report |

The Arduino IDE expects a sketch to be in a folder with the same name. When you open one of the `.ino` files, it offers to move it into such a folder: accept, or copy the file into a folder named after it first.

## Quick start

```bash
cd frontend
npm install
npm run dev
```

Then open https://localhost:5173/remote.html. You need Node 20.19 or newer, and Mosquitto for vibration and sound: see [frontend/README.md](frontend/README.md) for the full setup, including the M5Core2 and the Arduino.

## Hardware

- A portable projector (we used a Nebula Capsule Air) with the 3D-printed mount, holding a phone as the table camera.
- An M5Stack Core2 worn on the wrist, for vibration.
- An Arduino Uno with a DFPlayer Mini (with a micro SD card) and a surface transducer on the table, for sound.
- The mount is printed in PLA. Its hinge is held together by one M4 × 30 bolt with a nut and a washer.
- To change the mount, edit a size at the top of `3d_models/projector_mount.py` and run it with CadQuery (`pip install cadquery`, then `python projector_mount.py`). It writes the STL and STEP files next to itself, replacing `collar.stl` and `holder.stl`.
