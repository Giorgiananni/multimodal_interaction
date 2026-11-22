// Calibration makes a line drawn on the camera image land on the same spot on the real table.
//
// Both views have four numbered corners. First you drag the projector's corners onto the
// table corners (in the projector window). Then you drag the camera's corners onto the same
// table corners (in the remote view), where the projected numbers show which is which.
// Four pairs of points define a perspective transform (a homography) from the camera image
// to the projector picture.
//
// All positions are 0–1 with y pointing down. Corner order: 1 top-left, 2 top-right,
// 3 bottom-right, 4 bottom-left, as seen in the camera image.

export const DEFAULT_CORNERS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
]

// --- Perspective transform ---------------------------------------------------------

// Returns the 3×3 matrix (as 9 numbers) that maps the four src points onto the four dst
// points, or null if the corners are unusable (three of them on one line).
export function homography(src, dst) {
  return toMatrix(solve(equations(src, dst)), src)
}

// The best transform through more than four pairs of points (least squares).
export function fitHomography(src, dst) {
  const rows = equations(src, dst)
  const normal = Array.from({ length: 8 }, (_, i) =>
    Array.from({ length: 9 }, (_, j) => rows.reduce((sum, row) => sum + row[i] * row[j], 0)),
  )
  return toMatrix(solve(normal), src)
}

function equations(src, dst) {
  return src.flatMap(([x, y], i) => {
    const [X, Y] = dst[i]
    return [
      [x, y, 1, 0, 0, 0, -X * x, -X * y, X],
      [0, 0, 0, x, y, 1, -Y * x, -Y * y, Y],
    ]
  })
}

function toMatrix(h, [[x0, y0]]) {
  if (!h) return null
  const matrix = [...h, 1]
  // The matrix can be scaled freely. Make w positive at the corners, so a negative w
  // reliably means "beyond the horizon" in applyHomography.
  const w0 = matrix[6] * x0 + matrix[7] * y0 + matrix[8]
  return w0 < 0 ? matrix.map((value) => -value) : matrix
}

// Maps one point. Returns null for points that have no image (beyond the horizon of the
// table plane), which can happen far outside the table in an angled camera view.
export function applyHomography(matrix, [x, y]) {
  const w = matrix[6] * x + matrix[7] * y + matrix[8]
  if (w <= 1e-9) return null
  return [(matrix[0] * x + matrix[1] * y + matrix[2]) / w, (matrix[3] * x + matrix[4] * y + matrix[5]) / w]
}

// Gaussian elimination with partial pivoting on an n × (n + 1) augmented matrix.
function solve(rows) {
  const n = rows.length
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row
    }
    if (Math.abs(rows[pivot][col]) < 1e-12) return null
    ;[rows[col], rows[pivot]] = [rows[pivot], rows[col]]
    for (let row = col + 1; row < n; row++) {
      const factor = rows[row][col] / rows[col][col]
      for (let k = col; k <= n; k++) rows[row][k] -= factor * rows[col][k]
    }
  }
  const result = new Array(n)
  for (let row = n - 1; row >= 0; row--) {
    let sum = rows[row][n]
    for (let k = row + 1; k < n; k++) sum -= rows[row][k] * result[k]
    result[row] = sum / rows[row][row]
  }
  return result
}

// --- Storage -----------------------------------------------------------------------

export function loadCorners(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key))
    if (isCorners(value)) return value
  } catch {
    // Missing or broken: use the defaults.
  }
  return copyCorners(DEFAULT_CORNERS)
}

export function saveCorners(key, corners) {
  try {
    localStorage.setItem(key, JSON.stringify(corners))
  } catch {
    // Not saved: calibrate again after a reload.
  }
}

export function isCorners(value) {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))
  )
}

export const copyCorners = (corners) => corners.map((point) => [...point])

// How wide the table is in a view, in pixels, averaging its two opposite edges.
// Line widths are relative to this, so a line is the same size in every view.
export function tableWidthInPixels(corners, width, height) {
  const [c1, c2, c3, c4] = corners.map(([x, y]) => [x * width, y * height])
  const top = Math.hypot(c2[0] - c1[0], c2[1] - c1[1])
  const bottom = Math.hypot(c3[0] - c4[0], c3[1] - c4[1])
  return (top + bottom) / 2
}

// --- Drawing the calibration grid --------------------------------------------------

