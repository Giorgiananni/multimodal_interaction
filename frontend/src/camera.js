// The page that runs on the phone. It captures the camera, streams it to the laptop
// and applies the camera settings the laptop asks for.

import { connectSignaling } from './signaling.js'

const preview = document.querySelector('#preview')
const statusText = document.querySelector('#status')

const DEFAULT_FORMAT = { width: 1280, height: 720, frameRate: 30 }
const MAX_BITRATE = 8_000_000
const STORAGE_KEY = 'phoneCamera'

// Settings that only mean something while their mode is manual.
const MANUAL_ONLY = {
  focusDistance: 'focusMode',
  exposureTime: 'exposureMode',
  iso: 'exposureMode',
  colorTemperature: 'whiteBalanceMode',
}

let saved = loadSaved() // { deviceId, format, controls: { [deviceId]: { zoom: 2, ... } } }
let stream = null
let cameras = []
let errorMessage = ''

let viewerPresent = false
let connection = null
let sender = null

// Camera changes run one at a time. Android can't open two cameras at once.
let cameraWork = Promise.resolve()
const whenCameraFree = (task) => (cameraWork = cameraWork.then(task).catch(showError))

const currentTrack = () => stream?.getVideoTracks()[0] ?? null

function showError(error) {
  errorMessage = error.message || String(error)
  updateStatusText()
  sendStatus()
}

// --- Saved settings ----------------------------------------------------------------

function loadSaved() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY))
    if (value?.controls) return value
  } catch {
    // Missing or broken: start from the defaults.
  }
  return { controls: {} }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    // Not saved: the settings are set again next time.
  }
}

// --- Camera ------------------------------------------------------------------------

async function openCamera() {
  currentTrack()?.stop()
  const { width, height, frameRate } = saved.format ?? DEFAULT_FORMAT
  const size = { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: frameRate } }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: saved.deviceId ? { ...size, deviceId: { exact: saved.deviceId } } : { ...size, facingMode: { ideal: 'environment' } },
      audio: false,
    })
  } catch (error) {
    if (!saved.deviceId) throw error
    // That camera is gone: fall back to the default one.
    delete saved.deviceId
    return openCamera()
  }

  errorMessage = ''
  preview.srcObject = stream
  const track = currentTrack()
  // People need to read what's on the table, so favour sharpness over smooth motion.
  track.contentHint = 'detail'
  await sender?.replaceTrack(track)

  await capabilitiesReady()
  cameras = (await navigator.mediaDevices.enumerateDevices())
    .filter((device) => device.kind === 'videoinput')
    .map(({ deviceId, label }, index) => ({ deviceId, label: label || `Camera ${index + 1}` }))

  saved.deviceId = track.getSettings().deviceId
  persist()
  await restoreControls(track)
  updateStatusText()
  sendStatus()
}

// Chrome only reports a camera's zoom, focus and so on once it's actually streaming.
function capabilitiesReady() {
  return new Promise((resolve) => {
    preview.requestVideoFrameCallback(() => setTimeout(resolve, 500))
    // No frames are drawn while the page is hidden, so don't wait forever.
    setTimeout(resolve, 3000)
  })
}

async function restoreControls(track) {
  const capabilities = track.getCapabilities()
  const remembered = saved.controls[saved.deviceId] ?? {}
  const values = Object.fromEntries(
    Object.entries(remembered).filter(([key]) => {
      if (!(key in capabilities)) return false
      return !MANUAL_ONLY[key] || remembered[MANUAL_ONLY[key]] === 'manual'
    }),
  )
  if (Object.keys(values).length) await track.applyConstraints({ advanced: [values] })
}

// Slider drags send many values, so only the latest one waiting is applied.
let waitingValues = null
let applying = false

async function applyControls(values) {
  waitingValues = { ...waitingValues, ...values }
  if (applying) return
  applying = true
  while (waitingValues) {
    const next = waitingValues
    waitingValues = null
    await cameraWork
    try {
      await currentTrack().applyConstraints({ advanced: [next] })
      saved.controls[saved.deviceId] = { ...saved.controls[saved.deviceId], ...next }
      persist()
      errorMessage = ''
    } catch (error) {
      errorMessage = error.message
    }
    sendStatus()
  }
  applying = false
}

// --- Telling the laptop what the camera can do --------------------------------------

let lastStatus = ''

function sendStatus() {
  const track = currentTrack()
  if (!track) return
  const status = JSON.stringify({
    type: 'status',
    cameras,
    deviceId: saved.deviceId,
    capabilities: track.getCapabilities(),
    settings: track.getSettings(),
    error: errorMessage,
  })
  if (status === lastStatus) return
  lastStatus = status
  signaling.send(JSON.parse(status))
}

// Autofocus and auto exposure change values by themselves.
setInterval(sendStatus, 2000)

// --- Video connection --------------------------------------------------------------

function closeConnection() {
  connection?.close()
  connection = null
  sender = null
}

