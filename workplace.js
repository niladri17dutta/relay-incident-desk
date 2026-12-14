'use strict'
const access=$('access')
const credentials=$('credentials')
const accountName=p=>p.display+' (@'+p.username+')'
let accessMode='login',revision=0,loading=false

async function api(action,payload={}){
  const response=await fetch('/api/relay',{
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Relay':'1'},
    body:JSON.stringify({...payload,action})
  })
  const result=await response.json().catch(()=>({error:'The workspace service is not available.'}))
  if(!response.ok){
    if(response.status===401 && workplace) location.replace(location.pathname+'#expired'),location.reload()
    throw Error(result.error||'Unable to complete this request.')
  }
  return result
}
function applyState(data){
  if(workplace && workplace.me.id!==data.me.id){location.reload();return}
  const first=!workplace
  revision++
  workplace={me:data.me,people:data.people,events:data.events}
  const admin=data.me.role==='admin'
  tickets=data.tickets
  owners.splice(0,owners.length,'Unassigned',...data.people.filter(p=>p.status==='active').map(accountName))
  fields.owner.replaceChildren()
  options(fields.owner,owners)
  $('reset').hidden=true
  $('teamTab').hidden=!admin
  $('scope').hidden=false
  setText('identity',data.me.display)
  setText('account','Account')
  setText('scopeText',admin?'Administrator · All workplace incidents':'Member · Reported by you or assigned to you')
  setText('mode','Private workplace · Synced '+new Date().toLocaleTimeString())
  setText('warning','')
  if(first){
    $('query').value=''
    show(0)
    clearFilters()
  }else render()
}
async function sync(){
  if(loading || dialog.open || access.open || $('invitation').open) return
  const start=revision
  loading=true
  try{
    const data=await api('state')
    if(start===revision && !dialog.open && !access.open && !($('people').contains(document.activeElement))) applyState(data)
  }catch(error){setText('warning',error.message)}
  finally{loading=false}
}
function prepareEditor(ticket){
  const me=workplace.me
  const admin=me.role==='admin'
  const notesOnly=!admin && ticket && ticket.owner!==accountName(me)
  fields.owner.replaceChildren()
  options(fields.owner,[...new Set([...owners,...(ticket?[ticket.owner]:[])])])
  fields.owner.disabled=!admin && !!ticket
  for(const name of ['summary','service','stage','level']) fields[name].disabled=!!notesOnly
  setText('reporter',ticket?'Reported by '+ticket.reporter+(notesOnly?' · You can add work notes.':''):'')
}
async function submitTicket(data){
  const button=form.querySelector('.primary')
  button.disabled=true
  try{
    const result=await api('ticket',data)
    dialog.close()
    $('sort').selectedIndex=1
    applyState(result)
    show(0)
    clearFilters()
  }catch(error){setText('error',error.message)}
  finally{button.disabled=false}
}
function openAccess(mode){
  accessMode=mode
  credentials.reset()
  const login=mode==='login',activate=mode==='activate'
  for(const name of ['username','code','current']){
    const input=credentials.elements[name]
    input.disabled=name==='username'?!login:name==='code'?!activate:mode!=='password'
    input.parentElement.hidden=input.disabled
  }
  credentials.elements.password.minLength=login?1:12
  credentials.elements.password.autocomplete=login?'current-password':'new-password'
  setText('accessTitle',login?'Workplace sign in':activate?'Activate account':'Your account')
  setText('accessInfo',login?'Sign in for shared tickets. Close to explore the public demo.':activate?'Enter your private code and choose a password of at least 12 characters.':accountName(workplace.me)+' · '+workplace.me.role)
  setText('passwordLabel',login?'Password':'New password · 12–128 characters')
  setText('submitAccess',login?'Sign in':activate?'Activate and sign in':'Change password')
  setText('switchAccess',login?'Activate account':'Back to sign in')
  $('switchAccess').hidden=!!workplace
  $('logout').hidden=!workplace
  setText('accessError','')
  if(!access.open) access.showModal()
  credentials.querySelector('input:enabled').focus()
}
$('account').onclick=()=>openAccess(workplace?'password':'login')
$('dismiss').onclick=()=>access.close()
access.onclose=()=>credentials.reset()
$('switchAccess').onclick=()=>openAccess(accessMode==='login'?'activate':'login')
credentials.onsubmit=async e=>{
  e.preventDefault()
  const payload=Object.fromEntries(new FormData(credentials))
  $('submitAccess').disabled=true
  $('switchAccess').disabled=true
  setText('accessError','')
  try{
    const result=await api(accessMode,payload)
    applyState(result)
    access.close()
    if(accessMode==='password') setText('warning','Password changed. Other sessions ended.')
  }catch(error){setText('accessError',error.message)}
  finally{$('submitAccess').disabled=false;$('switchAccess').disabled=false}
}
$('logout').onclick=async()=>{
  try{await api('logout');location.replace(location.pathname);location.reload()}
  catch(error){setText('accessError',error.message)}
}
$('sync').onclick=sync

