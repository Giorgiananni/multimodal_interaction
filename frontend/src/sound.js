// Sound on the Arduino Uno + DFPlayer, through Mosquitto and the serial bridge in the dev
// server (see server/serial-bridge.js). The messages match dfplayer_serial.ino:
//
//   sound/<device>/command   page -> Uno: "play 3", "loop 2", "alive", "stop", "vol 20"
//   sound/<device>/event     Uno -> page: every line the Uno prints ("ok play 3", "err ...")
//   sound/<device>/status    "online" once the Uno is ready, "offline" otherwise (retained)
//
// Based on Laufey's sound.js from the sound branch.

import mqtt from 'mqtt'

// The page reaches the broker through the dev server, so it works over HTTPS too.
const BROKER_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/mqtt`

// Must match the id given to serialBridgePlugin() in vite.config.js.
const DEVICE = 'uno-01'

// Track numbers on the SD card (0001.mp3, 0002.mp3, …).
export const SOUNDS = [
  { track: 1, label: 'Sound 1' },
  { track: 2, label: 'Sound 2' },
  { track: 3, label: 'Sound 3' },
  { track: 4, label: 'Sound 4' },
  { track: 5, label: 'Sound 5' },
]
export const MAX_VOLUME = 30
// Same as DEFAULT_VOLUME in dfplayer_serial.ino.
export const DEFAULT_VOLUME = 20

// While drawing
const GRACE_MS = 250 // keep looping this long after the pen lifts, so lifting between letters doesn't stutter
const HEARTBEAT_MS = 500 // "alive" interval; the Uno stops the loop by itself after 1.5 s without one

// `onChange(state)` is called with 'online', 'offline' (broker reached, Uno not ready) or
// 'no-broker' whenever that changes. `onEvent(line)` gets every line the Uno reports.
export function connectSound({ onChange, onEvent = () => {} }) {
  const client = mqtt.connect(BROKER_URL, { reconnectPeriod: 2000, connectTimeout: 5000 })
  const topic = (kind) => `sound/${DEVICE}/${kind}`
  let online = false
  let volume = DEFAULT_VOLUME
  let lastState = null

  const state = () => (!client.connected ? 'no-broker' : online ? 'online' : 'offline')
  const ready = () => client.connected && online

  function changed() {
    if (!ready()) drawLoop.reset()
    const now = state()
    if (now === lastState) return
    lastState = now
    onChange(now)
  }

  function send(command) {
    if (!ready()) return false
    client.publish(topic('command'), command)
    return true
  }

  client.on('connect', () => {
    // The status is retained, so the current one arrives straight away.
    client.subscribe([topic('status'), topic('event')])
    changed()
  })
  client.on('close', () => {
    online = false
    changed()
  })
  client.on('error', changed)
  client.on('message', (t, payload) => {
    const text = payload.toString()
    if (t === topic('status')) {
      online = text === 'online'
      // The Uno goes back to its default volume when it restarts.
      if (online) client.publish(topic('command'), `vol ${volume}`)
      changed()
    } else if (t === topic('event')) {
      onEvent(text)
    }
  })

  // ---- Loop a sound while the remote person draws ----
  const drawLoop = (() => {
    let strokes = 0 // pens currently down (more than one with multi-touch)
    let playing = 0 // the track looping, or 0
    let heartbeat = null
    let graceTimer = null

    function stopNow() {
      clearTimeout(graceTimer)
      graceTimer = null
      clearInterval(heartbeat)
      heartbeat = null
      if (playing) send('stop')
      playing = 0
    }

    return {
      start(track) {
        strokes++
        // Pen down again within the grace period: keep looping.
        clearTimeout(graceTimer)
        graceTimer = null
        if (!track || !ready() || playing === track) return
        if (playing) stopNow()
        send(`loop ${track}`)
        playing = track
        heartbeat = setInterval(() => send('alive'), HEARTBEAT_MS)
      },
      end() {
        strokes = Math.max(0, strokes - 1)
        if (strokes > 0 || !playing || graceTimer) return
        graceTimer = setTimeout(stopNow, GRACE_MS)
      },
      reset() {
        strokes = 0
        stopNow()
      },
    }
  })()

  // Tab hidden or closed mid-stroke: stop straight away (the Uno's heartbeat timeout covers a crash).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) drawLoop.reset()
  })
  window.addEventListener('pagehide', () => drawLoop.reset())

  onChange(state())
  lastState = state()

  return {
    get state() {
      return state()
    },
    // Plays a track once. Returns false if the Uno isn't reachable.
    play(track) {
      if (!ready()) return false
      drawLoop.reset()
      return send(`play ${track}`)
    },
    stop() {
      if (!ready()) return false
      drawLoop.reset()
      return send('stop')
    },
    get volume() {
      return volume
    },
    // Remembered, and sent again whenever the Uno comes back.
    setVolume(value) {
      volume = Math.max(0, Math.min(MAX_VOLUME, Math.round(value)))
      send(`vol ${volume}`)
    },
    // Call when a stroke begins, with the track to loop (0 for none), and when it ends.
    startDrawing: (track) => drawLoop.start(track),
    stopDrawing: () => drawLoop.end(),
  }
}
