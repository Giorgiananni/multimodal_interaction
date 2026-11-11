import mqtt from "mqtt";

// Sound playback on the Arduino Uno + DFPlayer, through the serial bridge in vite.config.js.
const BROKER_URL = `ws://${location.hostname}:9001`;
const DEVICE = "uno-01";                            // must match the id given to serialBridge() in vite.config.js

// Track number on the SD card (0001.mp3, 0002.mp3, …) -> button label
const TRACKS = [
  { track: 1, label: "Sound 1" },
  { track: 2, label: "Sound 2" },
  { track: 3, label: "Sound 3" },
  { track: 4, label: "Sound 4" },
  { track: 5, label: "Sound 5" },
];
const DEFAULT_VOLUME = 20;                          // 0-30, same as DEFAULT_VOLUME in dfplayer_serial.ino
const DEFAULT_DRAW_TRACK = 1;                       // looped while drawing; 0 = off

// While drawing
const GRACE_MS = 250;        // keep looping this long after the pen lifts, so lifting between letters doesn't stutter
const HEARTBEAT_MS = 500;    // "alive" interval; the Uno stops the loop by itself after 1.5 s without one

export function setupSound(root) {
  const client = mqtt.connect(BROKER_URL);
  const topic = (kind) => `sound/${DEVICE}/${kind}`;
  let online = false;

  root.innerHTML = `
    <span class="vib-status" id="snd-status">Connecting…</span>
    <label>While drawing
      <select id="snd-draw-track">
        <option value="0">off</option>
        ${TRACKS.map((t) => `<option value="${t.track}" ${t.track === DEFAULT_DRAW_TRACK ? "selected" : ""}>${t.label}</option>`).join("")}
      </select>
    </label>
    <div class="vib-buttons">
      ${TRACKS.map((t) => `<button type="button" data-track="${t.track}">${t.label}</button>`).join("")}
      <button type="button" data-command="stop">Stop</button>
    </div>
    <label>Volume
      <input type="range" id="snd-volume" min="0" max="30" value="${DEFAULT_VOLUME}" />
    </label>
    <span class="snd-event" id="snd-event"></span>
  `;

  const statusEl = root.querySelector("#snd-status");
  const eventEl = root.querySelector("#snd-event");
  const volumeEl = root.querySelector("#snd-volume");
  const drawTrackEl = root.querySelector("#snd-draw-track");
  const controls = root.querySelectorAll("button, input, select");

  function render() {
    statusEl.textContent = !client.connected
      ? "Broker: disconnected"
      : `Sound (${DEVICE}): ${online ? "online" : "offline"}`;
    statusEl.dataset.state = client.connected && online ? "online" : "offline";
    controls.forEach((el) => { el.disabled = !(client.connected && online); });
  }

  client.on("connect", () => {
    client.subscribe([topic("status"), topic("event")]);   // status is retained: arrives immediately
    render();
  });
  client.on("close", () => { online = false; render(); });
  client.on("error", (e) => { console.error(e); render(); });

  client.on("message", (t, payload) => {
    const text = payload.toString();
    if (t === topic("status")) {
      online = text === "online";
      if (online) send(`vol ${volumeEl.value}`);   // the Uno resets to its default when reconnected
      else drawLoop.reset();
      render();
    } else if (t === topic("event")) {
      eventEl.textContent = text;
      eventEl.dataset.kind = text.startsWith("err") ? "error" : "info";
    }
  });

  function send(command) {
    if (!client.connected || !online) return;
    client.publish(topic("command"), command);
  }
  const play = (track) => { drawLoop.reset(); send(`play ${track}`); };

  root.addEventListener("click", (event) => {
    const btn = event.target.closest("button");
    if (!btn) return;
    if (btn.dataset.track) play(btn.dataset.track);
    else if (btn.dataset.command) { drawLoop.reset(); send(btn.dataset.command); }
  });

  volumeEl.addEventListener("change", () => send(`vol ${volumeEl.value}`));

  // ---- Loop a sound while the user is drawing ----
  const drawLoop = (() => {
    let strokes = 0;          // pens currently down (more than one with multi-touch)
    let playing = false;
    let heartbeat = null;
    let graceTimer = null;

    function stopNow() {
      clearTimeout(graceTimer); graceTimer = null;
      clearInterval(heartbeat); heartbeat = null;
      if (playing) send("stop");
      playing = false;
    }

    return {
      start() {
        strokes++;
        clearTimeout(graceTimer); graceTimer = null;   // pen down again within the grace period: keep looping
        const track = Number(drawTrackEl.value);
        if (playing || !track || !online) return;
        send(`loop ${track}`);
        playing = true;
        heartbeat = setInterval(() => send("alive"), HEARTBEAT_MS);
      },
      end() {
        strokes = Math.max(0, strokes - 1);
        if (strokes > 0 || !playing || graceTimer) return;
        graceTimer = setTimeout(stopNow, GRACE_MS);
      },
      stopNow,
      reset() { strokes = 0; stopNow(); },
    };
  })();

  drawTrackEl.addEventListener("change", () => drawLoop.reset());
  // Tab hidden or closed mid-stroke: stop straight away (the Uno's heartbeat timeout covers a crash)
  document.addEventListener("visibilitychange", () => { if (document.hidden) drawLoop.reset(); });
  window.addEventListener("pagehide", () => drawLoop.reset());

  render();
  return {
    play,
    send,
    startDrawing: drawLoop.start,   // call when a stroke begins
    stopDrawing: drawLoop.end,      // call when a stroke ends
  };
}
