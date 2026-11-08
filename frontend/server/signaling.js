// Relays messages between the phone ("camera") and the laptop ("viewer"). They need it to
// set up the video connection, and it also carries the camera controls.
// The video itself goes directly from the phone to the laptop.

import os from 'node:os'
import { WebSocket, WebSocketServer } from 'ws'

const PATH = '/signal'
const OTHER = { camera: 'viewer', viewer: 'camera' }

// Close code telling a client it was replaced, so it doesn't reconnect and fight the new one.
const REPLACED = 4000

function send(socket, message) {
  if (socket?.readyState !== WebSocket.OPEN) return
  socket.send(typeof message === 'string' ? message : JSON.stringify(message))
}

// The addresses a phone on the same network can use to reach this computer.
function phoneUrls(port) {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .map((address) => `https://${address.address}:${port}/camera.html`)
}

export function attachSignaling(httpServer) {
  const sockets = new WebSocketServer({ noServer: true })
  const peers = { camera: null, viewer: null }

  function join(role, socket) {
    peers[role]?.close(REPLACED, 'Opened somewhere else')
    peers[role] = socket
    const other = OTHER[role]

    socket.on('message', (data) => send(peers[other], data.toString()))
    socket.on('close', () => {
      if (peers[role] !== socket) return
      peers[role] = null
      send(peers[other], { type: 'peer', connected: false })
    })

    send(socket, { type: 'peer', connected: peers[other]?.readyState === WebSocket.OPEN })
    send(peers[other], { type: 'peer', connected: true })
    if (role === 'viewer') send(socket, { type: 'phone-urls', urls: phoneUrls(httpServer.address().port) })
  }

  httpServer.on('upgrade', (request, socket, head) => {
    const { pathname, searchParams } = new URL(request.url, 'https://localhost')
    if (pathname !== PATH) return // Vite's own hot-reload socket
    const role = searchParams.get('role')
    if (!Object.hasOwn(OTHER, role)) {
      socket.destroy()
      return
    }
    sockets.handleUpgrade(request, socket, head, (client) => join(role, client))
  })
}

// Runs the relay inside the Vite dev server, so `npm run dev` starts everything.
export function signalingPlugin() {
  const attach = (server) => {
    if (server.httpServer) attachSignaling(server.httpServer)
  }
  return { name: 'signaling', configureServer: attach, configurePreviewServer: attach }
}