async function connectToViewer() {
  closeConnection()
  const track = currentTrack()
  if (!viewerPresent || !track) return

  const pc = new RTCPeerConnection()
  connection = pc
  sender = pc.addTrack(track, stream)
  preferCodec(pc)
  pc.addEventListener('icecandidate', ({ candidate }) => {
    if (candidate) signaling.send({ type: 'ice', candidate })
  })
  pc.addEventListener('connectionstatechange', updateStatusText)

  await pc.setLocalDescription(await pc.createOffer())
  if (connection === pc) signaling.send({ type: 'offer', description: pc.localDescription })
}

// Firefox on the phone fell to 2 fps with H.264 at 720p but holds 30 fps with VP8. Chrome
// encodes H.264 in hardware. Add ?codec=vp8 or ?codec=h264 to the page address to override.
const DEFAULT_CODEC = navigator.userAgent.includes('Firefox') ? 'vp8' : 'h264'
const PREFERRED_CODEC = `video/${new URLSearchParams(location.search).get('codec') ?? DEFAULT_CODEC}`

function preferCodec(pc) {
  const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? []
  const isPreferred = (codec) => codec.mimeType.toLowerCase() === PREFERRED_CODEC
  if (!codecs.some(isPreferred)) return
  pc.getTransceivers()[0].setCodecPreferences([...codecs.filter(isPreferred), ...codecs.filter((codec) => !isPreferred(codec))])
}

// Measurements shown in the laptop's panel, to see where delay comes from.
async function sendStats() {
  if (connection?.connectionState !== 'connected') return
  let outbound
  let source
  ;(await connection.getStats()).forEach((entry) => {
    if (entry.kind !== 'video') return
    if (entry.type === 'outbound-rtp') outbound = entry
    if (entry.type === 'media-source') source = entry
  })
  if (!outbound) return
  signaling.send({
    type: 'stats',
    cameraFps: source?.framesPerSecond,
    sentFps: outbound.framesPerSecond,
    sentSize: outbound.frameWidth && `${outbound.frameWidth}×${outbound.frameHeight}`,
    encoder: outbound.encoderImplementation,
    limitedBy: outbound.qualityLimitationReason,
  })
}

setInterval(sendStats, 1000)

async function configureSender(activeSender) {
  const parameters = activeSender.getParameters()
  if (!parameters.encodings?.length) return
  parameters.encodings[0].maxBitrate = MAX_BITRATE
  parameters.encodings[0].scaleResolutionDownBy = 1
  // Without this Firefox shrinks the picture as far as 320×176 to keep the frame rate.
  parameters.degradationPreference = 'maintain-resolution'
  await activeSender.setParameters(parameters)
}

const signaling = connectSignaling(
  'camera',
  (message) => {
    switch (message.type) {
      case 'peer':
        viewerPresent = message.connected
        updateStatusText()
        if (message.connected) {
          lastStatus = ''
          whenCameraFree(async () => {
            await connectToViewer()
            sendStatus()
          })
        } else {
          closeConnection()
        }
        break
      case 'answer':
        connection?.setRemoteDescription(message.description).then(() => configureSender(sender)).catch(showError)
        break
      case 'ice':
        connection?.addIceCandidate(message.candidate).catch(showError)
        break
      case 'control':
        applyControls(message.values)
        break
      case 'select-camera':
        saved.deviceId = message.deviceId
        whenCameraFree(openCamera)
        break
      case 'set-format':
        saved.format = message.format
        whenCameraFree(openCamera)
        break
    }
  },
  (replaced) => {
    if (replaced) statusText.textContent = 'This camera page was opened somewhere else.'
  },
)

// --- This page ---------------------------------------------------------------------

function updateStatusText() {
  const video = connection?.connectionState === 'connected'
  const { width, height } = currentTrack()?.getSettings() ?? {}
  let text = 'Waiting for the laptop to select the phone camera.'
  if (viewerPresent) text = video ? `Streaming to the laptop (${width}×${height}).` : 'Connecting to the laptop…'
  statusText.textContent = errorMessage ? `${text} Problem: ${errorMessage}` : text
}

// Pointing a phone down can flip the image, so lock it. The browser only allows this in full screen.
async function lockOrientation(orientation) {
  try {
    await document.documentElement.requestFullscreen()
    await screen.orientation.lock(orientation)
  } catch (error) {
    showError(error)
  }
}

document.querySelector('#lock-landscape').addEventListener('click', () => lockOrientation('landscape-primary'))
document.querySelector('#lock-flipped').addEventListener('click', () => lockOrientation('landscape-secondary'))

async function keepScreenOn() {
  try {
    await navigator.wakeLock?.request('screen')
  } catch {
    // Not critical: raise the phone's screen timeout instead.
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  keepScreenOn()
  if (currentTrack()?.readyState === 'ended') {
    whenCameraFree(async () => {
      await openCamera()
      await connectToViewer()
    })
  }
})

keepScreenOn()
whenCameraFree(openCamera)
