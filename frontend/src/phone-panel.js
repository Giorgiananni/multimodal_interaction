// The phone camera controls in the remote view. Phones differ in what they allow,
// so the panel only shows the controls this camera reports.

const CONTROLS = [
  { key: 'zoom', label: 'Zoom' },
  { key: 'focusMode', label: 'Focus' },
  { key: 'focusDistance', label: 'Focus distance', manualOf: 'focusMode' },
  { key: 'exposureMode', label: 'Exposure' },
  { key: 'exposureCompensation', label: 'Exposure compensation' },
  { key: 'exposureTime', label: 'Exposure time', manualOf: 'exposureMode' },
  { key: 'iso', label: 'ISO', manualOf: 'exposureMode' },
  { key: 'whiteBalanceMode', label: 'White balance' },
  { key: 'colorTemperature', label: 'Colour temperature', manualOf: 'whiteBalanceMode' },
  { key: 'torch', label: 'Torch' },
]

const FORMATS = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
]
const FRAME_RATE = 30

// What "lock" switches to manual, keeping the value the camera is using right now.
const LOCKS = [
  { mode: 'focusMode', values: ['focusDistance'] },
  { mode: 'exposureMode', values: ['exposureTime', 'iso'] },
  { mode: 'whiteBalanceMode', values: ['colorTemperature'] },
]

const rounded = (value, unit = '') => (value === undefined ? undefined : `${Math.round(value)}${unit}`)

const STATS = [
  ['Delay (capture to screen)', (s) => rounded(s.delayMs, ' ms')],
  ['Camera', (s) => rounded(s.cameraFps, ' fps')],
  ['Sent', (s) => rounded(s.sentFps, ' fps')],
  ['Received', (s) => rounded(s.receivedFps, ' fps')],
  ['Size sent', (s) => s.sentSize],
  ['Size received', (s) => s.receivedSize],
  ['Limited by', (s) => s.limitedBy],
  ['Bitrate', (s) => (s.mbps === undefined ? undefined : `${s.mbps.toFixed(1)} Mbps`)],
  ['Network round trip', (s) => rounded(s.roundTripMs, ' ms')],
  ['Jitter buffer', (s) => rounded(s.bufferMs, ' ms')],
  ['Packets lost', (s) => s.packetsLost],
  ['Codec', (s) => s.codec],
  ['Encoder', (s) => s.encoder],
  ['Decoder', (s) => s.decoder],
]

