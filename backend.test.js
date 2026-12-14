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
test('independent accounts and single-use invitations',async()=>{
  async function join(username,display){
    const {invite}=await call('invite',{username,display,role:'admin'},admin)
    const res=await call('activate',{code:invite,password})
    assert.equal(res.me.role,'member')
    await call('activate',{code:invite,password},'',401)
    return res.cookie
  }
  alice=await join('alice','Alice')
  bob=await join('bob','Bob')
  care=await join('care','Care')
  await call('assignTeam',{username:'care',team:'Customer Care'},admin)
  await call('invite',{username:'alice',display:'Another'},admin,409)
})
test('only admin can manage people and see audit',async()=>{
  await call('invite',{username:'new',display:'New'},alice,403)
  await call('remove',{username:'admin'},admin,400)
  await call('reset',{username:'bob'},alice,403)
  const member=await call('state',{},alice)
  assert.equal(member.people.length,1)
  assert.deepEqual(member.events,[])
  assert.ok((await call('state',{},admin)).events.length>0)
})
test('members cannot read, update or reassign outside their scope',async()=>{
  id=(await call('ticket',{...ticket,team:''},care)).tickets[0].id
  assert.equal((await call('state',{},bob)).tickets.length,0)
  assert.equal((await call('state',{},alice)).tickets.length,1)
  await call('ticket',{...ticket,id,version:1},bob,403)
  await call('ticket',{...ticket,id,version:1,owner:'Bob (@bob)'},alice,403)
  await call('ticket',{...ticket,id,version:1,stage:'Resolved',note:''},alice,400)
})
test('stale concurrent updates rejected',async()=>{
  await call('ticket',{...ticket,id,version:1,note:'Update'},alice)
  await call('ticket',{...ticket,id,version:1},admin,409)
})
test('only admins can create teams or appoint leads',async()=>{
  await call('createTeam',{team:'QA'},alice,403)
  await call('createTeam',{team:'QA'},admin)
  await call('createTeam',{team:'qa'},admin,409)
  await call('assignTeam',{username:'bob',team:'Frontend',lead:true},alice,403)
  await call('assignTeam',{username:'bob',team:'Frontend',lead:true},admin)
  await call('assignTeam',{username:'alice',team:'Backend'},admin)
  const state=await call('state',{},bob)
  assert.equal(state.me.team,'Frontend')
  assert.equal(state.me.lead,true)
  assert.equal(state.tickets.length,0)
})
test('lead can manage a routed queue but cannot assign outside it',async()=>{
  const payload={...ticket,owner:'Unassigned',stage:'Open',team:'Frontend'}
  const {tickets}=await call('ticket',payload,care)
  const item=tickets.find(t=>t.team==='Frontend')
  assert.equal((await call('state',{},bob)).tickets.length,1)
  const change={...payload,id:item.id,version:1}
  await call('ticket',{...change,owner:ticket.owner},bob,403)
  await call('ticket',{...change,team:'Backend'},bob,403)
  await call('ticket',{...change,owner:'Bob (@bob)'},bob)
  await call('ticket',{...ticket,id,version:2},bob,403)
  await call('assignTeam',{username:'alice',team:'Frontend',lead:true},admin,409)
  await call('assignTeam',{username:'alice',team:'Frontend',lead:true,replace:'bob'},admin)
  assert.equal((await call('state',{},bob)).me.lead,false)
  await call('assignTeam',{username:'bob',team:'Payments'},admin)
  assert.equal((await call('state',{},bob)).tickets.length,0)
  const queue=await call('state',{},alice)
  assert.equal(queue.tickets.find(t=>t.id===item.id).owner,'Unassigned')
  await call('assignTeam',{username:'alice',team:''},admin)
})
test('direct intake is limited to Customer Care even for administrators and leads',async()=>{
  for(const user of [alice,bob,admin]) await call('ticket',{...ticket,team:'Customer Care'},user,403)
  await call('assignTeam',{username:'bob',team:'Payments',lead:true},admin)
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
  const result=await call('request',{...ticket,details:'Check this issue'},admin)
  const requestId=result.requests.find(r=>r.status==='Pending').id
  await call('decline',{requestId},care,400)
  await call('decline',{requestId,reason:'Duplicate'},bob,403)
  await call('decline',{requestId,reason:'Duplicate'},care)
  const current=await call('state',{},admin)
  assert.equal(current.requests.find(r=>r.id===requestId).reason,'Duplicate')
  assert.equal(current.tickets.length,result.tickets.length)
})
test('decline notifies the requester and the inbox is private',async()=>{
  const state=await call('state',{},admin)
  const declined=state.requests.find(r=>r.status==='Declined')
  const item=state.alerts.find(a=>a.target===declined.id)
  assert.match(item.message,/declined/)
  await call('read',{id:item.id},bob)
  assert.equal((await call('inbox',{},admin)).alerts.find(a=>a.id===item.id).seen,0)
  await call('read',{id:item.id},admin)
  assert.equal((await call('inbox',{},admin)).alerts.find(a=>a.id===item.id).seen,1)
  await call('inbox',{},'',401)
})
test('customer requests alert care, requester, distinct team lead and owner',async()=>{
  const create=async username=>{
    const {invite}=await call('invite',{username,display:username},admin)
    return (await call('activate',{code:invite,password})).cookie
  }
  const agent=await create('agent')
  const secondCare=await create('support')
  await call('assignTeam',{username:'agent',team:'Payments'},admin)
  await call('assignTeam',{username:'support',team:'Customer Care'},admin)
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
  const latest=(await call('state',{},admin)).tickets.find(x=>x.id===t.id)
  const before=(await alertsFor(bob,t.id)).length
  await call('ticket',{...latest,owner:'Bob (@bob)',note:'Verify'},admin)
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
  const {invite}=await call('reset',{username:'bob'},admin)
  await call('state',{},bob,401)
  const replacement=random()
  bob=(await call('activate',{code:invite,password:replacement})).cookie
  await call('login',{username:'bob',password},'',401)
  const second=(await call('login',{username:'bob',password:replacement})).cookie
  await call('password',{current:replacement,password:random()},bob)
  await call('state',{},second,401)
})
test('removal revokes access and preserves history while returning active work',async()=>{
  const result=await call('remove',{username:'alice'},admin)
  assert.equal(result.tickets.find(t=>t.id===id).owner,'Unassigned')
  assert.equal(result.tickets.find(t=>t.id===id).stage,'Open')
  assert.equal(result.tickets.find(t=>t.id===id).history.length,3)
  await call('state',{},alice,401)
  await call('login',{username:'alice',password},'',401)
})
test('logout invalidates the server session',async()=>{
  await call('logout',{},bob)
  await call('state',{},bob,401)
})
test('repeated invalid codes throttle requests',async()=>{
  await store(q=>q('DELETE FROM relay_attempts'))
  for(let n=0;n<12;n++) await call('activate',{code:random(),password},'',401)
  await call('activate',{code:random(),password},'',429)
})
