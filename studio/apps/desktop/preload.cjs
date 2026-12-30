const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('studioDesktop', {
  getServer: () => ipcRenderer.invoke('studio:get-server'),
  getAppInfo: () => ipcRenderer.invoke('studio:get-app-info'),
  workshop: {
    open: () => ipcRenderer.invoke('studio:workshop-open'),
    analyze: id => ipcRenderer.invoke('studio:workshop-video', id),
    remove: (id, index) => ipcRenderer.invoke('studio:workshop-remove', id, index),
    cancelVideo: () => ipcRenderer.invoke('studio:workshop-cancel-video'),
    prepareAi: id => ipcRenderer.invoke('studio:workshop-ai-package', id),
    openClaude: id => ipcRenderer.invoke('studio:workshop-open-claude', id),
    loadClaudeAnswer: id => ipcRenderer.invoke('studio:workshop-load-claude-answer', id),
    claude: id => ipcRenderer.invoke('studio:workshop-claude', id),
    cancelClaude: id => ipcRenderer.invoke('studio:workshop-cancel-claude', id),
    readAnswer: id => ipcRenderer.invoke('studio:workshop-answer', id),
    exportReport: id => ipcRenderer.invoke('studio:workshop-export', id),
  },
  builderStatus: () => ipcRenderer.invoke('studio:builder-status'),
  startBuilder: () => ipcRenderer.invoke('studio:builder-start'),
  stopBuilder: () => ipcRenderer.invoke('studio:builder-stop'),
  diagnosticSnapshot: () => ipcRenderer.invoke('studio:diagnostic-snapshot'),
  setServer: value => ipcRenderer.invoke('studio:set-server', value),
  request: (path, request) => ipcRenderer.invoke('studio:request', path, request),
  openClaude: request => ipcRenderer.invoke('studio:open-claude', request),
  loadDraft: (projectId, optional) => ipcRenderer.invoke('studio:load-draft', projectId, optional),
  reviewDraft: (projectId, card) => ipcRenderer.invoke('studio:review-draft', projectId, card),
  draftSaved: (projectId, card, approved) => ipcRenderer.invoke('studio:draft-saved', projectId, card, approved),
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
  styleShelf: () => ipcRenderer.invoke('studio:style-shelf'),
  editStyle: change => ipcRenderer.invoke('studio:style-edit', change),
  removeStyle: name => ipcRenderer.invoke('studio:style-remove', name),
  returnStyle: ticket => ipcRenderer.invoke('studio:style-return', ticket),
  clients: {
    list: () => ipcRenderer.invoke('studio:clients'),
    create: name => ipcRenderer.invoke('studio:client-create', name),
    saveRules: (name, change) => ipcRenderer.invoke('studio:client-rules', name, change),
    add: (name, group) => ipcRenderer.invoke('studio:client-add', name, group),
    openFolder: name => ipcRenderer.invoke('studio:client-folder', name),
    file: (path, size) => ipcRenderer.invoke('studio:client-file', path, size),
    assets: paths => ipcRenderer.invoke('studio:client-assets', paths),
  },
  pickStyleImage: () => ipcRenderer.invoke('studio:pick-style-image'),
  signOut: () => ipcRenderer.invoke('studio:sign-out')
})
