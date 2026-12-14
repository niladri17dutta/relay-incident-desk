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
let admin,alice,bob,id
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
  id=(await call('ticket',ticket,admin)).tickets[0].id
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
  assert.equal(result.tickets[0].owner,'Unassigned')
  assert.equal(result.tickets[0].stage,'Open')
  assert.equal(result.tickets[0].history.length,3)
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
