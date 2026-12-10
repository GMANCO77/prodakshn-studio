const lineLimit = 4096
const outputLimit = 512 * 1024
const eventLimit = 1024

const toolCommands = {
  'ffprobe-image': ['ffprobe', 'ffprobe <image metadata>'],
  'ffprobe-video': ['ffprobe', 'ffprobe <video metadata>'],
  'ffmpeg-frame': ['ffmpeg', 'ffmpeg <face detection frame>'],
  swiftc: ['swiftc', 'swiftc <face detector>'],
  vision: ['vision', 'faces <frames>'],
  cut: ['python', 'python tools/render_cut.py <cut> --out <output>'],
  remotion: ['remotion', 'remotion render <composition> <output>']
}

// Split bytes before decoding so neither UTF-8 nor a secret split across chunks
// can produce partial log records. An overlong line is discarded in its entirety.
function listen(readable, budget, maxLine, onLine) {
  if (!readable) return
  let parts = []
  let size = 0
  let discard = false

  function add(part) {
    if (discard || !part.length) return
    size += part.length
    if (size > maxLine) {
      budget.oversized++
      discard = true
      parts = []
    } else {
      parts.push(part)
    }
  }

  function finishLine() {
    if (!discard && size) onLine(Buffer.concat(parts, size).toString('utf8'))
    parts = []
    size = 0
    discard = false
  }

  readable.on('data', chunk => {
    const data = chunk.subarray(0, budget.remaining)
    budget.remaining -= data.length
    if (data.length < chunk.length) budget.truncated = true
    let start = 0
    for (let i = 0; i < data.length; i++) {
      if (data[i] !== 10 && data[i] !== 13) continue
      add(data.subarray(start, i))
      finishLine()
      start = i + 1
    }
    add(data.subarray(start))
  })
  readable.once('end', () => {
    if (!budget.truncated && budget.remaining > 0) finishLine()
  })
  readable.on('error', () => { budget.truncated = true })
}

export function captureProcessLogs(child, log, context, onLine) {
  const budget = { remaining: outputLimit, oversized: 0, truncated: false }
  let lines = 0
  for (const stream of ['stdout', 'stderr']) {
    listen(child[stream], budget, lineLimit, line => {
      onLine(line)
      if (lines < eventLimit) {
        lines++
        log.emit('DEBUG', 'render.process.output', { context, attributes: { process: 'python', stream, line } })
      } else {
        budget.truncated = true
      }
    })
  }
  return () => {
    if (budget.remaining === 0 || budget.oversized || budget.truncated) {
      log.emit('WARN', 'render.process.output_truncated', {
        context, attributes: { process: 'python', bytes: outputLimit - budget.remaining, oversized_lines: budget.oversized, truncated: true }
      })
    }
  }
}

export function captureToolLifecycle(pipe, log, context) {
  const budget = { remaining: 128 * 1024, oversized: 0, truncated: false }
  listen(pipe, budget, 512, line => {
    let record
    try { record = JSON.parse(line) } catch { return }
    if (typeof record?.process !== 'string' || !Object.hasOwn(toolCommands, record.process) ||
        !Number.isSafeInteger(record.index) || record.index < 1) return
    const [process, command] = toolCommands[record.process]
    const attributes = { process, command, process_index: record.index }
    if (record.phase === 'started') {
      log.emit('DEBUG', 'render.process.started', { context, attributes })
    } else if (record.phase === 'exited') {
      attributes.exit_code = record.exit_code
      attributes.signal = record.signal
      const durationMs = record.duration_ms
      log.emit('DEBUG', 'render.process.exited', { context, durationMs, attributes })
      if (record.code || record.signal || record.exit_code) {
        log.emit('WARN', 'render.process.failed', {
          context, durationMs, attributes, error: { code: record.code, message: 'Render process failed' }
        })
      }
    }
  })
  return () => {
    if (budget.remaining === 0 || budget.oversized || budget.truncated) {
      log.emit('WARN', 'render.process.output_truncated', {
        context, attributes: { process: 'python', oversized_lines: budget.oversized, truncated: true }
      })
    }
  }
}
