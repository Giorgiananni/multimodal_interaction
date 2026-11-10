import { measureProjector, setDots } from './auto-calibration.js'
import {
  DEFAULT_CORNERS,
  applyHomography,
  copyCorners,
  createCornerEditor,
  drawGrid,
  homography,
  loadCorners,
  saveCorners,
  tableWidthInPixels,
} from './calibration.js'
import { onMessage, send } from './channel.js'
import { fillIcons, icon } from './icons.js'
import { createPhonePanel } from './phone-panel.js'
import { connectPhone } from './phone-viewer.js'
import {
  COLORS,
  TOOLS,
  applyMessage,
  createSurface,
  drawStroke,
  hasFadingStrokes,
  removeFadedStrokes,
} from './strokes.js'

const stage = document.querySelector('#stage')
const video = document.querySelector('#video')
const canvas = document.querySelector('#ink')
const message = document.querySelector('#message')
const cameraSelect = document.querySelector('#camera')
const calibrateButton = document.querySelector('#calibrate')
const resetCornersButton = document.querySelector('#reset-corners')
const calibrationHint = document.querySelector('#calibration-hint')

fillIcons()

const strokes = []
let color = COLORS[0].value
let toolName = 'pen'
// Each tool remembers its own width and opacity.
const toolSettings = structuredClone(TOOLS)
let hideDrawings = false
// How far the remote view is zoomed in (1 = the whole image fits), and which point of the
// image (0–1) is in the middle of the stage.
const view = { zoom: 1, cx: 0.5, cy: 0.5 }
let imageAspect = 16 / 9
// Where the pointer is over the image, for the size preview.
let brushPoint = null
let showSizePreview = false

// Where the table corners are in the camera image (0–1).
const CAMERA_CORNERS_KEY = 'cameraCorners'
let cameraCorners = loadCorners(CAMERA_CORNERS_KEY)
let calibrating = false
// The running automatic calibration: { phase: 'measuring', controller } while the dots
// flash, then { phase: 'corners', matrix, points } while the table corners are clicked.
let auto = null
// Camera-to-projector mapping from the dots. Kept while fine-tuning, so the projector's
// corners can follow the camera's corners.
let measuredMatrix = null

// Where the image sits in the stage, in CSS pixels. Along each side the image is centred
// while it's smaller than the stage, and fills the stage once it's bigger.
function imageRect() {
  const stageWidth = stage.clientWidth
  const stageHeight = stage.clientHeight
  const width = Math.min(stageWidth, stageHeight * imageAspect) * view.zoom
  const height = width / imageAspect
  const place = (space, size, center) =>
    size <= space ? (space - size) / 2 : Math.min(0, Math.max(space - size, space / 2 - center * size))
  return {
    left: place(stageWidth, width, view.cx),
    top: place(stageHeight, height, view.cy),
    width,
    height,
    stageWidth,
    stageHeight,
  }
}

const surface = createSurface(canvas, (ctx, width, height) => {
  const image = imageRect()
  const toPixel = ([x, y]) => [x * image.width, y * image.height]
  const tableWidth = tableWidthInPixels(cameraCorners, image.width, image.height)
  removeFadedStrokes(strokes, Date.now())

  ctx.save()
  ctx.translate(image.left, image.top)
  ctx.beginPath()
  ctx.rect(0, 0, image.width, image.height)
  ctx.clip()
  if (auto) {
    for (const point of auto.points ?? []) outlineCircle(ctx, toPixel(point), CLICKED_CORNER_RADIUS, 1)
  } else {
    for (const stroke of strokes) {
      // With drawings hidden, the camera shows the projected result. The stroke
      // being drawn stays visible, so the pen doesn't feel disconnected.
      if (hideDrawings && stroke.id !== active?.id) continue
      drawStroke(ctx, stroke, toPixel, stroke.width * tableWidth)
    }
    // Outline of the table, with a grid while calibrating.
    const tableToView = homography(DEFAULT_CORNERS, cameraCorners)
    const grid = calibrating ? {} : { divisions: 1, alpha: 0.35 }
    drawGrid(ctx, tableToView, image.width, image.height, grid)
    drawBrushPreview(ctx, toPixel, tableWidth)
  }
  ctx.restore()

  // While a slider is being adjusted the pointer is on the toolbar, so show the size in the middle.
  const { width: size } = toolSettings[toolName]
  if (showSizePreview && size !== undefined) {
    drawFootprint(ctx, [width / 2, height / 2], (size * tableWidth) / 2, 1)
  }
  if (hasFadingStrokes(strokes)) surface.requestRender()
})

