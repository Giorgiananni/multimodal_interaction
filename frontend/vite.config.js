import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  input: {
    main: resolve(import.meta.dirname, 'index.html'),
    remote: resolve(import.meta.dirname, 'remote.html'),
    projector: resolve(import.meta.dirname, 'projector.html'),
  },
})
