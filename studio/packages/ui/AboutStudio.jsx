import { useState } from 'react'

export function AboutStudio({ appInfo }) {
  const [copyStatus, setCopyStatus] = useState('')
  if (!appInfo?.version) return null
  const platform = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[appInfo.platform] ?? appInfo.platform
  const version = 'Продакшн Студио ' + appInfo.version
  const system = [platform, appInfo.arch].filter(Boolean).join(' ')

  async function copy() {
    try {
      await navigator.clipboard.writeText([version, system].filter(Boolean).join('\n'))
      setCopyStatus('Скопировано')
    } catch {
      setCopyStatus('Не удалось скопировать. Выдели текст и скопируй вручную.')
    }
  }

  return <details className="studio-about">
    <summary>О программе · {appInfo.version}</summary>
    <p>{version}{system && <small>{system}</small>}</p>
    <button className="text-button" type="button" onClick={copy}>Скопировать сведения</button>
    {copyStatus && <small role="status">{copyStatus}</small>}
  </details>
}
