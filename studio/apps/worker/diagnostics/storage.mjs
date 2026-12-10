import { constants } from 'node:fs'
import { lstat, mkdir, open, opendir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

const ownedName = /^worker-(\d{4}-\d{2}-\d{2})-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-\d{8}\.jsonl$/
const fileCountLimit = 1024
const dayMs = 24 * 60 * 60 * 1000
const flags = constants.O_CREAT | constants.O_EXCL | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW

export class JsonlStorage {
  constructor(directory, sessionId, { maxFileBytes, maxTotalBytes, retentionDays }) {
    this.directory = directory
    this.sessionId = sessionId
    this.maxFileBytes = Math.min(maxFileBytes, maxTotalBytes)
    this.maxTotalBytes = maxTotalBytes
    this.retentionMs = retentionDays * dayMs
    this.files = []
    this.totalBytes = 0
    this.serial = 0
  }

  async discover(day) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    if (!(await lstat(this.directory)).isDirectory()) throw new Error('Invalid diagnostics directory')
    const files = []
    for await (const entry of await opendir(this.directory)) {
      const date = entry.isFile() && ownedName.exec(entry.name)?.[1]
      if (!date) continue
      const path = join(this.directory, entry.name)
      const info = await lstat(path).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (info?.isFile()) files.push({ name: entry.name, path, date, bytes: info.size, mtime: info.mtimeMs })
    }
    this.files = files.sort((a, b) => a.date.localeCompare(b.date) || a.mtime - b.mtime || a.name.localeCompare(b.name))
    this.totalBytes = files.reduce((total, file) => total + file.bytes, 0)
    const today = Date.parse(day)
    for (const file of [...this.files]) {
      if (today - Date.parse(file.date) >= this.retentionMs) await this.remove(file)
    }
  }

  async remove(file) {
    await unlink(file.path).catch(error => { if (error.code !== 'ENOENT') throw error })
    this.totalBytes -= file.bytes
    this.files.splice(this.files.indexOf(file), 1)
  }

  async close() {
    const handle = this.handle
    this.handle = undefined
    this.active = undefined
    if (handle) await handle.close()
  }

  async maintain(day) {
    if (this.day === day) return
    await this.close()
    await this.discover(day)
    while (this.totalBytes > this.maxTotalBytes || this.files.length > fileCountLimit) await this.remove(this.files[0])
    this.day = day
  }

  async write(line, day) {
    const bytes = Buffer.byteLength(line)
    if (bytes > this.maxFileBytes) throw new RangeError('Event exceeds file size limit')
    await this.maintain(day)
    if (this.active && this.active.bytes + bytes > this.maxFileBytes) await this.close()
    while (this.totalBytes + bytes > this.maxTotalBytes) {
      const oldest = this.files.find(file => file !== this.active)
      if (oldest) await this.remove(oldest)
      else await this.close()
    }
    if (!this.active) {
      if (this.files.length >= fileCountLimit) await this.remove(this.files[0])
      const name = 'worker-' + day + '-' + this.sessionId + '-' + String(++this.serial).padStart(8, '0') + '.jsonl'
      const path = join(this.directory, name)
      this.handle = await open(path, flags, 0o600)
      this.active = { name, path, date: day, bytes: 0 }
      this.files.push(this.active)
    }
    try {
      await this.handle.writeFile(line, 'utf8')
      this.active.bytes += bytes
      this.totalBytes += bytes
    } catch (error) {
      this.day = undefined
      await this.close().catch(() => {})
      throw error
    }
  }
}
