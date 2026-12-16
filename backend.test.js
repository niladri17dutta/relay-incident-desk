'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const {createHandler,hash}=require('./backend')
const {localStore}=require('./storage')
const random=()=>require('node:crypto').randomBytes(32).toString('hex')
const code=random(),password=random()
const store=localStore()
const server=http.createServer(createHandler(store,hash(code),true))
let base
test.before(async()=>{
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  base='http://127.0.0.1:'+server.address().port
})
test.after(()=>server.close())
async function call(action,body={},cookie='',expected=200,origin=base){
  const response=await fetch(base+'/api/relay',{method:'POST',headers:{origin,'content-type':'application/json','x-relay':'1',cookie},body:JSON.stringify({action,...body})})
  const data=await response.json()
  assert.equal(response.status,expected,action+' '+(data.error||'unexpected success'))
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  assert.ok(!JSON.stringify(data).includes('password_hash'))
  return {...data,cookie:response.headers.get('set-cookie')?.split(';')[0]}
}
let admin,alice,bob,care,id
const ticket={summary:'Gateway timeout',stage:'In progress',level:'High',service:'Payments',owner:'Alice (@alice)',note:'Investigating'}
test('anonymous and cross-origin access denied',async()=>{
  await call('state',{},'',401)
  await call('activate',{code,password},'',403,'https://unrelated.invalid')
})
test('bootstrap can only run once and invalid activation rolls back',async()=>{
  await call('activate',{code,password:'short'},'',400)
  admin=(await call('activate',{code,password})).cookie
  await call('activate',{code,password},'',401)
  assert.equal((await call('state',{},admin)).me.role,'admin')
})
let manager,lead,other
async function activate(data,workspace='ABC'){
  assert.ok(data.invite)
  return (await call('activate',{workspace,code:data.invite,password})).cookie
}
async function hire(username,display,author,reviewer,team){
  const state=await call('hire',{username,display,team},author)
  const id=state.proposals.find(d=>d.username===username).id
  await call('staffDecision',{id,approve:true},author,403)
  return activate(await call('staffDecision',{id,approve:true},reviewer))
}
test('separate company and platform scopes',async()=>{
  const view=await call('state',{},admin)
  assert.equal(view.companies[0].code,'ABC')
  assert.equal(view.people,undefined)
  manager=await activate(await call('resetCompany',{clientCode:'ABC'},admin))
  other=await activate(await call('onboard',{clientCode:'OTHER',name:'Other'},admin),'OTHER')
  await call('onboard',{clientCode:'OTHER',name:'Other'},admin,409)
  await call('createTeam',{team:'QA'},admin,403)
  await call('createTeam',{team:'QA'},other)
  await call('createService',{name:'Reservation'},other)
  const abc=await call('state',{},manager)
  assert.ok(!abc.services.includes('Reservation')&&!abc.teams.includes('QA'))
})
test('company invites leads and both hiring paths require review',async()=>{
  const inviteLead=async(username,display,team)=>activate(await call('newLead',{username,display,team},manager))
  lead=await inviteLead('dev','Dev','Backend')
  bob=await inviteLead('bob','Bob','Payments')
  care=await inviteLead('care','Care','Customer Care')
  alice=await hire('alice','Alice',lead,manager)
  await call('reset',{username:'alice'},manager,403)
  await call('transfer',{username:'alice',team:'Payments',reason:'Change'},lead,403)
})
test('declines are final and no member is created',async()=>{
  const state=await call('hire',{username:'trial',display:'Trial',team:'Backend'},manager)
  const id=state.proposals.find(p=>p.username==='trial').id
  await call('staffDecision',{id,approve:true},bob,403)
  await call('staffDecision',{id,approve:false},lead,400)
  const after=await call('staffDecision',{id,approve:false,reason:'Duplicate'},lead)
  assert.ok(!after.people.some(p=>p.username==='trial'))
  await call('staffDecision',{id,approve:true},lead,409)
})
test('separate credentials and manager reset scope',async()=>{
  await call('reset',{username:'alice'},bob,403)
  await call('reset',{username:'dev'},admin,403)
  const saved=alice
  const issued=await call('reset',{username:'alice'},lead)
  await call('state',{},saved,401)
  await call('activate',{workspace:'OTHER',code:issued.invite,password},'',401)
  alice=await activate(issued)
  await call('activate',{code:issued.invite,password},'',401)
})
test('member work, stale writes, handoff, guides and client isolation',async()=>{
  const item=(await call('ticket',{...ticket,team:'Backend'},care)).tickets[0]
  id=item.id
  await call('ticket',{...item,note:'Change'},bob,403)
  await call('ticket',{...item,stage:'Pending',note:'Waiting for payment'},alice)
  await call('ticket',{...item,note:'Change'},alice,409)
  await call('handoff',{id,version:2,to:'Payments',reason:'Please verify receipt'},alice)
  const pending=(await call('state',{},bob)).incoming[0]
  assert.equal(pending.team,'Backend')
  const decision={id,version:pending.version,approve:true,username:'bob'}
  await call('decideHandoff',decision,lead,403)
  const moved=(await call('decideHandoff',decision,bob)).tickets.find(t=>t.id===id)
  assert.equal(moved.team,'Payments')
  await call('ticket',{...moved,stage:'Resolved',note:'Verified payment'},bob)
  const done=(await call('state',{},bob)).tickets.find(t=>t.id===id)
  await call('publishGuide',{id,version:done.version,title:'Gateway timeout',reason:'Check payment receipt'},bob)
  assert.ok((await call('state',{},alice)).guides.length)
  const outside=await call('state',{},other)
  assert.equal(outside.tickets.length+outside.guides.length,0)
})
test('ordinary staff, non-intake leads and platform admins cannot create incidents',async()=>{
  for(const user of [alice,bob,admin]) await call('ticket',{...ticket,team:'Customer Care'},user,403)
  await call('ticket',{...ticket,team:'Payments'},bob,403)
  await call('request',{...ticket,details:'Impact'},care,403)
  const state=await call('ticket',{...ticket,team:'Payments',owner:'Bob (@bob)'},care)
  assert.ok(state.tickets.some(t=>t.owner==='Bob (@bob)'))
})
test('request is private, approval is atomic and the original reporter retains access',async()=>{
  const body={...ticket,summary:'Payment retries',details:'Several customers affected'}
  const initial=await call('state',{},alice)
  const after=await call('request',body,alice)
  const requestId=after.requests[0].id
  assert.equal(after.tickets.length,initial.tickets.length)
  assert.equal((await call('state',{},bob)).requests.length,0)
  assert.equal((await call('state',{},care)).requests[0].id,requestId)
  const decision={requestId,team:'Payments',owner:'Bob (@bob)'}
  for(const actor of [admin,bob,alice]) await call('approve',decision,actor,403)
  await call('approve',{...decision,owner:ticket.owner},care,403)
  assert.equal((await call('state',{},alice)).requests[0].status,'Pending')
  await call('approve',decision,care)
  await call('approve',decision,care,409)
  await call('decline',{requestId,reason:'late'},care,409)
  const result=await call('state',{},alice)
  const linked=result.tickets.filter(t=>t.requestId===requestId)
  assert.equal(linked.length,1)
  assert.equal(linked[0].id,result.requests[0].ticketId)
  assert.equal(linked[0].reporter,'Alice (@alice)')
  assert.equal(linked[0].stage,'Open')
  assert.ok(linked[0].history.join(' ').includes(body.details))
  assert.ok((await call('state',{},bob)).tickets.some(t=>t.id===linked[0].id))
})
test('declines require a reason and do not create a ticket',async()=>{
  const result=await call('request',{...ticket,details:'Check this issue'},alice)
  const requestId=result.requests.find(r=>r.status==='Pending').id
  await call('decline',{requestId},care,400)
  await call('decline',{requestId,reason:'Duplicate'},bob,403)
  await call('decline',{requestId,reason:'Duplicate'},care)
  const current=await call('state',{},alice)
  assert.equal(current.requests.find(r=>r.id===requestId).reason,'Duplicate')
  assert.equal(current.tickets.length,result.tickets.length)
})
test('decline notifies the requester and the inbox is private',async()=>{
  const state=await call('state',{},alice)
  const declined=state.requests.find(r=>r.status==='Declined')
  const item=state.alerts.find(a=>a.target===declined.id)
  assert.match(item.message,/declined/)
  await call('read',{id:item.id},bob)
  assert.equal((await call('inbox',{},alice)).alerts.find(a=>a.id===item.id).seen,0)
  await call('read',{id:item.id},alice)
  assert.equal((await call('inbox',{},alice)).alerts.find(a=>a.id===item.id).seen,1)
  await call('inbox',{},'',401)
})
test('customer requests alert care, requester, distinct team lead and owner',async()=>{
  const agent=await hire('agent','agent',manager,bob,'Payments')
  const secondCare=await hire('support','support',care,manager)
  const payload={...ticket,summary:'Missing refund',details:'Seven days overdue',customerName:'Demo Customer',customerEmail:'DEMO@example.org',company:'Example',channel:'Phone'}
  await call('request',{...payload,customerEmail:'invalid'},alice,400)
  const state=await call('request',payload,alice)
  const requestId=state.requests.find(r=>r.status==='Pending').id
  const alertsFor=async (user,target)=>(await call('inbox',{},user)).alerts.filter(a=>a.target===target)
  for(const user of [care,secondCare]) assert.equal((await alertsFor(user,requestId)).length,1)
  assert.equal((await alertsFor(bob,requestId)).length,0)
  const decision={requestId,team:'Payments',owner:'agent (@agent)'}
  await call('approve',{...decision,owner:'Alice (@alice)'},care,403)
  assert.equal((await alertsFor(alice,requestId)).length,0)
  const review=await call('approve',decision,care)
  const t=review.tickets.find(t=>t.requestId===requestId)
  assert.equal(t.customer.email,'demo@example.org')
  assert.equal((await alertsFor(alice,requestId)).length,1)
  await call('approve',decision,care,409)
  for(const user of [bob,agent]) assert.equal((await alertsFor(user,t.id)).length,1)
  const contact={id:t.id,version:t.version,channel:'Phone',text:'Asked for a receipt',outcome:'Follow-up scheduled',due:'2027-01-10'}
  await call('contact',contact,alice,403)
  await call('contact',{...contact,due:'invalid'},agent,400)
  await call('contact',contact,secondCare)
  await call('contact',contact,agent,409)
  const current=(await call('state',{},agent)).tickets.find(x=>x.id===t.id)
  assert.equal(current.contacts[0].text,contact.text)
  await call('ticket',{...current,stage:'Resolved',note:'Refund completed'},agent)
  assert.ok((await alertsFor(care,t.id)).some(n=>n.message.includes('Resolved')))
  await call('read',{all:true},agent)
  assert.ok((await alertsFor(agent,t.id)).every(a=>a.seen===1))
  const latest=(await call('state',{},manager)).tickets.find(x=>x.id===t.id)
  const before=(await alertsFor(bob,t.id)).length
  await call('ticket',{...latest,owner:'Bob (@bob)',note:'Verify'},bob)
  assert.equal((await alertsFor(bob,t.id)).length,before+1)
  assert.ok(!(await call('state',{},agent)).tickets.some(x=>x.id===t.id))
})
test('direct customer incident preserves contact and deduplicates lead-owner alerts',async()=>{
  const result=await call('ticket',{...ticket,owner:'Bob (@bob)',team:'Payments',customerName:'Test',customerEmail:'test@example.org',channel:'Chat'},care)
  const t=result.tickets.find(x=>x.customer?.email==='test@example.org')
  const alerts=(await call('inbox',{},bob)).alerts.filter(a=>a.target===t.id)
  assert.equal(alerts.length,1)
  assert.ok(!JSON.stringify(alerts).includes('example.org'))
  assert.ok(!(await call('state',{},alice)).tickets.some(x=>x.id===t.id))
})
test('reset revokes sessions and replaces the password',async()=>{
  const {invite}=await call('reset',{username:'bob'},manager)
  await call('state',{},bob,401)
  const replacement=random()
  bob=(await call('activate',{code:invite,password:replacement})).cookie
  await call('login',{username:'bob',password},'',401)
  const second=(await call('login',{username:'bob',password:replacement})).cookie
  await call('password',{current:replacement,password:random()},bob)
  await call('state',{},second,401)
})
test('promotion, transfer and removal require separate decisions',async()=>{
  const p=await call('promotion',{username:'alice',title:'Senior',reason:'Excellent work'},lead)
  await call('staffDecision',{id:p.proposals.find(d=>d.status==='Pending').id,approve:true},manager)
  const proposal=await call('transfer',{username:'alice',team:'Payments',reason:'New role'},manager)
  assert.equal((await call('state',{},alice)).me.team,'Backend')
  await call('staffDecision',{id:proposal.proposals.find(d=>d.status==='Pending').id,approve:true},bob)
  assert.equal((await call('state',{},alice)).me.team,'Payments')
  const removal=await call('removeMember',{username:'alice',reason:'Offboarding'},bob)
  await call('staffDecision',{id:removal.proposals.find(d=>d.status==='Pending').id,approve:true},manager)
  await call('state',{},alice,401)
  await call('login',{username:'alice',password},'',401)
})
test('logout invalidates the server session',async()=>{
  await call('logout',{},bob)
  await call('state',{},bob,401)
})
test('direct member invitation, profile updates and deactivation',async()=>{
  const newPerson={username:'agent2',display:'Second',team:'Backend'}
  await call('addDirect',newPerson,care,403)
  const session=await activate(await call('addDirect',newPerson,manager))
  const item=(await call('ticket',{...ticket,team:'Backend',owner:'Second (@agent2)'},care)).tickets.find(t=>t.owner==='Second (@agent2)')
  const details={display:'New Name',username:'newagent',current:password,role:'admin'}
  await call('profile',{...details,current:random()},session,400)
  await call('profile',{...details,username:'DEV'},session,409)
  const profile=await call('profile',details,session)
  assert.equal(profile.me.role,'member')
  assert.equal(profile.tickets[0].owner,'New Name (@newagent)')
  const login=(await call('login',{username:'newagent',password})).cookie
  const replacement=random()
  await call('profile',{...details,password:replacement},session)
  await call('state',{},login,401)
  await call('login',{username:'newagent',password:replacement})
  const target={personId:profile.me.id,username:'newagent'}
  await call('removeDirect',target,session,403)
  const result=await call('removeDirect',target,manager)
  assert.equal(result.tickets.find(t=>t.id===item.id).owner,'Unassigned')
  await call('state',{},session,401)
})
test('company renames built-in teams and categories, retains routing and guides',async()=>{
  const team={original:'Customer Care',name:'Help Desk'}
  await call('renameTeam',team,care,403)
  await call('renameTeam',{...team,name:'backend'},manager,409)
  await call('renameTeam',team,manager)
  const state=await call('state',{},care)
  assert.equal(state.me.care,true)
  assert.equal(state.me.team,'Help Desk')
  const renamed=await call('renameService',{original:'Payments',name:'Billing'},manager)
  assert.ok(renamed.services.includes('Billing')&&!renamed.services.includes('Payments'))
  assert.ok(renamed.guides.some(g=>g.service==='Billing'))
  assert.ok(!renamed.tickets.some(t=>t.service==='Payments'))
  assert.ok((await call('state',{},other)).teams.includes('Customer Care'))
  await call('ticket',{...ticket,team:'Help Desk',owner:'Care (@care)',service:'Billing'},care)
})
test('management can remove and replace a lead and change its own profile',async()=>{
  const target=(await call('state',{},lead)).me
  await call('removeDirect',{username:target.username,personId:target.id},manager)
  await call('state',{},lead,401)
  assert.ok((await call('newLead',{username:'newdev',display:'Replacement',team:'Backend'},manager)).invite)
  for(const [session,username] of [[manager,'director'],[admin,'platformowner']]){
    const state=await call('profile',{current:password,display:'Updated',username},session)
    assert.equal(state.me.username,username)
  }
})
test('direct transfers, promotions and replacements are company-only and atomic',async()=>{
  await call('createTeam',{team:'Quality'},manager)
  const join=async username=>activate(await call('addDirect',{username,display:username,team:'Backend'},manager))
  const first=await join('first'), second=await join('second')
  const target=async cookie=>{
    const {me}=await call('state',{},cookie)
    return {personId:me.id,username:me.username,from:me.team}
  }
  const move={...await target(first),team:'Quality'}
  const before=await call('ticket',{...ticket,service:'Billing',team:'Backend',owner:'first (@first)'},care)
  const id=before.tickets.find(t=>t.owner==='first (@first)').id
  for(const actor of [admin,first,care]) await call('transferDirect',move,actor,403)
  await call('transferDirect',move,other,409)
  const moved=await call('transferDirect',move,manager)
  assert.equal(moved.tickets.find(t=>t.id===id).owner,'Unassigned')
  assert.equal(moved.people.find(p=>p.id===move.personId).team,'Quality')
  await call('transferDirect',move,manager,409)
  const promotion={...await target(first),previous:null}
  await call('leadDirect',promotion,first,403)
  await call('leadDirect',promotion,manager)
  assert.equal((await call('state',{},first)).me.lead,true)
  await call('transferDirect',{...promotion,team:'Backend'},manager,409)
  await call('transferDirect',{...await target(second),team:'Quality'},manager)
  const replacement={...await target(second),previous:null}
  await call('leadDirect',replacement,first,403)
  await call('leadDirect',replacement,manager,409)
  await call('promotion',{username:'second',title:'Senior',reason:'Review'},first)
  const final=await call('leadDirect',{...replacement,previous:promotion.personId},manager)
  assert.equal(final.people.filter(p=>p.team==='Quality'&&p.lead).length,1)
  assert.ok(final.proposals.some(d=>d.username==='second'&&d.status==='Superseded'))
  assert.equal((await call('state',{},first)).me.lead,false)
  assert.equal((await call('state',{},second)).me.lead,true)
  assert.ok(final.events.some(e=>e.message.includes('replacing first')))
})
test('company can vacate leadership, move a lead and explicitly replace a destination lead',async()=>{
  const makeLead=async(team,username)=>{
    await call('createTeam',{team},manager)
    return activate(await call('newLead',{team,username,display:username},manager))
  }
  const one=await makeLead('Support','senior')
  const two=await makeLead('Operations','operator')
  const state=async session=>call('state',{},session)
  const source=(await state(one)).me
  const target={username:source.username,personId:source.id,from:source.team}
  const item=(await call('ticket',{...ticket,team:'Support',service:'Billing',owner:'senior (@senior)'},care)).tickets.find(t=>t.owner==='senior (@senior)')
  for(const actor of [admin,one,care]) await call('demoteDirect',target,actor,403)
  await call('demoteDirect',target,other,409)
  const demoted=await call('demoteDirect',target,manager)
  assert.ok(!demoted.people.some(p=>p.team==='Support'&&p.lead))
  assert.equal((await state(one)).me.lead,false)
  assert.equal((await state(one)).tickets[0].owner,item.owner)
  await call('demoteDirect',target,manager,409)
  await call('leadDirect',{...target,previous:null},manager)
  const move={...target,team:'Operations',destinationRole:'Team lead',previous:null}
  await call('moveLead',move,one,403)
  await call('moveLead',move,manager,409)
  assert.equal((await state(one)).me.team,'Support')
  const result=await call('moveLead',{...move,previous:(await state(two)).me.id},manager)
  assert.equal(result.tickets.find(t=>t.id===item.id).owner,'Unassigned')
  assert.equal((await state(two)).me.lead,false)
  assert.equal((await state(one)).me.team,'Operations')
  assert.equal((await state(one)).me.lead,true)
  await call('moveLead',{...move,from:'Operations',team:'Support'},manager)
  assert.equal((await state(one)).me.lead,true)
  await call('moveLead',{...move,destinationRole:'Member'},manager)
  assert.equal((await state(one)).me.lead,false)
  assert.equal((await state(one)).me.team,'Operations')
})
test('management assigns and reassigns with stale update and company isolation checks',async()=>{
  const payload={...ticket,summary:'Assign by company',service:'Billing',owner:'Unassigned',team:'Support',stage:'Open'}
  const item=(await call('ticket',payload,care)).tickets.find(t=>t.summary===payload.summary)
  const assign={id:item.id,version:item.version,team:'Operations',username:'senior'}
  for(const actor of [admin,care]) await call('assignIncident',assign,actor,403)
  await call('assignIncident',assign,other,404)
  await call('assignIncident',{...assign,team:'Support'},manager,400)
  const assigned=(await call('assignIncident',assign,manager)).tickets.find(t=>t.id===item.id)
  assert.equal(assigned.owner,'senior (@senior)')
  assert.equal(assigned.stage,'Open')
  assert.equal(assigned.created,item.created)
  await call('assignIncident',assign,manager,409)
  const updated=await call('assignIncident',{...assign,version:assigned.version,username:'operator'},manager)
  assert.equal(updated.tickets.find(t=>t.id===item.id).owner,'operator (@operator)')
  await call('ticket',{...assigned,note:'Stale change'},manager,409)
  const resolved=updated.tickets.find(t=>t.closed)
  await call('assignIncident',{...assign,id:resolved.id,version:resolved.version},manager,409)
})
test('company creates and reviews incidents alongside an active intake lead',async()=>{
  const state=await call('state',{},manager)
  assert.equal(state.careFallback,false)
  assert.ok(state.routing.some(p=>p.username==='operator'))
  const body={...ticket,summary:'Company intake',service:'Billing',team:'Operations',owner:'operator (@operator)',customerName:'Example',customerEmail:'example@example.org',channel:'Chat'}
  const direct=(await call('ticket',body,manager)).tickets.find(t=>t.summary===body.summary)
  assert.equal(direct.reporter,'Updated (@director)')
  assert.equal(direct.customer.email,body.customerEmail)
  await call('ticket',{...direct,note:'Company response'},manager)
  await call('ticket',{...body,owner:'Care (@care)'},manager,403)
  const submitter=(await call('login',{username:'operator',password})).cookie
  const submit=async summary=>(await call('request',{...body,summary,details:'Customer concern'},submitter)).requests.find(r=>r.summary===summary).id
  const requestId=await submit('Company approval')
  for(const user of [manager,care]) assert.ok((await call('inbox',{},user)).alerts.some(a=>a.target===requestId))
  const approve={requestId,team:body.team,owner:body.owner}
  await call('approve',approve,other,404)
  const result=await call('approve',approve,manager)
  assert.equal(result.tickets.find(t=>t.requestId===requestId).reporter,body.owner)
  await call('approve',approve,care,409)
  const reject={requestId:await submit('Company rejection')}
  await call('decline',reject,manager,400)
  const declined=await call('decline',{...reject,reason:'Duplicate'},manager)
  assert.equal(declined.requests.find(r=>r.id===reject.requestId).status,'Declined')
  assert.ok(!declined.tickets.some(t=>t.requestId===reject.requestId))
  await call('approve',{...approve,...reject},care,409)
})
test('company can edit another reporter’s case, respond, pause, resolve and reopen',async()=>{
  const body={...ticket,summary:'Lifecycle test',service:'Billing',team:'Operations',owner:'operator (@operator)'}
  const initial=(await call('ticket',body,care)).tickets.find(t=>t.summary===body.summary)
  const update=async (t,patch)=>(await call('ticket',{...t,...patch},manager)).tickets.find(x=>x.id===initial.id)
  await call('ticket',{...initial,note:'Not allowed'},admin,403)
  await call('ticket',{...initial,note:'Not allowed'},other,404)
  const edited=await update(initial,{summary:'Corrected details',level:'Medium',service:'Identity',note:'Checked account'})
  assert.equal(edited.summary,'Corrected details')
  assert.equal(edited.level,'Medium')
  assert.equal(edited.service,'Identity')
  assert.equal(edited.responses[0].actor,'Updated (@director)')
  assert.equal(edited.reporter,initial.reporter)
  await call('ticket',{...edited,stage:'Pending',note:''},manager,400)
  const waiting=await update(edited,{stage:'Pending',note:'Awaiting customer reply'})
  assert.equal(waiting.stage,'Pending')
  await call('ticket',{...waiting,stage:'Resolved',note:''},manager,400)
  const done=await update(waiting,{stage:'Resolved',note:'Customer confirmed access'})
  assert.ok(done.closed)
  assert.equal(done.resolvedBy,'Updated (@director)')
  const replied=await update(done,{note:'Called customer'})
  assert.equal(replied.closed,done.closed)
  assert.equal(replied.resolution,done.resolution)
  const opened=await update(replied,{stage:'Open',note:'Issue returned'})
  assert.equal(opened.closed,null)
  assert.equal(opened.created,initial.created)
  assert.equal(opened.owner,initial.owner)
  assert.equal(opened.resolution,undefined)
  assert.match(opened.history[0],/Reopened/)
  assert.ok(opened.history.some(line=>line.includes(done.resolution)))
  assert.equal(opened.responses[0].text,'Issue returned')
  assert.ok((await call('inbox',{},care)).alerts.some(a=>a.target===opened.id&&a.message.includes('Open')))
})
test('vacant lead coverage handles old and new handoffs and staffing until a lead returns',async()=>{
  const state=async user=>call('state',{},user)
  const person=(await state(care)).me
  const target={username:person.username,personId:person.id,from:person.team}
  const proposal=await call('hire',{username:'intake2',display:'Intake Two',team:person.team},manager)
  const id=proposal.proposals.find(p=>p.username==='intake2').id
  const fromLead=await call('hire',{username:'third',display:'Third'},care)
  const leadProposal=fromLead.proposals.find(p=>p.username==='third').id
  const source=(await call('login',{username:'operator',password})).cookie
  const item=(await state(source)).tickets.find(t=>t.summary==='Assign by company')
  const send=async t=>call('handoff',{id:t.id,version:t.version,to:person.team,reason:'Customer review'},source)
  await send(item)
  const decision={id:item.id,version:item.version+1,approve:false,reason:'Need details'}
  await call('decideHandoff',decision,manager,403)
  await call('staffDecision',{id,approve:true},manager,403)
  const req=(await call('request',{...ticket,service:'Billing',details:'Review'},source)).requests.find(r=>r.status==='Pending')
  const route={requestId:req.id,team:person.team,owner:'Care (@care)'}
  await call('approve',route,source,403)
  const vacancy=await call('demoteDirect',target,manager)
  assert.ok(vacancy.careFallback && vacancy.incoming.some(t=>t.id===item.id))
  await call('decideHandoff',decision,manager)
  await send((await state(source)).tickets.find(t=>t.id===item.id))
  const accepted=await call('decideHandoff',{...decision,version:item.version+3,approve:true,username:'care'},manager)
  assert.equal(accepted.tickets.find(t=>t.id===item.id).owner,route.owner)
  await call('approve',route,manager)
  await call('staffDecision',{id:leadProposal,approve:false,reason:'Review later'},manager)
  const own=(await call('request',{...ticket,service:'Billing',details:'Self'},manager)).requests.find(r=>r.requester.includes('@director')&&r.status==='Pending')
  await call('approve',{...route,requestId:own.id},manager,403)
  await call('leadDirect',{...target,previous:null},manager)
  await call('staffDecision',{id,approve:true},manager,403)
  await call('demoteDirect',target,manager)
  assert.ok((await call('staffDecision',{id,approve:true},manager)).invite)
})
test('customer corrections and recycle bin protect linked records and isolate companies',async()=>{
  const submitter=(await call('login',{username:'operator',password})).cookie
  const details={customerName:'First',customerEmail:'shared@example.org',company:'Example',channel:'Phone'}
  const payload={...ticket,...details,service:'Billing',team:'Operations',owner:'operator (@operator)'}
  const sibling=(await call('ticket',{...payload,summary:'Other contact'},manager)).tickets.find(t=>t.summary==='Other contact')
  const request=(await call('request',{...payload,summary:'Restore me',details:'Review'},submitter)).requests.find(r=>r.summary==='Restore me')
  const correction={...details,id:request.id,version:0,customerName:'Corrected'}
  await call('editCustomer',correction,care,403)
  await call('editCustomer',correction,manager)
  const route={requestId:request.id,team:payload.team,owner:payload.owner}
  await call('approve',route,care,409)
  const approved=(await call('approve',{...route,customerVersion:1},care)).tickets.find(t=>t.requestId===request.id)
  assert.equal(approved.customer.name,'Corrected')
  const edit={...correction,id:approved.id,version:approved.version,customerEmail:'updated@example.org',channel:'Chat',company:''}
  await call('editCustomer',edit,other,404)
  await call('editCustomer',{...edit,customerEmail:'bad'},manager,400)
  const state=await call('editCustomer',edit,manager)
  const item=state.tickets.find(t=>t.id===approved.id)
  assert.equal(item.customer.channel,'Chat')
  assert.equal(state.requests.find(r=>r.id===request.id).customer.email,edit.customerEmail)
  assert.equal(state.tickets.find(t=>t.id===sibling.id).customer.email,details.customerEmail)
  await call('editCustomer',edit,manager,409)
  const key={id:item.id,version:item.version}
  for(const user of [admin,care,submitter]) await call('deleteIncident',key,user,403)
  await call('deleteIncident',key,other,404)
  const deleted=await call('deleteIncident',key,manager)
  const bin=deleted.bin.find(t=>t.id===item.id)
  assert.ok(bin.deleted.at)
  for(const user of [manager,submitter,care,other]){
    const snapshot=await call('state',{},user)
    assert.ok(!snapshot.tickets.some(t=>t.id===item.id))
    assert.ok(!snapshot.requests.some(r=>r.id===request.id))
    if(user!==manager) assert.equal(snapshot.bin.length,0)
  }
  await call('ticket',{...item,note:'Stale'},submitter,404)
  await call('assignIncident',{...key,username:'operator',team:'Operations'},manager,404)
  await call('editCustomer',edit,manager,404)
  await call('restoreIncident',bin,care,403)
  await call('restoreIncident',key,manager,409)
  const restored=await call('restoreIncident',bin,manager)
  const current=restored.tickets.find(t=>t.id===item.id)
  assert.equal(current.created,item.created)
  assert.equal(current.owner,item.owner)
  assert.equal(current.history.length,item.history.length+2)
  assert.equal(restored.requests.find(r=>r.id===request.id).customer.email,edit.customerEmail)
  await call('restoreIncident',bin,manager,409)
})
test('recycle bin hides and restores a published guide and resolution',async()=>{
  const before=await call('state',{},manager)
  const item=before.tickets.find(t=>before.guides.some(g=>g.id===t.id))
  const deleted=await call('deleteIncident',item,manager)
  assert.ok(!(await call('state',{},care)).guides.some(g=>g.id===item.id))
  const restored=await call('restoreIncident',deleted.bin.find(t=>t.id===item.id),manager)
  assert.ok(restored.guides.some(g=>g.id===item.id))
  assert.equal(restored.tickets.find(t=>t.id===item.id).resolution,item.resolution)
})
test('company directory works independently and retains historical links',async()=>{
  const data={customerName:'Standalone',customerEmail:'directory@example.org',company:'Example',channel:'Email'}
  await call('createProfile',data,(await call('login',{username:'operator',password})).cookie,403)
  const before=await call('state',{},manager)
  const added=await call('createProfile',data,manager)
  assert.equal(added.tickets.length,before.tickets.length)
  const c=added.customers.find(p=>p.name==='Standalone')
  assert.ok(c)
  assert.ok((await call('state',{},care)).customers.some(p=>p.id===c.id))
  await call('deleteProfile',c,other,404)
  const input={...ticket,service:'Billing',team:'Operations',owner:'operator (@operator)',customerId:c.id,profileVersion:c.version}
  await call('ticket',input,manager)
  await call('ticket',input,manager)
  const changed=await call('updateProfile',{...data,id:c.id,version:c.version,customerName:'Renamed'},manager)
  assert.equal(changed.tickets.filter(t=>t.customer?.id===c.id&&t.customer.name==='Standalone').length,2)
  await call('ticket',input,manager,409)
  const updated=changed.customers.find(p=>p.id===c.id)
  assert.equal(updated.name,'Renamed')
  const deleted=await call('deleteProfile',updated,manager)
  assert.equal(deleted.tickets.filter(t=>t.customer?.id===c.id).length,2)
  const saved=await call('restoreProfile',deleted.customers.find(p=>p.id===c.id),manager)
  assert.ok(saved.customers.some(p=>p.id===c.id&&!p.deleted))
})
test('care manages profiles and links cases across teams',async()=>{
  const data={customerName:'Support',customerEmail:'support@example.org',company:'Example',channel:'Phone'}
  const c=(await call('createProfile',data,care)).customers.find(p=>p.name==='Support')
  for(const action of ['deleteProfile','restoreProfile']) await call(action,c,care,403)
  const input={...ticket,service:'Billing',team:'Operations',owner:'operator (@operator)',customerId:c.id,profileVersion:c.version}
  await call('ticket',input,care)
  const changed=await call('updateProfile',{...data,id:c.id,version:c.version,customerName:'Edited'},care)
  await call('ticket',input,care,409)
  const profile=changed.customers.find(p=>p.id===c.id)
  assert.equal(profile.name,'Edited')
  await call('ticket',{...input,profileVersion:profile.version},manager)
  assert.equal((await call('state',{},care)).tickets.filter(t=>t.customer?.id===c.id).length,2)
})
test('company suspends, reactivates and restores staff without reviving old sessions',async()=>{
  const team='Recovery'
  await call('createTeam',{team},manager)
  const add=(username,lead=false)=>call(lead?'newLead':'addDirect',{team,username,display:username},manager)
  const boss=await activate(await add('supervisor',true))
  const staff=await activate(await add('worker'))
  const pending=await add('trainee')
  const view=await call('ticket',{...ticket,team,service:'Billing',owner:'worker (@worker)'},manager)
  const assigned=view.tickets.find(t=>t.owner==='worker (@worker)')
  assert.ok(assigned)
  for(const [username,session] of [['worker',staff],['trainee',null],['supervisor',boss]]){
    const p=view.people.find(p=>p.username===username)
    const target={username,personId:p.id,previous:p.status,from:team,lead:p.lead}
    if(p.lead) await call('suspendUser',target,boss,403)
    await call('suspendUser',target,other,409)
    const suspended=await call('suspendUser',target,manager)
    if(username==='worker') assert.equal(suspended.tickets.find(t=>t.id===assigned.id).owner,'Unassigned')
    if(p.lead) assert.ok(suspended.vacant.includes(team))
    await call('login',{username,password},'',401)
    await call('reset',{username},p.lead?manager:boss,403)
    if(session) await call('state',{},session,401)
    else await call('activate',{code:pending.invite,password},'',401)
    const active=await call('reactivateUser',{...target,previous:'suspended'},manager)
    if(session) await call('state',{},session,401)
    else await activate(active)
    const back=await call('login',{username,password})
    assert.equal(back.me.lead,p.lead)
    assert.equal(back.me.team,team)
    if(p.lead){
      await call('removeDirect',target,manager)
      const restored=await activate(await call('restoreUser',{...target,team,position:'Team lead'},manager))
      assert.equal((await call('state',{},restored)).me.lead,true)
      continue
    }
    await call('removeDirect',target,manager)
    await call('restoreUser',{...target,team,position:'Team lead'},manager,409)
    const restore={...target,team,position:'Member'}
    await call('restoreUser',{...restore,position:'Team lead'},boss,403)
    const issued=await call('restoreUser',restore,manager)
    await call('login',{username,password},'',401)
    await call('restoreUser',restore,manager,409)
    const fresh=await activate(issued)
    assert.equal((await call('state',{},fresh)).me.id,p.id)
  }
})
test('lead can manage own members directly but cannot restore across teams or as a lead',async()=>{
  const team='Recovery'
  const boss=(await call('login',{username:'supervisor',password})).cookie
  await call('createTeam',{team:'Outside'},manager)
  const outside=await activate(await call('newLead',{team:'Outside',username:'outsider',display:'Outside'},manager))
  const worker=await call('login',{username:'worker',password})
  const target={username:'worker',personId:worker.me.id,from:team,lead:false,previous:'active'}
  await call('suspendUser',target,worker.cookie,403)
  await call('suspendUser',target,outside,403)
  await call('suspendUser',target,boss)
  await call('state',{},worker.cookie,401)
  await call('login',{username:'worker',password},'',401)
  const reactivate={...target,previous:'suspended'}
  await call('reactivateUser',reactivate,outside,403)
  await call('reactivateUser',reactivate,boss)
  await call('login',{username:'worker',password})
  await call('removeDirect',target,manager)
  await call('renameTeam',{original:team,name:'Recovery Desk'},manager)
  const restore={username:'worker',personId:target.personId,team:'Recovery Desk',position:'Member'}
  assert.ok(!(await call('state',{},outside)).people.some(p=>p.id===target.personId))
  assert.ok((await call('state',{},boss)).people.some(p=>p.id===target.personId&&p.status==='removed'))
  await call('restoreUser',{...restore,team:'Outside'},outside,403)
  await call('restoreUser',{...restore,team:'Outside'},boss,403)
  await call('restoreUser',{...restore,position:'Team lead'},boss,403)
  const fresh=await activate(await call('restoreUser',restore,boss))
  const back=await call('state',{},fresh)
  assert.equal(back.me.team,restore.team)
  assert.equal(back.me.id,target.personId)
  assert.equal(back.me.lead,false)
})
test('lead invites and removes only their own members without approval',async()=>{
  await store(q=>q('DELETE FROM relay_attempts'))
  const boss=await call('login',{username:'supervisor',password})
  const outsider=await call('login',{username:'outsider',password})
  const data={username:'directstaff',display:'Direct Staff',team:boss.me.team,lead:true}
  await call('newLead',data,boss.cookie,403)
  await call('addDirect',data,outsider.cookie,403)
  const issued=await call('addDirect',data,boss.cookie)
  assert.equal(issued.proposals.length,boss.proposals.length)
  const staff=await activate(issued)
  const {me}=await call('state',{},staff)
  assert.equal(me.team,boss.me.team)
  assert.equal(me.lead,false)
  const target={personId:me.id,username:me.username}
  await call('removeDirect',target,outsider.cookie,403)
  await call('removeDirect',{personId:boss.me.id,username:boss.me.username},boss.cookie,403)
  const removed=await call('removeDirect',target,boss.cookie)
  assert.equal(removed.proposals.length,boss.proposals.length)
  assert.ok(removed.people.some(p=>p.id===me.id&&p.status==='removed'))
  await call('state',{},staff,401)
  await call('login',{username:me.username,password},'',401)
  await activate(await call('restoreUser',{...target,team:me.team,position:'Member'},boss.cookie))
})
test('platform changes company identity while preserving workspace',async()=>{
  const data={originalName:'Other',clientCode:'OTHER',name:'Transit',newCode:'RAIL'}
  await call('editCompany',data,manager,403)
  await call('editCompany',{...data,newCode:'ABC'},admin,409)
  const result=await call('editCompany',data,admin)
  assert.ok(result.companies.some(c=>c.code==='RAIL'&&c.name==='Transit'))
  await call('state',{},other,401)
  const view=await call('login',{username:'company',workspace:'RAIL',password})
  assert.ok(view.services.includes('Reservation')&&view.teams.includes('QA'))
})
test('suspension blocks staff and activation but leaves platform and unrelated companies available',async()=>{
  const abc={clientCode:'ABC',originalName:'ABC',previous:'active'}
  const before=await call('state',{},manager)
  await call('suspendCompany',abc,manager,403)
  await call('suspendCompany',abc,admin)
  for(const cookie of [manager,care]) await call('state',{},cookie,401)
  for(const username of ['director','operator']) await call('login',{username,password},'',403)
  await call('activate',{code,password},'',403)
  await call('login',{workspace:'PLATFORM',username:'platformowner',password})
  await call('login',{workspace:'RAIL',username:'company',password})
  await call('resetCompany',abc,admin,409)
  await call('deleteCompany',abc,admin,409)
  await call('deleteCompany',{...abc,previous:'suspended'},admin)
  const view=await call('restoreCompany',{...abc,previous:'deleted_suspended'},admin)
  assert.equal(view.companies.find(c=>c.code==='ABC').access,'suspended')
  await call('login',{username:'director',password},'',403)
  await call('reactivateCompany',{...abc,previous:'suspended'},admin)
  await call('state',{},manager,401)
  await call('state',{},care,401)
  const restored=await call('login',{username:'director',password})
  assert.equal(restored.tickets.length,before.tickets.length)
  assert.equal(restored.customers.length,before.customers.length)
})
test('deleted client retains its code and data and requires a fresh login after restore',async()=>{
  const rail={clientCode:'RAIL',originalName:'Transit',previous:'active'}
  const login={workspace:'RAIL',username:'company',password}
  const session=(await call('login',login)).cookie
  await call('deleteCompany',rail,admin)
  await call('state',{},session,401)
  await call('login',login,'',403)
  await call('onboard',{clientCode:'RAIL',name:'Replacement'},admin,409)
  await call('restoreCompany',{...rail,previous:'deleted'},admin)
  await call('state',{},session,401)
  assert.ok((await call('login',login)).teams.includes('QA'))
})
test('repeated invalid codes throttle requests',async()=>{
  await store(q=>q('DELETE FROM relay_attempts'))
  for(let n=0;n<12;n++) await call('activate',{code:random(),password},'',401)
  await call('activate',{code:random(),password},'',429)
})
