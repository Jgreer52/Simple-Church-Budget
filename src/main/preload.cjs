// Preload must be CommonJS — Electron requirement.
// .cjs extension forces CommonJS even in an "type":"module" package.

const { contextBridge, ipcRenderer } = require('electron')

const IPC = {
  AUTH_STATUS:  'auth:status',
  AUTH_START:   'auth:start',
  AUTH_LOGOUT:  'auth:logout',
  AUTH_GET_USER:'auth:getUser',
  SYNC_NOW:     'sync:now',
  SYNC_STATUS:  'sync:status',
  SHEETS_CALL:  'sheets:call',
  PRINT_TO_PDF: 'print:toPdf',
}

contextBridge.exposeInMainWorld('api', {

  auth: {
    status:  () => ipcRenderer.invoke(IPC.AUTH_STATUS),
    login:   () => ipcRenderer.invoke(IPC.AUTH_START),
    logout:  () => ipcRenderer.invoke(IPC.AUTH_LOGOUT),
    getUser: () => ipcRenderer.invoke(IPC.AUTH_GET_USER),
  },

  sync: {
    now: () => ipcRenderer.invoke(IPC.SYNC_NOW),
    onStatus: (cb) => {
      const handler = (_, data) => cb(data)
      ipcRenderer.on(IPC.SYNC_STATUS, handler)
      return () => ipcRenderer.removeListener(IPC.SYNC_STATUS, handler)
    },
  },

  sheets: (fn, ...args) => ipcRenderer.invoke(IPC.SHEETS_CALL, { fn, args }),

  onMenuAction: (cb) => {
    const handler = (_, data) => cb(data)
    ipcRenderer.on('menu:action', handler)
    return () => ipcRenderer.removeListener('menu:action', handler)
  },

  budgets: {
    list:        ()              => ipcRenderer.invoke('budgets:list').then(r => r.data || []),
    setActive:   (id)            => ipcRenderer.invoke('budgets:setActive',   { id }),
    create:      (name)          => ipcRenderer.invoke('budgets:create',      { name }),
    remove:      (id)            => ipcRenderer.invoke('budgets:remove',      { id }),
    getActiveId: ()              => ipcRenderer.invoke('budgets:getActiveId').then(r => r.data),
    validate:    (id)            => ipcRenderer.invoke('budgets:validate',    { id }),
    addExisting: ({ id, name })  => ipcRenderer.invoke('budgets:addExisting', { id, name }),
  },

  printToPdf: (html, filename) => ipcRenderer.invoke(IPC.PRINT_TO_PDF, { html, filename }),

})
