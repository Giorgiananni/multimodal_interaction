# Interactive projection for hybrid meeting rooms

A web app prototype. The remote person draws on the camera image of the table, and the projector shows only the drawings, on black.

## Run

```bash
npm install
npm run dev
```

1. Open http://localhost:5173/remote.html and allow the camera.
2. Click **Open projector window**, drag the window to the projector screen, and press **F** for full screen.
3. Draw on the camera image. The lines appear in the projector window.

Both windows must be in the same browser, because they talk through a `BroadcastChannel`. The camera only works on `localhost` or `https`.

## Calibrate

Do this once per setup, and again whenever the projector, camera or table moves.

1. Click **Calibrate** in the remote view (or press **C** in the projector window). Both windows show four numbered corners and a grid.
2. **Projector window:** drag corners 1–4 onto the table corners. Corner 1 is the corner that looks top-left in the camera image, then go clockwise. Click a corner and use the arrow keys to fine-tune (Shift moves 10× further). **R** resets.
3. **Remote view:** you now see the projected numbers on the table in the camera image. Drag each numbered corner onto the matching one.
4. Click **Calibrate** again (or press **C**) to finish. The corners are saved in the browser.

Lines are only drawn inside the table. The camera can look at the table from an angle; the corners take care of the perspective.

## Structure

```
remote.html / src/remote.js        camera + drawing, owns the drawing state
projector.html / src/projector.js  drawings only, full screen on the projector
src/strokes.js                     stroke data, applying messages, drawing to a canvas
src/calibration.js                 corners, perspective transform, grid, draggable corner handles
src/channel.js                     messages between the views (swap for a WebSocket later)
src/style.css                      styles for all pages
```