const messages = {
  MEDIA_INVALID_ARGUMENT: 'Expected a local media path and valid probe options.',
  MEDIA_LOCAL_PATH_REQUIRED: 'Only local filesystem paths are supported.',
  MEDIA_FILE_NOT_FOUND: 'The media file does not exist.',
  MEDIA_ACCESS_DENIED: 'The media file cannot be read with the current permissions.',
  MEDIA_NOT_REGULAR_FILE: 'The media path must refer to a regular file.',
  MEDIA_EMPTY_FILE: 'The media file is empty.',
  MEDIA_FILE_UNAVAILABLE: 'The media file could not be inspected.',
  FFPROBE_NOT_FOUND: 'FFprobe was not found.',
  FFPROBE_NOT_EXECUTABLE: 'FFprobe could not be started with the current permissions.',
  FFPROBE_TIMEOUT: 'FFprobe exceeded its time limit.',
  FFPROBE_ABORTED: 'The media probe was cancelled.',
  FFPROBE_FAILED: 'FFprobe could not probe the media file.',
  FFPROBE_OUTPUT_TOO_LARGE: 'FFprobe exceeded its output limit.',
  MEDIA_INVALID_JSON: 'FFprobe did not return valid JSON.',
  MEDIA_NO_VIDEO_STREAM: 'No playable video stream was found.',
  MEDIA_DURATION_UNKNOWN: 'The video duration is unavailable.',
  MEDIA_METADATA_INVALID: 'FFprobe returned unsupported or incomplete video metadata.'
}

export class MediaProbeError extends Error {
  constructor(code, { systemCode, exitCode } = {}) {
    super(messages[code])
    this.name = 'MediaProbeError'
    this.code = code
    if (typeof systemCode === 'string' && /^(?:E[A-Z0-9_]+|ERR_[A-Z0-9_]+|ABORT_ERR)$/.test(systemCode)) {
      this.systemCode = systemCode
    }
    if (Number.isSafeInteger(exitCode)) this.exitCode = exitCode
  }
}
