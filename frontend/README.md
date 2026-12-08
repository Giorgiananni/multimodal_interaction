# T.A.P.L.E. web app

The web app of the prototype. The remote person draws on the camera image of the table, and the projector shows only the drawings, on black. The repository's [README](../README.md) lists the other parts (Arduino sketches and 3D models).

## Run

```bash
npm install
npm run dev
```

The dev server uses HTTPS with a self-signed certificate, so the browser shows a warning the first time. Choose Advanced and continue.

1. Open https://localhost:5173/remote.html and allow the camera.
2. The **Setup** panel opens on the right until the table is calibrated. Choose the camera, click **Open projector window**, drag that window to the projector screen and press **F** for full screen, then calibrate (see below).
3. Close Setup and draw on the camera image. The lines appear in the projector window.

The top bar shows whether the camera, the projector window and the calibration are ready. Click any of them to open Setup.

Both windows must be in the same browser, because they talk through a `BroadcastChannel`. The camera only works on `localhost` or `https`.

## Drawing tools

The tools are on the left. The row above the image holds the current tool's settings on the left and the view controls on the right.

- **Pen** and **Highlighter:** each remembers its own width and opacity.
- **Fading ink:** each part of the line disappears about 3 seconds after it was drawn, so long lines fade from their start. Good for pointing at something without leaving marks.
- **Eraser:** a brush that removes only what it passes over. Its size follows the Width slider, and **Undo** brings back what it erased.
- **Show cursor:** shows where the remote person is pointing on the table. It hides after 3 idle seconds.
- **Hide drawings:** hides finished lines on the laptop only, so you see just what the camera sees on the table.
- **Size preview:** the circle under the pointer shows how big the line will be. While the pointer is on the Width or Opacity setting, it also shows in the middle of the image.
- **Clear** removes everything, and **Undo** brings it back once any newer lines have been undone.

### Shortcuts

| Key | Action |
|---|---|
| V, P, H, F, E, T, M | Select, Pen, Highlighter, Fading ink, Eraser, Text, Move view |
| Delete | Delete the selected picture or camera |
| 1–5 | Colour |
| [ and ] | Thinner or thicker line |
| Hold Space and drag | Move the view with any tool |
| Ctrl+Z | Undo |
| Esc | Deselect, close Setup, or cancel measuring with A4 |

## Pictures and camera on the table

- **Picture:** drop a picture onto the camera image, paste one (Ctrl+V), or click **Picture** in the tools. It lands where you dropped it.
- **Text:** with the Text tool, click where the text should go and type. Enter places it, Shift+Enter starts a new line, Esc cancels. Colour and Size are in the settings row. To edit text, click it with the Text tool, or double-click it with Select. Emptying it deletes it.
- **Camera:** click **Camera** to show your webcam on the table. Choose which camera under **Your camera** in Setup.
- **Select tool:** click an object to select it.
  - Drag it to move it.
  - Drag a corner to resize it.
  - Drag the round handle above it to rotate it; hold Shift to snap to 15°.
  - The red button deletes it.
- **Settings row:** with an object selected, it shows Opacity, **Show on laptop**, **Mirror** (camera only), **Bring to front** and **Delete**.
- **Undo** takes back adding, deleting, moving, resizing, rotating, opacity and mirroring, mixed in order with the drawing. **Clear** removes only the drawing.

Objects are placed on the table itself, so they stay rectangular and in proportion on the real table whatever angle the camera sees it from. Drawings go on top of them.

To keep proportions right, the app needs the table's shape. It's assumed to be 120 × 80 cm until it's measured with a sheet of A4 (see Table shape under Calibrate). Only the shape is measured, not the size, so text sizes treat the table as 120 cm wide.

**Show on laptop** is off by default, so you see the object the way the table camera sees it. Turn it on to see it sharp over the camera image.

The projector window opens the webcam itself. In Firefox it may ask for camera permission there the first time.

Line width is relative to the table, so a line looks the same size on the laptop as the camera sees it on the table. With an angled camera this is an average: lines look slightly smaller at the far end.

## Zoom

The zoom is digital and only affects the laptop view. The table is unchanged, and lines drawn while zoomed land in the right place. At 1× the whole image fits, with bars where the window is a different shape. Once zoomed in, the image spreads into that space.

