# Interactive projection for hybrid meeting rooms

A web app prototype. The remote person draws on the camera image of the table, and the projector shows only the drawings, on black.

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
| Esc | Deselect, close Setup, or cancel automatic calibration |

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

To keep proportions right, the app needs the table's shape. It's assumed to be 120 × 80 cm until it's measured with a sheet of A4 (see Calibrate). Only the shape is measured, not the size, so text sizes treat the table as 120 cm wide.

**Show on laptop** is off by default, so you see the object the way the table camera sees it. Turn it on to see it sharp over the camera image.

The projector window opens the webcam itself. In Firefox it may ask for camera permission there the first time.

Line width is relative to the table, so a line looks the same size on the laptop as the camera sees it on the table. With an angled camera this is an average: lines look slightly smaller at the far end.

## Zoom

The zoom is digital and only affects the laptop view. The table is unchanged, and lines drawn while zoomed land in the right place. At 1× the whole image fits, with bars where the window is a different shape. Once zoomed in, the image spreads into that space.

- Scroll over the image, or use the zoom buttons above it.
- Move the view by dragging with the right mouse button, holding Space, or with the **Move view** tool.
- **Fit** goes back to the whole image. Calibrating resets it too.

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

### Automatic

1. Put the projector window on the projector and press **F** for full screen. Keep the table clear and the camera still.
2. In **Setup**, click **Auto calibrate**. The projector flashes 12 dots, one at a time, and the camera finds them. Dots that miss the table are left out, but at least 6 must land on it.
3. Click the four table corners in the camera image, in any order. A small dot on the table follows the pointer, so you can check it lands in the right place. Scrolling zooms in for a more exact click.
4. Optional: lay a sheet of A4 flat on the table, with its long side left–right in the camera image, and click its four corners. This measures the table's shape (width : depth), so pictures and text keep their proportions. Click **Skip** (or press Esc) to keep the current shape. To measure again later, use **Measure with A4** in Setup.
5. The table shows a grid. If it's slightly off, drag a corner in the remote view, then click **Done**.

If it can't find enough dots, dim the room and check that the camera sees the projected picture.

### By hand

1. In **Setup**, click **Adjust by hand** (or press **C** in the projector window). Both windows show four numbered corners and a grid.
2. **Projector window:** drag corners 1–4 onto the table corners. Corner 1 is the corner that looks top-left in the camera image, then go clockwise. Click a corner and use the arrow keys to fine-tune (Shift moves 10× further). **R** resets.
3. **Remote view:** you now see the projected numbers on the table in the camera image. Drag each numbered corner onto the matching one.
4. Click **Done** (or press **C**) to finish. The corners are saved in the browser.

Lines are only drawn inside the table. The camera can look at the table from an angle; the corners take care of the perspective.

## Structure

```
remote.html / src/remote.js        camera + drawing, owns the drawing state
projector.html / src/projector.js  drawings only, full screen on the projector
src/strokes.js                     stroke data, applying messages, drawing to a canvas
src/objects.js                     pictures and camera on the table: data, geometry, messages
src/media.js                       shows objects warped onto the table (CSS matrix3d)
src/icons.js                       the few Lucide icons the remote view uses
src/calibration.js                 corners, perspective transform, grid, draggable corner handles
src/auto-calibration.js            measures the camera-to-projector mapping with projected dots
camera.html / src/camera.js        runs on the phone: captures, streams, applies camera settings
src/phone-viewer.js                laptop side of the phone connection
src/phone-panel.js                 phone camera controls in the remote view
src/signaling.js                   client for the relay
server/signaling.js                relay between phone and laptop, runs inside the dev server
src/channel.js                     messages between the views (swap for a WebSocket later)
src/style.css                      styles for all pages
```