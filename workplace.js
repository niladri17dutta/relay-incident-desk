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
  const {invite,...state}=data
  workplace=state
  if(data.me.role==='admin'){
    $('welcome').hidden=$('workspace').hidden=$('bell').hidden=true
    $('platform').hidden=false
    setText('identity','Platform admin')
    setText('account','Edit Profile')
    renderPlatform()
    return
  }
  $('platform').hidden=true
  services.splice(0,services.length,...data.services)
  fields.service.replaceChildren()
  options(fields.service,services)
  $('bell').hidden=false
  displayAlerts(data.alerts||[])
  const pending=data.requests.filter(r=>r.status==='Pending').length
  setText('requestsTab','Requests'+(pending?' ('+pending+')':''))
  setText('add',(data.me.care||data.me.role==='company')?'＋ New incident':'＋ Request incident')
  const admin=data.me.role==='company'
  tickets=data.tickets
  owners.splice(0,owners.length,'Unassigned',...data.people.filter(p=>p.status==='active').map(accountName))
  fields.owner.replaceChildren()
  options(fields.owner,owners)
  $('welcome').hidden=true
  $('workspace').hidden=false
  const filter=$('teamFilter'),selected=filter.value
  filter.replaceChildren(new Option('All teams',''),new Option('No team','-'))
  options(filter,data.teams)
  filter.value=data.teams.includes(selected)||selected==='-'?selected:''
  const reviews=data.proposals.filter(p=>p.status==='Pending'&&canReviewStaff(p)).length
  $('teamTab').textContent=(admin?'Management':'My team')+(reviews?' ('+reviews+')':'')
  if(!admin && !data.me.team && view===4) show(0)
  $('teamTab').hidden=!admin && !data.me.team
  $('scope').hidden=false
  setText('identity',data.client.name+' · '+data.me.display)
  setText('account','Edit Profile')
  setText('scopeText',admin?data.client.name+' management · Open any incident to edit, respond, resolve or reopen':data.me.care?data.me.team+' · Customer cases and requests':data.me.lead?data.me.team+' lead · Team and personal tickets':(data.me.team||'Member')+' · Personal tickets')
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
  }catch(error){setText(workplace?.me.role==='admin'?'platformError':'warning',error.message)}
  finally{loading=false}
}
function prepareEditor(ticket){
  const me=workplace.me
  const admin=me.role==='company'
  const team=ticket?ticket.team||'':me.team||workplace.careTeam
  const intake=!ticket && (me.care||admin)
  $('customerIntake').replaceChildren()
  if(intake) customerFields($('customerIntake'))
  if(ticket?.customer) $('customerIntake').append(customerInfo(ticket.customer),contactHistory(ticket))
  const manages=admin||intake||(me.lead && me.team===team)
  const readonly=!!(ticket && !manages && ticket.owner!==accountName(me) && ticket.reporter!==accountName(me))
  const notesOnly=!manages && ticket && ticket.owner!==accountName(me)
  fields.team.replaceChildren()
  if(!intake) fields.team.add(new Option('No team',''))
  options(fields.team,workplace.teams)
  fields.team.value=team
  fields.team.disabled=!intake
  form.querySelector('.primary').hidden=readonly
  fields.note.disabled=readonly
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
  setText('reporter',ticket?'Reported by '+ticket.reporter+(admin?' · Edit details, add a response or change the status':readonly?' · Read only':notesOnly?' · You can add work notes.':''):'')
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
  const editingProfile=mode==='profile'
  for(const name of ['display','username','code','current']){
    const input=credentials.elements[name]
    input.disabled=name==='username'?activate:name==='code'?!activate:!editingProfile
    input.parentElement.hidden=input.disabled
  }
  const org=credentials.elements.workspace
  org.disabled=org.parentElement.hidden=editingProfile
  credentials.elements.password.required=!editingProfile
  if(editingProfile){
    credentials.elements.display.value=workplace.me.display
    credentials.elements.username.value=workplace.me.username
  }
  org.value='ABC'
  credentials.elements.password.minLength=login?1:12
  credentials.elements.password.autocomplete=login?'current-password':'new-password'
  setText('accessTitle',login?'Workplace sign in':activate?'Activate account':'Edit Profile')
  setText('accessInfo',login?'Enter your company code and username. Platform administrators use PLATFORM.':activate?'Enter your company code and private invitation. Choose a password of at least 12 characters.':'Confirm with your current password. Leave the new password blank to keep it. Saving signs out other sessions.')
  setText('passwordLabel',login?'Password':editingProfile?'New password (optional, 12–128 characters)':'New password · 12–128 characters')
  setText('submitAccess',login?'Sign in':activate?'Activate and sign in':'Save profile')
  setText('switchAccess',login?'Activate account':'Back to sign in')
  $('switchAccess').hidden=!!workplace
  $('logout').hidden=!workplace
  setText('accessError','')
  if(!access.open) access.showModal()
  credentials.querySelector('input:enabled').focus()
}
$('enter').onclick=()=>openAccess('login')
$('join').onclick=()=>openAccess('activate')
$('account').onclick=()=>openAccess(workplace?'profile':'login')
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
    if(accessMode==='profile') setText(workplace.me.role==='admin'?'platformError':'warning','Profile saved. Signed in as @'+result.me.username+'.')
  }catch(error){setText('accessError',error.message)}
  finally{$('submitAccess').disabled=false;$('switchAccess').disabled=false}
}
$('logout').onclick=async()=>{
  try{await api('logout');document.body.hidden=true;location.replace(location.pathname)}
  catch(error){setText('accessError',error.message)}
}
$('sync').onclick=sync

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
  const submit=node('button',request?(decline?'Decline request':'Approve & create incident'):'Submit for review','primary')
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
    editor.append(node('p','A reviewer must approve your request before an incident enters the queue.'))
    customerFields(editor)
    field('input','summary','Summary').maxLength=100
    field('select','service','Service',services)
    field('select','level','Requested priority',levels).value='Medium'
    const details=field('textarea','details','What happened and who is affected?')
    details.rows=5
    details.maxLength=1500
  }else{
    editor.append(node('p',request.id+' · '+request.requester),node('h3',request.summary),node('p',request.details))
    if(request.customer) editor.append(customerInfo(request.customer))
    if(decline){
      const why=field('textarea','reason','Reason shared with the requester')
      why.maxLength=600
      why.rows=4
    }else{
      const team=field('select','team','Receiving team',workplace.teams)
      team.value=request.team||workplace.me.team||workplace.careTeam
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
      const state=await api(operation,{...Object.fromEntries(new FormData(editor)),requestId:request?.id,customerVersion:request?.customerVersion||0})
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
    me.role==='company'?'You and '+workplace.careTeam+' can approve and route requests or decline with a reason. The first decision is final.':
    'Track your submissions to '+workplace.careTeam+'. Approved requests include the incident number.'
  inbox.replaceChildren(node('p',description,'requestIntro'))
  if(me.role==='company') inbox.append(action('Submit for independent review',()=>requestEditor()))
  const pending=requests.filter(r=>r.status==='Pending').reverse()
  const decided=requests.filter(r=>r.status!=='Pending').sort((a,b)=>b.reviewed-a.reviewed)
  for(const [title,list] of [['Awaiting review',pending],['Decision history',decided]]){
    inbox.append(node('h2',title+' · '+list.length))
    if(!list.length) inbox.append(node('p',title==='Awaiting review'?'No pending requests.':'No decisions yet.','requestIntro'))
    for(const r of list){
      const item=card(r.summary,node('small',[r.id,r.requester,r.team,r.service,r.level,new Date(r.created).toLocaleString()].filter(Boolean).join(' · ')),node('p',r.details))
      item.id='request-'+r.id
      if(r.customer) item.append(customerInfo(r.customer))
      item.prepend(node('span',r.status,'badge '+({Pending:'orange',Approved:'green',Declined:'red'})[r.status]))
      if(r.status==='Pending' && (me.care||me.role==='company')){
        if(r.requester===accountName(me)) item.append(node('p','Another reviewer must handle this request.'))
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

// Personal inbox. Only identifiers and event types appear outside the authorized case view.
let notifications=null, toastTimer, inboxBusy=false
function displayAlerts(list){
  const latest=list.find(a=>!a.seen && notifications && !notifications.some(n=>n.id===a.id))
  notifications=list
  const count=list.filter(a=>!a.seen).length
  $('unread').hidden=!count
  const total=count===100?'100+':String(count)
  setText('unread',total)
  $('bell').setAttribute('aria-label','Notifications · '+total+' unread')
  setText('inboxInfo',total+' unread · Up to 100 alerts')
  $('readAll').disabled=!count
  if(latest){
    setText('toast',latest.message+' · '+latest.target)
    $('toast').hidden=false
    clearTimeout(toastTimer)
    toastTimer=setTimeout(()=>$('toast').hidden=true,6500)
  }else if(!count) $('toast').hidden=true
  $('messages').replaceChildren(...list.map(a=>{
    const button=action('',()=>visitAlert(a))
    button.className='alertItem'+(a.seen?'':' fresh')
    button.append(node('b',a.message),node('small',a.target+' · '+new Date(Number(a.created)).toLocaleString()))
    return button
  }))
  if(!list.length) $('messages').append(node('p','You’re all caught up. New requests, decisions and assignments will appear here.'))
}
async function updateInbox(payload=null){
  if(!workplace || workplace.me.role==='admin' || (!payload && inboxBusy)) return
  const start=revision
  inboxBusy=true
  try{
    const data=await api(payload?'read':'inbox',payload||{})
    if(data.user!==workplace.me.id){location.reload();return}
    if(start===revision || payload) displayAlerts(data.alerts)
  }catch(error){setText('inboxInfo',error.message)}
  finally{inboxBusy=false}
}
function showInbox(){
  $('toast').hidden=true
  $('alerts').showModal()
  updateInbox()
}
$('bell').onclick=$('toast').onclick=showInbox
$('hideAlerts').onclick=()=>$('alerts').close()
$('readAll').onclick=()=>updateInbox({all:true})
async function visitAlert(alert){
  await updateInbox({id:alert.id})
  try{
    const data=await api('state')
    $('alerts').close()
    applyState(data)
    if(alert.target==='STAFF'){show(4);return}
    if(workplace.incoming.some(t=>t.id===alert.target)){show(0);return}
    const ticket=tickets.find(t=>t.id===alert.target)
    if(ticket){openTicket(ticket);return}
    if(workplace.requests.some(r=>r.id===alert.target)){
      show(5)
      const item=$('request-'+alert.target)
      item.scrollIntoView({block:'center'})
      item.classList.add('highlight')
      return
    }
    setText('warning','This record is no longer available to your account.')
  }catch(error){setText('inboxInfo',error.message)}
}
setInterval(()=>{if(!document.hidden) updateInbox()},25000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden) updateInbox()})

const contactChannels=['Email','Phone','Chat','Web','In person']
function labeledControl(parent,tag,name,title,values){
  const label=node('label',title)
  const input=node(tag)
  input.name=name
  if(values) options(input,values)
  label.append(input)
  parent.append(label)
  return input
}
function customerFields(parent){
  const box=node('div','','customerBox')
  const label=node('label','','roleChoice')
  const toggle=node('input')
  toggle.type='checkbox'
  label.append(toggle,' Customer support case')
  const group=node('div')
  const name=labeledControl(group,'input','customerName','Customer name')
  name.maxLength=80
  const email=labeledControl(group,'input','customerEmail','Customer email')
  email.type='email'
  email.maxLength=160
  const company=labeledControl(group,'input','company','Company (optional)')
  company.maxLength=100
  const channel=labeledControl(group,'select','channel','Reported via',contactChannels)
  if(workplace.me.role==='company'||workplace.me.care){
    const profiles=(workplace.customers||[]).filter(c=>!c.deleted)
    const picker=labeledControl(group,'select','customerId','Directory customer')
    picker.add(new Option('Enter new details',''))
    for(const c of profiles) picker.add(new Option(c.name+' · '+c.email+' · '+c.company,c.id))
    group.prepend(picker.parentElement)
    const version=node('input')
    version.type='hidden'
    version.name='profileVersion'
    group.append(version)
    picker.onchange=()=>{
      const c=profiles.find(c=>c.id===picker.value)
      version.value=c?.version||''
      name.value=c?.name||''
      email.value=c?.email||''
      company.value=c?.company||''
      for(const field of [name,email,company]) field.readOnly=!!c
      if(c) channel.value=c.channel
    }
  }
  name.required=email.required=true
  toggle.onchange=()=>{
    group.hidden=!toggle.checked
    for(const control of group.querySelectorAll('input,select')) control.disabled=group.hidden
  }
  toggle.onchange()
  box.append(label,group)
  parent.append(box)
}
function customerInfo(customer){
  const info=node('div','','customerBox')
  info.append(node('b',[customer.name,customer.company].filter(Boolean).join(' · ')),
    node('small',customer.email+' · '+customer.channel))
  return info
}
function contactHistory(ticket){
  const box=node('details')
  const entries=ticket.contacts||[]
  box.append(node('summary','Customer interactions ('+entries.length+')'))
  for(const c of entries){
    box.append(node('p',[c.outcome,c.channel,c.due].filter(Boolean).join(' · ')),node('small',c.actor+' · '+new Date(c.at).toLocaleString()),node('p',c.text))
  }
  if(!entries.length) box.append(node('p','No interactions recorded yet.'))
  return box
}
function logContact(ticket){
  const modal=node('dialog','','requestBox')
  const editor=node('form')
  editor.append(node('h2','Log customer contact'),customerInfo(ticket.customer),node('p',ticket.id+' · '+ticket.summary),node('small','Internal record only. Saving does not send a message.'))
  const channel=labeledControl(editor,'select','channel','Contact channel',contactChannels)
  channel.value=ticket.customer.channel
  const statuses=['Contacted','Waiting for customer','Follow-up scheduled']
  if(ticket.closed) statuses.push('Customer confirmed resolution')
  const outcome=labeledControl(editor,'select','outcome','Outcome',statuses)
  const due=labeledControl(editor,'input','due','Follow-up date')
  due.type='date'
  due.required=true
  outcome.onchange=()=>{due.parentElement.hidden=due.disabled=outcome.value!=='Follow-up scheduled'}
  outcome.onchange()
  const text=labeledControl(editor,'textarea','text','Conversation and next steps')
  text.required=true
  text.maxLength=1000
  text.rows=4
  const error=node('p','','red')
  const save=node('button','Save interaction','primary')
  editor.append(error,save,action('Cancel',()=>modal.close()))
  editor.onsubmit=async e=>{
    e.preventDefault()
    save.disabled=true
    try{
      const state=await api('contact',{...Object.fromEntries(new FormData(editor)),id:ticket.id,version:ticket.version})
      modal.close()
      applyState(state)
    }catch(err){error.textContent=err.message}
    finally{save.disabled=false}
  }
  modal.append(editor)
  modal.onclose=()=>modal.remove()
  document.body.append(modal)
  modal.showModal()
}
function editCustomer(t){
  const c=t.customer||{}
  const linked=t.status?'request':'incident and its linked request'
  operation((t.customer?'Edit':'Add')+' customer · '+t.id,
    'Updates this '+linked+' only. Other cases sharing the same email stay unchanged. Save any incident edits first.',
    'editCustomer',{id:t.id,version:t.status?t.customerVersion||0:t.version},[
      ['customerName','Customer name','input',null,c.name],
      ['customerEmail','Email','input',null,c.email],
      ['company','Company (optional)','input',null,c.company],
      ['channel','Reported via','select',contactChannels,c.channel]
    ],'Save customer')
}
function renderBin(){
  const box=$('recycleBin')
  box.hidden=workplace.me.role!=='company'
  if(box.hidden) return
  const items=workplace.bin||[]
  setText('binTitle','Recycle bin · '+items.length)
  const list=$('binList')
  list.replaceChildren(node('p',items.length?'Restoring keeps the original incident ID, history and creation time.':'No deleted incidents.'))
  for(const t of items){
    const row=node('article','','caseRow')
    row.append(node('b',t.id+' · '+t.summary),node('small',[t.team,t.stage,'Deleted by '+t.deleted.by,new Date(t.deleted.at).toLocaleString()].filter(Boolean).join(' · ')),
      action('Restore incident',()=>operation('Restore '+t.id+'?',t.summary+' · Returns to the original queue. If the previous owner is unavailable, open work becomes unassigned.','restoreIncident',{id:t.id,version:t.version},[],'Restore incident')))
    list.append(row)
  }
}
let archivedCustomers=false
function customerProfile(c){
  operation(c?'Edit customer':'Add customer','Directory changes preserve the original details on existing incidents.',c?'updateProfile':'createProfile',c?{id:c.id,version:c.version}:{},[
    ['customerName','Full name','input',null,c?.name],
    ['customerEmail','Email','input',null,c?.email],
    ['company','Company (optional)','input',null,c?.company],
    ['channel','Preferred channel','select',contactChannels,c?.channel]
  ],'Save customer')
}
function renderDirectory(query,filter,due){
  const root=$('clients')
  const customers=workplace.customers||[]
  const bar=node('div','','ops')
  bar.append(action('Add customer',()=>customerProfile()))
  const manager=workplace.me.role==='company'
  if(manager) bar.append(action(archivedCustomers?'Active customers':'Deleted customers · '+customers.filter(c=>c.deleted).length,()=>{
    archivedCustomers=!archivedCustomers
    $('findClient').value=''
    $('clientFilter').selectedIndex=0
    renderCustomers()
  }))
  root.replaceChildren(bar)
  const records=[...tickets,...workplace.bin,...workplace.requests.filter(r=>!r.ticketId)].sort((a,b)=>b.created-a.created)
  for(const c of [...customers].sort((a,b)=>b.created-a.created)){
    if(!!c.deleted!==(manager&&archivedCustomers)) continue
    const all=records.filter(t=>t.customer?.id===c.id)
    if(![c.name,c.email,c.company,c.id,...all.map(t=>t.id+' '+t.summary)].join(' ').toLowerCase().includes(query)) continue
    const live=all.filter(t=>!t.deleted)
    if(filter!=='All cases'&&!live.some(t=>filter==='Open cases'?!t.closed&&(!t.status||t.status==='Pending'):filter==='Resolved'?t.closed:filter==='Follow-up due'?due(t):t.contacts?.[0]?.outcome===filter)) continue
    const panel=card(c.name,node('small',[c.email,c.company,c.channel,c.id].filter(Boolean).join(' · ')))
    const ops=node('div','','ops')
    const key={id:c.id,version:c.version}
    if(c.deleted) ops.append(action('Restore customer',()=>operation('Restore customer?',c.name,'restoreProfile',key,[],'Restore')))
    else ops.append(action('Edit customer',()=>customerProfile(c)))
    if(manager&&!c.deleted) ops.append(action('Delete customer',()=>operation('Delete customer?',c.name+' will move to Deleted customers. Linked incidents and their historical contact details remain available.','deleteProfile',key,[],'Delete customer')))
    const history=node('details')
    history.append(node('summary','Incident history · '+all.filter(t=>!t.status).length+' incidents · '+all.filter(t=>t.status).length+' requests'))
    if(!all.length) history.append(node('p','No incidents or requests yet.'))
    for(const t of all){
      const line=node('article','','caseRow')
      line.append(node('b',t.id+' · '+t.summary),node('small',[t.deleted?'Recycle bin':'',t.stage||t.status,t.team,t.owner,new Date(t.created).toLocaleString()].filter(Boolean).join(' · ')))
      if(t.status) line.append(node('p',t.details),action('View request',()=>{show(5);$('request-'+t.id)?.scrollIntoView()}))
      else{
        if(t.resolution) line.append(node('p',t.resolution))
        const timeline=node('details')
        timeline.append(node('summary','Full activity · '+t.history.length),...t.history.map(h=>node('p',h)))
        line.append(timeline,contactHistory(t))
        if(!t.deleted) line.append(action('Open incident',()=>openTicket(t)))
      }
      if(workplace.me.care&&!t.deleted&&!t.status) line.append(action('Log contact',()=>logContact(t)))
      if(manager&&!t.deleted) line.append(action('Edit case contact',()=>editCustomer(t)))
      history.append(line)
    }
    panel.append(ops,history)
    root.append(panel)
  }
  if(root.children.length===1) root.append(card('No matching customers',node('p','Add a customer without opening an incident, or check your search and filters.')))
}
function renderCustomers(){
  const {me,requests}=workplace
  const query=$('findClient').value.toLowerCase().trim()
  const filter=$('clientFilter').value
  const now=new Date()
  const today=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
  if(me.role==='company'||me.care) return renderDirectory(query,filter,t=>!!t.contacts?.[0]?.due && t.contacts[0].due<=today)
  const groups=new Map()
  const cases=[...tickets,...requests.filter(r=>!r.ticketId || !tickets.some(t=>t.id===r.ticketId))]
    .filter(t=>t.customer).sort((a,b)=>b.created-a.created)
  const due=t=>!!t.contacts?.[0]?.due && t.contacts[0].due<=today
  for(const t of cases){
    const c=t.customer
    if(![c.email,c.company,c.name,t.id,t.summary,t.requestId].join(' ').toLowerCase().includes(query)) continue
    if(filter==='Open cases' && (t.closed || (t.status && t.status!=='Pending'))) continue
    if(filter==='Follow-up due' && !due(t)) continue
    if(filter==='Waiting for customer' && t.contacts?.[0]?.outcome!==filter) continue
    if(filter==='Resolved' && !t.closed) continue
    if(!groups.has(c.email)) groups.set(c.email,[])
    groups.get(c.email).push(t)
  }
  const root=$('clients')
  root.replaceChildren(stats([['Customers in view',groups.size],['Cases in view',[...groups.values()].flat().length],['Follow-ups due · all',cases.filter(due).length]]))
  if(!groups.size) root.append(card('No matching customer cases',node('p','Select Customer support case when submitting a request or creating an incident. Clear the filters to see all accessible cases.')))
  for(const group of groups.values()){
    const customer=group[0].customer
    const panel=card(customer.name,node('small',[customer.email,customer.company].filter(Boolean).join(' · ')))
    for(const t of group){
      const line=node('article','','caseRow')
      const meta=[t.id,t.channel||t.customer.channel,t.team,t.owner,new Date(t.created).toLocaleDateString()].filter(Boolean)
      line.append(node('span',t.stage||t.status,'badge '+(t.closed?'green':'blue')),node('h3',t.summary),node('small',meta.join(' · ')))
      if(me.role==='company' && !t.ticketId) line.append(action('Edit customer',()=>editCustomer(t)))
      if(t.status){
        line.append(action('View request',()=>{show(5);$('request-'+t.id).scrollIntoView({block:'center'})}))
      }else{
        const last=t.contacts?.[0]
        if(last) line.append(node('p',[last.outcome,last.due].filter(Boolean).join(' · '),due(t)?'red':''))
        if(t.closed) line.append(node('p',t.resolution||'Resolved'))
        line.append(contactHistory(t),action('Open incident',()=>openTicket(t)))
        if(me.care || t.owner===accountName(me)||(me.lead && t.team===me.team)) line.append(action('Log contact',()=>logContact(t)))
      }
      panel.append(line)
    }
    root.append(panel)
  }
}
$('findClient').oninput=renderCustomers
$('clientFilter').onchange=renderCustomers
initWorkplace()


// All management dialogs go through the same server-side decision endpoints.
function operation(title,description,operationName,payload={},controls=[],buttonLabel='Confirm'){
  const box=node('dialog','','requestBox')
  const formNode=node('form')
  formNode.append(node('h2',title),node('p',description))
  for(const [name,caption,type='input',choices,initial] of controls){
    const field=labeledControl(formNode,type,name,caption,choices)
    field.required=name!=='company'
    if(name==='customerEmail') field.type='email'
    if(initial) field.value=initial
    if(type==='textarea') field.rows=4
    if(type!=='select') field.maxLength=({customerEmail:160,company:100,username:32,display:50,title:operationName==='publishGuide'?100:60,clientCode:20,team:40,name:operationName==='renameTeam'?40:['createService','renameService'].includes(operationName)?50:80,reason:['handoff','publishGuide'].includes(operationName)?1000:400})[name]||80
  }
  const failure=node('p','','red')
  failure.setAttribute('role','alert')
  const submit=node('button',buttonLabel,'primary')
  const cancel=action('Cancel',()=>box.close())
  if(operationName==='assignIncident'){
    const owner=formNode.elements.username
    const team=formNode.elements.team
    team.onchange=()=>{
      owner.replaceChildren(new Option('Select a member',''))
      const current=tickets.find(t=>t.id===payload.id)
      for(const p of workplace.people){
        if(p.team===team.value && p.status==='active' && p.role==='member' && accountName(p)!==current?.owner)
          owner.add(new Option(accountName(p)+(p.lead?' · Lead':''),p.username))
      }
    }
    team.onchange()
  }
  if(operationName==='moveLead'){
    const notice=node('p')
    notice.setAttribute('aria-live','polite')
    formNode.append(notice)
    formNode.onchange=()=>{
      const team=formNode.elements.team.value
      const leading=formNode.elements.destinationRole.value==='Team lead'
      const current=workplace.people.find(m=>m.team===team&&m.lead)
      payload.previous=current?.id||null
      const replace=leading&&current
      notice.textContent=replace?accountName(current)+' will remain in '+team+' as a member and lose lead permissions. Their pending proposals will be superseded.':leading?'The vacant lead position in '+team+' will be filled.':'Leadership in '+team+' will stay unchanged.'
      submit.textContent=replace?'Transfer and replace lead':'Transfer now'
    }
    formNode.onchange()
  }
  formNode.append(failure,submit,cancel)
  formNode.onsubmit=async e=>{
    e.preventDefault()
    const values={...payload,...Object.fromEntries(new FormData(formNode))}
    submit.disabled=cancel.disabled=true
    try{
      const data=await api(operationName,values)
      box.close()
      if(dialog.open) dialog.close()
      if(['createProfile','updateProfile','restoreProfile'].includes(operationName)){
        archivedCustomers=false
        $('findClient').value=''
        $('clientFilter').selectedIndex=0
      }
      if(operationName==='editCustomer' && view===6) $('findClient').value=''
      applyState(data)
      if(operationName==='restoreIncident'){show(0);clearFilters()}
      if(data.invite){
        const company=data.companies?.find(c=>c.code===values.clientCode?.trim().toUpperCase())
        const proposal=data.proposals?.find(p=>p.id===values.id)
        $('secret').value=data.invite
        setText('who','Company code · '+(company?.code||data.client.code)+'   /   Username · '+(company?.username||proposal?.username||values.username.trim().toLowerCase()))
        setText('copyCode','Copy code')
        $('invitation').showModal()
      }
    }catch(error){failure.textContent=error.message}
    finally{submit.disabled=cancel.disabled=false}
  }
  box.append(formNode)
  box.addEventListener('cancel',e=>{if(submit.disabled)e.preventDefault()})
  box.onclose=()=>box.remove()
  document.body.append(box)
  box.showModal()
}
$('onboard').onclick=()=>operation('Onboard company','Create an isolated workspace with a Customer Care team and a one-time management invitation.','onboard',{},[['name','Company name'],['clientCode','Company code · 2–20 letters, numbers or hyphens']],'Create company')
function renderPlatform(){
  const {companies,events}=workplace
  const root=$('companyList')
  const current=companies.filter(c=>!c.access.startsWith('deleted'))
  root.replaceChildren(stats([['Active companies',current.filter(c=>c.access==='active').length],['Suspended',current.filter(c=>c.access==='suspended').length],['Deleted',companies.length-current.length]]))
  const removed=card('Deleted companies',node('p','Records and login codes are retained. Restore a company to return it to the directory.'))
  const list=card('Client directory',node('p','Company management controls staff and complaint records. Access codes expire in 24 hours.'))
  for(const c of companies){
    const row=node('div','','person')
    const info=node('div')
    info.append(node('b',c.name),node('small',c.code+' · '+(c.managerName?c.managerName+' (@'+c.username+')':'Awaiting setup')+(c.lastSeen?' · Last login '+new Date(c.lastSeen).toLocaleString():'')))
    const first=c.status==='Awaiting setup'
    const deleted=c.access.startsWith('deleted')
    const suspended=c.access==='suspended'
    const control=(label,method,message)=>action(label,()=>operation(label,c.name+' ('+c.code+'). '+message,method,{clientCode:c.code,originalName:c.name,previous:c.access},[],label))
    if(deleted){
      row.append(info,node('span','Deleted','badge orange'),control('Restore company','restoreCompany',c.access==='deleted_suspended'?'The company will remain suspended until you reactivate it.':'Staff will be able to sign in again.'))
      removed.append(row)
      continue
    }
    row.append(info)
    if(suspended) row.append(node('span','Suspended','badge orange'),control('Reactivate company','reactivateCompany','Staff can sign in again with their existing credentials.'))
    else row.append(node('span',c.status,'badge '+(c.status==='active'?'green':'orange')),
      action('Edit company',()=>operation('Edit company','Changing the login code requires staff to sign in again with the new code. Accounts and cases stay with this company.','editCompany',{clientCode:c.code,originalName:c.name},[['name','Company name','input',null,c.name],['newCode','Login code · 2–20 letters, numbers or hyphens','input',null,c.code]],'Save company')),
      action(first?'Set up management':'Reset company access',()=>operation(c.name,first?'Generate a private activation code for the company manager.':'This will end the company manager’s sessions and replace their login with a new activation code. Staff access is unchanged.','resetCompany',{clientCode:c.code},[],'Issue code')))
    if(c.managerId) row.append(action('Edit management account',()=>operation('Edit management account',
      c.name+' ('+c.code+') · Share the new username with the manager for their next sign-in. The password, company code and access status stay unchanged.',
      'editManagement',{clientCode:c.code,managerId:c.managerId,previousUsername:c.username,previousDisplay:c.managerName},
      [['display','Manager name','input',null,c.managerName],['username','Login username','input',null,c.username]],'Save changes')))
    if(!suspended) row.append(control('Suspend company','suspendCompany','End all staff sessions and block sign-in and activation until reactivated.'))
    row.append(control('Delete company','deleteCompany','Sign everyone out and move this company to Deleted companies. All records will be retained for restoration.'))
    list.append(row)
  }
  root.append(list)
  if(current.length!==companies.length) root.append(removed)
  root.append(card('Platform activity',...events.map(e=>node('p',new Date(Number(e.at_ms)).toLocaleString()+' · '+e.message))))
}
const personInputs=[['display','Full name'],['username','Username'],['title','Job title']]
function canReviewStaff(d){
  const {me,vacant}=workplace
  if(me.role==='company') return d.review==='company' || vacant.includes(d.team)
  return me.lead && d.team===me.team && d.author!==me.id && d.review==='lead'
}
function renderTeam(){
  const {me,people,teams,services,proposals,events}=workplace
  const manager=me.role==='company'
  const root=$('people')
  const group=people.filter(p=>p.role==='member'&&p.status!=='removed')
  const active=group.filter(p=>p.status==='active')
  const waiting=proposals.filter(p=>p.status==='Pending')
  root.replaceChildren(stats([['Active staff',active.length],['Team leads',active.filter(p=>p.lead).length],['Pending decisions',waiting.length]]))
  if(manager){
    if(workplace.vacant.length){
      const coverage=card('Teams without an active lead',node('p',workplace.vacant.join(' · ')),node('p','Review staffing decisions below. Open Overview for handoffs and incident assignments.'))
      coverage.append(action('Overview · '+workplace.incoming.length+' incoming handoffs',()=>show(0)))
      if(workplace.careFallback) coverage.append(action('Review incident requests',()=>show(5)))
      root.append(coverage)
    }
    const config=card('Company settings',node('p','Configure your teams and service categories. Invite leads for vacant teams. Direct invitations and removals take effect without another approval.'))
    const buttons=node('div','','ops')
    buttons.append(action('＋ Team',()=>operation('New team','Create a team in '+workplace.client.name+'.','createTeam',{},[['team','Team name']])),
      action('＋ Service',()=>operation('Add service','Available in complaint intake for this company.','createService',{},[['name','Service category']])))
    buttons.append(action('Add member directly',()=>operation('Add team member','Issue an invitation immediately without a lead review.','addDirect',{},[...personInputs,['team','Team','select',teams]],'Issue invitation')))
    const vacant=teams.filter(t=>!group.some(p=>p.lead&&p.team===t))
    if(vacant.length) buttons.append(action('Invite team lead',()=>operation('Invite team lead','The lead must activate their personal account before managing membership.','newLead',{},[...personInputs,['team','Team','select',vacant]],'Issue invitation')))
    config.append(buttons,node('small','Services · Select a service to rename it'))
    const serviceActions=node('div','','ops')
    for(const original of services) serviceActions.append(action('Edit · '+original,()=>operation('Rename service','Update this service across complaints, requests and guides.','renameService',{original},[['name','Service name','input',null,original]],'Save name')))
    config.append(serviceActions)
    const grid=node('div','','teamList')
    for(const team of teams){
      const teamPeople=group.filter(p=>p.team===team)
      const lead=teamPeople.find(p=>p.lead)
      const tile=node('div','','teamTile')
      tile.append(node('b',team),node('small',lead?'Lead · '+lead.display+' · '+lead.status:'Needs a lead'),node('p',teamPeople.map(p=>p.display).join(', ')||'No staff'))
      if(team.toLowerCase()===workplace.careTeam.toLowerCase()) tile.append(node('small','Customer Care intake'))
      tile.append(action('Edit team name',()=>operation('Rename team','Membership, routing and pending handoffs will follow the new name.','renameTeam',{original:team},[['name','Team name','input',null,team]],'Save name')))
      grid.append(tile)
    }
    config.append(grid)
    root.append(config)
  }
  if(manager||me.lead){
    const approval=card('Staff approvals',node('p',manager?'Use Propose member for a reviewed invitation. Direct transfers and promotions take effect immediately. Only requested transfers need lead approval. Review hires and promotions proposed by leads here.':'Use the team directory below to add or remove members directly. For company review, submit a proposal instead.'))
    const choices=active.filter(p=>p.lead).map(p=>p.team)
    if(!manager||choices.length) approval.append(action('Propose member',()=>operation('Member onboarding',manager?'The receiving lead must approve before an account is created.':'Company management must approve before an account is created.','hire',{},[...personInputs,...(manager?[['team','Team','select',choices]]:[])],'Submit proposal')))
    for(const d of waiting){
      const block=node('div','','caseRow')
      block.append(node('b',d.kind+' · '+d.display+' (@'+d.username+')'),node('p',[d.from&&d.from!==d.team?d.from+' → '+d.team:d.team,d.title,d.proposal].filter(Boolean).join(' · ')),node('small','Proposed by '+d.by+' · Awaiting '+(workplace.vacant.includes(d.team)?'management · no active lead':d.review==='company'?'management':d.team+' lead')))
      if(canReviewStaff(d)){
        block.append(action('Approve',()=>operation('Approve '+d.kind.toLowerCase(),d.display+' · '+d.team+' · '+d.title+(d.kind==='Lead promotion'?' · The current lead will return to member status.':'')+(d.kind==='Transfer'?' · Open work returns to the original team.':''),'staffDecision',{id:d.id,approve:true},[],'Approve')),
          action('Decline',()=>operation('Decline proposal',d.display+' · '+d.team,'staffDecision',{id:d.id,approve:false},[['reason','Reason','textarea']])))
      }
      approval.append(block)
    }
    const past=node('details')
    past.append(node('summary','Decision history'))
    for(const d of proposals.filter(p=>p.status!=='Pending')) past.append(node('p',[d.status,d.kind,d.display,d.team,d.reviewer,d.reason].filter(Boolean).join(' · ')))
    approval.append(past)
    root.append(approval)
  }
  const roster=card(manager?'Company directory':me.team+' team')
  if(me.lead) roster.append(action('Add member directly',()=>operation('Add team member','Invite a member to '+me.team+' immediately without company approval. Share the one-time activation code privately.','addDirect',{team:me.team},personInputs,'Issue invitation')))
  if(manager||me.lead) roster.append(node('p','Counts reflect visible cases, current open assignments, recorded responses and resolutions. They do not measure time worked.'))
  for(const p of group){
    const row=node('div','','person')
    const info=node('div')
    const who=accountName(p)
    info.append(node('b',who),node('small',[p.team||'No team',p.lead?'Team lead':'Member',p.title].filter(Boolean).join(' · ')))
    if(manager||me.lead){
      const work=tickets.filter(t=>!t.closed&&t.owner===who)
      const replies=tickets.flatMap(t=>t.responses||[]).filter(r=>r.actor===who && r.text)
      const resolved=tickets.filter(t=>t.closed&&(t.resolvedBy||t.owner)===who)
      info.append(node('small',work.length+' open · '+work.filter(overdue).length+' overdue · '+replies.length+' responses · '+resolved.length+' resolved'))
    }
    row.append(info,node('span',p.status,'badge '+(p.status==='active'?'green':'orange')))
    const ops=node('div','','ops')
    if(manager||(me.lead&&!p.lead&&p.team===me.team)){
      const editLabel=p.lead?'Edit team lead':'Edit member'
      ops.append(action(editLabel,()=>operation(editLabel,'Changes take effect immediately. Share the new username with this person for their next sign-in. Job titles do not change permissions.',
        'editMember',{personId:p.id,previousUsername:p.username,previousDisplay:p.display,previousTitle:p.title},
        [['display','Full name','input',null,p.display],['username','Username','input',null,p.username],['title','Job title','input',null,p.title||(p.lead?'Team lead':'Member')]],'Save changes')))
      const suspended=p.status==='suspended'
      const label=suspended?'Reactivate user':'Suspend user'
      const detail=suspended?'Existing passwords will work again. Accounts awaiting setup receive a new activation code.':'All sessions and activation codes will end. Open assignments return to the queue. Team membership and role are retained.'
      ops.append(action(label,()=>operation(label,who+' · '+detail,suspended?'reactivateUser':'suspendUser',
        {personId:p.id,username:p.username,previous:p.status,from:p.team,lead:p.lead},[],label)))
    }
    if(p.status!=='suspended'&&((manager && p.lead)||(me.lead && !p.lead && me.team===p.team))){
      ops.append(action('Reset access',()=>operation('Reset access',who+' will be signed out and must set a new password with a one-time code.','reset',{username:p.username},[],'Issue reset code')))
    }
    if(manager && p.lead && p.status==='active'){
      const target={username:p.username,personId:p.id,from:p.team}
      const impact=p.team+' will have no lead until you appoint one. Management can review pending proposals while the position is vacant.'
      ops.append(action('Demote to member',()=>operation('Demote '+who+'?',impact+' They keep their assigned cases and lose lead permissions immediately.','demoteDirect',target,[],'Demote now')))
      const destinations=teams.filter(t=>t!==p.team)
      if(destinations.length) ops.append(action('Transfer team lead',()=>operation('Transfer '+who,impact+' Open assignments return to the original queue. No approval is required.','moveLead',target,[['team','Destination team','select',destinations],['destinationRole','New role','select',['Member','Team lead']]],'Transfer now')))
    }
    if(!p.lead && p.status==='active'){
      if(manager){
        const target={username:p.username,personId:p.id,from:p.team}
        const current=group.find(m=>m.lead && m.team===p.team)
        const destinations=teams.filter(t=>t!==p.team)
        if(p.team){
          const description=current?accountName(current)+' will stay in '+p.team+' as a member and lose lead permissions. Their pending proposals will be superseded.':'This will fill the vacant lead position in '+p.team+'.'
          ops.append(action(current?'Replace team lead':'Promote to team lead',()=>operation('Make '+who+' lead of '+p.team+'?',description+' Any pending proposals about '+p.display+' will also be superseded. No approval is required.','leadDirect',{...target,previous:current?.id||null},[],current?'Replace lead now':'Promote now')))
        }
        if(destinations.length) ops.append(action('Transfer directly',()=>operation('Transfer '+who,'Move immediately without approval. Open work returns to the original queue. Pending proposals about this member will be superseded.','transferDirect',target,[['team','Destination team','select',destinations]],'Transfer now')))
      }
      const available=active.filter(m=>m.lead&&m.team!==p.team).map(m=>m.team)
      if(manager && available.length) ops.append(action('Request transfer',()=>operation('Transfer '+p.display,'The destination lead must accept. Unfinished assignments return to the original team.','transfer',{username:p.username},[['team','New team','select',available],['title','Job title','input',null,p.title||'Member'],['reason','Reason','textarea']],'Request transfer')))
      if(me.lead && me.team===p.team){
        ops.append(action('Recommend promotion',()=>operation('Promote '+p.display,'Propose a job title for management approval.','promotion',{username:p.username},[['title','New job title'],['reason','Evidence and reason','textarea']])),
          action('Nominate successor',()=>operation('Nominate '+p.display,'If management approves, this member will replace you as team lead.','promotion',{username:p.username,lead:true},[['title','New job title'],['reason','Reason','textarea']])),
          action('Propose removal',()=>operation('Remove '+p.display,'Approval will end access and return open work to the team.','removeMember',{username:p.username},[['reason','Reason','textarea']])))
      }
    }
    if(manager||(me.lead&&!p.lead&&me.team===p.team)) ops.append(action('Remove directly',()=>operation('Remove '+who+'?', 'Access ends immediately. Open assignments return to '+p.team+'.'+(p.lead?' This team will need a new lead.':''),'removeDirect',{username:p.username,personId:p.id},[],'Remove now')))
    row.append(ops)
    roster.append(row)
  }
  root.append(roster)
  if(manager||me.lead){
    const removed=people.filter(p=>p.role==='member'&&p.status==='removed')
    if(removed.length){
      const archive=card('Removed users',node('p',manager?'Restore the same account and history with a new activation code. Choose a team and role.':'Restore former members directly to '+me.team+' with a new activation code.'))
      for(const p of removed){
        const row=node('div','','person')
        if(!manager) row.append(node('b',accountName(p)),action('Restore member',()=>operation('Restore member',accountName(p)+' will return to '+me.team+' as a member and must set a new password. No approval is required.',
          'restoreUser',{username:p.username,personId:p.id,team:me.team,position:'Member'},[],'Restore and issue code')))
        else row.append(node('b',accountName(p)),action('Restore user',()=>operation('Restore user',accountName(p)+' will need to set a new password. Only teams without a lead can accept a restored lead.',
          'restoreUser',{username:p.username,personId:p.id},[['team','Team','select',teams],['position','Role','select',['Member','Team lead']]],'Restore and issue code')))
        archive.append(row)
      }
      root.append(archive)
    }
  }
  if(manager){
    const audit=card('Company activity · latest 200 events')
    for(const event of events) audit.append(node('p',new Date(Number(event.at_ms)).toLocaleString()+' · '+event.actor+' · '+event.message))
    root.append(audit)
  }
}
function renderIncoming(){
  renderBin()
  const root=$('incoming')
  root.replaceChildren()
  for(const t of workplace.incoming){
    const box=card('Incoming handoff · '+t.id+' → '+t.handoff.to,node('b',t.summary),node('p',t.team+' · '+t.handoff.by+' · '+t.handoff.reason))
    const eligible=workplace.people.filter(p=>p.status==='active'&&p.team===t.handoff.to).map(p=>p.username)
    const payload={id:t.id,version:t.version}
    if(!eligible.length) box.append(node('p','Add an active member to accept this handoff.'))
    if(eligible.length) box.append(action('Accept and assign',()=>operation('Accept '+t.id,t.summary,'decideHandoff',{...payload,approve:true},[['username','Assign to username','select',eligible]])))
    box.append(action('Decline handoff',()=>operation('Decline '+t.id,t.summary,'decideHandoff',{...payload,approve:false},[['reason','Reason','textarea']])))
    root.append(box)
  }
}
function assignmentButton(t){
    const payload={id:t.id,version:t.version}
    const candidates=workplace.people.filter(p=>p.role==='member'&&p.status==='active'&&p.team&&accountName(p)!==t.owner)
    const teams=workplace.teams.filter(team=>candidates.some(p=>p.team===team))
    const caption=t.owner==='Unassigned'?'Assign incident':'Reassign incident'
    if(teams.length) return action(caption,e=>{
      e.stopPropagation()
      operation(caption+' · '+t.id,
      'Current assignment · '+(t.team||'No team')+' / '+t.owner+'. Select a team and active owner. Status and deadline stay unchanged.'+(t.handoff?' This replaces the pending handoff to '+t.handoff.to+'.':''),
      'assignIncident',payload,[['team','Team','select',teams,teams.includes(t.team)?t.team:teams[0]],['username','New owner','select',[]]],'Assign now')
    })
    return node('small','No other active team members available.')
}
function renderCaseActions(t){
  const root=$('handoffActions')
  root.replaceChildren()
  if(!t) return
  const me=workplace.me
  const lead=me.lead&&me.team===t.team
  const payload={id:t.id,version:t.version}
  if(t.handoff) root.append(node('p','Awaiting review by '+t.handoff.to+' or management · '+t.handoff.reason))
  if(!t.closed && me.role==='company'){
    root.append(assignmentButton(t))
    if(t.handoff) root.append(action('Cancel handoff',()=>operation('Cancel handoff',t.id+' · Cancel the handoff before resolving this incident. Save other changes first.','cancelHandoff',payload)))
  }
  if(me.role==='company'){
    const remove=action('Delete incident',()=>operation('Delete '+t.id+'?',t.summary+' · Move this incident, its linked request and any published guide to the recycle bin. Unsaved edits will be lost.','deleteIncident',payload,[],'Move to recycle bin'))
    remove.className='red'
    root.append(action(t.customer?'Edit customer':'Add customer',()=>editCustomer(t)),remove)
  }
  if(t.closed && me.role==='company'){
    root.append(action('Reopen incident',()=>{
      fields.stage.value='Open'
      updateDue()
      form.requestSubmit()
    }))
    root.append(node('small','Reopening saves your edits, keeps the original creation time and withdraws any published guide. If the owner has left the team, the case returns to its queue.'))
  }
  if(t.closed && lead){
    root.append(action('Publish resolution guide',()=>operation('Publish for this company','Remove personal details. All staff in this company can search this guide.','publishGuide',payload,[['title','Anonymized complaint'],['reason','Steps that resolved it','textarea']],'Publish guide')))
  }
  if(!t.closed&&(lead||t.owner===accountName(me))){
    const destinations=workplace.teams.filter(team=>team!==t.team)
    if(t.handoff) root.append(action('Cancel handoff',()=>operation('Cancel handoff',t.id,'cancelHandoff',payload)))
    else if(destinations.length) root.append(action('Request team handoff',()=>operation('Hand off '+t.id,'Save any work notes first. The receiving lead or management must accept before this case changes hands.','handoff',payload,[['to','Receiving team','select',destinations],['reason','What was tried and what is needed?','textarea']],'Send for approval')))
  }
}