// The pen's footprint under the pointer, at the size it will have on the table.
function drawBrushPreview(ctx, toPixel, tableWidth) {
  if (!brushPoint || calibrating || active || toolName === 'pan') return
  drawFootprint(ctx, toPixel(brushPoint), (toolSettings[toolName].width * tableWidth) / 2, 1)
}

// A filled dot for tools that draw, an empty ring for the eraser.
function drawFootprint(ctx, [x, y], radius, lineScale) {
  if (!toolSettings[toolName].erases) {
    ctx.fillStyle = color
    ctx.globalAlpha = toolSettings[toolName].opacity
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
  }
  outlineCircle(ctx, [x, y], radius, lineScale)
}

// Dark and light rings, so it's visible over any part of the image.
function outlineCircle(ctx, [x, y], radius, lineScale) {
  for (const [style, width] of [
    ['rgba(0, 0, 0, 0.6)', 3],
    ['#ffffff', 1],
  ]) {
    ctx.strokeStyle = style
    ctx.lineWidth = width * lineScale
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.stroke()
  }
}

// Every change goes through here: apply it locally, then tell the projector.
function dispatch(msg) {
  applyMessage(strokes, msg)
  send(msg)
  surface.requestRender()
}

// The remote view owns the drawing and the camera corners. A projector that opens later asks for them.
function sendEverything() {
  send({ type: 'state', strokes })
  send({ type: 'camera-corners', corners: cameraCorners })
  announceCalibrating()
  send({ type: 'cursor', point: null })
  setDots(null)
}

function announceCalibrating() {
  send({ type: 'calibrate', on: calibrating, locked: measuredMatrix !== null })
}

onMessage((msg) => {
  if (msg.type === 'hello') {
    setStatus(projectorStatus, 'ok', 'Projector open')
    sendEverything()
  }
  if (msg.type === 'bye') setStatus(projectorStatus, 'warn', 'Projector closed')
  if (msg.type === 'calibrate') setCalibrating(msg.on)
})

// --- Status ------------------------------------------------------------------------

const cameraStatus = document.querySelector('#status-camera')
const projectorStatus = document.querySelector('#status-projector')
const calibrationStatus = document.querySelector('#status-calibration')
const STATUS_ICONS = { ok: 'circle-check', warn: 'triangle-alert', busy: 'circle-dashed' }

function setStatus(element, state, text) {
  element.dataset.state = state
  element.innerHTML = `${icon(STATUS_ICONS[state])}<span class="label"></span>`
  element.querySelector('.label').textContent = text
}

const isCalibrated = () => cameraCorners.some((point, i) => point.some((value, k) => value !== DEFAULT_CORNERS[i][k]))

function updateCalibrationStatus() {
  if (calibrating || auto) setStatus(calibrationStatus, 'busy', 'Calibrating')
  else if (isCalibrated()) setStatus(calibrationStatus, 'ok', 'Calibrated')
  else setStatus(calibrationStatus, 'warn', 'Not calibrated')
}

setStatus(cameraStatus, 'busy', 'Starting camera')
setStatus(projectorStatus, 'warn', 'Projector closed')
for (const element of [cameraStatus, projectorStatus, calibrationStatus]) {
  element.addEventListener('click', () => setSetupOpen(true))
}

// --- Setup panel -------------------------------------------------------------------