export function createPhonePanel(panel, send) {
  panel.innerHTML = `
    <h2>Phone camera</h2>
    <p class="phone-state" id="phone-state"></p>
    <ul class="phone-urls" id="phone-urls"></ul>
    <div id="phone-controls" hidden>
      <label class="phone-row">Camera <select id="phone-camera"></select></label>
      <label class="phone-row">Resolution <select id="phone-format"></select></label>
      <div id="phone-settings"></div>
      <div class="phone-buttons">
        <button id="phone-lock" type="button">Lock focus, exposure, white balance</button>
        <button id="phone-auto" type="button">Back to automatic</button>
      </div>
      <p class="phone-error" id="phone-error" hidden></p>
      <h3>Connection</h3>
      <dl class="phone-stats" id="phone-stats"></dl>
    </div>
  `
  const state = panel.querySelector('#phone-state')
  const urls = panel.querySelector('#phone-urls')
  const controls = panel.querySelector('#phone-controls')
  const cameraSelect = panel.querySelector('#phone-camera')
  const formatSelect = panel.querySelector('#phone-format')
  const settingsBox = panel.querySelector('#phone-settings')
  const errorText = panel.querySelector('#phone-error')
  const statsList = panel.querySelector('#phone-stats')

  let status = null
  let builtFor = '' // the capabilities the sliders were built for
  let rows = {}

  cameraSelect.addEventListener('change', () => send({ type: 'select-camera', deviceId: cameraSelect.value }))
  formatSelect.addEventListener('change', () => {
    const [width, height] = formatSelect.value.split('x').map(Number)
    send({ type: 'set-format', format: { width, height, frameRate: FRAME_RATE } })
  })

  panel.querySelector('#phone-lock').addEventListener('click', () => {
    const values = {}
    for (const { mode, values: keep } of LOCKS) {
      if (!status.capabilities[mode]?.includes('manual')) continue
      values[mode] = 'manual'
      for (const key of keep) if (key in status.settings) values[key] = status.settings[key]
    }
    send({ type: 'control', values })
  })

  panel.querySelector('#phone-auto').addEventListener('click', () => {
    const values = {}
    for (const { mode } of LOCKS) if (status.capabilities[mode]?.includes('continuous')) values[mode] = 'continuous'
    send({ type: 'control', values })
  })

  function buildRow({ key, label }, capability) {
    const row = document.createElement('label')
    row.className = 'phone-row'
    row.textContent = label
    const sendValue = (value) => send({ type: 'control', values: { [key]: value } })
    let input
    let output = null

    if (capability === true || (Array.isArray(capability) && typeof capability[0] === 'boolean')) {
      input = document.createElement('input')
      input.type = 'checkbox'
      input.addEventListener('change', () => sendValue(input.checked))
    } else if (Array.isArray(capability)) {
      input = document.createElement('select')
      input.append(...capability.map((value) => new Option(value, value)))
      input.addEventListener('change', () => sendValue(input.value))
    } else {
      input = document.createElement('input')
      input.type = 'range'
      input.min = capability.min
      input.max = capability.max
      input.step = capability.step || 'any'
      output = document.createElement('output')
      input.addEventListener('input', () => {
        output.textContent = formatNumber(Number(input.value))
        sendValue(Number(input.value))
      })
    }

    row.append(input)
    if (output) row.append(output)
    return { row, input, output }
  }

  function buildControls(capabilities) {
    rows = {}
    settingsBox.replaceChildren()
    for (const control of CONTROLS) {
      const capability = capabilities[control.key]
      if (capability === undefined || capability === false || isEmpty(capability)) continue
      rows[control.key] = { ...buildRow(control, capability), control }
      settingsBox.append(rows[control.key].row)
    }
  }

  function showValues(settings) {
    for (const [key, { row, input, output, control }] of Object.entries(rows)) {
      row.hidden = Boolean(control.manualOf) && settings[control.manualOf] !== 'manual'
      // Don't move a control while it's being used.
      if (input.matches(':active') || settings[key] === undefined) continue
      if (input.type === 'checkbox') input.checked = settings[key]
      else input.value = settings[key]
      if (output) output.textContent = formatNumber(settings[key])
    }
  }

  return {
    setVisible(visible) {
      panel.hidden = !visible
    },
    setConnected(connected) {
      state.textContent = connected ? 'Phone connected.' : 'Open this address in Firefox on the phone, on the same network:'
      urls.hidden = connected
      if (!connected) {
        controls.hidden = true
        status = null
      }
    },
    setUrls(list) {
      urls.replaceChildren(
        ...list.map((url) => {
          const item = document.createElement('li')
          item.textContent = url
          return item
        }),
      )
    },
    showStats(stats) {
      statsList.replaceChildren(
        ...STATS.flatMap(([label, read]) => {
          const value = read(stats)
          if (value === undefined || value === null) return []
          const term = document.createElement('dt')
          term.textContent = label
          const detail = document.createElement('dd')
          detail.textContent = value
          return [term, detail]
        }),
      )
    },
    update(newStatus) {
      status = newStatus
      controls.hidden = false

      cameraSelect.replaceChildren(
        ...status.cameras.map(({ deviceId, label }) => new Option(label, deviceId, false, deviceId === status.deviceId)),
      )

      const { width, height } = status.settings
      const longSide = Math.max(width, height)
      const shortSide = Math.min(width, height)
      const current = `${longSide}x${shortSide}`
      const options = FORMATS.filter((format) => format.width <= maxSize(status.capabilities)).map(
        (format) => `${format.width}x${format.height}`,
      )
      if (!options.includes(current)) options.push(current)
      formatSelect.replaceChildren(...options.map((value) => new Option(value.replace('x', ' × '), value, false, value === current)))

      const signature = JSON.stringify(CONTROLS.map(({ key }) => status.capabilities[key]))
      if (signature !== builtFor) {
        builtFor = signature
        buildControls(status.capabilities)
      }
      showValues(status.settings)

      errorText.hidden = !status.error
      errorText.textContent = status.error
    },
  }
}

const isEmpty = (capability) =>
  Array.isArray(capability) ? capability.length === 0 : typeof capability === 'object' && capability.max === capability.min

const maxSize = ({ width, height }) => Math.max(width?.max ?? Infinity, height?.max ?? 0)

const formatNumber = (value) => String(Math.round(value * 100) / 100)
