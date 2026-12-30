'use strict'
const views={home,versions:versionsPage,discover:discoverPage,servers:serversPage,worlds:worldsPage,profile:profilePage,settings:settingsPage,about:aboutPage}
async function call(action,params){
  const result=await bridge.call(action,params)
  if(result.error)throw Error(result.error)
  return result.value
}
function notify(text,error=false){
  if(modal.open&&error){
    const box=modal.querySelector('.error')
    box.textContent=text;box.hidden=false
    box.scrollIntoView({block:'nearest'})
    return
  }
  const toast=$('#toast')
  toastExit?.cancel()
  toastExit=null
  toast.className=error?'bad':''
  toast.innerHTML=`${ico(error?'circle-alert':'circle-check',19)}<span>${esc(text)}</span>${ib('hide','Закрыть','x','','dim')}`
  toast.hidden=false
  floatIn(toast)
  clearTimeout(toastTimer)
  toastTimer=setTimeout(hideToast,error?16000:4300)
}
function fail(e){notify(e.message||String(e),true)}
const atEnd=el=>!el||el.scrollHeight-el.clientHeight-el.scrollTop<14
function draw(reset=false){
  const pendingRam=main.querySelector('#ram')?.value
  const follow=atEnd(main.querySelector('.log'))
  const installed=main.querySelector('.item.working')?.dataset.version
  document.body.classList.toggle('refreshing',state.busy?.kind==='refresh')
  chromeUI()
  if(!main.firstElementChild||reset){
    const inner=document.createElement('div')
    inner.className='inner'
    main.replaceChildren(inner)
  }
  syncMarkup(main.firstElementChild,views[page]())
  if(page==='discover')syncCatalogControls()
  if(!reset&&installed&&!state.busy&&activity?.outcome==='done'&&pick('versions',installed)?.installed){
    const row=main.querySelector('[data-variant="'+CSS.escape(activity.latest.instance||installed)+'"]')
    animateNode(row?.querySelector('.loader-label'),[{transform:'scale(.9)',opacity:0},{transform:'none',opacity:1}],230)
    if(row)animateNode(row,[{borderColor:'#49d778'},{borderColor:getComputedStyle(row).borderColor}],660)
  }
  if(!reset&&pendingRam&&$('#ram')){$('#ram').value=pendingRam;$('#ramValue').textContent=pendingRam+' ГБ'}
  const log=main.querySelector('.log')
  if(log&&follow)log.scrollTop=log.scrollHeight
  if(page==='profile')drawSkin()
  progress(state.busy)
  syncActivityInline()
}
function go(next){
  if(next===page)return
  positions.set(page,main.scrollTop)
  const order=Object.keys(pages)
  const direction=order.indexOf(next)>order.indexOf(page)?1:-1
  beginPageChange(direction)
  page=next
  if(next==='discover')enterDiscover()
  draw(true)
  main.scrollTop=positions.get(next)||0
  enterPage(direction,false)
}
async function perform(act,id){
  if(Object.hasOwn(views,act))return go(act)
  if(act.startsWith('ip-'))return directAction(act,id)
  if(act.startsWith('net-'))return friendAction(act,id)
  if(act==='library'||act==='playProfile'||act.startsWith('mr-'))return discoverAction(act,id)
  switch(act){
    case 'min':case 'max':case 'close':case 'eula':case 'stop':case 'refresh':return call(act)
    case 'cancel':return cancelActivity()
    case 'toggleJob':return toggleActivity(!job.classList.contains('compact'))
    case 'expandJob':return toggleActivity(false)
    case 'closeJob':return closeActivity()
    case 'play':return call('play',{version:id||state.version})
    case 'install':return versionDialog(id||state.version)
    case 'checkProfile':return call('install',{version:byInstance(id).version,instance:id})
    case 'selectProfile':await call('chooseInstance',{instance:id});go('home');notify('Выбран профиль '+loaderCaption(byInstance(id)));return
    case 'enter':case 'join':case 'host':return call(act,{id})
    case 'filter':return changeFilter(id)
    case 'select':await call('settings',{version:id});go('home');notify('Выбрана версия '+id);return
    case 'importServers':return call('importServers')
    case 'editServer':return serverDialog(id)
    case 'editWorld':return worldDialog(id)
    case 'removeServer':case 'removeWorld':return removeDialog(id,act==='removeWorld')
    case 'copyWorld':case 'copy':return call('copy',{id,world:act==='copyWorld'})
    case 'worldFolder':return call('folder',{type:'world',id})
    case 'serverMods':return call('folder',{type:'serverMods',id})
    case 'copyMods':return call('copyMods',{id})
    case 'openRoot':return call('folder',{type:'root'})
    case 'openGame':return call('folder',{type:'game'})
    case 'openLog':return call('folder',{type:'log'})
    case 'skin':case 'exportSkin':return call(act,{name:id})
    case 'resetSkin':return openDialog('resetSkin','Убрать скин?',`<p>После перезапуска у ${esc(id)} будет стандартный скин игры.</p>`,'Убрать',id)
    case 'friend':return friendDialog()
    case 'saveRam':await call('settings',{ram:Number($('#ram').value)});notify('Память для игры сохранена');return
    case 'hide':return hideToast()
    case 'dismiss':modal.close();return
  }
}
document.addEventListener('click',e=>{
  const target=e.target.closest('button[data-act]')
  if(target&&!target.disabled)perform(target.dataset.act,target.dataset.id||'').catch(fail)
})
document.addEventListener('input',e=>{
  if(e.target.id==='search'){
    query=e.target.value
    refreshResults(true)
  }
  if(e.target.id==='ram')$('#ramValue').textContent=e.target.value+' ГБ'
})
document.addEventListener('change',e=>{
  if(e.target.matches('form[data-kind="saveWorld"] select[name="version"]'))worldProfiles(e.target.value)
  if(e.target.id==='motionMode')applyMotion(e.target.value)
})
document.addEventListener('submit',async e=>{
  e.preventDefault()
  const form=e.target, data=Object.fromEntries(new FormData(form))
  const {kind,id}=form.dataset
  const submit=form.querySelector('button:not([type="button"])')
  submit.disabled=true
  try{
    if(kind==='version-install'){
      const args=installParams(form)
      if(!args)return
      modal.close()
      return await call('install',args)
    }
    if(kind==='ip-open'){
      await call('directOpen',{...data,id})
      modal.close()
      notify('Вход по IP включён. Скопируйте адрес для друзей.')
      return
    }
    if(kind?.startsWith('net-')){await friendSubmit(kind,id,data,form);return}
    if(kind?.startsWith('mr-')){await submitDiscover(kind,id,data);return}
    if(form.id==='nickname'){
      await call('settings',{player:data.player.trim()})
      if(form.isConnected)form.querySelector('input').value=data.player.trim()
      notify('Ник сохранён');return
    }
    if(kind==='saveServer'||kind==='saveWorld'){
      const {addressMode,...values}=data
      const provider=['pinggy','minekube'].includes(addressMode)?addressMode:undefined
      await call(kind,{...values,id,accept:data.accept==='on',autoShare:!!provider,provider})
      go(kind==='saveWorld'?'worlds':'servers')
      notify(kind==='saveWorld'?'Параметры сохранены. Нажмите «Запустить сервер».':'Сервер сохранён')
    }
    if(kind==='removeWorld'||kind==='removeServer'){
      await call('remove',{id,type:kind==='removeWorld'?'worlds':'servers'})
      notify('Запись удалена')
    }
    if(kind==='friend'){
      if(data.name===state.player)throw Error('Для своего ника воспользуйтесь разделом «Мой скин»')
      if(!await call('skin',{name:data.name}))return
    }
    if(kind==='resetSkin'){await call('resetSkin',{name:id});notify('Скин убран')}
    modal.close()
  }catch(err){fail(err)}
  finally{submit.disabled=false}
})
let logFrame=0
bridge.listen((event,data)=>{
  if(event==='direct-request'){
    if(page!=='worlds')notify(data.owner?'Вход под вашим ником. Проверьте запрос в «Мой сервер».':'Запрос от '+data.name+' · подтвердите в «Мой сервер» за 20 секунд')
    if(page==='worlds')focusRequest()
    return
  }
  if(event==='direct-focus'){go('worlds');focusRequest();return}
  if(event==='wire'||event==='wireEnd')return friendEvent(event,data)
  if(event==='state'){
    const old=state
    state=data
    if(old?.game&&!state.game&&activity?.finished&&['play','join','enter'].includes(activity.kind))closeActivity()
    contentStateChanged(old)
    draw()
  }
  if(event==='progress'){state.busy=data;progress(data)}
  if(event==='job-end')finishActivity(data)
  if(event==='toast')notify(data.text,data.error)
  if(event==='line'){
    state.logs.push(data)
    if(state.logs.length>100)state.logs.shift()
    if(page==='worlds'&&!logFrame)logFrame=requestAnimationFrame(()=>{
      logFrame=0
      const log=main.querySelector('.log')
      if(!log)return
      const follow=atEnd(log)
      log.textContent=state.logs.join('\n')
      if(follow)log.scrollTop=log.scrollHeight
    })
  }
})
call('get').then(s=>{state=s;draw();enterPage(1,true)}).catch(fail)

