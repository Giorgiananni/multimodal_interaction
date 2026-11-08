import { resolve } from 'node:path'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig } from 'vite'
import { signalingPlugin } from './server/signaling.js'

export default defineConfig({
  // The phone isn't localhost, so it needs HTTPS to be allowed to use its camera.
  plugins: [basicSsl(), signalingPlugin()],
  server: { host: true },
  preview: { host: true },
  input: {
    main: resolve(import.meta.dirname, 'index.html'),
    remote: resolve(import.meta.dirname, 'remote.html'),
    projector: resolve(import.meta.dirname, 'projector.html'),
    camera: resolve(import.meta.dirname, 'camera.html'),
  },
})
