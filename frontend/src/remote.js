import {
  DEFAULT_CORNERS,
  copyCorners,
  createCornerEditor,
  drawGrid,
  homography,
  loadCorners,
  saveCorners,
} from './calibration.js'
import { onMessage, send } from './channel.js'
import { COLORS, PEN_WIDTH, applyMessage, createSurface, drawStroke } from './strokes.js'
import { setupVibration } from './vibration.js'
import { setupSound } from './sound.js'

const stage = document.querySelector('#stage')
const video = document.querySelector('#video')
const canvas = document.querySelector('#ink')
const message = document.querySelector('#message')
const cameraSelect = document.querySelector('#camera')
const calibrateButton = document.querySelector('#calibrate')
const resetCornersButton = document.querySelector('#reset-corners')
const calibrationHint = document.querySelector('#calibration-hint')
//vibration
const vibration = setupVibration(document.querySelector('#vibration'))
//sound (Arduino Uno + DFPlayer)
const sound = setupSound(document.querySelector('#sound'))  

const strokes = []
let color = COLORS[0].value

// Where the table corners are in the camera image (0–1).
const CAMERA_CORNERS_KEY = 'cameraCorners'
let cameraCorners = loadCorners(CAMERA_CORNERS_KEY)
let calibrating = false

const surface = createSurface(canvas, (ctx, width, height) => {
  const toPixel = ([x, y]) => [x * width, y * height]
  for (const stroke of strokes) drawStroke(ctx, stroke, toPixel, stroke.width * width)
  // Outline of the table, with a grid while calibrating.
  const tableToView = homography(DEFAULT_CORNERS, cameraCorners)
  drawGrid(ctx, tableToView, width, height, calibrating ? {} : { divisions: 1, alpha: 0.35 })
})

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
  send({ type: 'calibrate', on: calibrating })
}

onMessage((msg) => {
  if (msg.type === 'hello') sendEverything()
  if (msg.type === 'calibrate') setCalibrating(msg.on)
})
// After a reload the drawing is empty, so clear any open projector too.
sendEverything()

// --- Drawing -----------------------------------------------------------------------

let active = null // { pointerId, id } of the stroke being drawn

function toImagePoint(event) {
  const rect = canvas.getBoundingClientRect()
  const x = clamp((event.clientX - rect.left) / rect.width)
  const y = clamp((event.clientY - rect.top) / rect.height)
  return [round(x), round(y)]
}

const clamp = (value) => Math.min(1, Math.max(0, value))
const round = (value) => Math.round(value * 10000) / 10000

canvas.addEventListener('pointerdown', (event) => {
  if (active || calibrating) return
  if (event.pointerType === 'mouse' && event.button !== 0) return
  canvas.setPointerCapture(event.pointerId)
  active = { pointerId: event.pointerId, id: crypto.randomUUID() }
  dispatch({ type: 'begin', id: active.id, color, width: PEN_WIDTH, point: toImagePoint(event) })
  sound.startDrawing()   // loop the "while drawing" sound until the stroke ends
  //if we want to make the device vibrate on stroke start
//  vibration.start('short')
})

canvas.addEventListener('pointermove', (event) => {
  if (!active || event.pointerId !== active.pointerId) return
  // Coalesced events give every sample the pen produced, not just one per frame.
  const coalesced = event.getCoalescedEvents?.() ?? []
  const events = coalesced.length ? coalesced : [event]
  dispatch({ type: 'points', id: active.id, points: events.map(toImagePoint) })
})

function endStroke(event) {
  if (!active || event.pointerId !== active.pointerId) return
  dispatch({ type: 'end', id: active.id })
  active = null
  sound.stopDrawing()
}

canvas.addEventListener('pointerup', endStroke)
canvas.addEventListener('pointercancel', endStroke)

// --- Calibration -------------------------------------------------------------------

const cornerEditor = createCornerEditor(stage, {
  onChange(corners) {
    // Send while dragging, so the lines on the table move live.
    cameraCorners = corners
    send({ type: 'camera-corners', corners })
    surface.requestRender()
  },
  onCommit(corners) {
    saveCorners(CAMERA_CORNERS_KEY, corners)
  },
})
cornerEditor.setCorners(cameraCorners)

function setCalibrating(on) {
  calibrating = on
  calibrateButton.setAttribute('aria-pressed', String(on))
  resetCornersButton.hidden = !on
  calibrationHint.hidden = !on
  cornerEditor.setVisible(on)
  surface.requestRender()
}

calibrateButton.addEventListener('click', () => {
  setCalibrating(!calibrating)
  send({ type: 'calibrate', on: calibrating })
})

resetCornersButton.addEventListener('click', () => {
  cameraCorners = copyCorners(DEFAULT_CORNERS)
  cornerEditor.setCorners(cameraCorners)
  saveCorners(CAMERA_CORNERS_KEY, cameraCorners)
  send({ type: 'camera-corners', corners: cameraCorners })
  surface.requestRender()
})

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

async function startCamera(deviceId) {
  video.srcObject?.getTracks().forEach((track) => track.stop())
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    })
    video.srcObject = stream
    message.hidden = true
    const activeId = stream.getVideoTracks()[0].getSettings().deviceId
    saveCameraId(activeId)
    await listCameras(activeId)
  } catch (error) {
    // The saved camera may be unplugged: fall back to the default one.
    if (deviceId) return startCamera()
    video.srcObject = null
    message.hidden = false
    message.textContent = `No camera (${error.name}). You can still draw.`
  }
}

async function listCameras(selectedId) {
  const devices = await navigator.mediaDevices.enumerateDevices()
  const cameras = devices.filter((device) => device.kind === 'videoinput')
  cameraSelect.replaceChildren(
    ...cameras.map(
      (camera, i) => new Option(camera.label || `Camera ${i + 1}`, camera.deviceId, false, camera.deviceId === selectedId),
    ),
  )
}

// Match the stage to the camera's aspect ratio, so 0–1 coordinates cover exactly the image.
function updateAspect() {
  if (video.videoWidth && video.videoHeight) {
    stage.style.setProperty('--aspect', String(video.videoWidth / video.videoHeight))
  }
}

video.addEventListener('loadedmetadata', updateAspect)
video.addEventListener('resize', updateAspect)
cameraSelect.addEventListener('change', () => startCamera(cameraSelect.value))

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
  startCamera(loadCameraId())
} else {
  message.textContent = 'Camera needs localhost or https. You can still draw.'
}