const setupPanel = document.querySelector('#setup')
const setupToggle = document.querySelector('#setup-toggle')

function setSetupOpen(open) {
  setupPanel.hidden = !open
  setupToggle.setAttribute('aria-expanded', String(open))
}

setupToggle.addEventListener('click', () => setSetupOpen(setupPanel.hidden))
document.querySelector('#setup-close').addEventListener('click', () => setSetupOpen(false))

updateCalibrationStatus()
// Start with setup open until the table has been calibrated.
setSetupOpen(!isCalibrated())

// After a reload the drawing is empty, so clear any open projector too.
sendEverything()
// An open projector window answers with 'hello'.
send({ type: 'ping' })

// --- Drawing -----------------------------------------------------------------------

// What the pointer is doing: { pointerId, id } drawing a stroke, or { pointerId, panning, ... } moving the view.
let active = null

// The pointer's position on the stage, in CSS pixels.
function stagePoint(event) {
  const rect = canvas.getBoundingClientRect()
  return [event.clientX - rect.left, event.clientY - rect.top]
}

function toImagePoint(event) {
  const image = imageRect()
  const [x, y] = stagePoint(event)
  return [round(clamp((x - image.left) / image.width)), round(clamp((y - image.top) / image.height))]
}

const clamp = (value) => Math.min(1, Math.max(0, value))
const round = (value) => Math.round(value * 10000) / 10000

canvas.addEventListener('pointerdown', (event) => {
  if (auto?.phase === 'corners' && event.button === 0) {
    addTableCorner(toImagePoint(event))
    return
  }
  if (active || calibrating || auto?.phase === 'measuring') return
  const wantsPan = toolName === 'pan' || spaceHeld || event.button === 1 || event.button === 2
  if (!wantsPan && event.pointerType === 'mouse' && event.button !== 0) return
  canvas.setPointerCapture(event.pointerId)

  if (wantsPan) {
    const { left, top } = imageRect()
    active = { pointerId: event.pointerId, panning: true, clientX: event.clientX, clientY: event.clientY, left, top }
    return
  }

  const { width, opacity, fades, erases } = toolSettings[toolName]
  active = { pointerId: event.pointerId, id: crypto.randomUUID() }
  dispatch({ type: 'begin', id: active.id, color, width, opacity, fades, erases, point: toImagePoint(event) })
})

canvas.addEventListener('pointermove', (event) => {
  moveCursor(event)
  brushPoint = toImagePoint(event)
  showCornersOnTable()
  surface.requestRender()
  if (!active || event.pointerId !== active.pointerId) return

  if (active.panning) {
    // The image follows the pointer.
    const left = active.left + event.clientX - active.clientX
    const top = active.top + event.clientY - active.clientY
    setViewByPosition(view.zoom, left, top)
    return
  }

  // Coalesced events give every sample the pen produced, not just one per frame.
  const coalesced = event.getCoalescedEvents?.() ?? []
  const points = (coalesced.length ? coalesced : [event]).map(toImagePoint)
  dispatch({ type: 'points', id: active.id, points })
})

function endPointer(event) {
  if (!active || event.pointerId !== active.pointerId) return
  if (!active.panning) dispatch({ type: 'end', id: active.id })
  active = null
  surface.requestRender()
}

canvas.addEventListener('pointerup', endPointer)
canvas.addEventListener('pointercancel', endPointer)
canvas.addEventListener('pointerleave', () => {
  hideCursor()
  brushPoint = null
  showCornersOnTable()
  surface.requestRender()
})
// The right button moves the view.
canvas.addEventListener('contextmenu', (event) => event.preventDefault())

// --- Digital zoom ------------------------------------------------------------------

const MAX_ZOOM = 6
const ZOOM_STEP = 1.5
const zoomLevel = document.querySelector('#zoom-level')

const imageFrames = [document.querySelector('#image-frame'), document.querySelector('#handles-frame')]

