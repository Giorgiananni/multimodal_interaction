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
} from './calibration.js'
import { onMessage, send } from './channel.js'
import { applyMessage, createSurface, drawStroke } from './strokes.js'

const area = document.querySelector('#area')
const canvas = document.querySelector('#ink')
const hint = document.querySelector('#hint')

const strokes = []

// Where the table corners are in the projector picture (0–1). Set here, in this window.
const PROJECTOR_CORNERS_KEY = 'projectorCorners'
let projectorCorners = loadCorners(PROJECTOR_CORNERS_KEY)
// Where the table corners are in the camera image. Set in the remote view.
let cameraCorners = copyCorners(DEFAULT_CORNERS)
let calibrating = false

let cameraToProjector = null
let tableToProjector = null

function updateTransforms() {
  cameraToProjector = homography(cameraCorners, projectorCorners)
  tableToProjector = homography(DEFAULT_CORNERS, projectorCorners)
}
updateTransforms()

const surface = createSurface(canvas, (ctx, width, height) => {
  if (calibrating) drawGrid(ctx, tableToProjector, width, height)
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
  const tableWidth = tableWidthInPixels(width, height)
  for (const stroke of strokes) drawStroke(ctx, stroke, toPixel, stroke.width * tableWidth)
  ctx.restore()
})

// Line width is relative to the table, so lines are equally thick anywhere on it.
function tableWidthInPixels(width, height) {
  const [c1, c2, c3, c4] = projectorCorners.map(([x, y]) => [x * width, y * height])
  const top = Math.hypot(c2[0] - c1[0], c2[1] - c1[1])
  const bottom = Math.hypot(c3[0] - c4[0], c3[1] - c4[1])
  return (top + bottom) / 2
}

onMessage((msg) => {
  if (msg.type === 'camera-corners') {
    if (isCorners(msg.corners)) cameraCorners = msg.corners
    updateTransforms()
  } else if (msg.type === 'calibrate') {
    setCalibrating(msg.on)
  } else {
    applyMessage(strokes, msg)
  }
  surface.requestRender()
})

// Ask the remote view for the current drawing and camera corners.
send({ type: 'hello' })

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
}

function setCalibrating(on) {
  calibrating = on
  document.documentElement.classList.toggle('calibrating', on)
  cornerEditor.setVisible(on)
  hint.textContent = on ? HINTS.calibrating : HINTS.normal
  surface.requestRender()
}
setCalibrating(false)

function resetCorners() {
  projectorCorners = copyCorners(DEFAULT_CORNERS)
  cornerEditor.setCorners(projectorCorners)
  saveCorners(PROJECTOR_CORNERS_KEY, projectorCorners)
  updateTransforms()
  surface.requestRender()
}

// --- Keys --------------------------------------------------------------------------

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen()
  else document.documentElement.requestFullscreen()
}

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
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
