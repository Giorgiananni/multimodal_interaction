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
import { createMediaLayer, openCamera } from './media.js'
import { DEFAULT_VOLUME, MAX_VOLUME, SOUNDS, TRACKS, connectSound } from './sound.js'
import { DEVICES, PATTERNS, connectVibration } from './vibration.js'
import {
  MAX_WIDTH,
  MIN_WIDTH,
  TABLE_SIZE,
  applyObjectMessage,
  defaultWidth,
  fromCm,
  insidePolygon,
  letterSize,
  loadTableAspect,
  measureTextAspect,
  objectCorners,
  prepareImage,
  saveTableAspect,
  tableAspect,
  tableAspectFromPaper,
  textWidth,
  toCm,
} from './objects.js'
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
// Pictures and camera video on the table, back to front, and the one selected (by id).
const objects = []
let selectedId = null
// The text being typed: { element, objectId, point, color, size }, or null.
let textEditor = null
// The table shape (width / depth), if it was measured with A4.
let tableShapeMeasured = loadTableAspect()
const media = createMediaLayer(document.querySelector('#media'))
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
// Measuring the table shape: { tableCorners, points } while the A4 corners are clicked, or null.
let paperMeasure = null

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
  if (paperMeasure) {
    // While clicking the A4 sheet, the table's outline shows what it's measured against.
    drawGrid(ctx, homography(DEFAULT_CORNERS, paperMeasure.tableCorners), image.width, image.height, { divisions: 1, alpha: 0.6 })
    for (const point of paperMeasure.points) outlineCircle(ctx, toPixel(point), CLICKED_CORNER_RADIUS, 1)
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

  // Objects: shown over the camera image only when asked, outlined while selecting.
  const tableToStage = tableToStagePixels()
  media.setClip(cameraCorners.map(([x, y]) => [image.left + x * image.width, image.top + y * image.height]))
  media.render(objects, tableToStage, (object) => object.showOnLaptop && !hideDrawings && !paperMeasure && !calibrating)
  if (!paperMeasure && !calibrating) drawObjectOutlines(ctx)
  // The text box follows zooming and panning.
  placeTextEditor()

  // While a slider is being adjusted the pointer is on the toolbar, so show the size in the middle.
  const { width: size } = toolSettings[toolName]
  if (showSizePreview && size !== undefined) {
    drawFootprint(ctx, [width / 2, height / 2], (size * tableWidth) / 2, 1)
  }
  if (hasFadingStrokes(strokes)) surface.requestRender()
})

// The pen's footprint under the pointer, at the size it will have on the table.
function drawBrushPreview(ctx, toPixel, tableWidth) {
  if (!brushPoint || calibrating || active || toolSettings[toolName].width === undefined) return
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

function dispatchObject(msg) {
  applyObjectMessage(objects, msg)
  send(msg)
  if (selectedId && !findObject(selectedId)) selectedId = null
  updateObjectSettings()
  surface.requestRender()
}

const findObject = (id) => objects.find((object) => object.id === id)

// --- Object outlines and handles ---------------------------------------------------

// In screen pixels.
const HANDLE_SIZE = 9
const HANDLE_HIT = 14
const ROTATE_OFFSET = 30
const DELETE_OFFSET = 24
const DELETE_RADIUS = 11

// Maps a table point (0–1) to stage pixels, through the camera corners.
function tableToStagePixels() {
  const image = imageRect()
  const tableToCamera = homography(DEFAULT_CORNERS, cameraCorners)
  return (point) => {
    const mapped = tableToCamera && applyHomography(tableToCamera, point)
    return mapped && [image.left + mapped[0] * image.width, image.top + mapped[1] * image.height]
  }
}

// Where an object and its handles are on screen, or null if it can't be shown.
function objectOnScreen(object, tableToStage = tableToStagePixels()) {
  const corners = objectCorners(object).map(tableToStage)
  if (!corners.every(Boolean)) return null
  const center = [corners.reduce((sum, [x]) => sum + x, 0) / 4, corners.reduce((sum, [, y]) => sum + y, 0) / 4]
  const away = (from, distance) => {
    const dx = from[0] - center[0]
    const dy = from[1] - center[1]
    const length = Math.hypot(dx, dy) || 1
    return [from[0] + (dx / length) * distance, from[1] + (dy / length) * distance]
  }
  const topMiddle = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2]
  return { corners, center, topMiddle, rotate: away(topMiddle, ROTATE_OFFSET), remove: away(corners[1], DELETE_OFFSET) }
}

function drawObjectOutlines(ctx) {
  const tableToStage = tableToStagePixels()
  for (const object of objects) {
    const selected = object.id === selectedId
    if (!selected && toolName !== 'select') continue
    const shape = objectOnScreen(object, tableToStage)
    if (!shape) continue
    const outline = () => {
      ctx.beginPath()
      shape.corners.forEach(([x, y]) => ctx.lineTo(x, y))
      ctx.closePath()
    }
    ctx.save()
    if (selected) {
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)'
      ctx.lineWidth = 4
      outline()
      ctx.stroke()
      ctx.strokeStyle = '#64d2ff'
      ctx.lineWidth = 2
      outline()
      ctx.stroke()
      // Rotate handle on a short stalk from the top edge.
      ctx.beginPath()
      ctx.moveTo(...shape.topMiddle)
      ctx.lineTo(...shape.rotate)
      ctx.stroke()
      drawHandle(ctx, shape.rotate, 'circle')
      for (const corner of shape.corners) drawHandle(ctx, corner, 'square')
      drawDeleteButton(ctx, shape.remove)
    } else {
      ctx.setLineDash([6, 5])
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
      ctx.lineWidth = 1.5
      outline()
      ctx.stroke()
    }
    ctx.restore()
  }
}