// Only the remote view zooms. The drawings on the table stay where they are.
function setView(zoom, cx, cy) {
  view.zoom = Math.min(MAX_ZOOM, Math.max(1, zoom))
  view.cx = cx
  view.cy = cy
  // Store the centre the image actually ended up at, so panning past an edge doesn't build up.
  const image = imageRect()
  if (image.width > 0) {
    view.cx = (image.stageWidth / 2 - image.left) / image.width
    view.cy = (image.stageHeight / 2 - image.top) / image.height
  }
  for (const frame of imageFrames) {
    frame.style.left = `${image.left}px`
    frame.style.top = `${image.top}px`
    frame.style.width = `${image.width}px`
    frame.style.height = `${image.height}px`
  }
  zoomLevel.textContent = `${Math.round(view.zoom * 10) / 10}×`
  surface.requestRender()
}

// The same, but saying where the image's top-left corner should be on the stage.
function setViewByPosition(zoom, left, top) {
  const stageWidth = stage.clientWidth
  const stageHeight = stage.clientHeight
  const width = Math.min(stageWidth, stageHeight * imageAspect) * Math.min(MAX_ZOOM, Math.max(1, zoom))
  setView(zoom, (stageWidth / 2 - left) / width, (stageHeight / 2 - top) / (width / imageAspect))
}

const resetView = () => setView(1, 0.5, 0.5)

// Zooms while keeping the spot under (x, y) on the stage in place.
function zoomAround(zoom, x, y) {
  if (calibrating) return
  const image = imageRect()
  const imageX = (x - image.left) / image.width
  const imageY = (y - image.top) / image.height
  const clamped = Math.min(MAX_ZOOM, Math.max(1, zoom))
  const width = (image.width / view.zoom) * clamped
  setViewByPosition(clamped, x - imageX * width, y - (imageY * width) / imageAspect)
}

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault()
    const factor = Math.exp(-event.deltaY * 0.0015)
    zoomAround(view.zoom * factor, ...stagePoint(event))
    brushPoint = toImagePoint(event)
  },
  { passive: false },
)

const zoomAroundCentre = (factor) => zoomAround(view.zoom * factor, stage.clientWidth / 2, stage.clientHeight / 2)
document.querySelector('#zoom-in').addEventListener('click', () => zoomAroundCentre(ZOOM_STEP))
document.querySelector('#zoom-out').addEventListener('click', () => zoomAroundCentre(1 / ZOOM_STEP))
document.querySelector('#zoom-reset').addEventListener('click', resetView)

// Keep the image placed when the window or the setup panel changes the stage size.
new ResizeObserver(() => setView(view.zoom, view.cx, view.cy)).observe(stage)

// --- Cursor on the table -----------------------------------------------------------

const CURSOR_IDLE_MS = 3000

let showCursor = true
let cursorPoint = null
let cursorFrameQueued = false
let cursorIdleTimer = null

function moveCursor(event) {
  if (!showCursor || calibrating || auto) return
  cursorPoint = toImagePoint(event)
  clearTimeout(cursorIdleTimer)
  cursorIdleTimer = setTimeout(hideCursor, CURSOR_IDLE_MS)
  if (cursorFrameQueued) return
  // At most one update per frame, however fast the pointer reports.
  cursorFrameQueued = true
  requestAnimationFrame(() => {
    cursorFrameQueued = false
    if (cursorPoint) send({ type: 'cursor', point: cursorPoint })
  })
}

function hideCursor() {
  clearTimeout(cursorIdleTimer)
  cursorPoint = null
  send({ type: 'cursor', point: null })
}

// --- Calibration -------------------------------------------------------------------

const cornerEditor = createCornerEditor(document.querySelector('#handles-frame'), {
  onChange(corners) {
    // Send while dragging, so the lines on the table move live.
    setCameraCorners(corners)
  },
  onCommit(corners) {
    saveCorners(CAMERA_CORNERS_KEY, corners)
  },
})
cornerEditor.setCorners(cameraCorners)

