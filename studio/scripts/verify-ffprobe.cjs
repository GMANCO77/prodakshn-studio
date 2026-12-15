const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { basename, isAbsolute, join } = require('node:path')
const lock = require('./ffprobe-lock.json')

function verifyFFprobe(resource, platform, arch) {
  if (!resource || !isAbsolute(resource) || basename(resource) !== 'ffprobe') {
    throw new Error('Set STUDIO_FFPROBE_RESOURCE_DIR to an absolute staged ffprobe directory.')
  }
  const target = platform + '-' + arch
  const binaries = { 'win32-x64': ['ffprobe.exe', 'ffmpeg.exe'], 'darwin-arm64': ['ffprobe', 'ffmpeg'] }[target]
  const archive = 'ffmpeg-' + lock.version + '.tar.xz'
  const read = file => readFileSync(join(resource, file))
  const hash = file => createHash('sha256').update(read(file)).digest('hex')
  if (!binaries || read('target.txt').toString().trim() !== target) throw new Error('FFmpeg target does not match ' + target)
  const expected = binaries.map(binary => hash(binary) + '  ' + binary).join('\n')
  if (read('SHA256SUMS').toString().trim() !== expected) throw new Error('FFmpeg or FFprobe binary SHA-256 mismatch')
  if (hash('source/' + archive) !== lock.sourceSha256) throw new Error('FFprobe source SHA-256 mismatch')
  for (const file of ['COPYING.LGPLv2.1', 'NOTICE.txt', 'build-info.txt', 'source/' + archive + '.asc',
    'source/signing-key.asc', 'source/stage-ffprobe.sh', 'source/ffprobe-lock.json']) {
    if (!read(file).length) throw new Error('Empty FFprobe distribution file: ' + file)
  }
}

module.exports = { verifyFFprobe }