function drawHandle(ctx, [x, y], shape) {
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#0a84ff'
  ctx.lineWidth = 2
  ctx.beginPath()
  if (shape === 'circle') ctx.arc(x, y, HANDLE_SIZE / 2 + 1, 0, Math.PI * 2)
  else ctx.rect(x - HANDLE_SIZE / 2, y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE)
  ctx.fill()
  ctx.stroke()
}

function drawDeleteButton(ctx, [x, y]) {
  ctx.fillStyle = '#ff453a'
  ctx.beginPath()
  ctx.arc(x, y, DELETE_RADIUS, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 2
  const arm = DELETE_RADIUS * 0.4
  ctx.beginPath()
  ctx.moveTo(x - arm, y - arm)
  ctx.lineTo(x + arm, y + arm)
  ctx.moveTo(x + arm, y - arm)
  ctx.lineTo(x - arm, y + arm)
  ctx.stroke()
}

// What's under a stage point: { object, part: 'remove' | 'rotate' | 'scale' | 'move' }, or null.
function objectAt(point) {
  const near = (target, radius = HANDLE_HIT) => Math.hypot(point[0] - target[0], point[1] - target[1]) <= radius
  const tableToStage = tableToStagePixels()
  const selected = findObject(selectedId)
  const shape = selected && objectOnScreen(selected, tableToStage)
  if (shape) {
    if (near(shape.remove, DELETE_RADIUS + 3)) return { object: selected, part: 'remove' }
    if (near(shape.rotate)) return { object: selected, part: 'rotate' }
    if (shape.corners.some((corner) => near(corner))) return { object: selected, part: 'scale' }
  }
  for (let i = objects.length - 1; i >= 0; i--) {
    const found = objectOnScreen(objects[i], tableToStage)
    if (found && insidePolygon(point, found.corners)) return { object: objects[i], part: 'move' }
  }
  return null
}

const OBJECT_CURSORS = { remove: 'pointer', rotate: 'grab', scale: 'nwse-resize', move: 'move' }

// The remote view owns the drawing and the camera corners. A projector that opens later asks for them.
function sendEverything() {
  send({ type: 'state', strokes })
  send({ type: 'objects-state', objects })
  send({ type: 'table-shape', aspect: tableAspect() })
  send({ type: 'camera-corners', corners: cameraCorners })
  announceCalibrating()
  send({ type: 'cursor', point: null })
}

function announceCalibrating() {
  send({ type: 'calibrate', on: calibrating })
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
  if (calibrating) setStatus(calibrationStatus, 'busy', 'Calibrating')
  else if (paperMeasure) setStatus(calibrationStatus, 'busy', 'Measuring table')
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
  // Clicking the image places text that's being typed (the Text tool handles its own clicks).
  if (textEditor && toolName !== 'text') commitTextEditor()
  if (paperMeasure && event.button === 0) {
    addPaperCorner(toImagePoint(event))
    return
  }
  if (active) return
  const wantsPan = toolName === 'pan' || spaceHeld || event.button === 1 || event.button === 2
  if (calibrating && !wantsPan) {
    // A press on the image moves the selected corner there.
    if (event.button === 0) cornerEditor.placeSelected(event, canvas)
    return
  }
  if (!wantsPan && event.pointerType === 'mouse' && event.button !== 0) return
  canvas.setPointerCapture(event.pointerId)

  if (wantsPan) {
    const { left, top } = imageRect()
    active = { pointerId: event.pointerId, panning: true, clientX: event.clientX, clientY: event.clientY, left, top }
    return
  }

  if (toolName === 'select') {
    startObjectGesture(event)
    return
  }
  if (toolName === 'text') {
    textClick(event)
    return
  }

  const { width, opacity, fades, erases } = toolSettings[toolName]
  active = { pointerId: event.pointerId, id: crypto.randomUUID() }
  undoStack.push({ type: 'stroke', id: active.id })
  dispatch({ type: 'begin', id: active.id, color, width, opacity, fades, erases, point: toImagePoint(event) })
  // Loops this tool's sound at the table until the stroke ends.
  sound.startDrawing(drawingSound(toolName))
})

// --- Selecting and changing objects ------------------------------------------------

// The pointer as a point on the table in centimetres, or null beyond the table's horizon.
function pointerOnTable(event) {
  const image = imageRect()
  const [x, y] = stagePoint(event)
  const cameraToTable = homography(cameraCorners, DEFAULT_CORNERS)
  const point = cameraToTable && applyHomography(cameraToTable, [(x - image.left) / image.width, (y - image.top) / image.height])
  return point && toCm(point)
}

function selectObject(id) {
  selectedId = id
  updateObjectSettings()
  surface.requestRender()
}

function startObjectGesture(event) {
  const hit = objectAt(stagePoint(event))
  if (!hit) {
    selectObject(null)
    return
  }
  selectObject(hit.object.id)
  if (hit.part === 'remove') {
    deleteObject(hit.object.id)
    return
  }
  const start = pointerOnTable(event)
  if (!start) return
  const { x, y, width, rotation } = hit.object
  active = {
    pointerId: event.pointerId,
    gesture: hit.part,
    objectId: hit.object.id,
    before: { x, y, width, rotation },
    start,
    center: toCm([x, y]),
  }
}

const ROTATE_SNAP = Math.PI / 12

function moveObjectGesture(event) {
  const point = pointerOnTable(event)
  if (!point || !findObject(active.objectId)) return
  const { before, start, center } = active
  const changes = {}
  if (active.gesture === 'move') {
    const [x, y] = fromCm([center[0] + point[0] - start[0], center[1] + point[1] - start[1]])
    changes.x = clamp(x)
    changes.y = clamp(y)
  } else if (active.gesture === 'rotate') {
    const angle = (to) => Math.atan2(to[1] - center[1], to[0] - center[0])
    let rotation = before.rotation + angle(point) - angle(start)
    // Shift snaps to 15°.
    if (event.shiftKey) rotation = Math.round(rotation / ROTATE_SNAP) * ROTATE_SNAP
    changes.rotation = rotation
  } else if (active.gesture === 'scale') {
    const distance = (to) => Math.hypot(to[0] - center[0], to[1] - center[1])
    const ratio = distance(point) / Math.max(distance(start), 0.01)
    changes.width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, before.width * ratio))
  }
  dispatchObject({ type: 'object-update', id: active.objectId, changes })
}

