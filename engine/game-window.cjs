'use strict'
const path=require('node:path')
const fs=require('node:fs/promises')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const {setTimeout:delay}=require('node:timers/promises')
const exec=promisify(execFile)

// One short-lived Windows observer per game. Only the PID of the client we
// spawned is passed to it. A Java process can exist long before it has a window.
const probe=`
$ErrorActionPreference = 'Stop'
$client = [System.Diagnostics.Process]::GetProcessById([int]$env:BLOCKVERSE_CLIENT_PID)
try {
  while (-not $client.HasExited) {
    $client.Refresh()
    $window = $client.MainWindowHandle
    if ($window -ne [IntPtr]::Zero) {
      if ($client.WaitForExit(180)) { break }
      $client.Refresh()
      if ($client.MainWindowHandle -eq $window) {
        'visible'
        break
      }
    }
    if ($client.WaitForExit(300)) { break }
  }
} finally {
  $client.Dispose()
}
`
async function waitForGameWindow(pid,log,signal,run=exec){
  if(!Number.isSafeInteger(pid)||pid<=0||signal.aborted)return false
  try{
    const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    const {stdout}=await run(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',probe],{
      env:{...process.env,BLOCKVERSE_CLIENT_PID:String(pid)},windowsHide:true,signal,timeout:600000
    })
    return !signal.aborted&&stdout.trim()==='visible'
  }catch{
    // If Windows disallows PowerShell, rely on renderer milestones from this
    // launch only. launcher.log is truncated just before spawning the client.
    for(let i=0;i<180&&!signal.aborted;i++){
      let file
      try{
        file=await fs.open(log,'r')
        const {size}=await file.stat()
        const {buffer,bytesRead}=await file.read(Buffer.alloc(65536),0,65536,Math.max(0,size-65536))
        if(/\[Render thread[^\]]*\].*(?:OpenAL initialized on device|Sound engine started|Created: \d+x\d+.*atlas)/i.test(buffer.toString('utf8',0,bytesRead)))return !signal.aborted
      }catch{return false}
      finally{await file?.close().catch(()=>{})}
      await delay(1000,null,{signal}).catch(()=>{})
    }
    return false
  }
}

class LauncherWindow{
  constructor(window){
    this.win=window
    this.hiddenForGame=false
    this.reopened=false
    this.promptVisible=false
  }
  hideForGame(){
    if(this.win.isDestroyed())return
    this.promptVisible=false
    this.hiddenForGame=true
    this.win.hide()
  }
  gameReady(pendingLogin=false){
    if(this.reopened||this.hiddenForGame)return
    if(pendingLogin){
      this.hiddenForGame=true
      this.promptVisible=true
    }else this.hideForGame()
  }
  promptLogin(){
    if(this.win.isDestroyed())return
    if(this.hiddenForGame)this.promptVisible=true
    if(this.win.isMinimized())this.win.restore()
    if(!this.win.isVisible())this.win.show()
    this.win.focus()
  }
  finishLogin(){
    if(!this.promptVisible)return
    this.promptVisible=false
    if(this.hiddenForGame)this.hideForGame()
  }
  show(){
    if(this.win.isDestroyed())return
    this.promptVisible=false
    if(this.hiddenForGame)this.reopened=true
    this.hiddenForGame=false
    if(this.win.isMinimized())this.win.restore()
    if(!this.win.isVisible())this.win.show()
    this.win.focus()
  }
  gameEnded(){
    this.promptVisible=false
    if(!this.win.isDestroyed()&&(this.hiddenForGame||this.win.isMinimized()||!this.win.isVisible()))this.show()
    this.hiddenForGame=false
    this.reopened=false
  }
}
module.exports={waitForGameWindow,LauncherWindow}
