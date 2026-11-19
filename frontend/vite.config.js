import { resolve } from 'node:path'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig } from 'vite'
import { mosquittoPlugin } from './server/mosquitto.js'
import { serialBridgePlugin } from './server/serial-bridge.js'
import { signalingPlugin } from './server/signaling.js'

export default defineConfig({
  // The phone isn't localhost, so it needs HTTPS to be allowed to use its camera.
  // Mosquitto carries vibration and sound; the serial bridge passes sound on to the Arduino Uno.
  plugins: [basicSsl(), signalingPlugin(), mosquittoPlugin(), serialBridgePlugin({ id: 'uno-01' })],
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