function endObjectGesture() {
  const object = findObject(active.objectId)
  if (!object) return
  const changed = Object.keys(active.before).some((key) => object[key] !== active.before[key])
  if (changed) undoStack.push({ type: 'object-change', id: object.id, before: active.before })
}

function addObject(object) {
  dispatchObject({ type: 'object-add', object })
  undoStack.push({ type: 'object-add', id: object.id })
  selectTool('select')
  selectObject(object.id)
}

function deleteObject(id) {
  const index = objects.findIndex((object) => object.id === id)
  if (index < 0) return
  undoStack.push({ type: 'object-remove', object: objects[index], index })
  dispatchObject({ type: 'object-remove', id })
}

// Applies a change to an object that Undo can take back.
function changeObject(id, changes) {
  const object = findObject(id)
  if (!object) return
  const before = Object.fromEntries(Object.keys(changes).map((key) => [key, object[key]]))
  undoStack.push({ type: 'object-change', id, before })
  dispatchObject({ type: 'object-update', id, changes })
}

const changeSelected = (changes) => changeObject(selectedId, changes)

// --- Text --------------------------------------------------------------------------
//
// Clicking with the Text tool opens a box where the text will go, at about the size it will
// have on the table. Enter places it, Shift+Enter starts a new line, Esc cancels. Clicking
// existing text with the Text tool (or double-clicking it with Select) edits it.

function openTextEditor({ object = null, point }) {
  commitTextEditor()
  const element = document.createElement('textarea')
  element.className = 'text-editor'
  element.rows = 1
  element.spellcheck = false
  element.setAttribute('aria-label', 'Text to show on the table')
  element.value = object?.text ?? ''
  textEditor = {
    element,
    objectId: object?.id ?? null,
    point: object ? [object.x, object.y] : point,
    color: object?.color ?? color,
    size: object ? letterSize(object) : toolSettings.text.size,
  }
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      commitTextEditor()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelTextEditor()
    }
  })
  element.addEventListener('input', placeTextEditor)
  stage.append(element)
  placeTextEditor()
  requestAnimationFrame(() => element.focus())
}

// Puts the box where the text will be, with letters about as big as they'll look there.
function placeTextEditor() {
  if (!textEditor) return
  const { element, point, size } = textEditor
  const tableToStage = tableToStagePixels()
  const at = tableToStage(point)
  const oneCm = tableToStage([point[0] + 1 / TABLE_SIZE.width, point[1]])
  if (!at || !oneCm) return
  const pixelsPerCm = Math.hypot(oneCm[0] - at[0], oneCm[1] - at[1])
  element.style.left = `${at[0]}px`
  element.style.top = `${at[1]}px`
  element.style.fontSize = `${Math.max(12, size * pixelsPerCm)}px`
  element.style.color = textEditor.color
  element.rows = element.value.split('\n').length
  element.style.width = '0'
  element.style.width = `${element.scrollWidth + 4}px`
}

function cancelTextEditor() {
  if (!textEditor) return
  const { element } = textEditor
  textEditor = null
  element.remove()
}

function commitTextEditor() {
  if (!textEditor) return
  const { element, objectId, point, color: textColor, size } = textEditor
  textEditor = null
  element.remove()
  const text = element.value.replace(/\s+$/, '')
  const existing = objectId && findObject(objectId)
  if (!text.trim()) {
    // Emptying a text deletes it.
    if (existing) deleteObject(objectId)
    return
  }
  const aspect = measureTextAspect(text)
  const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, textWidth(text, aspect, size)))
  if (existing) {
    if (text !== existing.text || textColor !== existing.color || Math.abs(width - existing.width) > 1e-6) {
      changeObject(objectId, { text, aspect, width, color: textColor })
    }
    return
  }
  addObject({
    id: crypto.randomUUID(),
    kind: 'text',
    text,
    color: textColor,
    aspect,
    x: clamp(point[0]),
    y: clamp(point[1]),
    width,
    rotation: 0,
    opacity: 1,
    showOnLaptop: false,
  })
}

function textClick(event) {
  // Keeps the new box focused instead of the page.
  event.preventDefault()
  if (textEditor) {
    commitTextEditor()
    return
  }
  const hit = objectAt(stagePoint(event))
  if (hit?.object.kind === 'text' && hit.part === 'move') {
    openTextEditor({ object: hit.object })
    return
  }
  const point = pointerOnTable(event)
  if (point) openTextEditor({ point: fromCm(point) })
}

canvas.addEventListener('dblclick', (event) => {
  if (toolName !== 'select') return
  const hit = objectAt(stagePoint(event))
  if (hit?.object.kind === 'text' && hit.part === 'move') openTextEditor({ object: hit.object })
})