- Scroll over the image, or use the zoom buttons above it.
- Move the view by dragging with the right mouse button, holding Space, or with the **Move view** tool.
- **Fit** goes back to the whole image.
- Zooming also works while calibrating, to place the corners precisely.

## Vibration

The remote person can get the attention of someone at the table through a vibrating M5Core2 on their wrist. The tools on the left have:

- **Tap:** vibrates while you hold the button down, and stops when you let go (also if the pointer slides off, or the window loses focus).
- **Patterns:** plays one of the device's patterns: Short, Double, Triple or Strong. The device shows a word and a coloured background for each on its screen ("hello", "psss", "hurry up", "URGENT").

The top bar shows **Vibration on** when the device is connected. Otherwise it says whether the device or the broker is missing, and so do the buttons when you press them. Setup has the device list.

### Setting it up

The page and the device talk through Mosquitto, an MQTT broker running on this laptop.

1. Install Mosquitto: https://mosquitto.org/download/. `npm run dev` starts and stops it, with the settings in `mosquitto.conf`. If it's installed elsewhere, set `MOSQUITTO_PATH`.
2. If the Mosquitto Windows service is running, stop it (`Stop-Service mosquitto` in an admin PowerShell). Otherwise it shares port 1883 with ours on this laptop, which makes problems hard to follow.
3. Put the laptop and the M5Core2 on the same Wi-Fi. A phone hotspot works best.
4. In `vibration_arduino_code/remote_multiplebuttons.ino` (in the repository root), set `WIFI_SSID`, `WIFI_PASS` and `MQTT_HOST` (this laptop's IP address on that Wi-Fi), and upload it to the M5Core2. With the laptop's own Windows mobile hotspot, `MQTT_HOST` is always `192.168.137.1`.
5. If the device stays offline, allow port 1883 through Windows Firewall (admin PowerShell):

   ```powershell
   netsh advfirewall firewall add rule name="Mosquitto MQTT" dir=in action=allow protocol=TCP localport=1883 profile=any
   ```

The page reaches Mosquitto through the dev server (at `/mqtt`), so it also works over HTTPS. The device connects to port 1883 directly. The messages are the same as in Giorgia's original version: `vibration/core2-01/trigger` gets a pattern name, or `down` and `up` for Tap, and the device reports `online` or `offline` on `vibration/core2-01/status`.

## Sound

An Arduino Uno with a DFPlayer Mini plays sounds at the table.

- **Sound** in the tools on the left plays one of the 4 sounds once, or stops whatever is playing.
- **Tracks on the SD card:** 1 Song, 2 Draw, 3 Drop, 4 Eraser (the DFPlayer counts files in the order they were copied onto the card, not by name). Each sound has its own volume slider in Setup (saved in the browser), so a quiet recording like the eraser can be turned up on its own. The numbers live in `TRACKS` in `src/sound.js`.
- **While drawing:** the Draw sound loops while the remote person draws with the pen, highlighter or fading ink, and the Eraser sound while they erase. It stops 250 ms after the pen lifts, so lifting between letters doesn't stutter. Setup has the choice for the pen tools (Off silences the eraser too).
- **Adding a picture** plays the Drop sound once.
- To give a tool its own sound, put a track number for it in `DRAWING_SOUNDS` in `src/remote.js`.

The top bar shows **Sound on** when the Arduino is ready. Otherwise it says what's missing, and Setup shows the last error the Arduino reported.

### Setting it up

1. Wire the DFPlayer to the Uno: DFPlayer TX to pin 10, DFPlayer RX to pin 11 through a 1 kΩ resistor, and the transducer to the DFPlayer's speaker outputs. Put the sounds on the SD card as `0001.mp3`, `0002.mp3`, … in the track order above.
2. Upload `sound_arduino_code/dfplayer_serial.ino` (in the repository root) to the Uno. It needs the DFRobotDFPlayerMini library. Keep the Uno plugged into the laptop by USB.
3. Close the Arduino Serial Monitor: only one program can use the port.
4. `npm run dev` also starts the bridge between Mosquitto and the Uno (`server/serial-bridge.js`). It finds the Uno by itself, and prefers a genuine Arduino over other USB serial devices such as the M5Core2 when both are plugged in. To pick the port by hand, set `SERIAL_PORT=COM5`. Its messages in the dev server's terminal start with `[bridge]`.

To test the sketch on its own, use the Serial Monitor at 9600 baud with Newline: `play 1`, `loop 1`, `stop`, `vol 15`. A `loop` stops after 1.5 s unless you keep typing `alive`: that's the safety stop if the page closes mid-stroke.

The messages are Laufey's: the page sends `play 3`, `loop 2`, `alive`, `stop` or `vol 20` to `sound/uno-01/command`, the bridge passes every line from the Uno back on `sound/uno-01/event`, and `sound/uno-01/status` is `online` once the Uno is ready.

## Phone camera

The phone streams its camera to the laptop over Wi-Fi, and the laptop controls it.

1. Put the phone and laptop on the same network. University Wi-Fi often blocks devices from reaching each other, so a Windows Mobile Hotspot on the laptop is the safest choice.
2. In **Setup**, set the camera to **Phone camera**. The panel shows the address to open.
3. Open that address in **Firefox** on the phone, accept the certificate warning and allow the camera. If the page doesn't load, allow Node.js through Windows Firewall. On the Xiaomi 14 the back camera falls to about 4 fps in Chrome, but stays at 30 fps in Firefox. Firefox doesn't offer zoom, focus or exposure controls, so those only appear in Chrome.
4. On the phone, tap **Lock landscape** so the image doesn't flip when the phone points down.
5. Check the camera and resolution in the panel. It only shows the controls the browser reports, and the phone remembers them.

Set these before calibrating. Changing the camera or zoom afterwards means calibrating again.

The panel's **Connection** section shows live frame rate, resolution and network numbers. Firefox uses VP8 and other browsers H.264. To compare, add `?codec=vp8` or `?codec=h264` to the phone page's address.

## Calibrate

Do this once per setup, and again whenever the projector, camera or table moves.

1. In **Setup**, click **Calibrate** (or press **C** in the projector window). Both windows show four numbered corners and a grid.
2. **Projector window:** drag corners 1–4 onto the table corners. Corner 1 is the corner that looks top-left in the camera image, then go clockwise. **R** resets.
3. **Remote view:** you now see the projected numbers on the table in the camera image. Drag each numbered corner onto the matching one. Scroll to zoom in for precision.

4. Click **Done** (or press **C**) to finish. The corners are saved in the browser.

In both windows, a corner that's hard to grab can be selected with the keys **1–4** (or by clicking it; the selected corner has a blue ring). Then click where it should go (keep the button down to drag it from there), or fine-tune it with the arrow keys (Shift moves 10× further). **Esc** deselects it.

### Table shape

Pictures and text need the table's shape (width : depth) to keep their proportions. It's assumed to be 120 × 80 cm until it's measured:

1. Calibrate first.
2. Lay a sheet of A4 flat on the table, with its long side left–right in the camera image.
3. In **Setup**, click **Measure with A4** and click the sheet's four corners in the camera image, in any order. Esc cancels.

Lines are only drawn inside the table. The camera can look at the table from an angle; the corners take care of the perspective.

## Structure

```
remote.html / src/remote.js        camera + drawing, owns the drawing state
projector.html / src/projector.js  drawings only, full screen on the projector
src/strokes.js                     stroke data, applying messages, drawing to a canvas
src/objects.js                     pictures and camera on the table: data, geometry, messages
src/media.js                       shows objects warped onto the table (CSS matrix3d)
src/icons.js                       the few Lucide icons the remote view uses
src/vibration.js                   vibration device: MQTT connection, patterns, hold
src/sound.js                       sound on the Arduino: play, stop, volume, loop while drawing
server/serial-bridge.js            passes sound commands between Mosquitto and the Arduino over USB
server/mosquitto.js                starts Mosquitto with the dev server
mosquitto.conf                     Mosquitto settings: 1883 for the device, 9001 for the page
src/calibration.js                 corners, perspective transform, grid, draggable corner handles
camera.html / src/camera.js        runs on the phone: captures, streams, applies camera settings
src/phone-viewer.js                laptop side of the phone connection
src/phone-panel.js                 phone camera controls in the remote view
src/signaling.js                   client for the relay
server/signaling.js                relay between phone and laptop, runs inside the dev server
src/channel.js                     messages between the views (swap for a WebSocket later)
src/style.css                      styles for all pages
```