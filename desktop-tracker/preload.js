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
  queueReadThumb: (id) => ipcRenderer.invoke('queue:readThumb', id),
  queueRemove: (id) => ipcRenderer.invoke('queue:remove', id),
  updaterGetStatus: () => ipcRenderer.invoke('updater:getStatus'),
  updaterMarkHealthy: () => ipcRenderer.invoke('updater:markHealthy'),
  updaterReportFatalError: (message) => ipcRenderer.invoke('updater:reportFatalError', String(message || '')),
  updaterCheck: (options) => ipcRenderer.invoke('updater:check', options || {}),
  updaterApplyBundle: (manifest) => ipcRenderer.invoke('updater:applyBundle', manifest),
  updaterRollbackManual: () => ipcRenderer.invoke('updater:rollbackManual'),
  updaterDismissVersion: (version) => ipcRenderer.invoke('updater:dismissVersion', version),
  updaterClearNotice: () => ipcRenderer.invoke('updater:clearNotice'),
  minimize: () => ipcRenderer.invoke('tracker:minimize'),
  restore: () => ipcRenderer.invoke('tracker:restore'),
  setCompactMode: (isCompact) => ipcRenderer.invoke('tracker:setCompactMode', Boolean(isCompact)),
  showScreenshotNotification: (data) => ipcRenderer.invoke('tracker:showScreenshotNotification', data || {}),
  onTrayToggle: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('tracker:trayToggle', handler);
    return () => ipcRenderer.removeListener('tracker:trayToggle', handler);
  },
});
