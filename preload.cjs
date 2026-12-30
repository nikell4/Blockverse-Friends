const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('bridge',{
  call:(action,params)=>ipcRenderer.invoke('action',action,params),
  listen:callback=>ipcRenderer.on('update',(_,event,data)=>callback(event,data))
})
