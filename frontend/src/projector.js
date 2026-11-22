import {
  DEFAULT_CORNERS,
  applyHomography,
  copyCorners,
  createCornerEditor,
  drawGrid,
  homography,
  isCorners,
  loadCorners,
  saveCorners,
  tableWidthInPixels,
} from './calibration.js'
import { onMessage, send } from './channel.js'
import { createMediaLayer } from './media.js'
import { applyObjectMessage, loadTableAspect, setTableAspect } from './objects.js'
import { applyMessage, createSurface, drawStroke, hasFadingStrokes, removeFadedStrokes } from './strokes.js'

const area = document.querySelector('#area')
const canvas = document.querySelector('#ink')
const hint = document.querySelector('#hint')

const strokes = []
// Pictures and camera video on the table, back to front.
const objects = []
const media = createMediaLayer(document.querySelector('#media'))
loadTableAspect()

// Where the table corners are in the projector picture (0–1). Set here, in this window.
const PROJECTOR_CORNERS_KEY = 'projectorCorners'
let projectorCorners = loadCorners(PROJECTOR_CORNERS_KEY)
// Where the table corners are in the camera image. Set in the remote view.
let cameraCorners = copyCorners(DEFAULT_CORNERS)
let calibrating = false
// Where the remote person is pointing, in camera image coordinates, or null.
let cursor = null

let cameraToProjector = null
let tableToProjector = null

function updateTransforms() {
  cameraToProjector = homography(cameraCorners, projectorCorners)
  tableToProjector = homography(DEFAULT_CORNERS, projectorCorners)
}
updateTransforms()

const surface = createSurface(canvas, (ctx, width, height) => {
  // Objects sit under the drawings, on the table. tableToProjector maps the table square.
  media.setClip(projectorCorners.map(([x, y]) => [x * width, y * height]))
  media.render(objects, (point) => {
    const mapped = tableToProjector && applyHomography(tableToProjector, point)
    return mapped && [mapped[0] * width, mapped[1] * height]
  })
  if (!cameraToProjector) return

  // Only draw on the table.
  ctx.save()
  ctx.beginPath()
  for (const [x, y] of projectorCorners) ctx.lineTo(x * width, y * height)
  ctx.closePath()
  ctx.clip()

  const toPixel = (point) => {
    const mapped = applyHomography(cameraToProjector, point)
    return mapped && [mapped[0] * width, mapped[1] * height]
  }
  const tableWidth = tableWidthInPixels(projectorCorners, width, height)
  removeFadedStrokes(strokes, Date.now())
  for (const stroke of strokes) drawStroke(ctx, stroke, toPixel, stroke.width * tableWidth)
  const cursorPosition = cursor && toPixel(cursor)
  if (cursorPosition) drawCursor(ctx, cursorPosition, tableWidth * CURSOR_RADIUS)
  ctx.restore()

  // Drawn last, so the eraser can't cut into it.
  if (calibrating) drawGrid(ctx, tableToProjector, width, height)
  if (hasFadingStrokes(strokes)) surface.requestRender()
})

// Radius as a fraction of the table width.
const CURSOR_RADIUS = 0.012

function drawCursor(ctx, [x, y], radius) {
  ctx.strokeStyle = '#ffffff'
  ctx.fillStyle = '#ffffff'
  ctx.lineWidth = Math.max(2, radius / 4)
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(x, y, ctx.lineWidth, 0, Math.PI * 2)
  ctx.fill()
}

onMessage((msg) => {
  if (msg.type === 'camera-corners') {
    if (isCorners(msg.corners)) cameraCorners = msg.corners
    updateTransforms()
  } else if (msg.type === 'calibrate') {
    setCalibrating(msg.on)
  } else if (msg.type === 'table-shape') {
    if (msg.aspect > 0) setTableAspect(msg.aspect)
  } else if (msg.type === 'ping') {
    send({ type: 'hello' })
  } else if (msg.type === 'cursor') {
    cursor = msg.point
  } else if (!applyObjectMessage(objects, msg)) {
    applyMessage(strokes, msg)
  }
  surface.requestRender()
})

// Ask the remote view for the current drawing and camera corners.
send({ type: 'hello' })
// Lets the remote view show that the projector window is closed.
window.addEventListener('pagehide', () => send({ type: 'bye' }))

// --- Calibration -------------------------------------------------------------------

const cornerEditor = createCornerEditor(area, {
  onChange(corners) {
    projectorCorners = corners
    updateTransforms()
    surface.requestRender()
  },
  onCommit(corners) {
    saveCorners(PROJECTOR_CORNERS_KEY, corners)
  },
})
cornerEditor.setCorners(projectorCorners)

const HINTS = {
  normal: 'F or double-click: full screen · C: calibrate',
  calibrating:
    'Drag the numbered corners onto the table corners (1 = top-left in the camera image, then clockwise). ' +
    '1–4: select a corner, then click where it goes or use the arrow keys (Shift: 10×) · R: reset · C: done',
}

function setCalibrating(on) {
  calibrating = on
  document.documentElement.classList.toggle('calibrating', on)
  cornerEditor.setVisible(on)
  hint.textContent = on ? HINTS.calibrating : HINTS.normal
  surface.requestRender()
}
setCalibrating(false)

function setProjectorCorners(corners) {
  projectorCorners = corners
  cornerEditor.setCorners(corners)
  saveCorners(PROJECTOR_CORNERS_KEY, corners)
  updateTransforms()
  surface.requestRender()
}

const resetCorners = () => setProjectorCorners(copyCorners(DEFAULT_CORNERS))

// --- Keys --------------------------------------------------------------------------

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen()
  else document.documentElement.requestFullscreen()
}

// A press anywhere on the picture moves the selected corner there.
area.addEventListener('pointerdown', (event) => {
  if (!calibrating || event.button !== 0 || event.target.closest('.corner-handle')) return
  cornerEditor.placeSelected(event, area)
})

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (calibrating && cornerEditor.handleKey(event)) return
  const key = event.key.toLowerCase()
  if (key === 'f') toggleFullscreen()
  if (key === 'c') {
    setCalibrating(!calibrating)
    send({ type: 'calibrate', on: calibrating })
  }
  if (key === 'r' && calibrating) resetCorners()
})

window.addEventListener('dblclick', () => {
  if (!calibrating) toggleFullscreen()
})
