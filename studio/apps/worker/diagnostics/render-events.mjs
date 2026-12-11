import { presets } from '../../../packages/contracts/presets.mjs'
import { styles, styleTechniques } from '../../../packages/contracts/style-techniques.mjs'

export const renderEventLevels = Object.freeze({
  'render.engine.started': 'INFO',
  'render.revision.started': 'DEBUG',
  'render.revision.loaded': 'DEBUG',
  'render.revision.failed': 'ERROR',
  'render.assets.verify.started': 'DEBUG',
  'render.assets.verify.completed': 'DEBUG',
  'render.assets.verify.failed': 'ERROR',
  'render.asset.verified': 'DEBUG',
  'render.asset.failed': 'ERROR',
  'render.media.probe.started': 'DEBUG',
  'render.media.probed': 'DEBUG',
  'render.media.probe.failed': 'ERROR',
  'render.timeline.started': 'DEBUG',
  'render.timeline.calculated': 'INFO',
  'render.timeline.invalid': 'ERROR',
  'render.timeline.segment': 'TRACE',
  'render.cut.started': 'INFO',
  'render.cut.completed': 'INFO',
  'render.cut.failed': 'ERROR',
  'render.cut.ffmpeg.started': 'DEBUG',
  'render.cut.ffmpeg.completed': 'DEBUG',
  'render.cut.ffmpeg.failed': 'ERROR',
  'render.cut.output.probed': 'DEBUG',
  'render.captions.started': 'DEBUG',
  'render.captions.prepared': 'DEBUG',
  'render.captions.failed': 'ERROR',
  'render.inserts.started': 'DEBUG',
  'render.inserts.prepared': 'DEBUG',
  'render.inserts.failed': 'ERROR',
  'render.insert.prepared': 'DEBUG',
  'render.insert.detail': 'TRACE',
  'render.vision.skipped': 'DEBUG',
  'render.vision.started': 'DEBUG',
  'render.vision.completed': 'DEBUG',
  'render.vision.failed': 'ERROR',
  'render.vision.fallback': 'DEBUG',
  'render.vision.compile.started': 'DEBUG',
  'render.vision.compile.completed': 'DEBUG',
  'render.vision.compile.failed': 'WARN',
  'render.audio.started': 'DEBUG',
  'render.audio.prepared': 'DEBUG',
  'render.audio.failed': 'ERROR',
  'render.props.started': 'DEBUG',
  'render.props.prepared': 'DEBUG',
  'render.props.failed': 'ERROR',
  'render.remotion.started': 'INFO',
  'render.remotion.completed': 'INFO',
  'render.remotion.progress': 'TRACE',
  'render.remotion.failed': 'ERROR',
  'render.output.probe.started': 'DEBUG',
  'render.output.probed': 'DEBUG',
  'render.output.probe.failed': 'ERROR',
  'render.output.validation_started': 'DEBUG',
  'render.output.validated': 'INFO',
  'render.output.validation_failed': 'ERROR',
  'render.result.write.started': 'DEBUG',
  'render.result.written': 'DEBUG',
  'render.result.write.failed': 'ERROR',
  'render.result.read.started': 'DEBUG',
  'render.result.read.completed': 'DEBUG',
  'render.result.read.failed': 'ERROR',
  'render.telemetry.dropped': 'WARN'
})

export const renderNumbers = [
  'asset_count', 'verified_asset_count', 'source_count', 'additional_asset_count', 'segment_count', 'caption_count',
  'insert_count', 'expected_bytes', 'width', 'height', 'expected_width', 'expected_height', 'expected_fps',
  'frame_rate_num', 'frame_rate_den', 'audio_rate', 'audio_channels', 'media_duration_ms',
  'expected_duration_ms', 'requested_duration_ms', 'calculated_duration_ms', 'duration_delta_ms', 'duration_delta_us',
  'duration_tolerance_ms', 'outside_source_count', 'segment_index', 'start_us', 'end_us', 'start_frame', 'end_frame',
  'frame_count', 'processed_frame_count', 'input_caption_count', 'source_anchor_count', 'translated_source_count', 'dropped_event_count',
  'transcript_word_count', 'discarded_generated_count', 'input_insert_count', 'insert_index', 'start_ms', 'end_ms',
  'copied_asset_count', 'audio_cue_count', 'concurrency', 'crf', 'emitter_pid', 'rendered_frames'
]
export const signedRenderNumbers = new Set(['duration_delta_ms', 'duration_delta_us'])
export const renderBooleans = [
  'has_transcript', 'hash_matches', 'outside_source', 'generated_from_transcript', 'has_asset',
  'vision_available', 'faces_detected', 'has_audio'
]
export const renderEnums = {
  composition_id: new Set(['studio-demo', 'studio-vox', 'studio-render']),
  style_id: new Set(styles.map(style => style.id)),
  technique_id: new Set([...presets, ...styleTechniques].map(item => item.id)),
  profile: new Set(['preview', 'final']),
  duration_source: new Set(['container']),
  placement: new Set(['auto', 'top', 'bottom', 'left', 'right']),
  placement_strategy: new Set(['explicit', 'face_hint', 'center_fallback', 'preset_default']),
  video_codec: new Set(['libx264', 'h264']),
  audio_codec: new Set(['aac']),
  pixel_format: new Set(['yuv420p']),
  encoder_preset: new Set(['medium']),
  browser_mode: new Set(['configured_executable', 'remotion_managed']),
  render_outcome: new Set(['verified', 'fallback']),
  process_outcome: new Set([
    'succeeded', 'timed_out', 'signalled', 'exit_nonzero', 'io_failed', 'invalid_result',
    'executable_missing', 'spawn_failed', 'cancelled'
  ]),
  technical_reason: new Set([
    'media_root_inaccessible', 'asset_unavailable', 'asset_outside_root', 'asset_not_regular',
    'asset_size_mismatch', 'asset_hash_mismatch', 'asset_missing', 'source_type_invalid', 'invalid_segment',
    'segment_outside_source', 'vision_platform_unsupported', 'vision_compile_failed', 'vision_not_needed',
    'vision_probe_failed', 'vision_frame_failed', 'vision_detection_failed', 'vision_no_faces',
    'output_missing', 'output_unreadable', 'output_probe_failed', 'output_geometry_mismatch', 'output_duration_mismatch',
    'result_missing', 'result_unreadable', 'result_invalid_json', 'transcript_invalid', 'transcript_unreadable'
  ])
}
export const renderDigests = ['expected_sha256', 'actual_sha256']
const wireFields = [
  ...renderNumbers, ...renderBooleans, ...Object.keys(renderEnums), ...renderDigests,
  'bytes', 'dropped', 'exit_code', 'signal'
]

export function renderEvent(log, context, record) {
  const type = typeof record.event === 'string' && Object.hasOwn(renderEventLevels, record.event)
  if (!type) return
  const raw = record.attributes
  const attributes = {}
  for (const field of wireFields) if (raw?.[field] !== undefined) attributes[field] = raw[field]
  let error
  if (record.error?.process_outcome) {
    const reason = record.error.process_outcome
    attributes.process_outcome = reason
    attributes.exit_code = record.error.exit_code
    attributes.signal = record.error.signal
    error = { code: record.error.code, message: 'Render operation failed' }
  }
  log.emit(renderEventLevels[record.event], record.event, {
    context: { ...context, asset_id: raw?.asset_id }, attributes, error, durationMs: record.duration_ms
  })
}
