const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('igdmaTracker', {
  getAppInfo: () => ipcRenderer.invoke('tracker:getAppInfo'),
  setTrackingState: (active) => ipcRenderer.invoke('tracker:setTrackingState', Boolean(active)),
  getActivityAndReset: () => ipcRenderer.invoke('tracker:getActivityAndReset'),
  peekActivity: () => ipcRenderer.invoke('tracker:peekActivity'),
  getIdleSeconds: () => ipcRenderer.invoke('tracker:getIdleSeconds'),
  getActiveWindow: () => ipcRenderer.invoke('tracker:getActiveWindow'),
  captureScreenshot: () => ipcRenderer.invoke('tracker:captureScreenshot'),
  openExternal: (url) => ipcRenderer.invoke('tracker:openExternal', url),
  googleLoopback: (options) => ipcRenderer.invoke('auth:googleLoopback', options || {}),
  queueSave: (item) => ipcRenderer.invoke('queue:save', item),
  queueList: () => ipcRenderer.invoke('queue:list'),
  queueReadImage: (id) => ipcRenderer.invoke('queue:readImage', id),
  queueRemove: (id) => ipcRenderer.invoke('queue:remove', id),
  onTrayToggle: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('tracker:trayToggle', handler);
    return () => ipcRenderer.removeListener('tracker:trayToggle', handler);
  },
});
