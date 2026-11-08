// Measures how the camera image maps to the projector picture.
//
// The projector shows one white dot at a time and the camera finds it by comparing with a
// picture taken while the projector was black. Each dot gives one pair of matching points.
// Dots that miss the table (on the floor, say) don't fit the plane the others agree on, so
// they are left out. Everything is 0–1, like the corners in calibration.js.

import { applyHomography, fitHomography, homography } from './calibration.js'
import { onMessage, send } from './channel.js'

const COLUMNS = 4
const ROWS = 3
const INSET = 0.1
// As a fraction of the projector picture's width.
const DOT_RADIUS = 0.025
const MIN_DOTS = 6
// How far a dot may be from where the fit puts it, as a fraction of the projector picture.
const FIT_TOLERANCE = 0.006

const ANALYSIS_WIDTH = 1280
const BLOCK_SIZE = 4
// Brightness gain (0–255) a dot needs over the black picture.
const MIN_CONTRAST = 20
const MIN_DOT_BLOCKS = 3
// Anything bigger than this share of the image is a person moving, not a dot.
const MAX_DOT_AREA = 0.02

// Long enough for the phone's automatic exposure to adjust to the dark.
const BLACK_SETTLE_MS = 1200
const BACKGROUND_FRAMES = 4
const FRAME_GAP_MS = 100
const DOT_TIMEOUT_MS = 1500
const ACK_TIMEOUT_MS = 2000
// Distances in 0–1 image coordinates.
const SAME_SPOT = 0.02
const STABLE = 0.002

// Shows dots on the projector without waiting. `null` goes back to the normal picture.
export function setDots(dots, radius = DOT_RADIUS) {
  send({ type: 'dots', dots, radius })
}

let nextSeq = 0
let pendingAck = null

onMessage((msg) => {
  if (msg.type === 'dots-shown' && msg.seq === pendingAck?.seq) pendingAck.resolve()
})

function showDots(dots) {
  return new Promise((resolve, reject) => {
    const seq = ++nextSeq
    const timer = setTimeout(
      () => reject(new Error("The projector window isn't responding. Open it and keep it visible on the projector.")),
      ACK_TIMEOUT_MS,
    )
    pendingAck = {
      seq,
      resolve() {
        clearTimeout(timer)
        resolve()
      },
    }
    send({ type: 'dots', dots, radius: DOT_RADIUS, seq })
  })
}

async function wait(ms, signal) {
  await new Promise((resolve) => setTimeout(resolve, ms))
  signal.throwIfAborted()
}

function dotGrid() {
  const position = (index, count) => INSET + ((1 - 2 * INSET) * index) / (count - 1)
  const dots = []
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) dots.push([position(column, COLUMNS), position(row, ROWS)])
  }
  return dots
}

