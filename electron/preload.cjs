const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('media', {
  import: () => ipcRenderer.invoke('media:import'),
  size: id => ipcRenderer.invoke('media:size', id),
  read: (id, offset, length) => ipcRenderer.invoke('media:read', id, offset, length)
})

contextBridge.exposeInMainWorld('projectFiles', {
  save: (project, saveAs) => ipcRenderer.invoke('project:save', project, saveAs),
  open: () => ipcRenderer.invoke('project:open'),
  clear: () => ipcRenderer.invoke('project:clear'),
  onCommand: callback => {
    const listener = (_event, action) => callback(action)
    ipcRenderer.on('project:command', listener)
    return () => ipcRenderer.removeListener('project:command', listener)
  }
})
