// Starts the Mosquitto broker together with the dev server and stops it again, so
// `npm run dev` is still the only command. The vibration device talks to it (see mosquitto.conf).
// Based on Giorgia's plugin from frontend_vibration.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const CONFIG = resolve(import.meta.dirname, '..', 'mosquitto.conf')

function findMosquitto() {
  const candidates = [
    process.env.MOSQUITTO_PATH, // a custom location, if set
    'C:\\Program Files\\mosquitto\\mosquitto.exe', // Windows
    '/opt/homebrew/sbin/mosquitto', // macOS (Apple silicon)
    '/usr/local/sbin/mosquitto', // macOS (Intel)
    '/usr/sbin/mosquitto', // Linux
  ]
  return candidates.find((path) => path && existsSync(path)) ?? 'mosquitto' // or on the PATH
}

export function mosquittoPlugin() {
  let broker = null
  const stop = () => {
    if (broker && !broker.killed) broker.kill()
    broker = null
  }

  return {
    name: 'mosquitto',
    apply: 'serve',
    configureServer(server) {
      broker = spawn(findMosquitto(), ['-c', CONFIG], { stdio: 'inherit' })
      broker.on('error', (error) => {
        broker = null
        console.warn(
          `[mosquitto] Couldn't start it (${error.code ?? error.message}). Vibration won't work until ` +
            'Mosquitto is installed: https://mosquitto.org/download/ (or set MOSQUITTO_PATH).',
        )
      })
      broker.on('exit', (code) => {
        if (broker === null) return
        broker = null
        if (code)
          console.warn(
            `[mosquitto] Stopped (exit code ${code}). If the Mosquitto Windows service is running, it ` +
              'already uses the ports: stop it with "Stop-Service mosquitto" in an admin PowerShell.',
          )
      })
      server.httpServer?.on('close', stop)
      process.on('exit', stop)
      process.once('SIGINT', () => {
        stop()
        process.exit()
      })
    },
  }
}
