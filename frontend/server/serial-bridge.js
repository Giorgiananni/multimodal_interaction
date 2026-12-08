// MQTT <-> USB serial bridge for the Arduino Uno + DFPlayer (dfplayer_serial.ino).
// Runs inside the Vite dev server (see vite.config.js), next to Mosquitto. By Laufey.
//
//   sound/<id>/command  website -> Uno   e.g. "play 3", "loop 2", "alive", "stop", "vol 20"
//   sound/<id>/event    Uno -> website   every line the Uno prints ("ok play 3", "done 3", "err ...")
//   sound/<id>/status   "online" once the Uno says "ready", "offline" otherwise (retained)
//
// The Uno is found automatically by its USB vendor id. Set SERIAL_PORT=COM5 to pick a port by hand.
//
// It talks to Mosquitto on the WebSocket port, which only the dev server's own copy uses. Port 1883
// on localhost can belong to the Mosquitto Windows service instead, and then the page (which uses
// the WebSocket port) and the bridge would be on different brokers.

import mqtt from 'mqtt'
import { SerialPort, ReadlineParser } from 'serialport'

// Arduino, Arduino (.org), CH340 clones, FTDI, CP210x, most likely first. The clone chips are
// also on other boards (the M5Core2 uses a CP210x), so a genuine Arduino always wins.
const USB_VENDORS = ['2341', '2a03', '1a86', '0403', '10c4']
const RETRY_MS = 3000
const REPLY_TIMEOUT_MS = 700   // the Uno answers in ~30 ms; the DFPlayer library waits up to 500 ms for its ACK
// On Windows, node-serialport only delivers incoming data when something is written to the port,
// so replies would sit there until the next command. An empty line every 100 ms flushes them;
// the sketch ignores empty lines.
const FLUSH_MS = process.platform === 'win32' ? 100 : 0
// Commands that change what is playing: a newer one makes older queued ones pointless.
const PLAYBACK = /^(\d|play|loop|stop|pause|resume|next|prev)/

export function startSerialBridge({ id = 'uno-01', baudRate = 9600, broker = 'ws://127.0.0.1:9001' } = {}) {
  const topic = (kind) => `sound/${id}/${kind}`
  const log = (...args) => console.log('[bridge]', ...args)

  let port = null
  let retryTimer = null
  let flushTimer = null
  let stopped = false
  let lastStatus = null

  // ---- MQTT ----
  const client = mqtt.connect(broker, {
    reconnectPeriod: 1000,   // Mosquitto starts at the same time, so keep retrying
    will: { topic: topic('status'), payload: 'offline', retain: true },
  })

  function setStatus(status) {
    lastStatus = status
    if (client.connected) client.publish(topic('status'), status, { retain: true })
  }

  client.on('connect', () => {
    client.subscribe(topic('command'))
    setStatus(lastStatus ?? 'offline')
  })
  client.on('error', (err) => log('mqtt:', err.message))
  client.on('message', (_topic, payload) => enqueue(payload.toString().trim().toLowerCase()))

  // ---- Command queue: one command at a time, wait for "ok"/"err", retry a garbled one once ----
  let queue = []
  let busy = null   // { cmd, tries, timer }

  function enqueue(cmd) {
    if (!cmd) return
    if (!port?.isOpen) return log(`dropped "${cmd}": Uno not connected`)
    if (cmd === 'alive') return port.write('alive\n')   // heartbeat: no reply, no need to queue
    if (PLAYBACK.test(cmd)) queue = queue.filter((c) => !PLAYBACK.test(c))
    queue.push(cmd)
    pump()
  }

  function pump() {
    if (busy || !queue.length || !port?.isOpen) return
    busy = { cmd: queue.shift(), tries: 0, timer: null }
    send()
  }

  function send() {
    port.write(busy.cmd + '\n')
    busy.timer = setTimeout(() => retryOrGiveUp('no reply'), REPLY_TIMEOUT_MS)
  }

  function finish() {
    clearTimeout(busy.timer)
    busy = null
    pump()
  }

  function retryOrGiveUp(reason) {
    clearTimeout(busy.timer)
    if (busy.tries++ < 1 && port?.isOpen) {
      log(`"${busy.cmd}": ${reason}, retrying`)
      return send()
    }
    log(`"${busy.cmd}": ${reason}, giving up`)
    finish()
  }

  function onReply(line) {
    if (!busy) return
    if (line === `ok ${busy.cmd}`) return finish()
    if (line.startsWith('err unknown command')) return retryOrGiveUp('garbled on the way')
    if (line.startsWith('err track') || line.startsWith('err volume')) return finish()   // bad argument: retrying won't help
  }

  function resetQueue() {
    if (busy) clearTimeout(busy.timer)
    busy = null
    queue = []
  }

  // ---- Serial ----
  async function findPort() {
    if (process.env.SERIAL_PORT) return process.env.SERIAL_PORT
    const ports = await SerialPort.list()
    const rank = (p) => USB_VENDORS.indexOf((p.vendorId ?? '').toLowerCase())
    const match = ports.filter((p) => rank(p) >= 0).sort((a, b) => rank(a) - rank(b))[0]
    return match?.path
  }

  function retry() {
    if (stopped || retryTimer) return
    retryTimer = setTimeout(() => { retryTimer = null; connectSerial() }, RETRY_MS)
  }

  let waitingLogged = false
  async function connectSerial() {
    if (stopped) return
    const path = await findPort().catch(() => undefined)
    if (!path) {
      if (!waitingLogged) log('no Uno found on USB, waiting for one to be plugged in…')
      waitingLogged = true
      return retry()
    }
    waitingLogged = false

    port = new SerialPort({ path, baudRate }, (err) => {
      if (err) { log(`cannot open ${path}: ${err.message}`); port = null; retry(); return }
      log(`opened ${path}, waiting for the Uno to boot…`)   // opening the port resets the Uno
      if (FLUSH_MS) flushTimer = setInterval(() => port?.isOpen && port.write('\n'), FLUSH_MS)
    })

    port.pipe(new ReadlineParser({ delimiter: '\n' })).on('data', (raw) => {
      const line = raw.trim()
      if (!line) return
      log('uno:', line)
      if (line === 'ready') { resetQueue(); setStatus('online') }
      else if (line.startsWith('err dfplayer not found')) setStatus('offline')
      onReply(line)
      if (client.connected) client.publish(topic('event'), line)
    })

    port.on('close', () => {
      log(`${path} closed`)
      clearInterval(flushTimer)
      resetQueue()
      port = null
      setStatus('offline')
      retry()
    })
    port.on('error', (err) => log('serial:', err.message))
  }

  connectSerial()

  return function stop() {
    stopped = true
    clearTimeout(retryTimer)
    clearInterval(flushTimer)
    if (port?.isOpen) port.close()
    if (client.connected) client.publish(topic('status'), 'offline', { retain: true })
    client.end()
  }
}

// Starts the bridge with the dev server, so `npm run dev` is still the only command.
export function serialBridgePlugin(options) {
  return {
    name: 'serial-bridge',
    apply: 'serve',
    configureServer(server) {
      const stop = startSerialBridge(options)
      server.httpServer?.on('close', stop)
      process.on('exit', stop)
    },
  }
}
