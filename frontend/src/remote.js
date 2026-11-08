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

const strokes = []
let color = COLORS[0].value
let toolName = 'pen'
// Each tool remembers its own width and opacity.
const toolSettings = structuredClone(TOOLS)
let hideDrawings = false
// The visible part of the camera image: its top-left corner (0–1) and how far it's zoomed in.
const view = { zoom: 1, x: 0, y: 0 }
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

const surface = createSurface(canvas, (ctx, width, height) => {
  const toPixel = ([x, y]) => [x * width, y * height]
  const tableWidth = tableWidthInPixels(cameraCorners, width, height)
  removeFadedStrokes(strokes, Date.now())

  ctx.save()
  ctx.scale(view.zoom, view.zoom)
  ctx.translate(-view.x * width, -view.y * height)
  if (auto) {
    for (const point of auto.points ?? []) outlineCircle(ctx, toPixel(point), CLICKED_CORNER_RADIUS / view.zoom, 1 / view.zoom)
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
    drawGrid(ctx, tableToView, width, height, { ...grid, lineScale: 1 / view.zoom })
    drawBrushPreview(ctx, width, height, tableWidth)
  }
  ctx.restore()

  // While a slider moves the pointer is on the toolbar, so show the size in the middle.
  const { width: size } = toolSettings[toolName]
  if (showSizePreview && size !== undefined) {
    drawFootprint(ctx, [width / 2, height / 2], (size * tableWidth * view.zoom) / 2, 1)
  }
  if (hasFadingStrokes(strokes)) surface.requestRender()
})

// The pen's footprint under the pointer, at the size it will have on the table.
function drawBrushPreview(ctx, width, height, tableWidth) {
  if (!brushPoint || calibrating || active || toolName === 'pan') return
  const center = [brushPoint[0] * width, brushPoint[1] * height]
  drawFootprint(ctx, center, (toolSettings[toolName].width * tableWidth) / 2, 1 / view.zoom)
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
  if (msg.type === 'hello') sendEverything()
  if (msg.type === 'calibrate') setCalibrating(msg.on)
})
// After a reload the drawing is empty, so clear any open projector too.
sendEverything()

// --- Drawing -----------------------------------------------------------------------

// What the pointer is doing: { pointerId, id } drawing a stroke, or { pointerId, panning, ... } moving the view.
let active = null

function toImagePoint(event) {
  const rect = canvas.getBoundingClientRect()
  const x = clamp(view.x + (event.clientX - rect.left) / rect.width / view.zoom)
  const y = clamp(view.y + (event.clientY - rect.top) / rect.height / view.zoom)
  return [round(x), round(y)]
}

const clamp = (value) => Math.min(1, Math.max(0, value))
const round = (value) => Math.round(value * 10000) / 10000

