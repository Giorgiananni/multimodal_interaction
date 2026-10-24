// Messages between the remote view and the projector view.
// Both run in the same browser for now, so a BroadcastChannel is enough.
// Later this becomes a WebSocket to a small server; the rest of the app
// only uses send() and onMessage(), so nothing else has to change.

const channel = new BroadcastChannel('multimodal-table')

export function send(message) {
  channel.postMessage(message)
}

export function onMessage(handler) {
  channel.addEventListener('message', (event) => handler(event.data))
}