// Draws the outline of the table and a grid inside it. `matrix` maps table space
// (the corners as a 0–1 square) to 0–1 view coordinates.
export function drawGrid(ctx, matrix, width, height, { divisions = 4, alpha = 1, lineScale = 1 } = {}) {
  if (!matrix) return
  const toPixel = (point) => {
    const [x, y] = applyHomography(matrix, point) ?? [0, 0]
    return [x * width, y * height]
  }
  const line = (from, to) => {
    ctx.beginPath()
    ctx.moveTo(...toPixel(from))
    ctx.lineTo(...toPixel(to))
    ctx.stroke()
  }

  ctx.save()
  ctx.lineCap = 'round'
  for (let i = 0; i <= divisions; i++) {
    const t = i / divisions
    const edge = i === 0 || i === divisions
    ctx.strokeStyle = `rgba(255, 255, 255, ${edge ? alpha : alpha * 0.4})`
    ctx.lineWidth = (edge ? 2 : 1) * lineScale
    line([t, 0], [t, 1])
    line([0, t], [1, t])
  }
  ctx.restore()
}

// --- Draggable corner handles ------------------------------------------------------

// Four numbered handles inside `container`. Drag them, or select one (click it, or press
// 1–4) and then click where it goes or fine-tune it with the arrow keys (Shift moves 10×
// further). The page passes its keys to handleKey() and its clicks to placeSelected().
export function createCornerEditor(container, { onChange, onCommit, onSelect }) {
  let corners = copyCorners(DEFAULT_CORNERS)
  // The corner that the arrow keys and clicks move (0–3), or null.
  let selected = null

  const handles = corners.map((_, index) => {
    const handle = document.createElement('button')
    handle.type = 'button'
    handle.className = 'corner-handle'
    handle.dataset.corner = String(index + 1)
    handle.setAttribute('aria-label', `Corner ${index + 1}`)
    handle.innerHTML = `<span class="corner-label">${index + 1}</span>`
    handle.hidden = true

    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault()
      select(index)
      drag(index, event, handle)
    })

    container.append(handle)
    return handle
  })

  function select(index) {
    selected = index
    handles.forEach((handle, i) => handle.classList.toggle('selected', i === index))
    if (index !== null) onSelect?.(index)
  }

  // Moves the corner with the pointer until it's let go. `jump` puts it under the pointer
  // straight away (a click somewhere else); otherwise it moves once the pointer does.
  function drag(index, event, element, jump = false) {
    const pointerId = event.pointerId
    element.setPointerCapture(pointerId)
    const follow = (e) => {
      if (e.pointerId === pointerId) moveToPointer(index, e)
    }
    const end = (e) => {
      if (e.pointerId !== pointerId) return
      element.removeEventListener('pointermove', follow)
      element.removeEventListener('pointerup', end)
      element.removeEventListener('pointercancel', end)
      onCommit(copyCorners(corners))
    }
    element.addEventListener('pointermove', follow)
    element.addEventListener('pointerup', end)
    element.addEventListener('pointercancel', end)
    if (jump) moveToPointer(index, event)
  }

  function moveToPointer(index, event) {
    const rect = container.getBoundingClientRect()
    move(index, [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height])
  }

  function move(index, [x, y]) {
    corners[index] = [clamp(x), clamp(y)]
    place()
    onChange(copyCorners(corners))
  }

  function place() {
    handles.forEach((handle, index) => {
      handle.style.left = `${corners[index][0] * 100}%`
      handle.style.top = `${corners[index][1] * 100}%`
    })
  }

  return {
    setCorners(newCorners) {
      corners = copyCorners(newCorners)
      place()
    },
    setVisible(visible) {
      handles.forEach((handle) => (handle.hidden = !visible))
      if (!visible) select(null)
    },
    get selected() {
      return selected
    },
    // 1–4 select a corner, the arrow keys move the selected one, Esc deselects it.
    // Returns true if the key was used.
    handleKey(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return false
      if (/^[1-4]$/.test(event.key)) {
        select(Number(event.key) - 1)
        return true
      }
      if (event.key === 'Escape' && selected !== null) {
        select(null)
        return true
      }
      const step = event.shiftKey ? 10 : 1
      const offsets = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
      const offset = offsets[event.key]
      if (!offset || selected === null) return false
      event.preventDefault()
      const rect = container.getBoundingClientRect()
      const [x, y] = corners[selected]
      move(selected, [x + offset[0] / rect.width, y + offset[1] / rect.height])
      onCommit(copyCorners(corners))
      return true
    },
    // A press on the picture (not on a handle) moves the selected corner there, and it
    // follows the pointer until it's let go. Returns false if no corner is selected.
    placeSelected(event, element) {
      if (selected === null) return false
      drag(selected, event, element, true)
      return true
    },
  }
}

const clamp = (value) => Math.min(1, Math.max(0, value))
