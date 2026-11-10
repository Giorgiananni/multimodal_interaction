// Pictures and live camera video placed on the table.
//
// Unlike the drawings, objects are placed in table coordinates: the table as a 0–1 square,
// with corner 1 at (0, 0) and corner 3 at (1, 1). So a picture stays rectangular on the real
// table whatever angle the camera sees it from, and rotating it turns it flat on the table.
//
// An object:
//   { id, kind: 'image' | 'camera' | 'text', x, y, width, aspect, rotation, opacity, showOnLaptop,
//     image (Blob, for pictures), deviceId and mirrored (for the camera), text and color (for text) }
// x and y are its centre (0–1 on the table), width is a fraction of the table's width,
// aspect is its width / height, rotation is in radians (clockwise as seen from above).

// The table's size in centimetres: the edge from corner 1 to 2, and from 2 to 3. Only the
// shape matters (pictures keep their proportions); the width just keeps the numbers familiar.
// It's 120 × 80 until the shape is measured with a sheet of A4 (see tableAspectFromPaper).
export const TABLE_SIZE = { width: 120, depth: 80 }
const TABLE_ASPECT_KEY = 'tableAspect'

export const tableAspect = () => TABLE_SIZE.width / TABLE_SIZE.depth

export function setTableAspect(aspect) {
  TABLE_SIZE.depth = TABLE_SIZE.width / aspect
}

export function saveTableAspect(aspect) {
  setTableAspect(aspect)
  try {
    localStorage.setItem(TABLE_ASPECT_KEY, String(aspect))
  } catch {
    // Not saved: measure again after a reload.
  }
}

// True if the shape was measured rather than assumed.
export function loadTableAspect() {
  try {
    const aspect = Number(localStorage.getItem(TABLE_ASPECT_KEY))
    if (aspect > 0) {
      setTableAspect(aspect)
      return true
    }
  } catch {
    // Use the default.
  }
  return false
}

// --- Measuring the table's shape with a sheet of A4 ----------------------------------
//
// A4 is 1 : √2. Seen through the table corners, the sheet's corners are known in table
// coordinates (0–1 each way), which stretch the real table by its unknown width / depth.
// The right stretch is the one that makes the sheet a rectangle of the right shape again.
// The sheet should lie with its long side left–right in the camera image.

const A4_RATIO = Math.SQRT2
// How far from a perfect A4 the best fit may be (squared cosine of the corner angle plus
// squared log of the side ratio error) before it's not trusted.
const PAPER_FIT_LIMIT = 0.02

// `paper`: the sheet's corners in table coordinates, clockwise from the top-left in the
// camera image. Returns { aspect, fit } (table width / depth), or null if it doesn't fit.
export function tableAspectFromPaper(paper) {
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1]]
  const average = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  // The sheet's left–right and top–bottom sides, averaged over opposite edges.
  const across = average(sub(paper[1], paper[0]), sub(paper[2], paper[3]))
  const down = average(sub(paper[3], paper[0]), sub(paper[2], paper[1]))
  const misfit = (k) => {
    const a = [across[0] * k, across[1]]
    const b = [down[0] * k, down[1]]
    const lengthA = Math.hypot(...a)
    const lengthB = Math.hypot(...b)
    const cos = (a[0] * b[0] + a[1] * b[1]) / (lengthA * lengthB)
    const ratio = Math.log(lengthA / lengthB) - Math.log(A4_RATIO)
    return cos * cos + ratio * ratio
  }
  // Try table shapes from 1 : 4 to 4 : 1, then refine around the best.
  let best = 1
  let bestMisfit = Infinity
  const search = (from, to, steps) => {
    for (let i = 0; i <= steps; i++) {
      const k = Math.exp(from + ((to - from) * i) / steps)
      const value = misfit(k)
      if (value < bestMisfit) {
        bestMisfit = value
        best = k
      }
    }
  }
  search(Math.log(0.25), Math.log(4), 2000)
  search(Math.log(best) - 0.01, Math.log(best) + 0.01, 400)
  return bestMisfit <= PAPER_FIT_LIMIT ? { aspect: best, fit: bestMisfit } : null
}

