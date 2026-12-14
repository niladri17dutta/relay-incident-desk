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
  workplace={me:data.me,people:data.people,events:data.events,teams:data.teams,requests:data.requests,routing:data.routing}
  const pending=data.requests.filter(r=>r.status==='Pending').length
  setText('requestsTab','Requests'+(pending?' ('+pending+')':''))
  setText('add',data.me.care?'＋ New incident':'＋ Request incident')
  const admin=data.me.role==='admin'
  tickets=data.tickets
  owners.splice(0,owners.length,'Unassigned',...data.people.filter(p=>p.status==='active').map(accountName))
  fields.owner.replaceChildren()
  options(fields.owner,owners)
  $('welcome').hidden=true
  $('workspace').hidden=false
  const filter=$('teamFilter'),selected=filter.value
  filter.replaceChildren(new Option('All teams',''),new Option('No team','-'))
  options(filter,data.teams)
  filter.value=selected
  $('teamTab').textContent=admin?'People':'My team'
  if(!admin && !data.me.team && view===4) show(0)
  $('teamTab').hidden=!admin && !data.me.team
  $('scope').hidden=false
  setText('identity',data.me.display)
  setText('account','Account')
  setText('scopeText',admin?'Administrator · All workplace incidents':data.me.lead?data.me.team+' lead · Team and personal tickets':(data.me.team||'Member')+' · Personal tickets')
  setText('mode','Private workplace · Synced '+new Date().toLocaleTimeString())
  setText('warning','')
  if(first){
    $('query').value=''
    show(0)
    clearFilters()
  }else render()
}
async function sync(){
  if(loading || document.querySelector('dialog[open]') || dialog.open || access.open || $('invitation').open) return
  const start=revision
  loading=true
  try{
    const data=await api('state')
    if(start===revision && !document.querySelector('dialog[open]') && !dialog.open && !access.open && !($('people').contains(document.activeElement))) applyState(data)
  }catch(error){setText('warning',error.message)}
  finally{loading=false}
}
function prepareEditor(ticket){
  const me=workplace.me
  const admin=me.role==='admin'
  const team=ticket?ticket.team||'':me.team
  const intake=!ticket && me.care
  const manages=admin||intake||(me.lead && me.team===team)
  const notesOnly=!manages && ticket && ticket.owner!==accountName(me)
  fields.team.replaceChildren(new Option('No team',''))
  options(fields.team,workplace.teams)
  fields.team.value=team
  fields.team.disabled=!admin && !intake
  function populate(){
    const selected=fields.team.value
    const eligible=intake?workplace.routing.filter(p=>!selected||p.team===selected):workplace.people.filter(p=>p.status==='active' &&
      (manages?(!selected||p.team===selected):p.id===me.id))
    fields.owner.replaceChildren(new Option('Unassigned','Unassigned'))
    options(fields.owner,eligible.map(accountName))
    if(ticket && team===selected && !Array.from(fields.owner.options).some(o=>o.value===ticket.owner)) fields.owner.add(new Option(ticket.owner,ticket.owner))
  }
  fields.team.onchange=populate
  populate()
  fields.owner.disabled=!manages && !!ticket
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
  setText('accessInfo',login?'Use your workplace username and password.':activate?'Enter your private code and choose a password of at least 12 characters.':accountName(workplace.me)+' · '+workplace.me.role)
  setText('passwordLabel',login?'Password':'New password · 12–128 characters')
  setText('submitAccess',login?'Sign in':activate?'Activate and sign in':'Change password')
  setText('switchAccess',login?'Activate account':'Back to sign in')
  $('switchAccess').hidden=!!workplace
  $('logout').hidden=!workplace
  setText('accessError','')
  if(!access.open) access.showModal()
  credentials.querySelector('input:enabled').focus()
}
$('enter').onclick=()=>openAccess('login')
$('join').onclick=()=>openAccess('activate')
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
  try{await api('logout');document.body.hidden=true;location.replace(location.pathname)}
  catch(error){setText('accessError',error.message)}
}
$('sync').onclick=sync

