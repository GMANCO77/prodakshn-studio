import { spawn } from 'node:child_process'
import { devNull } from 'node:os'
import { StringDecoder } from 'node:string_decoder'

const defaultOutputLimit = 32 * 1024
const maximumOutputLimit = 128 * 1024

export function runHealthCommand(executable, args, { signal, keepLine, maxOutputBytes = defaultOutputLimit } = {}) {
  if (signal?.aborted) return Promise.resolve({ failure: 'command_aborted' })
  return new Promise(resolve => {
    const env = {
      PATH: process.env.PATH || '/usr/bin:/bin', LC_ALL: 'C', LANG: 'C',
      GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull
    }
    let child
    try {
      child = spawn(executable, args, { env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ failure: 'command_spawn_failed', systemCode: error.code })
      return
    }
    let failure
    const stdout = []
    const stderr = []
    const decoder = new StringDecoder('utf8')
    let pending = ''
    let bytes = 0
    function stop(code, systemCode) {
      if (failure) return
      failure = { failure: code, systemCode }
      child.kill('SIGKILL')
    }
    const abort = () => stop('command_aborted')
    const streamError = error => stop('command_io_failed', error.code)

    function append(chunk, destination, filter) {
      if (failure) return
      bytes += chunk.length
      if (bytes > Math.min(maxOutputBytes, maximumOutputLimit)) {
        stop('command_output_limit')
        return
      }
      if (!filter) {
        destination.push(chunk)
        return
      }
      const lines = (pending + decoder.write(chunk)).split('\n')
      pending = lines.pop()
      for (const line of lines) if (filter(line)) destination.push(line)
    }
    child.stdout.on('data', chunk => append(chunk, stdout, keepLine))
    child.stderr.on('data', chunk => append(chunk, stderr))
    child.stdout.once('error', streamError)
    child.stderr.once('error', streamError)
    child.once('error', error => { failure ??= { failure: 'command_spawn_failed', systemCode: error.code } })
    child.once('close', (exitCode, exitSignal) => {
      signal?.removeEventListener('abort', abort)
      if (failure) {
        resolve(failure)
        return
      }
      if (keepLine) {
        pending += decoder.end()
        if (keepLine(pending)) stdout.push(pending)
      }
      resolve({
        exitCode, exitSignal,
        stdout: keepLine ? stdout.join('\n') : Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8')
      })
    })
    signal?.addEventListener('abort', abort, { once: true })
  })
}