canvas.addEventListener('pointerdown', (event) => {
  if (auto?.phase === 'corners' && event.button === 0) {
    addTableCorner(toImagePoint(event))
    return
  }
  if (active || calibrating || auto?.phase === 'measuring') return
  const wantsPan = toolName === 'pan' || event.button === 1 || event.button === 2
  if (!wantsPan && event.pointerType === 'mouse' && event.button !== 0) return
  canvas.setPointerCapture(event.pointerId)

  if (wantsPan) {
    active = { pointerId: event.pointerId, panning: true, clientX: event.clientX, clientY: event.clientY, x: view.x, y: view.y }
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
    const rect = canvas.getBoundingClientRect()
    const x = active.x - (event.clientX - active.clientX) / rect.width / view.zoom
    const y = active.y - (event.clientY - active.clientY) / rect.height / view.zoom
    setView(view.zoom, x, y)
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

// Only the remote view zooms. The drawings on the table stay where they are.
function setView(zoom, x, y) {
  view.zoom = Math.min(MAX_ZOOM, Math.max(1, zoom))
  const largest = 1 - 1 / view.zoom
  view.x = Math.min(largest, Math.max(0, x))
  view.y = Math.min(largest, Math.max(0, y))
  video.style.transform = view.zoom > 1 ? `scale(${view.zoom}) translate(${-view.x * 100}%, ${-view.y * 100}%)` : ''
  zoomLevel.textContent = `${Math.round(view.zoom * 10) / 10}×`
  surface.requestRender()
}

// Zooms while keeping one spot of the view in place (0–1 across the visible area).
function zoomAround(zoom, anchorX, anchorY) {
  if (calibrating) return
  const clamped = Math.min(MAX_ZOOM, Math.max(1, zoom))
  const imageX = view.x + anchorX / view.zoom
  const imageY = view.y + anchorY / view.zoom
  setView(clamped, imageX - anchorX / clamped, imageY - anchorY / clamped)
}

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault()
    const rect = canvas.getBoundingClientRect()
    const factor = Math.exp(-event.deltaY * 0.0015)
    zoomAround(view.zoom * factor, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height)
    brushPoint = toImagePoint(event)
  },
  { passive: false },
)

document.querySelector('#zoom-in').addEventListener('click', () => zoomAround(view.zoom * ZOOM_STEP, 0.5, 0.5))
document.querySelector('#zoom-out').addEventListener('click', () => zoomAround(view.zoom / ZOOM_STEP, 0.5, 0.5))
document.querySelector('#zoom-reset').addEventListener('click', () => setView(1, 0, 0))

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

const cornerEditor = createCornerEditor(stage, {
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
  surface.requestRender()
}

const HINT_MANUAL =
  'First drag the numbered corners in the projector window onto the table corners. Then drag the corners ' +
  'here onto the same table corners: the projected numbers show which is which.'
const HINT_FINE_TUNE =
  'Check on the table that the projected grid lines up with the table. Drag a corner here if it needs ' +
  'adjusting, then click Calibrate to finish.'

function showCalibrationHint(text) {
  calibrationHint.hidden = !text
  calibrationHint.textContent = text ?? ''
}

function setCalibrating(on) {
  calibrating = on
  if (!on) measuredMatrix = null
  calibrateButton.setAttribute('aria-pressed', String(on))
  resetCornersButton.hidden = !on || measuredMatrix !== null
  showCalibrationHint(on ? (measuredMatrix ? HINT_FINE_TUNE : HINT_MANUAL) : null)
  cornerEditor.setVisible(on)
  if (on) {
    hideCursor()
    // The corner handles are placed on the whole image.
    setView(1, 0, 0)
  }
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
  autoButton.textContent = state ? 'Cancel' : 'Auto calibrate'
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
  setView(1, 0, 0)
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

const toolButtons = Object.entries(TOOLS).map(([name, { label }]) => {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'toggle'
  button.textContent = label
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
  widthControl.hidden = !adjustable
  opacityControl.hidden = !adjustable || erases
  if (adjustable) {
    widthInput.value = width
    opacityInput.value = opacity
  }
  stage.classList.toggle('panning', name === 'pan')
}
selectTool(toolName)

const SIZE_PREVIEW_MS = 1200
let sizePreviewTimer = null

function previewSize() {
  showSizePreview = true
  clearTimeout(sizePreviewTimer)
  sizePreviewTimer = setTimeout(() => {
    showSizePreview = false
    surface.requestRender()
  }, SIZE_PREVIEW_MS)
  surface.requestRender()
}

widthInput.addEventListener('input', () => {
  toolSettings[toolName].width = Number(widthInput.value)
  previewSize()
})
opacityInput.addEventListener('input', () => {
  toolSettings[toolName].opacity = Number(opacityInput.value)
  previewSize()
})

function setupToggle(selector, pressed, onChange) {
  const button = document.querySelector(selector)
  button.addEventListener('click', () => {
    pressed = !pressed
    button.setAttribute('aria-pressed', String(pressed))
    onChange(pressed)
  })
}

setupToggle('#show-cursor', showCursor, (on) => {
  showCursor = on
  if (!on) hideCursor()
})

setupToggle('#hide-drawings', hideDrawings, (on) => {
  hideDrawings = on
  surface.requestRender()
})

function undo() {
  const last = strokes.at(-1)
  if (last) dispatch({ type: 'remove', id: last.id })
}

document.querySelector('#undo').addEventListener('click', undo)
document.querySelector('#clear').addEventListener('click', () => dispatch({ type: 'clear' }))
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    undo()
  }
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
    const activeId = stream.getVideoTracks()[0].getSettings().deviceId
    saveCameraId(activeId)
    await listCameras(activeId)
  } catch (error) {
    if (version !== sourceVersion) return
    // The saved camera may be unplugged: fall back to the default one.
    if (deviceId) return startCamera()
    showMessage(`No camera (${error.name}). You can still draw, or select the phone camera.`)
    await listCameras('')
  }
}

function startPhone() {
  stopCurrentSource()
  saveCameraId(PHONE)
  listCameras(PHONE)
  showMessage('Waiting for the phone…')
  phonePanel.setConnected(false)
  phonePanel.setVisible(true)
  phone = connectPhone({
    video,
    onStats: phonePanel.showStats,
    onStream(stream) {
      video.srcObject = stream
      if (stream) message.hidden = true
      else showMessage('Waiting for the phone…')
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

// Match the stage to the camera's aspect ratio, so 0–1 coordinates cover exactly the image.
function updateAspect() {
  if (video.videoWidth && video.videoHeight) {
    stage.style.setProperty('--aspect', String(video.videoWidth / video.videoHeight))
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
}
