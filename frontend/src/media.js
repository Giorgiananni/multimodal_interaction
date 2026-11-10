// Shows the objects (pictures and camera video) as page elements, warped onto the table.
//
// Each element is drawn at a fixed size and then given a CSS matrix3d transform that maps
// its four corners onto where the object's corners are on screen. A matrix3d can hold a
// perspective transform, so the browser takes care of the perspective, also for live video.

import { homography } from './calibration.js'
import { TEXT_LINE_HEIGHT, objectCorners } from './objects.js'

// The size the elements are laid out at before the transform. Large enough to stay sharp.
const BASE_WIDTH = 1000

const cameraStreams = new Map()

// One stream per camera, shared by every object that shows it.
export function openCamera(deviceId) {
  if (!cameraStreams.has(deviceId)) {
    const stream = navigator.mediaDevices
      .getUserMedia({ video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .catch((error) => {
        cameraStreams.delete(deviceId)
        throw error
      })
    cameraStreams.set(deviceId, stream)
  }
  return cameraStreams.get(deviceId)
}

function closeUnusedCameras(objects) {
  const used = new Set(objects.filter((object) => object.kind === 'camera').map((object) => object.deviceId))
  for (const [deviceId, stream] of cameraStreams) {
    if (used.has(deviceId)) continue
    cameraStreams.delete(deviceId)
    stream.then((s) => s.getTracks().forEach((track) => track.stop())).catch(() => {})
  }
}

// `container` covers the view; positions are in its CSS pixels.
export function createMediaLayer(container) {
  const shown = new Map() // id -> { element, url }

  function createElement(object) {
    let element
    let url = null
    if (object.kind === 'image') {
      element = document.createElement('img')
      url = URL.createObjectURL(object.image)
      element.src = url
      element.alt = ''
    } else if (object.kind === 'text') {
      element = document.createElement('div')
      element.classList.add('media-text')
    } else {
      element = document.createElement('video')
      element.autoplay = true
      element.muted = true
      element.playsInline = true
      openCamera(object.deviceId)
        .then((stream) => {
          if (shown.get(object.id)?.element === element) element.srcObject = stream
        })
        .catch(() => element.classList.add('media-error'))
    }
    element.classList.add('media-object')
    element.dataset.id = object.id
    container.append(element)
    return { element, url }
  }

  // Places every object. `tableToPixel` maps a table point to container pixels (or null),
  // and `isVisible` decides per object whether it shows in this view.
  function render(objects, tableToPixel, isVisible = () => true) {
    const ids = new Set(objects.map((object) => object.id))
    for (const [id, { element, url }] of shown) {
      if (ids.has(id)) continue
      element.remove()
      if (url) URL.revokeObjectURL(url)
      shown.delete(id)
    }
    closeUnusedCameras(objects)

    objects.forEach((object, index) => {
      if (!shown.has(object.id)) shown.set(object.id, createElement(object))
      const { element } = shown.get(object.id)
      const width = BASE_WIDTH
      const height = BASE_WIDTH / object.aspect
      element.style.width = `${width}px`
      element.style.height = `${height}px`
      element.style.zIndex = String(index)
      element.style.opacity = String(object.opacity)
      if (object.kind === 'text') {
        if (element.textContent !== object.text) element.textContent = object.text
        element.style.color = object.color
        // Letters sized so the lines fill the element's height.
        element.style.fontSize = `${height / (object.text.split('\n').length * TEXT_LINE_HEIGHT)}px`
      }

      const corners = objectCorners(object).map(tableToPixel)
      // The camera is mirrored by swapping which side of the video goes where.
      const source = object.mirrored
        ? [[width, 0], [0, 0], [0, height], [width, height]]
        : [[0, 0], [width, 0], [width, height], [0, height]]
      const matrix = corners.every(Boolean) && homography(source, corners)
      element.hidden = !matrix || !isVisible(object)
      if (matrix) element.style.transform = toMatrix3d(matrix)
    })
  }

  return {
    render,
    // Only the table shows anything: outside it the layer is cut away.
    setClip(polygon) {
      container.style.clipPath = polygon ? `polygon(${polygon.map(([x, y]) => `${x}px ${y}px`).join(', ')})` : ''
    },
    element: (id) => shown.get(id)?.element,
  }
}

// A 3×3 perspective transform as a CSS matrix3d (which lists columns, not rows).
function toMatrix3d([a, b, c, d, e, f, g, h, i]) {
  return `matrix3d(${[a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, i].join(', ')})`
}
