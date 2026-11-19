// Vibration on the shoulder device (M5Core2), through the Mosquitto broker that the dev
// server starts (see vite.config.js and mosquitto.conf). The messages match
// remote_multiplebuttons.ino on the main branch, so the sketch doesn't need changing:
//
//   vibration/<device>/trigger   page -> device: a pattern name, or "down" / "up" to hold
//   vibration/<device>/status    device -> page: "online" / "offline" (retained)
//
// Based on Giorgia's vibration.js from frontend_vibration.

import mqtt from 'mqtt'

// The page reaches the broker through the dev server, so it works over HTTPS too.
const BROKER_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/mqtt`

// Must match DEVICE_ID in the sketch.
export const DEVICES = ['core2-01']

// The names the sketch knows, and the text it shows on its screen for each.
export const PATTERNS = [
  { name: 'short', label: 'Short', text: 'hello' },
  { name: 'long', label: 'Long', text: 'listen to me' },
  { name: 'double', label: 'Double', text: 'psss' },
  { name: 'triple', label: 'Triple', text: 'hurry up' },
  { name: 'strong', label: 'Strong', text: 'URGENT' },
]

// Patterns closer together than this are dropped, so a double click doesn't queue two.
const MIN_GAP_MS = 300

// `onChange(state)` is called with 'online', 'offline' (broker reached, device not) or
// 'no-broker' whenever that changes.
export function connectVibration({ onChange }) {
  const client = mqtt.connect(BROKER_URL, { reconnectPeriod: 2000, connectTimeout: 5000 })
  const online = {} // device id -> true / false
  let deviceId = DEVICES[0]
  let holding = false
  let lastPattern = 0
  let lastState = null

  const state = () => (!client.connected ? 'no-broker' : online[deviceId] ? 'online' : 'offline')
  const ready = () => client.connected && online[deviceId] === true

  function changed() {
    // A device that went away can't be holding any more.
    if (!ready()) holding = false
    const now = state()
    if (now === lastState) return
    lastState = now
    onChange(now)
  }

  client.on('connect', () => {
    // The status is retained, so the current one arrives straight away.
    client.subscribe('vibration/+/status')
    changed()
  })
  client.on('close', () => {
    for (const id of Object.keys(online)) online[id] = false
    changed()
  })
  client.on('error', changed)
  client.on('message', (topic, payload) => {
    const [, id, kind] = topic.split('/')
    if (kind !== 'status') return
    online[id] = payload.toString() === 'online'
    changed()
  })

  const publish = (message) => client.publish(`vibration/${deviceId}/trigger`, message)

  // Plays a pattern. Returns false if the device isn't reachable.
  function vibrate(pattern) {
    if (!ready()) return false
    const now = performance.now()
    if (now - lastPattern < MIN_GAP_MS) return true
    lastPattern = now
    publish(pattern)
    return true
  }

  // Vibrates for as long as `on` stays true. Returns false if the device isn't reachable.
  function hold(on) {
    if (on === holding) return true
    if (on && !ready()) return false
    holding = on
    if (client.connected) publish(on ? 'down' : 'up')
    return true
  }

  // Never leave the motor running when the page stops being looked at or closes.
  const release = () => hold(false)
  window.addEventListener('blur', release)
  window.addEventListener('pagehide', release)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) release()
  })

  onChange(state())
  lastState = state()

  return {
    vibrate,
    hold,
    get state() {
      return state()
    },
    get device() {
      return deviceId
    },
    setDevice(id) {
      hold(false)
      deviceId = id
      changed()
    },
  }
}
