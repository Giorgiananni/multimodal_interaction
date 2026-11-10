// A stroke is a list of points in 0–1 coordinates of the camera image, so the
// same drawing can be drawn at any size: over the camera in the remote view
// and across the whole projector picture.

// Bright colours only. On the projector black means no light, so it would not show.
export const COLORS = [
  { name: 'Red', value: '#ff453a' },
  { name: 'Yellow', value: '#ffd60a' },
  { name: 'Green', value: '#32d74b' },
  { name: 'Blue', value: '#64d2ff' },
  { name: 'White', value: '#ffffff' },
]

// Line width is a fraction of the table's width, so it's the same size in every view.
export const TOOLS = {
  select: { label: 'Select' },
  pen: { label: 'Pen', width: 0.006, opacity: 1 },
  highlighter: { label: 'Highlighter', width: 0.03, opacity: 0.4 },
  fading: { label: 'Fading ink', width: 0.006, opacity: 1, fades: true },
  eraser: { label: 'Eraser', width: 0.03, opacity: 1, erases: true },
  // Letter size in cm on the table.
  text: { label: 'Text', size: 5 },
  pan: { label: 'Move view' },
}

// Each part of a fading line stays this long after it's drawn, then disappears over the second time.
const FADE_HOLD_MS = 2000
const FADE_OUT_MS = 1000
// A fading line is drawn in runs of equal opacity. Overlapping every tiny piece would show as beads.
const FADE_LEVELS = 16

// Applies one message to the list of strokes. Both views use this, so they stay in sync.
export function applyMessage(strokes, msg) {
  switch (msg.type) {
    case 'begin':
      strokes.push({
        id: msg.id,
        color: msg.color,
        width: msg.width,
        opacity: msg.opacity,
        fades: msg.fades,
        erases: msg.erases,
        points: [timed(msg.point, msg.fades)],
      })
      break
    case 'points': {
      const stroke = findStroke(strokes, msg.id)
      stroke?.points.push(...msg.points.map((point) => timed(point, stroke.fades)))
      break
    }
    case 'end': {
      const stroke = findStroke(strokes, msg.id)
      if (stroke) stroke.ended = true
      break
    }
    case 'remove': {
      const index = strokes.findIndex((stroke) => stroke.id === msg.id)
      if (index !== -1) strokes.splice(index, 1)
      break
    }
    case 'clear':
      strokes.length = 0
      break
    case 'state':
      strokes.splice(0, strokes.length, ...msg.strokes)
      break
  }
}

// The stroke being drawn is almost always the last one, so search from the end.
function findStroke(strokes, id) {
  for (let i = strokes.length - 1; i >= 0; i--) {
    if (strokes[i].id === id) return strokes[i]
  }
}

// Fading ink needs to know when each point was drawn. Each view uses the time it received it.
const timed = ([x, y], fades) => (fades ? [x, y, Date.now()] : [x, y])

export const hasFadingStrokes = (strokes) => strokes.some((stroke) => stroke.fades)

// Each view removes finished fading ink by itself.
export function removeFadedStrokes(strokes, now) {
  for (let i = strokes.length - 1; i >= 0; i--) {
    const { fades, ended, points } = strokes[i]
    if (fades && ended && now - points.at(-1)[2] >= FADE_HOLD_MS + FADE_OUT_MS) strokes.splice(i, 1)
  }
}

// How much of a point's opacity is left, from FADE_LEVELS (all of it) down to 0.
function fadeLevel(stroke, time, now) {
  if (!stroke.fades) return FADE_LEVELS
  const faded = (now - time - FADE_HOLD_MS) / FADE_OUT_MS
  return Math.ceil(Math.min(1, Math.max(0, 1 - faded)) * FADE_LEVELS)
}

// Keeps a canvas sharp at its current size and redraws it at most once per frame.
// `draw(ctx, width, height)` paints everything, in CSS pixels.
export function createSurface(canvas, draw) {
  const ctx = canvas.getContext('2d')
  let queued = false

  function render() {
    queued = false
    const dpr = window.devicePixelRatio || 1
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    const pixelWidth = Math.round(width * dpr)
    const pixelHeight = Math.round(height * dpr)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    draw(ctx, width, height)
  }

  function requestRender() {
    if (queued) return
    queued = true
    requestAnimationFrame(render)
  }

  new ResizeObserver(requestRender).observe(canvas)
  return { requestRender }
}

// Draws one stroke. `toPixel` turns a stored 0–1 point into canvas pixels (or null to
// skip it), so each view decides where the lines go.
export function drawStroke(ctx, stroke, toPixel, lineWidth) {
  const points = []
  for (const point of stroke.points) {
    const pixel = toPixel(point)
    if (pixel) points.push([pixel[0], pixel[1], point[2]])
  }
  if (!points.length) return
  const now = Date.now()
  ctx.strokeStyle = stroke.color
  ctx.fillStyle = stroke.color
  // The eraser is drawn like a line, but cuts away what's already on the canvas.
  ctx.globalCompositeOperation = stroke.erases ? 'destination-out' : 'source-over'

  if (points.length === 1) {
    const [x, y, time] = points[0]
    ctx.globalAlpha = (stroke.opacity * fadeLevel(stroke, time, now)) / FADE_LEVELS
    ctx.beginPath()
    ctx.arc(x, y, lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.lineWidth = lineWidth
    ctx.lineJoin = 'round'
    const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

    // Each piece runs through one point, smoothed with a curve between the midpoints
    // on either side of it. Neighbouring pieces with the same opacity share one path.
    let i = 1
    while (i < points.length) {
      const level = fadeLevel(stroke, points[i][2], now)
      ctx.beginPath()
      ctx.moveTo(...(i === 1 ? points[0] : midpoint(points[i - 1], points[i])))
      while (i < points.length && fadeLevel(stroke, points[i][2], now) === level) {
        if (i < points.length - 1) ctx.quadraticCurveTo(points[i][0], points[i][1], ...midpoint(points[i], points[i + 1]))
        else ctx.lineTo(points[i][0], points[i][1])
        i++
      }
      // Round ends would overlap the next run and double its opacity.
      ctx.lineCap = level === FADE_LEVELS ? 'round' : 'butt'
      ctx.globalAlpha = (stroke.opacity * level) / FADE_LEVELS
      if (level > 0) ctx.stroke()
    }
  }

  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}
