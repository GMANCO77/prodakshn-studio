export function heartbeatObserver(log, context) {
  let failures = 0
  return {
    recovered(stage) {
      if (failures) log?.emit('INFO', 'heartbeat.recovered', { context, attributes: { stage, consecutive_failures: failures } })
      failures = 0
    },
    failed(error, stage, reason) {
      failures++
      const attributes = {
        stage, consecutive_failures: failures, http_status: error?.status, reason,
        retry_delay_ms: reason ? undefined : 15000
      }
      log?.emit('WARN', 'heartbeat.failed', { context, error, retryable: !reason, attributes })
      if (reason === 'lease_rejected') log?.emit('WARN', 'heartbeat.lease_rejected', { context, error, attributes })
      if (reason) log?.emit('WARN', 'heartbeat.aborted', { context, attributes })
    }
  }
}
