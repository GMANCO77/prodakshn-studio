const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('studioDesktop', {
  getServer: () => ipcRenderer.invoke('studio:get-server'),
  setServer: value => ipcRenderer.invoke('studio:set-server', value),
  request: (path, request) => ipcRenderer.invoke('studio:request', path, request),
  openClaude: request => ipcRenderer.invoke('studio:open-claude', request),
  loadDraft: projectId => ipcRenderer.invoke('studio:load-draft', projectId),
  addSource: (projectId, engineReleaseId) => ipcRenderer.invoke('studio:add-source', projectId, engineReleaseId),
  pickStyleImage: () => ipcRenderer.invoke('studio:pick-style-image'),
  setApiKey: key => ipcRenderer.invoke('studio:set-api-key', key),
  hasApiKey: () => ipcRenderer.invoke('studio:has-api-key'),
  clearApiKey: () => ipcRenderer.invoke('studio:clear-api-key'),
  signOut: () => ipcRenderer.invoke('studio:sign-out')
})