// Reads the video as brightness values. The size is fixed at the start, so a stream that
// changes resolution halfway can still be compared with the black picture.
function createGrabber(video) {
  const width = Math.min(ANALYSIS_WIDTH, video.videoWidth)
  const height = Math.round((width * video.videoHeight) / video.videoWidth)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const grab = () => {
    ctx.drawImage(video, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    const frame = new Float32Array(width * height)
    for (let i = 0; i < frame.length; i++) frame[i] = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3
    return frame
  }
  return { grab, width, height }
}

// The centre of the brightest new blob in 0–1 image coordinates, or null if there is no usable one.
function findDot(frame, background, width, height) {
  const columns = Math.floor(width / BLOCK_SIZE)
  const rows = Math.floor(height / BLOCK_SIZE)
  const blocks = new Float32Array(columns * rows)
  let peak = 0
  let peakIndex = -1
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      let sum = 0
      for (let y = row * BLOCK_SIZE; y < (row + 1) * BLOCK_SIZE; y++) {
        for (let x = column * BLOCK_SIZE; x < (column + 1) * BLOCK_SIZE; x++) {
          sum += frame[y * width + x] - background[y * width + x]
        }
      }
      const index = row * columns + column
      blocks[index] = sum / BLOCK_SIZE ** 2
      if (blocks[index] > peak) {
        peak = blocks[index]
        peakIndex = index
      }
    }
  }
  if (peak < MIN_CONTRAST) return null

  // Everything connected to the peak that is at least half as bright.
  const threshold = peak / 2
  const seen = new Uint8Array(blocks.length)
  const stack = [peakIndex]
  seen[peakIndex] = 1
  let count = 0
  let touchesEdge = false
  let sumX = 0
  let sumY = 0
  let sumWeight = 0
  while (stack.length) {
    const index = stack.pop()
    const column = index % columns
    const row = (index - column) / columns
    const weight = blocks[index] - threshold
    count++
    sumX += (column + 0.5) * weight
    sumY += (row + 0.5) * weight
    sumWeight += weight
    if (column === 0 || row === 0 || column === columns - 1 || row === rows - 1) {
      // Partly outside the image, so its centre would be wrong.
      touchesEdge = true
      continue
    }
    for (const next of [index - 1, index + 1, index - columns, index + columns]) {
      if (!seen[next] && blocks[next] >= threshold) {
        seen[next] = 1
        stack.push(next)
      }
    }
  }
  if (touchesEdge || count < MIN_DOT_BLOCKS || count / blocks.length > MAX_DOT_AREA || sumWeight <= 0) return null
  return [sumX / sumWeight / columns, sumY / sumWeight / rows]
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Waits for the dot to show up in the video. The stream runs behind the projector, so the
// previous dot can still be visible for a while. A dot counts once it is somewhere new and
// has stayed put for two frames.
async function waitForDot({ grab, width, height }, background, previousDot, signal) {
  const deadline = performance.now() + DOT_TIMEOUT_MS
  let candidate = null
  while (performance.now() < deadline) {
    await wait(FRAME_GAP_MS, signal)
    const found = findDot(grab(), background, width, height)
    const isNew = found && !(previousDot && distance(found, previousDot) < SAME_SPOT)
    if (isNew && candidate && distance(found, candidate) < STABLE) {
      return [(found[0] + candidate[0]) / 2, (found[1] + candidate[1]) / 2]
    }
    candidate = isNew ? found : null
  }
  return null
}

function* groupsOfFour(count) {
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++) {
      for (let c = b + 1; c < count; c++) {
        for (let d = c + 1; d < count; d++) yield [a, b, c, d]
      }
    }
  }
}

function fits(matrix, { camera, dot }) {
  const mapped = applyHomography(matrix, camera)
  return mapped !== null && distance(mapped, dot) < FIT_TOLERANCE
}

// Tries every group of four dots and keeps the mapping that the most dots agree with.
function fitDots(pairs) {
  let best = []
  for (const group of groupsOfFour(pairs.length)) {
    const matrix = homography(
      group.map((i) => pairs[i].camera),
      group.map((i) => pairs[i].dot),
    )
    if (!matrix) continue
    const agreeing = pairs.filter((pair) => fits(matrix, pair))
    if (agreeing.length > best.length) best = agreeing
  }
  if (best.length < MIN_DOTS) return null
  return {
    matrix: fitHomography(
      best.map((pair) => pair.camera),
      best.map((pair) => pair.dot),
    ),
    used: best.length,
  }
}

// Resolves with { matrix, used, total }, where matrix maps the camera image to the projector
// picture. Throws an Error with a message for the user if it can't be measured.
export async function measureProjector(video, signal, onProgress) {
  if (!video.videoWidth) throw new Error('There is no camera image yet.')
  const grabber = createGrabber(video)

  await showDots([])
  await wait(BLACK_SETTLE_MS, signal)
  const background = new Float32Array(grabber.width * grabber.height)
  for (let i = 0; i < BACKGROUND_FRAMES; i++) {
    grabber.grab().forEach((value, index) => (background[index] += value / BACKGROUND_FRAMES))
    await wait(FRAME_GAP_MS, signal)
  }

  const dots = dotGrid()
  const pairs = []
  let previousDot = null
  for (const [index, dot] of dots.entries()) {
    onProgress(index + 1, dots.length)
    await showDots([dot])
    const camera = await waitForDot(grabber, background, previousDot, signal)
    if (camera) {
      pairs.push({ camera, dot })
      previousDot = camera
    }
  }
  await showDots([])

  const result = fitDots(pairs)
  if (!result) {
    throw new Error(
      `Only ${pairs.length} of ${dots.length} dots could be used. Check that the camera sees the projected ` +
        'picture on the table, dim the room if needed, and keep the table clear and the camera still.',
    )
  }
  return { ...result, total: dots.length }
}
