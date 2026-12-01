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

// Track numbers on the SD card. The DFPlayer counts files in the order they were copied onto
// the card, not by their names. Change a number here to give an action a different sound.
export const TRACKS = {
  song: 1,
  draw: 2, // loops while drawing with the pen, highlighter or fading ink
  drop: 3, // plays once when a picture is added to the table
  eraser: 4, // loops while erasing
}
export const SOUNDS = [
  { track: TRACKS.song, label: 'Song' },
  { track: TRACKS.draw, label: 'Draw' },
  { track: TRACKS.drop, label: 'Drop' },
  { track: TRACKS.eraser, label: 'Eraser' },
]
export const MAX_VOLUME = 30
// Each sound has its own volume (0-30). Same as DEFAULT_VOLUME in dfplayer_serial.ino.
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
  // Volume per track. The DFPlayer has one volume, so it's set to the track's volume just
  // before the track starts (only when it differs from what the Uno has now).
  const volumes = new Map(SOUNDS.map(({ track }) => [track, DEFAULT_VOLUME]))
  let deviceVolume = null // what the Uno is set to, or null when unknown
  let current = 0 // the track started last (looping or playing once)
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
      deviceVolume = null
      changed()
    } else if (t === topic('event')) {
      onEvent(text)
    }
  })

  function useVolumeOf(track) {
    const volume = volumes.get(track) ?? DEFAULT_VOLUME
    if (volume !== deviceVolume && send(`vol ${volume}`)) deviceVolume = volume
    current = track
  }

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
        useVolumeOf(track)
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
      useVolumeOf(track)
      return send(`play ${track}`)
    },
    stop() {
      if (!ready()) return false
      drawLoop.reset()
      return send('stop')
    },
    volumeOf(track) {
      return volumes.get(track) ?? DEFAULT_VOLUME
    },
    // Used the next time the track starts, and straight away if it's the one playing now.
    setVolume(track, value) {
      volumes.set(track, Math.max(0, Math.min(MAX_VOLUME, Math.round(value))))
      if (track === current) useVolumeOf(track)
    },
    // Call when a stroke begins, with the track to loop (0 for none), and when it ends.
    startDrawing: (track) => drawLoop.start(track),
    stopDrawing: () => drawLoop.end(),
  }
}
