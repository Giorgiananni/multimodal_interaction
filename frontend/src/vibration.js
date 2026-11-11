import mqtt from "mqtt";

const BROKER_URL = `ws://${location.hostname}:9001`;
const DEVICES = ["core2-01"];                       // must match DEVICE_ID in the sketch
const PATTERNS = ["short", "long", "double", "triple", "strong"];

export function setupVibration(root) {
  const client = mqtt.connect(BROKER_URL);
  const online = {};                                // deviceId -> true/false (missing = unknown = offline)

  root.innerHTML = `
    <span class="vib-status" id="vib-status">Connecting…</span>
    <label>Device
      <select id="vib-device">
        ${DEVICES.map((d) => `<option value="${d}">${d}</option>`).join("")}
      </select>
    </label>
    <div class="vib-buttons">
      ${PATTERNS.map((p) => `<button type="button" data-pattern="${p}">${p}</button>`).join("")}
    </div>
    <div class="vib-tap">
      <button type="button" id="vib-tap-btn">make yourself felt</button>
      <span id="vib-tap-hint" hidden>hold SPACE to vibrate · ESC to stop</span>
    </div>
  `;

  const statusEl = root.querySelector("#vib-status");
  const deviceEl = root.querySelector("#vib-device");
  const buttons = root.querySelectorAll("button[data-pattern]");
  const tapBtn = root.querySelector("#vib-tap-btn");
  const tapHint = root.querySelector("#vib-tap-hint");

  function render() {
    const id = deviceEl.value;
    const brokerUp = client.connected;
    const deviceUp = brokerUp && online[id] === true;
    statusEl.textContent = !brokerUp
      ? "Broker: disconnected"
      : `Broker: connected · ${id}: ${deviceUp ? "online" : "offline"}`;
    statusEl.dataset.state = deviceUp ? "online" : "offline";
    buttons.forEach((b) => { b.disabled = !deviceUp; });
    tapBtn.disabled = !deviceUp;
    if (!deviceUp && tapMode) setTapMode(false);  
  }

  client.on("connect", () => {
    client.subscribe("vibration/+/status");         // retained: the current state arrives immediately
    render();
  });
  client.on("close", () => {
    Object.keys(online).forEach((id) => { online[id] = false; });
    render();
  });
  client.on("error", (e) => { console.error(e); render(); });

  client.on("message", (topic, payload) => {
    const [, id, kind] = topic.split("/");          // vibration/<id>/status
    if (kind !== "status") return;
    online[id] = payload.toString() === "online";
    render();
  });

  deviceEl.addEventListener("change", render);

  let lastSent = 0;
  const MIN_GAP_MS = 300;

  // Reusable from the rest of the app, e.g. vibration.vibrate("short")
  function vibrate(pattern, deviceId = deviceEl.value) {
    const now = performance.now();
    if (!client.connected || online[deviceId] !== true || now - lastSent < MIN_GAP_MS) return;
    lastSent = now;
    client.publish(`vibration/${deviceId}/trigger`, pattern);
  }

  root.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-pattern]");
    if (btn) vibrate(btn.dataset.pattern);
  });

  // ---- Live hold/tap mode ----
  let tapMode = false;
  let spaceHeld = false;

  function sendHold(state, deviceId = deviceEl.value) {   // state: "down" | "up"
    if (!client.connected || online[deviceId] !== true) return;
    client.publish(`vibration/${deviceId}/trigger`, state, { qos: 0 });
  }

  function releaseHold() {
    if (!spaceHeld) return;
    spaceHeld = false;
    sendHold("up");
    tapBtn.classList.remove("pulse");
  }

  function setTapMode(on) {
    if (!on) releaseHold();                // never leave the motor running
    tapMode = on;
    tapBtn.classList.toggle("active", on);
    tapBtn.textContent = on ? "Make yourself felt (ON)" : "Make yourself felt";
    tapHint.hidden = !on;
    if (on) document.activeElement?.blur();
  }

  tapBtn.addEventListener("click", () => setTapMode(!tapMode));

  window.addEventListener("keydown", (e) => {
    if (!tapMode) return;
    if (e.code === "Escape") { setTapMode(false); return; }
    if (e.code === "Space") {
      e.preventDefault();
      if (e.repeat || spaceHeld) return;   // ignore auto-repeat while held
      spaceHeld = true;
      sendHold("down");
      tapBtn.classList.add("pulse");
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      if (tapMode) e.preventDefault();
      releaseHold();
    }
  });

  window.addEventListener("blur", () => setTapMode(false));   // tab lost focus: release and disarm

  render();
  return { vibrate };
}