// --- Text ----------------------------------------------------------------------------

export const TEXT_LINE_HEIGHT = 1.2
export const TEXT_FONT = '600 100px system-ui, sans-serif'
// Space on each side of the text, as a fraction of the font size.
const TEXT_PADDING = 0.2

let measureContext = null

// Width / height of a block of text, as it's drawn on the table.
export function measureTextAspect(text) {
  measureContext ??= document.createElement('canvas').getContext('2d')
  measureContext.font = TEXT_FONT
  const lines = text.split('\n')
  const width = Math.max(...lines.map((line) => measureContext.measureText(line).width)) + 2 * TEXT_PADDING * 100
  return width / (lines.length * TEXT_LINE_HEIGHT * 100)
}

// The object width (fraction of the table width) that gives letters of this size in cm.
export function textWidth(text, aspect, letterSize) {
  const lines = text.split('\n').length
  return (lines * TEXT_LINE_HEIGHT * letterSize * aspect) / TABLE_SIZE.width
}

// The letter size in cm of a text object.
export function letterSize({ text, aspect, width }) {
  return (width * TABLE_SIZE.width) / aspect / (text.split('\n').length * TEXT_LINE_HEIGHT)
}

export const MIN_WIDTH = 0.03
export const MAX_WIDTH = 1.5
export const DEFAULT_WIDTH = 0.25

const toCm = ([u, v]) => [u * TABLE_SIZE.width, v * TABLE_SIZE.depth]
const fromCm = ([x, y]) => [x / TABLE_SIZE.width, y / TABLE_SIZE.depth]
export { toCm, fromCm }

// The object's corners in table coordinates: top-left, top-right, bottom-right, bottom-left
// of the picture itself.
export function objectCorners({ x, y, width, aspect, rotation }) {
  const [cx, cy] = toCm([x, y])
  const halfWidth = (width * TABLE_SIZE.width) / 2
  const halfHeight = halfWidth / aspect
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  return [
    [-halfWidth, -halfHeight],
    [halfWidth, -halfHeight],
    [halfWidth, halfHeight],
    [-halfWidth, halfHeight],
  ].map(([dx, dy]) => fromCm([cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]))
}

// A width that fits a picture of this shape on the table without being too tall.
export function defaultWidth(aspect) {
  return Math.min(DEFAULT_WIDTH, (0.5 * TABLE_SIZE.depth * aspect) / TABLE_SIZE.width)
}

// Applies one message to the list of objects (back to front). Returns false for other messages.
export function applyObjectMessage(objects, msg) {
  const index = msg.id === undefined ? -1 : objects.findIndex((object) => object.id === msg.id)
  switch (msg.type) {
    case 'object-add':
      if (!objects.some((object) => object.id === msg.object.id)) {
        objects.splice(msg.index ?? objects.length, 0, { ...msg.object })
      }
      return true
    case 'object-update':
      if (index >= 0) Object.assign(objects[index], msg.changes)
      return true
    case 'object-remove':
      if (index >= 0) objects.splice(index, 1)
      return true
    case 'object-front':
      if (index >= 0) objects.push(...objects.splice(index, 1))
      return true
    case 'objects-state':
      objects.splice(0, objects.length, ...msg.objects.map((object) => ({ ...object })))
      return true
    default:
      return false
  }
}

// Whether point p (in any 2D coordinates) is inside the polygon.
export function insidePolygon([x, y], polygon) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]
    const [xj, yj] = polygon[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// Shrinks a picture to at most maxSize pixels on its longer side, so it's quick to pass on.
export async function prepareImage(file, maxSize = 1920) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height))
  const width = Math.round(bitmap.width * scale)
  const height = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  // PNG keeps transparency; photos are much smaller as JPEG.
  const type = file.type === 'image/png' || file.type === 'image/gif' || file.type === 'image/webp' ? 'image/png' : 'image/jpeg'
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9))
  return { blob, aspect: width / height }
}