function setCameraCorners(corners) {
  cameraCorners = corners
  send({ type: 'camera-corners', corners })
  // With a measured mapping, the projector's corners are simply where these land.
  const projected = measuredMatrix && corners.map((point) => applyHomography(measuredMatrix, point))
  if (projected?.every(Boolean)) send({ type: 'projector-corners', corners: projected })
  updateCalibrationStatus()
  surface.requestRender()
}

const HINT_MANUAL =
  'First drag the numbered corners in the projector window onto the table corners. Then drag the corners ' +
  'here onto the same table corners: the projected numbers show which is which.'
const HINT_FINE_TUNE =
  'Check on the table that the projected grid lines up with the table. Drag a corner here if it needs ' +
  'adjusting, then click Done.'

function showCalibrationHint(text) {
  calibrationHint.hidden = !text
  calibrationHint.textContent = text ?? ''
}

function setCalibrating(on) {
  calibrating = on
  if (!on) measuredMatrix = null
  calibrateButton.setAttribute('aria-pressed', String(on))
  calibrateButton.querySelector('.label').textContent = on ? 'Done' : 'Adjust by hand'
  resetCornersButton.hidden = !on || measuredMatrix !== null
  showCalibrationHint(on ? (measuredMatrix ? HINT_FINE_TUNE : HINT_MANUAL) : null)
  cornerEditor.setVisible(on)
  if (on) {
    hideCursor()
    // The corner handles are placed on the whole image.
    resetView()
  }
  updateCalibrationStatus()
  surface.requestRender()
}

calibrateButton.addEventListener('click', () => {
  stopAuto()
  setCalibrating(!calibrating)
  announceCalibrating()
})

resetCornersButton.addEventListener('click', () => {
  const corners = copyCorners(DEFAULT_CORNERS)
  cornerEditor.setCorners(corners)
  saveCorners(CAMERA_CORNERS_KEY, corners)
  setCameraCorners(corners)
})

// --- Automatic calibration ---------------------------------------------------------

const autoButton = document.querySelector('#auto-calibrate')
// In screen pixels.
const CLICKED_CORNER_RADIUS = 8
// Dots that show on the table where the pointer and the clicked corners are.
const POINTER_DOT_RADIUS = 0.006
// Closer than this (0–1) to a corner already placed is an accidental double click.
const MIN_CORNER_DISTANCE = 0.02

function setAuto(state) {
  auto = state
  autoButton.querySelector('.label').textContent = state ? 'Cancel' : 'Auto calibrate'
  updateCalibrationStatus()
  surface.requestRender()
}

function stopAuto() {
  if (!auto) return
  auto.controller?.abort()
  setAuto(null)
  setDots(null)
  showCalibrationHint(null)
}

async function startAuto() {
  setCalibrating(false)
  announceCalibrating()
  hideCursor()
  resetView()
  const controller = new AbortController()
  setAuto({ phase: 'measuring', controller })
  showCalibrationHint('Keep the table clear and the camera still…')
  try {
    const { matrix, used, total } = await measureProjector(video, controller.signal, (dot, dots) => {
      showCalibrationHint(`Keep the table clear and the camera still. Measuring dot ${dot} of ${dots}…`)
    })
    setAuto({ phase: 'corners', matrix, points: [] })
    showCalibrationHint(
      `Measured ${used} of ${total} dots. Now click the four corners of the table in the camera image. ` +
        'A dot on the table follows the pointer, so you can see that it lands in the right place.',
    )
  } catch (error) {
    if (controller.signal.aborted) return
    setAuto(null)
    setDots(null)
    showCalibrationHint(error.message)
  }
}

autoButton.addEventListener('click', () => {
  if (auto) stopAuto()
  else startAuto()
})

function showCornersOnTable() {
  if (auto?.phase !== 'corners') return
  const points = brushPoint ? [...auto.points, brushPoint] : auto.points
  const dots = points.map((point) => applyHomography(auto.matrix, point)).filter(Boolean)
  setDots(dots, POINTER_DOT_RADIUS)
}