function renderTeam(){
  if(workplace?.me.role!=='admin') return
  const directory=card('Workplace directory')
  const invite=node('form','','invite')
  for(const [name,text,max] of [['display','Full name',50],['username','Username',32]]){
    const label=node('label',text)
    const input=node('input')
    Object.assign(input,{name,required:true,maxLength:max,autocomplete:'off'})
    label.append(input)
    invite.append(label)
  }
  const add=node('button','＋ Add person','primary')
  invite.append(add)
  invite.onsubmit=e=>{
    e.preventDefault()
    manage('invite',Object.fromEntries(new FormData(invite)))
  }
  directory.append(node('p','Add a member to issue a private, single-use activation code. Usernames stay reserved after removal.'),invite)
  const people=workplace.people
  for(const p of people){
    const row=node('div','','person')
    const info=node('div')
    info.append(node('b',accountName(p)),node('small',p.role+' · '+(p.lastSeen?'Last sign-in '+new Date(p.lastSeen).toLocaleString():'No sign-in yet')))
    row.append(info,node('span',p.status,'badge '+(p.status==='active'?'green':p.status==='pending'?'orange':'gray')))
    if(p.role!=='admin' && p.status!=='removed'){
      const controls=node('div','','actions')
      controls.append(action(p.status==='pending'?'New code':'Reset access',()=>manage('reset',p)),
        action('Remove',()=>manage('remove',p)))
      row.append(controls)
    }
    directory.append(row)
  }
  const audit=card('Recent activity · latest 200 events')
  for(const event of workplace.events){
    const line=node('div','','event')
    line.append(node('small',new Date(Number(event.at_ms)).toLocaleString()),node('b',event.actor),node('span',event.message))
    audit.append(line)
  }
  $('people').replaceChildren(stats(['active','pending','removed'].map(s=>[s[0].toUpperCase()+s.slice(1),people.filter(p=>p.status===s).length])),directory,audit)
}
async function manage(operation,p){
  if(operation==='remove'&&!confirm('Remove '+accountName(p)+'? This ends all sessions and returns unfinished assignments to the queue. History stays visible.')) return
  if(operation==='reset'&&!confirm('Issue a replacement code for '+accountName(p)+'? Current sessions, password and previous code will stop working.')) return
  const controls=$('people').querySelectorAll('button')
  controls.forEach(b=>b.disabled=true)
  try{
    const data=await api(operation,{username:p.username,display:p.display})
    applyState(data)
    if(data.invite){
      $('secret').value=data.invite
      setText('who','Username · '+p.username.trim().toLowerCase())
      setText('copyCode','Copy code')
      $('invitation').showModal()
    }
  }catch(error){setText('warning',error.message)}
  finally{controls.forEach(b=>b.disabled=false)}
}
$('copyCode').onclick=async()=>{
  try{await navigator.clipboard.writeText($('secret').value);setText('copyCode','Copied')}
  catch{$('secret').select()}
}
$('finish').onclick=()=>$('invitation').close()
$('invitation').onclose=()=>$('secret').value=''
async function initWorkplace(){
  if(location.protocol==='file:'){
    $('account').hidden=true
    setText('mode','Offline demo · Run the Node server to use accounts.')
    return
  }
  const target=location.hash
  if(['#activate','#login','#expired'].includes(target)) history.replaceState(null,'',location.pathname)
  const start=revision
  try{
    const state=await api('state')
    if(revision===start && !dialog.open && !access.open) applyState(state)
  }catch(error){
    if(error.message!=='Sign in to continue.') setText('warning',error.message)
    if(target==='#expired') setText('warning','Your session ended. Sign in again.')
    if(!access.open && ['#activate','#login','#expired'].includes(target)) openAccess(target==='#activate'?'activate':'login')
  }
}
initWorkplace()
setInterval(()=>{
  if(workplace && !document.hidden && !($('people').querySelector('form input')?.value || $('people').querySelector('input[name=username]')?.value)) sync()
},60000)
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload()})
