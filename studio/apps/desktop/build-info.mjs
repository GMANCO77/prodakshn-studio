// Only immutable build-time values. Never infer the installed version from runtime environment variables.
export function desktopBuild(info) {
  const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
  const number = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value)
  if (!sha(info?.buildId)) return {}
  const build = { buildId: info.buildId }
  if (sha(info.sourceId) && info.sourceId !== build.buildId) build.sourceId = info.sourceId
  if (number(info.run) && number(info.attempt)) {
    build.run = info.run
    build.attempt = info.attempt
  }
  return build
}