function addTableCorner(point) {
  const distanceTo = ([x, y]) => Math.hypot(x - point[0], y - point[1])
  if (auto.points.some((placed) => distanceTo(placed) < MIN_CORNER_DISTANCE)) return
  auto.points.push(point)
  showCornersOnTable()
  surface.requestRender()
  if (auto.points.length === 4) finishTableCorners()
}

// Corner 1 is top-left in the camera image, then clockwise, whatever order they were clicked in.
function sortCorners(points) {
  const centerX = points.reduce((sum, [x]) => sum + x, 0) / points.length
  const centerY = points.reduce((sum, [, y]) => sum + y, 0) / points.length
  const clockwise = points.toSorted((a, b) => Math.atan2(a[1] - centerY, a[0] - centerX) - Math.atan2(b[1] - centerY, b[0] - centerX))
  const sums = clockwise.map(([x, y]) => x + y)
  const first = sums.indexOf(Math.min(...sums))
  return [...clockwise.slice(first), ...clockwise.slice(0, first)]
}

function finishTableCorners() {
  const { matrix, points } = auto
  const corners = sortCorners(points)
  if (!corners.every((point) => applyHomography(matrix, point))) {
    auto.points = []
    showCalibrationHint('Those corners can\'t be reached by the projector. Click the four table corners again.')
    showCornersOnTable()
    surface.requestRender()
    return
  }
  setAuto(null)
  setDots(null)
  measuredMatrix = matrix
  cornerEditor.setCorners(corners)
  saveCorners(CAMERA_CORNERS_KEY, corners)
  setCameraCorners(corners)
  setCalibrating(true)
  announceCalibrating()
}

// --- Toolbar -----------------------------------------------------------------------

const colorButtons = COLORS.map(({ name, value }) => {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'color'
  button.title = name
  button.setAttribute('aria-label', name)
  button.style.setProperty('--c', value)
  button.addEventListener('click', () => {
    color = value
    updateColorButtons()
  })
  return button
})

function updateColorButtons() {
  colorButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(COLORS[i].value === color)))
}

document.querySelector('#colors').append(...colorButtons)
updateColorButtons()

const widthInput = document.querySelector('#width')
const opacityInput = document.querySelector('#opacity')
const widthControl = document.querySelector('#width-control')
const opacityControl = document.querySelector('#opacity-control')

const colorsControl = document.querySelector('#colors')

const TOOL_ICONS = { pen: 'pencil', highlighter: 'highlighter', fading: 'hourglass', eraser: 'eraser', pan: 'hand' }
const TOOL_KEYS = { pen: 'P', highlighter: 'H', fading: 'F', eraser: 'E', pan: 'M' }

const toolButtons = Object.entries(TOOLS).map(([name, { label }]) => {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'rail-button'
  button.title = `${label} (${TOOL_KEYS[name]})`
  button.innerHTML = `${icon(TOOL_ICONS[name])}<span class="label"></span>`
  button.querySelector('.label').textContent = label
  button.dataset.tool = name
  button.addEventListener('click', () => selectTool(name))
  return button
})
document.querySelector('#tools').append(...toolButtons)

function selectTool(name) {
  toolName = name
  toolButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.tool === name)))
  const { width, opacity, erases } = toolSettings[name]
  const adjustable = width !== undefined
  colorsControl.hidden = !adjustable || erases
  widthControl.hidden = !adjustable
  opacityControl.hidden = !adjustable || erases
  if (adjustable) {
    widthInput.value = width
    opacityInput.value = opacity
  }
  stage.classList.toggle('panning', name === 'pan')
}
selectTool(toolName)

// The size preview in the middle of the image shows while the pointer is over the Width or
// Opacity setting or dragging one, and briefly after a change from the keyboard.
const SIZE_FLASH_MS = 600
let previewHover = false
let previewDragging = false
let previewFlash = null

function updateSizePreview() {
  showSizePreview = previewHover || previewDragging || previewFlash !== null
  surface.requestRender()
}

