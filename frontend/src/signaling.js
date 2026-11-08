// Connection to the relay in server/signaling.js. Reconnects by itself, for example
// when the phone's Wi-Fi drops or the dev server restarts.

const RETRY_MS = 1000
const REPLACED = 4000

export function connectSignaling(role, onMessage, onClosed) {
  let socket = null
  let stopped = false

  function open() {
    socket = new WebSocket(`wss://${location.host}/signal?role=${role}`)
    socket.addEventListener('message', (event) => onMessage(JSON.parse(event.data)))
    socket.addEventListener('close', (event) => {
      onClosed?.(event.code === REPLACED)
      if (stopped || event.code === REPLACED) return
      setTimeout(open, RETRY_MS)
    })
  }
  open()

  return {
    send(message) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    },
    close() {
      stopped = true
      socket.close()
    },
  }
}
