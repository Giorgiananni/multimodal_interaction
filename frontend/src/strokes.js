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

// Line width as a fraction of the image width, so it scales with the view.
export const PEN_WIDTH = 0.006

// Applies one message to the list of strokes. Both views use this, so they stay in sync.
export function applyMessage(strokes, msg) {
  switch (msg.type) {
    case 'begin':
      strokes.push({ id: msg.id, color: msg.color, width: msg.width, points: [msg.point] })
      break
    case 'points':
      findStroke(strokes, msg.id)?.points.push(...msg.points)
      break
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
  const points = stroke.points.map(toPixel).filter(Boolean)
  if (!points.length) return
  ctx.strokeStyle = stroke.color
  ctx.fillStyle = stroke.color

  if (points.length === 1) {
    const [x, y] = points[0]
    ctx.beginPath()
    ctx.arc(x, y, lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  // Smooth the line with curves through the midpoints between samples.
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i]
    const [nextX, nextY] = points[i + 1]
    ctx.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2)
  }
  ctx.lineTo(...points[points.length - 1])
  ctx.stroke()
}