function renderTeam(){
  if(!workplace) return
  if(workplace.me.role!=='admin'){
    const group=card(workplace.me.team+' team')
    for(const person of workplace.people){
      group.append(node('p',accountName(person)+' · '+(person.lead?'Team lead':'Member')))
    }
    $('people').replaceChildren(group)
    return
  }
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
    if(p.role!=='admin' && p.status!=='removed'){
      info.append(node('small',(p.team||'No team')+(p.lead?' · Team lead':''),'tag'))
    }
    row.append(info,node('span',p.status,'badge '+(p.status==='active'?'green':p.status==='pending'?'orange':'gray')))
    if(p.role!=='admin' && p.status!=='removed'){
      const controls=node('div','','actions')
      controls.append(action(p.team?'Edit team':'Assign team',()=>editTeam(p)),action(p.status==='pending'?'New code':'Reset access',()=>manage('reset',p)),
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
  const groups=card('Teams')
  const create=node('form','','invite')
  const name=node('input')
  name.placeholder='New team name'
  name.setAttribute('aria-label','New team name')
  name.maxLength=40
  name.required=true
  create.append(name,node('button','＋ Create team'))
  create.onsubmit=e=>{e.preventDefault();manage('createTeam',{team:name.value.trim()})}
  const grid=node('div','','teamList')
  for(const team of workplace.teams){
    const members=people.filter(p=>p.team===team)
    const lead=members.find(p=>p.lead)
    const tile=node('div','','teamTile')
    tile.append(node('b',team),node('small',lead?'Lead · '+lead.display:'No lead assigned'),
      node('p',members.map(m=>m.display).join(', ')||'No members yet'))
    grid.append(tile)
  }
  groups.append(create,grid)
  $('people').replaceChildren(stats(['active','pending','removed'].map(s=>[s[0].toUpperCase()+s.slice(1),people.filter(p=>p.status===s).length])),groups,directory,audit)
}
function editTeam(person){
  const box=node('dialog')
  const choose=node('select')
  choose.add(new Option('No team',''))
  options(choose,workplace.teams)
  choose.value=person.team
  const label=node('label','Team')
  label.append(choose)
  const flag=node('input')
  flag.type='checkbox'
  flag.checked=person.lead
  const role=node('label','','roleChoice')
  role.append(flag,' Team lead')
  const hint=node('p')
  const failure=node('p','','red')
  const current=()=>workplace.people.find(p=>p.team===choose.value && p.lead && p.id!==person.id)
  function explain(){
    flag.disabled=!choose.value || person.status!=='active'
    if(flag.disabled) flag.checked=false
    const other=current()
    const lines=[]
    if(person.status!=='active') lines.push('Activate this account before assigning a lead.')
    if(flag.checked) lines.push('Leads can see and reassign all tickets routed to their team.')
    if(flag.checked && other) lines.push('This replaces '+other.display+' as lead. They remain a member.')
    if(person.team && person.team!==choose.value) lines.push('Unfinished assignments in '+person.team+' will return to that team’s queue.')
    if(person.lead && (person.team!==choose.value||!flag.checked)) lines.push(person.team+' will need a new lead.')
    hint.textContent=lines.join(' ')
  }
  choose.onchange=flag.onchange=explain
  explain()
  const submit=action('Save assignment',async()=>{
    submit.disabled=true
    try{
      const result=await api('assignTeam',{username:person.username,team:choose.value,lead:flag.checked,replace:current()?.username})
      box.close()
      applyState(result)
    }catch(error){failure.textContent=error.message}
    finally{submit.disabled=false}
  })
  submit.className='primary'
  box.append(node('h2',accountName(person)),label,role,hint,failure,submit,action('Cancel',()=>box.close()))
  box.onclose=()=>box.remove()
  document.body.append(box)
  box.showModal()
}
async function manage(operation,p){
  if(operation==='remove'&&!confirm('Remove '+accountName(p)+'? This ends all sessions and returns unfinished assignments to the queue. History stays visible.')) return
  if(operation==='reset'&&!confirm('Issue a replacement code for '+accountName(p)+'? Current sessions, password and previous code will stop working.')) return
  const controls=$('people').querySelectorAll('button')
  controls.forEach(b=>b.disabled=true)
  try{
    const data=await api(operation,{username:p.username,display:p.display,team:p.team})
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
    $('enter').hidden=$('join').hidden=true
    setText('notice','Run npm start to sign in locally.')
    return
  }
  const target=location.hash
  if(['#activate','#login','#expired'].includes(target)) history.replaceState(null,'',location.pathname)
  const start=revision
  try{
    const state=await api('state')
    if(revision===start && !dialog.open && !access.open) applyState(state)
  }catch(error){
    if(error.message!=='Sign in to continue.') setText('notice',error.message)
    if(target==='#expired') setText('notice','Your session ended. Sign in again.')
    if(!access.open && ['#activate','#login','#expired'].includes(target)) openAccess(target==='#activate'?'activate':'login')
  }
}
initWorkplace()
setInterval(()=>{
  if(workplace && !document.hidden && !document.querySelector('dialog[open]') && !Array.from($('people').querySelectorAll('input')).some(el=>el.value)) sync()
},60000)
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload()})

