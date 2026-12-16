const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('studioDesktop', {
  getServer: () => ipcRenderer.invoke('studio:get-server'),
  getAppInfo: () => ipcRenderer.invoke('studio:get-app-info'),
  workshop: {
    open: () => ipcRenderer.invoke('studio:workshop-open'),
    analyze: () => ipcRenderer.invoke('studio:workshop-video'),
    cancelVideo: () => ipcRenderer.invoke('studio:workshop-cancel-video'),
    prepareAi: id => ipcRenderer.invoke('studio:workshop-ai-package', id),
    claude: id => ipcRenderer.invoke('studio:workshop-claude', id),
    miniMax: (id, key) => ipcRenderer.invoke('studio:workshop-minimax', id, key),
    cancelClaude: id => ipcRenderer.invoke('studio:workshop-cancel-claude', id),
    readAnswer: id => ipcRenderer.invoke('studio:workshop-answer', id),
    exportReport: id => ipcRenderer.invoke('studio:workshop-export', id),
  },
  diagnosticSnapshot: () => ipcRenderer.invoke('studio:diagnostic-snapshot'),
  setServer: value => ipcRenderer.invoke('studio:set-server', value),
  request: (path, request) => ipcRenderer.invoke('studio:request', path, request),
  openClaude: request => ipcRenderer.invoke('studio:open-claude', request),
  loadDraft: (projectId, optional) => ipcRenderer.invoke('studio:load-draft', projectId, optional),
  syncDraft: (projectId, action) => ipcRenderer.invoke('studio:sync-draft', projectId, action),
  addSource: (projectId, engineReleaseId) => ipcRenderer.invoke('studio:add-source', projectId, engineReleaseId),
  getMediaFolder: () => ipcRenderer.invoke('studio:get-media-folder'),
  pickMediaFolder: () => ipcRenderer.invoke('studio:pick-media-folder'),
  useProjectSource: (projectId, release, asset) => ipcRenderer.invoke('studio:use-project-source', projectId, release, asset),
  onSourceProgress: callback => {
    const handler = (_event, progress) => callback(progress)
    ipcRenderer.on('studio:source-progress', handler)
    return () => ipcRenderer.off('studio:source-progress', handler)
  },
  pickStyleImage: () => ipcRenderer.invoke('studio:pick-style-image'),
  signOut: () => ipcRenderer.invoke('studio:sign-out')
})
