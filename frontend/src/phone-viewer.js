// The laptop's side of the phone camera: receives the video and passes messages
// to and from src/camera.js on the phone.

import { connectSignaling } from './signaling.js'

export function connectPhone({ video, onStream, onPeer, onStatus, onUrls, onStats }) {
  let connection = null
  let phoneStats = {}
  let previous = null // last inbound-rtp report, for per-second rates
  let delayMs = null
  let stopped = false

  function closeConnection() {
    connection?.close()
    connection = null
    previous = null
    delayMs = null
  }

  async function answer(description) {
    closeConnection()
    const pc = new RTCPeerConnection()
    connection = pc
    pc.addEventListener('track', ({ receiver, streams }) => {
      // Play frames as soon as they can, rather than buffering for smoothness.
      receiver.jitterBufferTarget = 0
      onStream(streams[0])
    })
    pc.addEventListener('icecandidate', ({ candidate }) => {
      if (candidate) signaling.send({ type: 'ice', candidate })
    })
    await pc.setRemoteDescription(description)
    await pc.setLocalDescription(await pc.createAnswer())
    if (connection === pc) signaling.send({ type: 'answer', description: pc.localDescription })
  }

  // How long ago each displayed frame was captured, smoothed so the number is readable.
  function watchDelay(_now, metadata) {
    if (stopped) return
    if (metadata.captureTime !== undefined) {
      const delay = metadata.expectedDisplayTime - metadata.captureTime
      delayMs = delayMs === null ? delay : delayMs * 0.9 + delay * 0.1
    }
    video.requestVideoFrameCallback(watchDelay)
  }
  video.requestVideoFrameCallback(watchDelay)

  async function reportStats() {
    if (connection?.connectionState !== 'connected') return
    const pc = connection
    let inbound
    let pair
    const report = await pc.getStats()
    report.forEach((entry) => {
      if (entry.type === 'inbound-rtp' && entry.kind === 'video') inbound = entry
      if (entry.type === 'candidate-pair' && entry.nominated && entry.state === 'succeeded') pair = entry
    })
    if (!inbound) return

    const seconds = previous ? (inbound.timestamp - previous.timestamp) / 1000 : 0
    const emitted = previous ? inbound.jitterBufferEmittedCount - previous.jitterBufferEmittedCount : 0
    onStats({
      ...phoneStats,
      receivedFps: inbound.framesPerSecond,
      receivedSize: inbound.frameWidth && `${inbound.frameWidth}×${inbound.frameHeight}`,
      codec: report.get(inbound.codecId)?.mimeType?.replace('video/', ''),
      decoder: inbound.decoderImplementation,
      mbps: seconds ? ((inbound.bytesReceived - previous.bytesReceived) * 8) / seconds / 1e6 : undefined,
      packetsLost: inbound.packetsLost,
      roundTripMs: pair?.currentRoundTripTime !== undefined ? pair.currentRoundTripTime * 1000 : undefined,
      bufferMs: emitted > 0 ? ((inbound.jitterBufferDelay - previous.jitterBufferDelay) / emitted) * 1000 : undefined,
      delayMs: delayMs ?? undefined,
    })
    previous = inbound
  }

  const statsTimer = setInterval(reportStats, 1000)

  const signaling = connectSignaling('viewer', (message) => {
    switch (message.type) {
      case 'peer':
        if (!message.connected) {
          closeConnection()
          onStream(null)
        }
        onPeer(message.connected)
        break
      case 'phone-urls':
        onUrls(message.urls)
        break
      case 'offer':
        answer(message.description)
        break
      case 'ice':
        connection?.addIceCandidate(message.candidate).catch(() => {})
        break
      case 'status':
        onStatus(message)
        break
      case 'stats': {
        const { type, ...measurements } = message
        phoneStats = measurements
        break
      }
    }
  })

  return {
    send: signaling.send,
    disconnect() {
      stopped = true
      clearInterval(statsTimer)
      closeConnection()
      signaling.close()
    },
  }
}
