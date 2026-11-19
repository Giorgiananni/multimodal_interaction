import { resolve } from 'node:path'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig } from 'vite'
import { mosquittoPlugin } from './server/mosquitto.js'
import { signalingPlugin } from './server/signaling.js'

export default defineConfig({
  // The phone isn't localhost, so it needs HTTPS to be allowed to use its camera.
  plugins: [basicSsl(), signalingPlugin(), mosquittoPlugin()],
  server: {
    host: true,
    // The page reaches Mosquitto's WebSocket port through here, so it works over HTTPS.
    proxy: { '/mqtt': { target: 'ws://127.0.0.1:9001', ws: true } },
  },
  preview: { host: true },
  input: {
    main: resolve(import.meta.dirname, 'index.html'),
    remote: resolve(import.meta.dirname, 'remote.html'),
    projector: resolve(import.meta.dirname, 'projector.html'),
    camera: resolve(import.meta.dirname, 'camera.html'),
  },
})
