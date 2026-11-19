# Interactive projection for hybrid meeting rooms

A remote person draws on a camera view of the meeting table, and a projector shows the drawings on the real table. They can also get people's attention at the table with a vibrating shoulder device and sounds.

## What's where

| Folder | What it is |
|---|---|
| `frontend/` | The web app: remote view, projector window, phone camera page, and the dev server that also runs Mosquitto and the sound bridge. Start here: [frontend/README.md](frontend/README.md) |
| `remote_multiplebuttons/` | Arduino sketch for the M5Core2 vibration device |
| `dfplayer_serial/` | Arduino sketch for the Arduino Uno + DFPlayer Mini that plays the sounds |
| `dfplayer_example/` | DFPlayer wiring example and a standalone test |

Each sketch is in a folder of the same name, as the Arduino IDE expects.

## Quick start

```bash
cd frontend
npm install
npm run dev
```

Then open https://localhost:5173/remote.html. You need Node 20.19 or newer, and Mosquitto for vibration and sound: see [frontend/README.md](frontend/README.md) for the full setup, including the M5Core2 and the Arduino.
