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
// White dots on black for automatic calibration, in place of everything else. Null normally.
let dots = null
let dotRadius = 0
// True when the mapping was measured, so the projector's corners follow the remote view.
let locked = false

let cameraToProjector = null
let tableToProjector = null

function updateTransforms() {
  cameraToProjector = homography(cameraCorners, projectorCorners)
  tableToProjector = homography(DEFAULT_CORNERS, projectorCorners)
}
updateTransforms()

const surface = createSurface(canvas, (ctx, width, height) => {
  if (dots) {
    ctx.fillStyle = '#ffffff'
    for (const [x, y] of dots) {
      ctx.beginPath()
      ctx.arc(x * width, y * height, dotRadius * width, 0, Math.PI * 2)
      ctx.fill()
    }
    return
  }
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
  } else if (msg.type === 'projector-corners') {
    if (isCorners(msg.corners)) setProjectorCorners(msg.corners)
  } else if (msg.type === 'calibrate') {
    setCalibrating(msg.on, msg.locked)
  } else if (msg.type === 'table-shape') {
    if (msg.aspect > 0) setTableAspect(msg.aspect)
  } else if (msg.type === 'ping') {
    send({ type: 'hello' })
  } else if (msg.type === 'cursor') {
    cursor = msg.point
  } else if (msg.type === 'dots') {
    dots = msg.dots
    dotRadius = msg.radius
    document.documentElement.classList.toggle('measuring', dots !== null)
    if (msg.seq !== undefined) requestAnimationFrame(() => send({ type: 'dots-shown', seq: msg.seq }))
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
    'Click a corner and use the arrow keys to fine-tune · R: reset · C: done',
  locked: 'Check that the grid lines up with the table. Fine-tune the corners in the remote view · C: done',
}

function setCalibrating(on, isLocked = false) {
  calibrating = on
  locked = on && isLocked
  document.documentElement.classList.toggle('calibrating', on)
  cornerEditor.setVisible(on && !locked)
  hint.textContent = locked ? HINTS.locked : on ? HINTS.calibrating : HINTS.normal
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

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === 'f') toggleFullscreen()
  if (key === 'c' && !dots) {
    setCalibrating(!calibrating)
    send({ type: 'calibrate', on: calibrating })
  }
  if (key === 'r' && calibrating && !locked) resetCorners()
})

window.addEventListener('dblclick', () => {
  if (!calibrating) toggleFullscreen()
})
