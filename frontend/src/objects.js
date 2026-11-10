// Pictures and live camera video placed on the table.
//
// Unlike the drawings, objects are placed in table coordinates: the table as a 0–1 square,
// with corner 1 at (0, 0) and corner 3 at (1, 1). So a picture stays rectangular on the real
// table whatever angle the camera sees it from, and rotating it turns it flat on the table.
//
// An object:
//   { id, kind: 'image' | 'camera', x, y, width, aspect, rotation, opacity, showOnLaptop,
//     image (Blob, for pictures), deviceId and mirrored (for the camera) }
// x and y are its centre (0–1 on the table), width is a fraction of the table's width,
// aspect is its width / height, rotation is in radians (clockwise as seen from above).

// The table's real size in centimetres: the edge from corner 1 to 2, and from 2 to 3.
// Calibration doesn't tell us the shape, so this keeps pictures in proportion until it's measured.
export const TABLE_SIZE = { width: 120, depth: 80 }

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