function previewSize() {
  clearTimeout(previewFlash)
  previewFlash = setTimeout(() => {
    previewFlash = null
    updateSizePreview()
  }, SIZE_FLASH_MS)
  updateSizePreview()
}

for (const control of [widthControl, opacityControl]) {
  control.addEventListener('pointerenter', () => {
    previewHover = true
    updateSizePreview()
  })
  control.addEventListener('pointerleave', () => {
    previewHover = false
    updateSizePreview()
  })
  control.querySelector('input').addEventListener('pointerdown', () => {
    previewDragging = true
    updateSizePreview()
  })
}
window.addEventListener('pointerup', () => {
  if (!previewDragging) return
  previewDragging = false
  updateSizePreview()
})

widthInput.addEventListener('input', () => {
  toolSettings[toolName].width = Number(widthInput.value)
  previewSize()
})

// [ and ] make the line thinner or thicker.
function stepWidth(factor) {
  if (toolSettings[toolName].width === undefined) return
  const min = Number(widthInput.min)
  const max = Number(widthInput.max)
  const width = Math.min(max, Math.max(min, toolSettings[toolName].width * factor))
  toolSettings[toolName].width = Math.round(width * 1000) / 1000
  widthInput.value = toolSettings[toolName].width
  previewSize()
}
opacityInput.addEventListener('input', () => {
  toolSettings[toolName].opacity = Number(opacityInput.value)
  previewSize()
})

function bindToggle(selector, pressed, onChange) {
  const button = document.querySelector(selector)
  button.addEventListener('click', () => {
    pressed = !pressed
    button.setAttribute('aria-pressed', String(pressed))
    onChange(pressed)
  })
}

bindToggle('#show-cursor', showCursor, (on) => {
  showCursor = on
  if (!on) hideCursor()
})

bindToggle('#hide-drawings', hideDrawings, (on) => {
  hideDrawings = on
  surface.requestRender()
})

// What each Clear removed, so Undo can bring it back once the newer lines are undone.
const clearedDrawings = []

function undo() {
  const last = strokes.at(-1)
  if (last) dispatch({ type: 'remove', id: last.id })
  else if (clearedDrawings.length) dispatch({ type: 'state', strokes: clearedDrawings.pop() })
}

function clearDrawing() {
  if (!strokes.length) return
  clearedDrawings.push([...strokes])
  dispatch({ type: 'clear' })
}

document.querySelector('#undo').addEventListener('click', undo)
document.querySelector('#clear').addEventListener('click', clearDrawing)

// --- Keyboard shortcuts ------------------------------------------------------------

// Holding Space moves the view while dragging, whatever the tool.
let spaceHeld = false

const isTyping = (target) => target.matches?.('select, textarea, input:not([type=range]):not([type=checkbox])')

window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    undo()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return

  if (event.key === 'Escape') {
    if (auto) stopAuto()
    else setSetupOpen(false)
    return
  }
  if (event.key === ' ') {
    // Also stops Space from pressing the focused button.
    event.preventDefault()
    spaceHeld = true
    stage.classList.add('panning')
    return
  }
  const tool = Object.keys(TOOL_KEYS).find((name) => TOOL_KEYS[name].toLowerCase() === event.key.toLowerCase())
  if (tool) selectTool(tool)
  const colorIndex = Number(event.key) - 1
  if (colorButtons[colorIndex]) colorButtons[colorIndex].click()
  if (event.key === '[') stepWidth(0.8)
  if (event.key === ']') stepWidth(1.25)
})

window.addEventListener('keyup', (event) => {
  if (event.key !== ' ' || !spaceHeld) return
  event.preventDefault()
  spaceHeld = false
  stage.classList.toggle('panning', toolName === 'pan')
})

document.querySelector('#open-projector').addEventListener('click', () => {
  window.open('/projector.html', 'projector', 'popup,width=960,height=540')
})

// --- Camera ------------------------------------------------------------------------