function requestEditor(request=null,decline=false){
  const box=node('dialog','','requestBox')
  const editor=node('form')
  const title=request?(decline?'Decline request':'Approve and route'):'Request an incident'
  const failure=node('p','','red')
  failure.setAttribute('role','alert')
  const submit=node('button',request?(decline?'Decline request':'Approve & create incident'):'Send to Customer Care','primary')
  const close=action('Cancel',()=>box.close())
  editor.append(node('h2',title))
  function field(type,name,text,values){
    const wrap=node('label',text)
    const control=node(type)
    control.name=name
    control.required=true
    if(values) options(control,values)
    wrap.append(control)
    editor.append(wrap)
    return control
  }
  if(!request){
    editor.append(node('p','Customer Care will review your request before an incident enters the queue.'))
    field('input','summary','Summary').maxLength=100
    field('select','service','Service',services)
    field('select','level','Requested priority',levels).value='Medium'
    const details=field('textarea','details','What happened and who is affected?')
    details.rows=5
    details.maxLength=1500
  }else{
    editor.append(node('p',request.id+' · '+request.requester),node('h3',request.summary),node('p',request.details))
    if(decline){
      const why=field('textarea','reason','Reason shared with the requester')
      why.maxLength=600
      why.rows=4
    }else{
      const team=field('select','team','Receiving team',workplace.teams)
      team.value=request.team||workplace.me.team
      const owner=field('select','owner','Assign to')
      team.onchange=()=>{
        owner.replaceChildren(new Option('Unassigned','Unassigned'))
        options(owner,workplace.routing.filter(p=>p.team===team.value).map(accountName))
      }
      team.onchange()
      editor.append(node('p','The incident will open with the requested priority. Its SLA starts on approval.'))
    }
  }
  editor.append(failure,submit,close)
  editor.onsubmit=async e=>{
    e.preventDefault()
    submit.disabled=close.disabled=true
    try{
      const operation=request?(decline?'decline':'approve'):'request'
      const state=await api(operation,{...Object.fromEntries(new FormData(editor)),requestId:request?.id})
      box.close()
      applyState(state)
      show(5)
    }catch(error){failure.textContent=error.message}
    finally{submit.disabled=close.disabled=false}
  }
  box.append(editor)
  box.onclose=()=>box.remove()
  document.body.append(box)
  box.showModal()
}

function renderRequests(){
  const {me,requests}=workplace
  const inbox=$('requests')
  const description=me.care?'Review incoming requests. Approve to open an incident, or decline with a reason.':
    me.role==='admin'?'All workplace requests. Customer Care reviews and routes each submission.':
    'Track your submissions to Customer Care. Approved requests include the incident number.'
  inbox.replaceChildren(node('p',description,'requestIntro'))
  const pending=requests.filter(r=>r.status==='Pending').reverse()
  const decided=requests.filter(r=>r.status!=='Pending').sort((a,b)=>b.reviewed-a.reviewed)
  for(const [title,list] of [['Awaiting review',pending],['Decision history',decided]]){
    inbox.append(node('h2',title+' · '+list.length))
    if(!list.length) inbox.append(node('p',title==='Awaiting review'?'No pending requests.':'No decisions yet.','requestIntro'))
    for(const r of list){
      const item=card(r.summary,node('small',[r.id,r.requester,r.team,r.service,r.level,new Date(r.created).toLocaleString()].filter(Boolean).join(' · ')),node('p',r.details))
      item.prepend(node('span',r.status,'badge '+({Pending:'orange',Approved:'green',Declined:'red'})[r.status]))
      if(r.status==='Pending' && me.care){
        if(r.requester===accountName(me)) item.append(node('p','Another Customer Care member must review this request.'))
        else item.append(action('Review & approve',()=>requestEditor(r)),action('Decline',()=>requestEditor(r,true)))
      }else if(r.reviewed){
        item.append(node('p',r.reviewer+' · '+new Date(r.reviewed).toLocaleString()))
        if(r.reason) item.append(node('p','Reason · '+r.reason))
        if(r.ticketId){
          const linked=tickets.find(t=>t.id===r.ticketId)
          item.append(linked?action('Open '+r.ticketId+' →',()=>openTicket(linked)):node('p',r.ticketId+' · Routed to '+r.assignedTeam))
        }
      }
      inbox.append(item)
    }
  }
}