canvas.addEventListener('pointermove', (event) => {
  moveCursor(event)
  brushPoint = toImagePoint(event)
  surface.requestRender()
  if (toolName === 'select' && !active) {
    const hit = objectAt(stagePoint(event))
    canvas.style.cursor = hit ? OBJECT_CURSORS[hit.part] : 'default'
  }
  if (!active || event.pointerId !== active.pointerId) return

  if (active.gesture) {
    moveObjectGesture(event)
    return
  }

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
  if (active.gesture) endObjectGesture()
  else if (!active.panning) {
    dispatch({ type: 'end', id: active.id })
    sound.stopDrawing()
  }
  active = null
  surface.requestRender()
}

canvas.addEventListener('pointerup', endPointer)
canvas.addEventListener('pointercancel', endPointer)
canvas.addEventListener('pointerleave', () => {
  hideCursor()
  brushPoint = null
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
  if (!showCursor || calibrating || paperMeasure) return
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
  // When zoomed in, bring a corner selected with 1–4 into view.
  onSelect(index) {
    const image = imageRect()
    const [x, y] = cameraCorners[index]
    const left = image.left + x * image.width
    const top = image.top + y * image.height
    const margin = 40
    if (left < margin || top < margin || left > image.stageWidth - margin || top > image.stageHeight - margin) {
      setView(view.zoom, x, y)
    }
  },
})
cornerEditor.setCorners(cameraCorners)

function setCameraCorners(corners) {
  cameraCorners = corners
  send({ type: 'camera-corners', corners })
  updateCalibrationStatus()
  surface.requestRender()
}

const HINT_CALIBRATE =
  'First drag the numbered corners in the projector window onto the table corners. Then drag the corners ' +
  'here onto the same table corners: the projected numbers show which is which. Press 1–4 to select a corner, ' +
  'then click where it goes or use the arrow keys. Scroll to zoom in. Click Done when they match.'

function showCalibrationHint(text) {
  calibrationHint.hidden = !text
  calibrationHint.textContent = text ?? ''
}

function setCalibrating(on) {
  calibrating = on
  calibrateButton.setAttribute('aria-pressed', String(on))
  calibrateButton.querySelector('.label').textContent = on ? 'Done' : 'Calibrate'
  resetCornersButton.hidden = !on
  showCalibrationHint(on ? HINT_CALIBRATE : null)
  cornerEditor.setVisible(on)
  if (on) hideCursor()
  updateCalibrationStatus()
  surface.requestRender()
}

calibrateButton.addEventListener('click', () => {
  stopPaperMeasure()
  setCalibrating(!calibrating)
  announceCalibrating()
})

resetCornersButton.addEventListener('click', () => {
  const corners = copyCorners(DEFAULT_CORNERS)
  cornerEditor.setCorners(corners)
  saveCorners(CAMERA_CORNERS_KEY, corners)
  setCameraCorners(corners)
})

// --- Measuring the table's shape with A4 -------------------------------------------

const measurePaperButton = document.querySelector('#measure-paper')
// In screen pixels.
const CLICKED_CORNER_RADIUS = 8
// Closer than this (0–1) to a corner already placed is an accidental double click.
const MIN_CORNER_DISTANCE = 0.02
const HINT_PAPER =
  'Lay a sheet of A4 flat on the table, long side left–right in the camera image, and click its four ' +
  "corners. This measures the table's shape, so pictures and text keep their proportions. Press Esc to cancel."

const tableShapeNote = document.querySelector('#table-shape')

function updateTableShapeNote() {
  const aspect = tableAspect()
  tableShapeNote.textContent = tableShapeMeasured
    ? `Table shape: ${aspect.toFixed(2)} : 1 (width : depth), measured with A4.`
    : `Table shape: assumed ${TABLE_SIZE.width} × ${Math.round(TABLE_SIZE.depth)} cm. Measure it with a sheet of A4 for pictures and text in the right proportions.`
}
updateTableShapeNote()

function setTableShape(aspect) {
  saveTableAspect(aspect)
  tableShapeMeasured = true
  send({ type: 'table-shape', aspect })
  updateTableShapeNote()
  surface.requestRender()
}

function setPaperMeasure(state) {
  paperMeasure = state
  measurePaperButton.querySelector('.label').textContent = state ? 'Cancel' : 'Measure with A4'
  updateCalibrationStatus()
  surface.requestRender()
}

function stopPaperMeasure() {
  if (!paperMeasure) return
  setPaperMeasure(null)
  showCalibrationHint(null)
}

function addPaperCorner(point) {
  const distanceTo = ([x, y]) => Math.hypot(x - point[0], y - point[1])
  if (paperMeasure.points.some((placed) => distanceTo(placed) < MIN_CORNER_DISTANCE)) return
  paperMeasure.points.push(point)
  surface.requestRender()
  if (paperMeasure.points.length === 4) finishPaper(sortCorners(paperMeasure.points))
}

// Top-left in the camera image first, then clockwise, whatever order they were clicked in.
function sortCorners(points) {
  const centerX = points.reduce((sum, [x]) => sum + x, 0) / points.length
  const centerY = points.reduce((sum, [, y]) => sum + y, 0) / points.length
  const clockwise = points.toSorted((a, b) => Math.atan2(a[1] - centerY, a[0] - centerX) - Math.atan2(b[1] - centerY, b[0] - centerX))
  const sums = clockwise.map(([x, y]) => x + y)
  const first = sums.indexOf(Math.min(...sums))
  return [...clockwise.slice(first), ...clockwise.slice(0, first)]
}

// `paper`: the sheet's corners in the camera image, sorted.
function finishPaper(paper) {
  const cameraToTable = homography(paperMeasure.tableCorners, DEFAULT_CORNERS)
  const onTable = cameraToTable && paper.map((point) => applyHomography(cameraToTable, point))
  const result = onTable?.every(Boolean) && tableAspectFromPaper(onTable)
  if (!result) {
    paperMeasure.points = []
    showCalibrationHint("That doesn't look like an A4 sheet lying flat on the table. Click its four corners again.")
    surface.requestRender()
    return
  }
  setTableShape(result.aspect)
  setPaperMeasure(null)
  showCalibrationHint(null)
  showNotice(`Table shape measured: ${tableAspect().toFixed(2)} : 1.`)
}

measurePaperButton.addEventListener('click', () => {
  if (paperMeasure) {
    stopPaperMeasure()
    return
  }
  if (!isCalibrated()) {
    showNotice('Calibrate first, so the table corners are known.')
    return
  }
  if (calibrating) {
    setCalibrating(false)
    announceCalibrating()
  }
  hideCursor()
  setPaperMeasure({ tableCorners: copyCorners(cameraCorners), points: [] })
  showCalibrationHint(HINT_PAPER)
})

// --- Toolbar -----------------------------------------------------------------------

const colorButtons = COLORS.map(({ name, value }) => {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'color'
  button.title = name
  button.setAttribute('aria-label', name)
  button.style.setProperty('--c', value)
  // Keeps the focus in the text box while picking a colour for it.
  button.addEventListener('mousedown', (event) => {
    if (textEditor) event.preventDefault()
  })
  button.addEventListener('click', () => {
    color = value
    updateColorButtons()
    if (textEditor) {
      textEditor.color = value
      placeTextEditor()
      textEditor.element.focus()
    }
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
const textSizeControl = document.querySelector('#text-size-control')
const textSizeInput = document.querySelector('#text-size')

// Size of new text, or of the text being typed. The box stays open while it's adjusted.
textSizeInput.addEventListener('input', () => {
  toolSettings.text.size = Number(textSizeInput.value)
  if (!textEditor) return
  textEditor.size = toolSettings.text.size
  placeTextEditor()
})
textSizeInput.addEventListener('change', () => textEditor?.element.focus())

const TOOL_ICONS = {
  select: 'mouse-pointer',
  pen: 'pencil',
  highlighter: 'highlighter',
  fading: 'hourglass',
  eraser: 'eraser',
  text: 'type',
  pan: 'hand',
}
const TOOL_KEYS = { select: 'V', pen: 'P', highlighter: 'H', fading: 'F', eraser: 'E', text: 'T', pan: 'M' }

// The settings row shows drawing settings, or the selected object's settings with the Select tool.
const drawSettings = document.querySelector('#draw-settings')
const objectSettings = document.querySelector('#object-settings')
const objectEmpty = document.querySelector('#object-empty')
const objectControls = document.querySelector('#object-controls')
const objectOpacity = document.querySelector('#object-opacity')
const objectShow = document.querySelector('#object-show')
const objectMirror = document.querySelector('#object-mirror')

function updateObjectSettings() {
  const object = findObject(selectedId)
  objectEmpty.hidden = Boolean(object)
  objectControls.hidden = !object
  if (!object) return
  if (!objectOpacity.matches(':active')) objectOpacity.value = object.opacity
  objectShow.setAttribute('aria-pressed', String(object.showOnLaptop))
  objectMirror.hidden = object.kind !== 'camera'
  objectMirror.setAttribute('aria-pressed', String(Boolean(object.mirrored)))
}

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
// Each rail group lists its tools; they go first in the group, before any other buttons in it.
for (const group of document.querySelectorAll('#tools [data-tools]')) {
  const names = group.dataset.tools.split(' ')
  group.prepend(...names.map((name) => toolButtons.find((button) => button.dataset.tool === name)))
}

function selectTool(name) {
  if (name !== 'text') commitTextEditor()
  toolName = name
  toolButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.tool === name)))
  const { width, opacity, erases } = toolSettings[name]
  const adjustable = width !== undefined
  colorsControl.hidden = !(adjustable || name === 'text') || erases
  widthControl.hidden = !adjustable
  opacityControl.hidden = !adjustable || erases
  textSizeControl.hidden = name !== 'text'
  textSizeInput.value = toolSettings.text.size
  stage.classList.toggle('texting', name === 'text')
  if (adjustable) {
    widthInput.value = width
    opacityInput.value = opacity
  }
  drawSettings.hidden = name === 'select'
  objectSettings.hidden = name !== 'select'
  if (name !== 'select') selectedId = null
  canvas.style.cursor = ''
  updateObjectSettings()
  stage.classList.toggle('panning', name === 'pan')
  surface.requestRender()
}
selectTool(toolName)

// --- Object settings ---------------------------------------------------------------

// Opacity: one Undo step per drag of the slider.
let opacityBefore = null
objectOpacity.addEventListener('input', () => {
  const object = findObject(selectedId)
  if (!object) return
  opacityBefore ??= { id: object.id, opacity: object.opacity }
  dispatchObject({ type: 'object-update', id: object.id, changes: { opacity: Number(objectOpacity.value) } })
})
objectOpacity.addEventListener('change', () => {
  if (opacityBefore) undoStack.push({ type: 'object-change', id: opacityBefore.id, before: { opacity: opacityBefore.opacity } })
  opacityBefore = null
})

// Only changes this screen, so it isn't part of Undo.
objectShow.addEventListener('click', () => {
  const object = findObject(selectedId)
  if (object) dispatchObject({ type: 'object-update', id: object.id, changes: { showOnLaptop: !object.showOnLaptop } })
})
objectMirror.addEventListener('click', () => {
  const object = findObject(selectedId)
  if (object) changeSelected({ mirrored: !object.mirrored })
})
document.querySelector('#object-front').addEventListener('click', () => {
  if (findObject(selectedId)) dispatchObject({ type: 'object-front', id: selectedId })
})
document.querySelector('#object-delete').addEventListener('click', () => {
  if (selectedId) deleteObject(selectedId)
})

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

// Everything Undo can take back, oldest first: lines, Clear, and adding, deleting, moving,
// resizing, rotating or otherwise changing an object.
const undoStack = []

// Takes back one step. Returns false if there was nothing left to take back (a fading
// line that has already gone, say), so Undo moves on to the step before.
function undoStep(step) {
  switch (step.type) {
    case 'stroke':
      if (!strokes.some((stroke) => stroke.id === step.id)) return false
      dispatch({ type: 'remove', id: step.id })
      return true
    case 'clear':
      dispatch({ type: 'state', strokes: step.strokes })
      return true
    case 'object-add':
      if (!findObject(step.id)) return false
      dispatchObject({ type: 'object-remove', id: step.id })
      return true
    case 'object-remove':
      dispatchObject({ type: 'object-add', object: step.object, index: step.index })
      return true
    case 'object-change':
      if (!findObject(step.id)) return false
      dispatchObject({ type: 'object-update', id: step.id, changes: step.before })
      return true
    default:
      return false
  }
}

function undo() {
  while (undoStack.length) if (undoStep(undoStack.pop())) return
}

// Clear removes the drawing only. Pictures and the camera are deleted one by one.
function clearDrawing() {
  if (!strokes.length) return
  undoStack.push({ type: 'clear', strokes: [...strokes] })
  dispatch({ type: 'clear' })
}

document.querySelector('#undo').addEventListener('click', undo)
document.querySelector('#clear').addEventListener('click', clearDrawing)

// --- Keyboard shortcuts ------------------------------------------------------------

// Holding Space moves the view while dragging, whatever the tool.
let spaceHeld = false

const isTyping = (target) => target.matches?.('select, textarea, input:not([type=range]):not([type=checkbox])')

window.addEventListener('keydown', (event) => {
  // In the text box, Ctrl+Z undoes typing instead.
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !isTyping(event.target)) {
    event.preventDefault()
    undo()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
  // While calibrating, 1–4 select corners instead of colours.
  if (calibrating && cornerEditor.handleKey(event)) return

  if (event.key === 'Escape') {
    if (closeRailMenu()) {
      // A menu was open: that's all Esc does.
    } else if (paperMeasure) stopPaperMeasure()
    else if (selectedId) selectObject(null)
    else setSetupOpen(false)
    return
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
    event.preventDefault()
    deleteObject(selectedId)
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

// --- Adding pictures and the camera ------------------------------------------------

const PERSON_CAMERA_KEY = 'personCameraId'
const personCameraSelect = document.querySelector('#person-camera')
const imageFileInput = document.querySelector('#image-file')

function loadSetting(key) {
  try {
    return localStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

function saveSetting(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Not important: the first camera is used next time.
  }
}

personCameraSelect.addEventListener('change', () => saveSetting(PERSON_CAMERA_KEY, personCameraSelect.value))

// A short message over the image, unless calibration is using that space.
const NOTICE_MS = 5000
let noticeTimer = null
function showNotice(text) {
  if (calibrating || paperMeasure) return
  showCalibrationHint(text)
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    if (!calibrating && !paperMeasure) showCalibrationHint(null)
  }, NOTICE_MS)
}

const isImageFile = (file) => file.type.startsWith('image/')

// Where on the table a drop or click was (0–1), or the middle of the table if it was off it.
function tablePointOr(event) {
  const point = event && pointerOnTable(event)
  const [x, y] = point ? fromCm(point) : [0.5, 0.5]
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? [x, y] : [0.5, 0.5]
}

async function addImages(files, [x, y]) {
  // Several pictures at once are fanned out a little, so they don't hide each other.
  let added = false
  for (const [i, file] of files.entries()) {
    try {
      const { blob, aspect } = await prepareImage(file)
      addObject({
        id: crypto.randomUUID(),
        kind: 'image',
        image: blob,
        aspect,
        x: clamp(x + i * 0.04),
        y: clamp(y + i * 0.04),
        width: defaultWidth(aspect),
        rotation: 0,
        opacity: 1,
        showOnLaptop: false,
      })
      added = true
    } catch {
      showNotice(`Couldn't open ${file.name} as a picture.`)
    }
  }
  // A "placing down" sound at the table, once even when several pictures arrive together.
  if (added) sound.play(TRACKS.drop)
}

async function addCamera() {
  const deviceId = personCameraSelect.value
  try {
    const stream = await openCamera(deviceId)
    const { width = 16, height = 9 } = stream.getVideoTracks()[0].getSettings()
    addObject({
      id: crypto.randomUUID(),
      kind: 'camera',
      deviceId,
      mirrored: true,
      aspect: width / height,
      x: 0.5,
      y: 0.5,
      width: defaultWidth(width / height),
      rotation: 0,
      opacity: 1,
      showOnLaptop: false,
    })
  } catch (error) {
    showNotice(`Couldn't open your camera (${error.name}). Choose another one in Setup.`)
  }
}

document.querySelector('#add-image').addEventListener('click', () => imageFileInput.click())
imageFileInput.addEventListener('change', () => {
  addImages([...imageFileInput.files].filter(isImageFile), [0.5, 0.5])
  imageFileInput.value = ''
})
document.querySelector('#add-camera').addEventListener('click', addCamera)

stage.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
})
stage.addEventListener('drop', (event) => {
  const files = [...(event.dataTransfer?.files ?? [])].filter(isImageFile)
  if (!files.length) return
  event.preventDefault()
  addImages(files, tablePointOr(event))
})
window.addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files ?? [])].filter(isImageFile)
  if (!files.length || isTyping(event.target)) return
  event.preventDefault()
  addImages(files, [0.5, 0.5])
})

