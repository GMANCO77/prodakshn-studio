import { useState } from 'react'

export function AboutStudio({ appInfo }) {
  const [copyStatus, setCopyStatus] = useState('')
  if (!appInfo?.version) return null
  const platform = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[appInfo.platform] ?? appInfo.platform
  const version = 'Продакшн Студио ' + appInfo.version
  const build = appInfo.buildId ? 'Сборка ' + appInfo.buildId.slice(0, 10) + (appInfo.run ? ' · ' + appInfo.run + '.' + appInfo.attempt : '')
    : 'Номер сборки неизвестен'
  const system = [platform, appInfo.arch].filter(Boolean).join(' ')

  async function copy() {
    try {
      await navigator.clipboard.writeText([version, system, build, appInfo.buildId, appInfo.sourceId && 'Исходный коммит ' + appInfo.sourceId].filter(Boolean).join('\n'))
      setCopyStatus('Скопировано')
    } catch {
      setCopyStatus('Не удалось скопировать. Выдели текст и скопируй вручную.')
    }
  }

  return <details className="studio-about">
    <summary>О программе · {appInfo.version}</summary>
    <p>{version}<small>{build}</small>{system && <small>{system}</small>}</p>
    <button className="text-button" type="button" onClick={copy}>Скопировать сведения</button>
    {copyStatus && <small role="status">{copyStatus}</small>}
  </details>
}
