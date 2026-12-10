import { spawn } from 'node:child_process'
import { MediaProbeError } from './errors.mjs'

function spawnError(error) {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return 'FFPROBE_NOT_FOUND'
  if (error.code === 'EACCES' || error.code === 'EPERM') return 'FFPROBE_NOT_EXECUTABLE'
  return 'FFPROBE_FAILED'
}

export function runFFprobe(executable, args, { timeoutMs, maxOutputBytes, signal }) {
  if (signal?.aborted) return Promise.reject(new MediaProbeError('FFPROBE_ABORTED'))
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(executable, args, {
        shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      reject(new MediaProbeError(spawnError(error), { systemCode: error.code }))
      return
    }
    const stdout = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let failure
    function stop(code, systemCode) {
      if (failure) return
      failure = new MediaProbeError(code, { systemCode })
      stdout.length = 0
      child.kill('SIGKILL')
    }
    const abort = () => stop('FFPROBE_ABORTED')
    const timer = setTimeout(() => stop('FFPROBE_TIMEOUT'), timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })

    child.stdout?.on('data', chunk => {
      if (failure) return
      stdoutBytes += chunk.length
      if (stdoutBytes > maxOutputBytes) stop('FFPROBE_OUTPUT_TOO_LARGE')
      else stdout.push(chunk)
    })
    child.stderr?.on('data', chunk => {
      stderrBytes += chunk.length
      if (stderrBytes > maxOutputBytes) stop('FFPROBE_OUTPUT_TOO_LARGE')
    })
    const streamError = error => stop('FFPROBE_FAILED', error.code)
    child.stdout?.once('error', streamError)
    child.stderr?.once('error', streamError)
    child.once('error', error => {
      failure ??= new MediaProbeError(spawnError(error), { systemCode: error.code })
    })
    child.once('close', exitCode => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (failure) reject(failure)
      else if (exitCode !== 0) reject(new MediaProbeError('FFPROBE_FAILED', { exitCode }))
      else resolve(Buffer.concat(stdout, stdoutBytes).toString('utf8'))
    })
  })
}