const CAMERA_KEY = 'cameraId'
const PHONE = 'phone'

let phone = null
const phonePanel = createPhonePanel(document.querySelector('#phone-panel'), (msg) => phone?.send(msg))

// Bumped on every switch, so a camera that finishes opening late can't take over.
let sourceVersion = 0

function stopCurrentSource() {
  sourceVersion++
  video.srcObject?.getTracks().forEach((track) => track.stop())
  video.srcObject = null
  phone?.disconnect()
  phone = null
  phonePanel.setVisible(false)
}

function showMessage(text) {
  message.hidden = false
  message.textContent = text
}

async function startCamera(deviceId) {
  stopCurrentSource()
  const version = sourceVersion
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    })
    if (version !== sourceVersion) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }
    video.srcObject = stream
    message.hidden = true
    setStatus(cameraStatus, 'ok', 'Camera on')
    const activeId = stream.getVideoTracks()[0].getSettings().deviceId
    saveCameraId(activeId)
    await listCameras(activeId)
  } catch (error) {
    if (version !== sourceVersion) return
    // The saved camera may be unplugged: fall back to the default one.
    if (deviceId) return startCamera()
    showMessage(`No camera (${error.name}). You can still draw, or select the phone camera in Setup.`)
    setStatus(cameraStatus, 'warn', 'No camera')
    await listCameras('')
  }
}

function startPhone() {
  stopCurrentSource()
  saveCameraId(PHONE)
  listCameras(PHONE)
  showMessage('Waiting for the phone…')
  setStatus(cameraStatus, 'warn', 'Waiting for phone')
  phonePanel.setConnected(false)
  phonePanel.setVisible(true)
  phone = connectPhone({
    video,
    onStats: phonePanel.showStats,
    onStream(stream) {
      video.srcObject = stream
      if (stream) {
        message.hidden = true
        setStatus(cameraStatus, 'ok', 'Phone camera')
      } else {
        showMessage('Waiting for the phone…')
        setStatus(cameraStatus, 'warn', 'Waiting for phone')
      }
    },
    onPeer: phonePanel.setConnected,
    onStatus: phonePanel.update,
    onUrls: phonePanel.setUrls,
  })
}

function startSource(id) {
  if (id === PHONE) startPhone()
  else startCamera(id)
}

async function listCameras(selectedId) {
  const devices = await navigator.mediaDevices.enumerateDevices()
  // Without camera permission the browser hides the real cameras.
  const cameras = devices.filter((device) => device.kind === 'videoinput' && device.deviceId)
  const options = cameras.map(
    (camera, i) => new Option(camera.label || `Camera ${i + 1}`, camera.deviceId, false, camera.deviceId === selectedId),
  )
  if (!options.length) options.push(new Option('Laptop camera', '', false, selectedId === ''))
  options.push(new Option('Phone camera', PHONE, false, selectedId === PHONE))
  cameraSelect.replaceChildren(...options)
}

// Fit the image frame to the camera's aspect ratio, so 0–1 coordinates cover exactly the image.
function updateAspect() {
  if (video.videoWidth && video.videoHeight) {
    imageAspect = video.videoWidth / video.videoHeight
    setView(view.zoom, view.cx, view.cy)
  }
}

video.addEventListener('loadedmetadata', updateAspect)
video.addEventListener('resize', updateAspect)
cameraSelect.addEventListener('change', () => startSource(cameraSelect.value))

function loadCameraId() {
  try {
    return localStorage.getItem(CAMERA_KEY) ?? undefined
  } catch {
    return undefined
  }
}

function saveCameraId(id) {
  try {
    if (id) localStorage.setItem(CAMERA_KEY, id)
  } catch {
    // Not important: the default camera is used next time.
  }
}

if (navigator.mediaDevices?.getUserMedia) {
  startSource(loadCameraId())
} else {
  message.textContent = 'Camera needs localhost or https. You can still draw.'
  setStatus(cameraStatus, 'warn', 'No camera')
}