// --- Menus beside the rail -----------------------------------------------------------
//
// Patterns and Sound open a menu next to their button. Esc or a click elsewhere closes it.

const railMenus = []

function railMenu(button, menu) {
  function setOpen(open) {
    if (open) for (const other of railMenus) if (other.menu !== menu) other.setOpen(false)
    menu.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (!open) return
    // Next to the button, kept inside the window.
    const rect = button.getBoundingClientRect()
    menu.style.left = `${rect.right + 6}px`
    menu.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - menu.offsetHeight - 8))}px`
    menu.querySelector('button')?.focus()
  }
  button.addEventListener('click', () => setOpen(menu.hidden))
  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) setOpen(false)
  })
  railMenus.push({ button, menu, setOpen })
  return setOpen
}

// Closes whichever menu is open. Returns false if none was.
function closeRailMenu() {
  const open = railMenus.find(({ menu }) => !menu.hidden)
  if (!open) return false
  open.setOpen(false)
  open.button.focus()
  return true
}

function menuItem({ label, text = '', data }) {
  const item = document.createElement('button')
  item.type = 'button'
  item.className = 'pattern-item'
  item.setAttribute('role', 'menuitem')
  Object.assign(item.dataset, data)
  item.innerHTML = '<span class="pattern-label"></span><span class="pattern-text"></span>'
  item.querySelector('.pattern-label').textContent = label
  item.querySelector('.pattern-text').textContent = text
  if (!text) item.querySelector('.pattern-text').remove()
  return item
}

// --- Vibration ---------------------------------------------------------------------
//
// Tap vibrates the shoulder device while it's held down; Patterns plays one of the
// patterns the device knows. See vibration.js.

const vibrationStatus = document.querySelector('#status-vibration')
const vibrationNote = document.querySelector('#vibration-note')
const vibrationDeviceSelect = document.querySelector('#vibration-device')
const holdButton = document.querySelector('#vibrate-hold')
const patternsButton = document.querySelector('#vibrate-patterns')
const patternMenu = document.querySelector('#pattern-menu')
const VIBRATION_DEVICE_KEY = 'vibrationDevice'

const VIBRATION_STATES = {
  online: ['ok', 'Vibration on', 'The device is connected.'],
  offline: [
    'warn',
    'Vibration offline',
    'Mosquitto is running, but the device isn\'t connected. Check that it\'s on the same Wi-Fi as this laptop and that MQTT_HOST in its sketch is this laptop\'s IP address.',
  ],
  'no-broker': [
    'warn',
    'No vibration broker',
    'Mosquitto isn\'t reachable. Install it (see the README) and restart npm run dev. If its Windows service is running, stop it first.',
  ],
}

function showVibrationState(state) {
  const [look, text, note] = VIBRATION_STATES[state]
  setStatus(vibrationStatus, look, text)
  vibrationNote.textContent = note
  holdButton.classList.toggle('unavailable', state !== 'online')
  patternsButton.classList.toggle('unavailable', state !== 'online')
  // A message about the device being unreachable is out of date once it's back.
  if (state === 'online' && vibrationNoticeShown && !calibrating && !paperMeasure) showCalibrationHint(null)
  vibrationNoticeShown = false
}

let vibrationNoticeShown = false

const vibration = connectVibration({ onChange: showVibrationState })
vibrationStatus.addEventListener('click', () => setSetupOpen(true))

vibrationDeviceSelect.replaceChildren(...DEVICES.map((id) => new Option(id, id)))
const savedVibrationDevice = loadSetting(VIBRATION_DEVICE_KEY)
if (DEVICES.includes(savedVibrationDevice)) {
  vibrationDeviceSelect.value = savedVibrationDevice
  vibration.setDevice(savedVibrationDevice)
}
vibrationDeviceSelect.addEventListener('change', () => {
  vibration.setDevice(vibrationDeviceSelect.value)
  saveSetting(VIBRATION_DEVICE_KEY, vibrationDeviceSelect.value)
})

function explainVibrationUnavailable() {
  showNotice(`${VIBRATION_STATES[vibration.state][1]}. ${VIBRATION_STATES[vibration.state][2]}`)
  vibrationNoticeShown = true
}

// Hold to vibrate. Pointer capture keeps it held even if the pointer slides off the button,
// and anything that ends the press stops the motor.
holdButton.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  holdButton.setPointerCapture(event.pointerId)
  if (!vibration.hold(true)) {
    explainVibrationUnavailable()
    return
  }
  holdButton.setAttribute('aria-pressed', 'true')
})
function releaseHold() {
  vibration.hold(false)
  holdButton.setAttribute('aria-pressed', 'false')
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) holdButton.addEventListener(type, releaseHold)
holdButton.addEventListener('contextmenu', (event) => event.preventDefault())

patternMenu.replaceChildren(
  ...PATTERNS.map(({ name, label, text }) => {
    const item = document.createElement('button')
    item.type = 'button'
    item.className = 'pattern-item'
    item.setAttribute('role', 'menuitem')
    item.dataset.pattern = name
    item.innerHTML = '<span class="pattern-label"></span><span class="pattern-text"></span>'
    item.querySelector('.pattern-label').textContent = label
    item.querySelector('.pattern-text').textContent = `“${text}” on its screen`
    return item
  }),
)

const setPatternMenuOpen = railMenu(patternsButton, patternMenu)
patternMenu.addEventListener('click', (event) => {
  const item = event.target.closest('[data-pattern]')
  if (!item) return
  setPatternMenuOpen(false)
  if (!vibration.vibrate(item.dataset.pattern)) explainVibrationUnavailable()
})

// --- Sound -------------------------------------------------------------------------
//
// Sound plays on the Arduino Uno + DFPlayer at the table. The Sound menu plays one of the
// sounds; while the remote person draws, a sound loops. See sound.js.

const soundStatus = document.querySelector('#status-sound')
const soundNote = document.querySelector('#sound-note')
const soundButton = document.querySelector('#sound-button')
const soundMenu = document.querySelector('#sound-menu')
const drawSoundSelect = document.querySelector('#draw-sound')
const soundVolumes = document.querySelector('#sound-volumes')
// Stores a track number; renamed when the track order changed, so an old saved choice doesn't pick the song.
const DRAW_SOUND_KEY = 'drawSoundTrack'
const SOUND_VOLUME_KEY = 'soundVolume' // the single volume from before each sound had its own
const SOUND_VOLUMES_KEY = 'soundVolumes' // { track: volume }

const SOUND_STATES = {
  online: ['ok', 'Sound on', 'The Arduino is connected and ready.'],
  offline: [
    'warn',
    'Sound offline',
    "Mosquitto is running, but the Arduino isn't ready. Check that it's plugged in by USB, that " +
      "dfplayer_serial.ino is uploaded and the Arduino Serial Monitor is closed. The dev server's terminal " +
      'shows what the bridge sees ([bridge] lines).',
  ],
  'no-broker': ['warn', 'No sound broker', "Mosquitto isn't reachable. Install it (see the README) and restart npm run dev."],
}

// Tools that loop a sound while drawing. `null` uses the "While drawing" choice in Setup;
// a track number gives a tool its own sound. "Off" in Setup silences all of them.
const DRAWING_SOUNDS = { pen: null, highlighter: null, fading: null, eraser: TRACKS.eraser }
// On by default: the draw sound.
let drawSound = Number(loadSetting(DRAW_SOUND_KEY) ?? TRACKS.draw)

function drawingSound(tool) {
  if (!Object.hasOwn(DRAWING_SOUNDS, tool) || !drawSound) return 0
  return DRAWING_SOUNDS[tool] ?? drawSound
}

let soundNoticeShown = false
let lastSoundError = ''

function showSoundState(state) {
  const [look, text, note] = SOUND_STATES[state]
  setStatus(soundStatus, look, text)
  soundNote.textContent = lastSoundError ? `${note} Last error from the Arduino: ${lastSoundError}` : note
  soundButton.classList.toggle('unavailable', state !== 'online')
  if (state === 'online' && soundNoticeShown && !calibrating && !paperMeasure) showCalibrationHint(null)
  soundNoticeShown = false
}

const sound = connectSound({
  onChange: showSoundState,
  onEvent(line) {
    if (!line.startsWith('err')) return
    lastSoundError = line.replace(/^err\s*/, '')
    showSoundState(sound.state)
  },
})
soundStatus.addEventListener('click', () => setSetupOpen(true))

function explainSoundUnavailable() {
  showNotice(`${SOUND_STATES[sound.state][1]}. ${SOUND_STATES[sound.state][2]}`)
  soundNoticeShown = true
}

soundMenu.replaceChildren(
  ...SOUNDS.map(({ track, label }) => menuItem({ label, text: `Plays once (track ${track})`, data: { track } })),
  menuItem({ label: 'Stop', text: 'Stops whatever is playing', data: { command: 'stop' } }),
)
const setSoundMenuOpen = railMenu(soundButton, soundMenu)
soundMenu.addEventListener('click', (event) => {
  const item = event.target.closest('[data-track], [data-command]')
  if (!item) return
  setSoundMenuOpen(false)
  const ok = item.dataset.track ? sound.play(Number(item.dataset.track)) : sound.stop()
  if (!ok) explainSoundUnavailable()
})

drawSoundSelect.replaceChildren(
  new Option('Off', '0'),
  ...SOUNDS.map(({ track, label }) => new Option(label, String(track))),
)
drawSoundSelect.value = String(drawSound)
drawSoundSelect.addEventListener('change', () => {
  drawSound = Number(drawSoundSelect.value)
  saveSetting(DRAW_SOUND_KEY, String(drawSound))
})

// One volume slider per sound, so a quiet recording (e.g. the eraser) can be turned up on its own.
function loadSoundVolumes() {
  try {
    return JSON.parse(loadSetting(SOUND_VOLUMES_KEY) ?? '{}')
  } catch {
    return {}
  }
}
const savedVolumes = loadSoundVolumes()
const oldVolume = Number(loadSetting(SOUND_VOLUME_KEY) ?? DEFAULT_VOLUME)
for (const { track } of SOUNDS) sound.setVolume(track, Number(savedVolumes[track] ?? oldVolume))

soundVolumes.replaceChildren(
  ...SOUNDS.map(({ track, label }) => {
    const row = document.createElement('label')
    row.className = 'slider setup-field'
    const input = Object.assign(document.createElement('input'), {
      type: 'range',
      min: '0',
      max: String(MAX_VOLUME),
      step: '1',
      value: String(sound.volumeOf(track)),
    })
    input.setAttribute('aria-label', `${label} volume`)
    const value = Object.assign(document.createElement('span'), { className: 'volume-value', textContent: input.value })
    input.addEventListener('input', () => (value.textContent = input.value))
    // Sent when the slider is let go, so dragging doesn't flood the Arduino with commands.
    input.addEventListener('change', () => {
      sound.setVolume(track, Number(input.value))
      const volumes = loadSoundVolumes()
      volumes[track] = sound.volumeOf(track)
      saveSetting(SOUND_VOLUMES_KEY, JSON.stringify(volumes))
    })
    row.append(label, input, value)
    return row
  }),
)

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

async function listCameras(activeId) {
  const devices = await navigator.mediaDevices.enumerateDevices()
  // Without camera permission the browser hides the real cameras.
  const cameras = devices.filter((device) => device.kind === 'videoinput' && device.deviceId)
  const label = (camera, i) => camera.label || `Camera ${i + 1}`
  const options = cameras.map((camera, i) => new Option(label(camera, i), camera.deviceId, false, camera.deviceId === activeId))
  if (!options.length) options.push(new Option('Laptop camera', '', false, activeId === ''))
  options.push(new Option('Phone camera', PHONE, false, activeId === PHONE))
  cameraSelect.replaceChildren(...options)

  // The camera shown on the table: the saved one, or else the first.
  const personId = loadSetting(PERSON_CAMERA_KEY)
  const personOptions = cameras.map((camera, i) => new Option(label(camera, i), camera.deviceId, false, camera.deviceId === personId))
  if (!personOptions.length) personOptions.push(new Option('Laptop camera', ''))
  personCameraSelect.replaceChildren(...personOptions)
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
