import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { spawn } from 'node:child_process'    
import { existsSync } from 'node:fs'
import { startSerialBridge } from './serial-bridge.js'

//look for mosquitto.exe
function findMosquitto() {                                   
  const candidates = [
    process.env.MOSQUITTO_PATH,                              // custom location, if set
    'C:\\Program Files\\mosquitto\\mosquitto.exe',           // Windows default
    '/opt/homebrew/sbin/mosquitto',                          // macOS (Apple silicon)
    '/usr/local/sbin/mosquitto',                             // macOS (Intel)
    '/usr/sbin/mosquitto',                                   // Linux
  ]
  return candidates.find((p) => p && existsSync(p)) ?? 'mosquitto'   // last resort: look in PATH
}

//start moquitto plugin with the server and stop it when the server is closed
function mosquitto() {
  const exe = findMosquitto()    
  let proc = null

  const stop = () => {
    if (proc && !proc.killed) proc.kill()
    proc = null
  }

  return {
    name: 'mosquitto',
    apply: 'serve',                                  
    configureServer(server) {
      proc = spawn(exe, ['-c', 'mosquitto.conf', '-v'], { stdio: 'inherit' })

      proc.on('error', (err) => console.error('[mosquitto] non parte:', err.message))
      proc.on('exit', (code) => console.log(`[mosquitto] terminato (codice ${code})`))

      server.httpServer?.on('close', stop)
      process.on('SIGINT', () => { stop(); process.exit() })   // Ctrl+C
      process.on('exit', stop)
    },
  }
}

//forward MQTT sound commands to the Uno over USB serial (see serial-bridge.js)
function serialBridge(options) {
  return {
    name: 'serial-bridge',
    apply: 'serve',
    configureServer(server) {
      const stop = startSerialBridge(options)
      server.httpServer?.on('close', stop)
      process.on('exit', stop)
    },
  }
}

export default defineConfig({
  build: {                                           
    rollupOptions: {                                 
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        remote: resolve(import.meta.dirname, 'remote.html'),
        projector: resolve(import.meta.dirname, 'projector.html'),
      },
    },
  },
  plugins: [mosquitto(), serialBridge({ id: 'uno-01' })],
})