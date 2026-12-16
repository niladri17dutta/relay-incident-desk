'use strict'
const crypto=require('node:crypto')
const derive=require('node:util').promisify(crypto.scrypt)
const {validate}=require('./rules')
const {postgresStore}=require('./storage')
const token=()=>crypto.randomBytes(32).toString('hex')
const hash=value=>crypto.createHash('sha256').update(value).digest('hex')
const hour=3600000
const label=p=>p.display+' (@'+p.username+')'
const profile=p=>({id:p.id,username:p.username,display:p.display,role:p.role,status:p.status,lastSeen:Number(p.last_seen)||null})
const clean=(v,max)=>typeof v==='string' && v.length<=max && !v.includes('\0') ? v.trim() : ''
function check(ok,message='Permission denied.',status=403){
  if(!ok) throw Object.assign(Error(message),{status})
}
async function digest(password,salt=token()){
  const key=await derive(password,salt,64,{N:131072,r:8,p:1,maxmem:192*1024*1024})
  return salt+':'+key.toString('hex')
}
async function matches(password,stored){
  const sample=stored||'0'.repeat(64)+':'+'0'.repeat(128)
  const actual=await digest(password,sample.split(':')[0])
  return crypto.timingSafeEqual(Buffer.from(actual),Buffer.from(sample)) && !!stored
}

async function workspaceQuery(root,client){
  const q=scoped(root,client)
  const [settings]=await root('SELECT body FROM platform_settings WHERE code=?',client.code)
  q.settings=settings?JSON.parse(settings.body):{care:'Customer Care',services:client.space==='base'?[...defaults]:['General']}
  return q
}
async function saveSettings(q){
  await q.root('INSERT INTO platform_settings VALUES (?,?) ON CONFLICT(code) DO UPDATE SET body=excluded.body',q.client.code,JSON.stringify(q.settings))
}
async function rewriteRecords(q,change){
  for(const table of ['relay_cases','relay_requests','relay_staffing','relay_guides']){
    for(const row of await q('SELECT * FROM '+table)){
      const data=JSON.parse(row.body)
      change(data,row,table)
      if(JSON.stringify(data)===row.body) continue
      if(table==='relay_cases') data.version++
      await q('UPDATE '+table+' SET body=? WHERE id=?',JSON.stringify(data),row.id)
    }
  }
}
async function renameCategory(q,input,log,me){
  const team=input.action==='renameTeam'
  const names=team?(await q('SELECT name FROM relay_teams')).map(r=>r.name):await categories(q)
  const old=input.original,name=clean(input.name,team?40:50).replace(/\s+/g,' ')
  check(names.includes(old),'This entry has changed. Refresh first.',409)
  check(name && name!==old && (!team||/^[a-z0-9][a-z0-9 &._+-]{1,39}$/i.test(name)),'Enter a different valid name.',400)
  check(!names.some(n=>n!==old&&n.toLowerCase()===name.toLowerCase()),'Name already in use.',409)
  if(team){
    await q('INSERT INTO relay_teams VALUES (?)',name)
    await q('UPDATE relay_roster SET team=? WHERE team=?',name,old)
    await q('UPDATE relay_former_members SET team=? WHERE team=?',name,old)
    await q('DELETE FROM relay_teams WHERE name=?',old)
    if(q.settings.care.toLowerCase()===old.toLowerCase()) q.settings.care=name
  }else{
    const i=q.settings.services.indexOf(old)
    if(i>=0) q.settings.services[i]=name
    else await q('UPDATE relay_services SET name=? WHERE name=?',name,old)
  }
  await saveSettings(q)
  await rewriteRecords(q,d=>{
    if(team){
      for(const key of ['team','from','assignedTeam']) if(d[key]===old) d[key]=name
      if(d.handoff?.to===old) d.handoff.to=name
    }else if(d.service===old) d.service=name
  })
  await log(me,'Renamed '+(team?'team':'service')+' · '+old+' → '+name)
}
async function updateProfile(q,me,input,log,actor=me){
  const display=clean(input.display,100),username=clean(input.username,32).toLowerCase()
  check(display && (display.length<=50||display===me.display) && /^[a-z][a-z0-9._-]{2,31}$/.test(username),'Enter a name and a valid username of 3–32 characters.',400)
  if(username!==me.username){
    const pending=(await q('SELECT body FROM relay_staffing')).map(r=>JSON.parse(r.body))
    const reserved=q.settings.aliases?.find(a=>a.username===username)
    check(!reserved||reserved.id===me.id,'Username unavailable.',409)
    check((!['admin','company'].includes(username)||username===me.role) && !pending.some(d=>d.status==='Pending'&&d.username===username) && !(await q('SELECT id FROM relay_people WHERE username=?',username)).length,'Username unavailable.',409)
  }
  const before=label(me),after=label({display,username})
  if(before===after) return
  if(username!==me.username){
    q.settings.aliases=(q.settings.aliases||[]).filter(a=>a.username!==username)
    q.settings.aliases.push({username:me.username,id:me.id})
    await saveSettings(q)
  }
  await q('UPDATE relay_people SET display=?,username=? WHERE id=?',display,username,me.id)
  await rewriteRecords(q,(d,row,table)=>{
    if(row.assignee===me.id) d.owner=after
    if(row.reporter===me.id) d.reporter=after
    if(row.requester===me.id) d.requester=after
    if(d.resolvedBy===before) d.resolvedBy=after
    for(const response of d.responses||[]) if(response.actor===before) response.actor=after
    if(table==='relay_staffing' && d.status==='Pending'){
      if(d.subject===me.id) Object.assign(d,{username,display})
      if(d.author===me.id) d.by=after
    }
  })
  Object.assign(me,{display,username})
  await log(actor,'Profile changed · '+before+' → '+after)
}
async function membership(q,id){
  const [r]=await q('SELECT team,leads FROM relay_roster WHERE person=?',id)
  return {care:r?.team.toLowerCase()===q.settings.care.toLowerCase(),team:r?.team||'',lead:r?.leads===1}
}
const isCare=membership=>membership.care
const validCategory=(available,service,level)=>available.includes(service)&&['Critical','High','Medium','Low'].includes(level)
const channels=['Email','Phone','Chat','Web','In person']
function customerFrom(input){
  const name=clean(input.customerName,80),email=clean(input.customerEmail,160).toLowerCase()
  const company=clean(input.company,100),channel=clean(input.channel,20)
  if(!name&&!email&&!company&&!channel) return null
  check(name && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && channels.includes(channel),'Provide customer name, a valid email and contact channel.',400)
  return {name,email,company,channel}
}
// Retain case contact snapshots independently from the current directory profile.
const identityKey=c=>JSON.stringify([c.email,c.name,c.company||''].map(s=>s.trim().toLowerCase()))
async function directory(q){
  return (await q('SELECT body FROM relay_customers')).map(r=>JSON.parse(r.body))
}
async function addProfile(q,contact){
  const record={...contact,id:'CUS-'+token().slice(0,16),version:1,created:Date.now()}
  await q('INSERT INTO relay_customers VALUES (?,?)',record.id,JSON.stringify(record))
  return record
}
async function ensureDirectory(q){
  await q('CREATE TABLE IF NOT EXISTS relay_former_members (person TEXT PRIMARY KEY, team TEXT NOT NULL)')
  if(q.settings.directoryReady) return
  await q('CREATE TABLE IF NOT EXISTS relay_customers (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
  const profiles=await directory(q)
  for(const table of ['relay_cases','relay_requests']){
    for(const row of await q('SELECT id,body FROM '+table)){
      const item=JSON.parse(row.body)
      if(!item.customer||item.customer.id) continue
      const key=identityKey(item.customer)
      let match=profiles.find(c=>identityKey(c)===key)
      if(!match){
        match=await addProfile(q,item.customer)
        profiles.push(match)
      }
      item.customer.id=match.id
      await q('UPDATE '+table+' SET body=? WHERE id=?',JSON.stringify(item),row.id)
    }
  }
  q.settings.directoryReady=true
  await saveSettings(q)
}
async function intakeCustomer(q,input,manager){
  if(input.customerId){
    check(manager)
    const c=(await directory(q)).find(c=>c.id===input.customerId&&!c.deleted)
    check(c && Number(input.profileVersion)===c.version,'Customer changed. Refresh and select the customer again.',409)
    const channel=clean(input.channel,20)||c.channel
    check(channels.includes(channel),'Select a contact channel.',400)
    return {id:c.id,name:c.name,email:c.email,company:c.company,channel}
  }
  const contact=customerFrom(input)
  if(!contact) return null
  const key=identityKey(contact)
  const existing=(await directory(q)).find(c=>!c.deleted && identityKey(c)===key)
  const record=existing||await addProfile(q,contact)
  return {...contact,id:record.id}
}
async function manageCustomer(q,input,me,log){
  const {action}=input
  const all=await directory(q)
  let c=all.find(c=>c.id===input.id)
  if(action!=='createProfile'){
    check(c,'Customer unavailable.',404)
    check(c.version===input.version && !!c.deleted===(action==='restoreProfile'),'Customer changed. Refresh first.',409)
  }
  if(action==='deleteProfile') c.deleted={at:Date.now(),by:label(me)}
  else {
    const contact=action==='restoreProfile'?c:customerFrom(input)
    check(contact && (input.company==null || typeof input.company==='string' && input.company.length<=100),'Enter valid customer details.',400)
    check(!all.some(p=>!p.deleted && (action==='createProfile'||p.id!==c.id) && identityKey(p)===identityKey(contact)),'A customer with this name, email and company already exists.',409)
    if(action==='createProfile') c=await addProfile(q,contact)
    else if(action==='restoreProfile') delete c.deleted
    else Object.assign(c,contact)
  }
  if(action!=='createProfile'){
    c.version++
    await q('UPDATE relay_customers SET body=? WHERE id=?',JSON.stringify(c),c.id)
  }
  const verb={createProfile:'Created',updateProfile:'Edited',deleteProfile:'Deleted',restoreProfile:'Restored'}[action]
  await log(me,verb+' customer · '+c.id)
}
async function inbox(q,id){
  return q('SELECT id,created,target,message,seen FROM relay_alerts WHERE recipient=? ORDER BY seen,created DESC,id DESC LIMIT 100',id)
}
const {scoped,provision}=require('./storage')
const defaults=['Payments','Identity','Network','Data platform','Workplace']
async function categories(q){
  const names=(await q('SELECT name FROM relay_services ORDER BY name')).map(s=>s.name)
  return [...new Set([...q.settings.services,...names])]
}
const clientQuery="SELECT c.*,COALESCE(a.access_state,'active') AS access_state FROM platform_clients c LEFT JOIN platform_access a ON a.space=c.space"
const companyTransitions={
  suspendCompany:{active:'suspended'},
  reactivateCompany:{suspended:'active'},
  deleteCompany:{active:'deleted',suspended:'deleted_suspended'},
  restoreCompany:{deleted:'active',deleted_suspended:'suspended'}
}
const platformActions=['onboard','resetCompany','editCompany','editManagement',...Object.keys(companyTransitions)]
async function revokeStaff(root,client){
  await scoped(root,client)("DELETE FROM relay_sessions WHERE person IN (SELECT id FROM relay_people WHERE role!='admin')")
}
async function platformView(q,me){
  const companies=[]
  for(const client of await q.root(clientQuery+' ORDER BY c.name')){
    const [account]=await scoped(q.root,client)("SELECT id,display,status,username,last_seen FROM relay_people WHERE role='company'")
    companies.push({managerId:account?.id,managerName:account?.display,access:client.access_state,code:client.code,name:client.name,status:account?.status||'Awaiting setup',username:account?.username||'company',lastSeen:Number(account?.last_seen)||null})
  }
  return {me:profile(me),companies,events:await q.root('SELECT * FROM platform_audit ORDER BY at_ms DESC LIMIT 100')}
}
async function clientAccess(q,input){
  const code=clean(input.clientCode,20).toUpperCase()
  check(/^[A-Z][A-Z0-9-]{1,19}$/.test(code)&&code!=='PLATFORM','Use a unique company code of 2–20 characters.',400)
  let [client]=await q.root(clientQuery+' WHERE c.code=?',code)
  if(Object.hasOwn(companyTransitions,input.action)){
    check(client,'Unknown company.',404)
    const next=companyTransitions[input.action][client.access_state]
    check(next&&client.name===input.originalName&&client.access_state===input.previous,'Company changed. Refresh first.',409)
    await q.root('INSERT INTO platform_access VALUES (?,?) ON CONFLICT(space) DO UPDATE SET access_state=excluded.access_state',client.space,next)
    if(next!=='active') await revokeStaff(q.root,client)
    const verb={suspendCompany:'Suspended',reactivateCompany:'Reactivated',deleteCompany:'Deleted',restoreCompany:'Restored'}[input.action]
    await q.root('INSERT INTO platform_audit VALUES (?,?,?)',token(),Date.now(),verb+' · '+client.name+' ('+code+')'+(next==='suspended'&&input.action==='restoreCompany'?' · still suspended':''))
    return
  }
  if(input.action==='editManagement'){
    check(client&&!client.access_state.startsWith('deleted'),'Company unavailable.',404)
    const db=await workspaceQuery(q.root,client)
    const [manager]=await db("SELECT id,display,username,role FROM relay_people WHERE role='company'")
    check(manager&&manager.id===input.managerId&&manager.display===input.previousDisplay&&manager.username===input.previousUsername,'Management account changed. Refresh first.',409)
    await updateProfile(db,manager,input,async(_,message)=>{
      await q.root('INSERT INTO platform_audit VALUES (?,?,?)',token(),Date.now(),'Management account · '+code+' · '+message)
    })
    return
  }
  if(client&&input.action!=='onboard') check(client.access_state==='active','Restore or reactivate the company first.',409)
  if(input.action==='editCompany'){
    const name=clean(input.name,80),next=clean(input.newCode,20).toUpperCase()
    check(client&&client.name===input.originalName,'Company changed. Refresh first.',409)
    check(name&&/^[A-Z][A-Z0-9-]{1,19}$/.test(next)&&next!=='PLATFORM','Enter a name and valid company code.',400)
    if(next!==code){
      check(!(await q.root('SELECT code FROM platform_clients WHERE code=?',next)).length,'Company code already in use.',409)
      await revokeStaff(q.root,client)
      await q.root('UPDATE platform_settings SET code=? WHERE code=?',next,code)
    }
    await q.root('UPDATE platform_clients SET name=?,code=? WHERE code=?',name,next,code)
    await q.root('INSERT INTO platform_audit VALUES (?,?,?)',token(),Date.now(),'Edited company · '+client.name+' ('+code+') → '+name+' ('+next+')')
    return
  }
  if(input.action==='onboard'){
    const name=clean(input.name,80)
    check(!client && name,'Company already exists or name missing.',409)
    client={name,code,space:'c'+token().slice(0,16)}
    await q.root('INSERT INTO platform_clients VALUES (?,?,?)',code,name,client.space)
    await provision(scoped(q.root,client))
  }
  check(client,'Unknown company.',404)
  const db=scoped(q.root,client)
  const [manager]=await db("SELECT * FROM relay_people WHERE role='company'")
  const id=manager?.id||token()
  const invitation=token()
  if(!manager){
    const [taken]=await db("SELECT id FROM relay_people WHERE username='company'")
    await db('INSERT INTO relay_people (id,username,display,role,status) VALUES (?,?,?,?,?)',id,taken?'manager-'+token().slice(0,8):'company',client.name+' management','company','pending')
  }
  await resetAccess(db,id,invitation)
  await q.root('INSERT INTO platform_audit VALUES (?,?,?)',token(),Date.now(),(manager?'Reset management access · ':'Onboarded · ')+code)
  return invitation
}
async function resetAccess(q,id,secret){
  await q('DELETE FROM relay_sessions WHERE person=?',id)
  await q("UPDATE relay_people SET status='pending',password_hash=NULL,invitation=?,expires=? WHERE id=?",hash(secret),Date.now()+24*hour,id)
}
async function personnel(q,me,input,notify,log){
  const {action}=input
  const company=me.role==='company'
  const mine=await membership(q,me.id)
  check(company||mine.lead)
  const team=clean(input.team,40)
  const username=clean(input.username,32).toLowerCase()
  const [person]=await q("SELECT * FROM relay_people WHERE role='member' AND username=? AND status!='removed'",username)
  const existing=person?await membership(q,person.id):null
  const leader=async team=>(await q('SELECT person FROM relay_roster WHERE team=? AND leads=1',team))[0]?.person
  const manager=(await q("SELECT id FROM relay_people WHERE role='company'"))[0]?.id
  async function enroll(data,lead){
    check(!(await q('SELECT id FROM relay_people WHERE username=?',data.username)).length,'Username reserved.',409)
    const id=token(),secret=token()
    await q('INSERT INTO relay_people (id,username,display,role,status) VALUES (?,?,?,?,?)',id,data.username,data.display,'member','pending')
    await q('INSERT INTO relay_roster VALUES (?,?,?)',id,data.team,lead?1:0)
    await q('INSERT INTO relay_titles VALUES (?,?)',id,data.title)
    await resetAccess(q,id,secret)
    await log(me,'Invited '+data.username+' · '+data.team+' · '+data.title)
    return secret
  }
  async function release(id,from,reason='Owner left '){
    for(const row of await q('SELECT body FROM relay_cases WHERE assignee=?',id)){
      const t=JSON.parse(row.body)
      if(t.closed||t.deleted) continue
      t.owner='Unassigned'
      t.stage='Open'
      t.version++
      t.history.unshift(new Date().toISOString()+' · '+label(me)+'\n'+reason+from+'. Returned to queue.')
      await q('UPDATE relay_cases SET assignee=NULL,body=? WHERE id=?',JSON.stringify(t),t.id)
      await notify([existing?.lead&&id===person?.id?manager:await leader(t.team)],t.id,'Incident returned to queue')
    }
  }
  if(['leadDirect','transferDirect','demoteDirect','moveLead'].includes(action)){
    check(company)
    const wasLead=action==='demoteDirect'||action==='moveLead'
    check(person?.status==='active' && person.id===input.personId && existing.lead===wasLead &&
      existing.team===input.from,'Membership changed. Refresh before continuing.',409)
    const from=existing.team
    const moving=action==='transferDirect'||action==='moveLead'
    if(moving) check(team && team!==from && (await q('SELECT name FROM relay_teams WHERE name=?',team)).length,'Choose a different existing team.',400)
    if(action==='moveLead') check(['Member','Team lead'].includes(input.destinationRole),'Select a destination role.',400)
    const destination=moving?team:from
    const willLead=action==='leadDirect'||(action==='moveLead'&&input.destinationRole==='Team lead')
    const previous=await leader(destination)
    const supersededAuthors=new Set(wasLead?[person.id]:[])
    async function demote(id){
      await q('UPDATE relay_roster SET leads=0 WHERE person=?',id)
      await q("UPDATE relay_titles SET title='Member' WHERE person=? AND lower(title)='team lead'",id)
      supersededAuthors.add(id)
    }
    let former
    if(willLead){
      check(destination && (previous||null)===input.previous,'Leadership changed. Refresh before continuing.',409)
      if(previous){
        ;[former]=await q('SELECT display,username FROM relay_people WHERE id=?',previous)
        await demote(previous)
      }
    }
    const originLead=await leader(from)
    if(moving) await release(person.id,from)
    if(wasLead&&!willLead) await demote(person.id)
    await q('INSERT INTO relay_roster VALUES (?,?,?) ON CONFLICT(person) DO UPDATE SET team=excluded.team, leads=excluded.leads',person.id,destination,willLead?1:0)
    if(willLead) await q("UPDATE relay_titles SET title='Team lead' WHERE person=? AND lower(title)='member'",person.id)
    let message=moving?label(person)+' transferred · '+(from||'Unassigned')+' → '+destination+' as '+(willLead?'team lead':'member'):
      from+' · '+label(person)+(willLead?' promoted to team lead':' demoted to member')
    if(former) message+=' replacing '+label(former)
    if(wasLead) message+=' · '+from+' lead position vacant'
    await notify([person.id,originLead,previous],'STAFF',message)
    for(const row of await q('SELECT body FROM relay_staffing')){
      const d=JSON.parse(row.body)
      if(d.status!=='Pending') continue
      if(wasLead && d.author===person.id && d.team===from) continue
      if(d.subject!==person.id && !supersededAuthors.has(d.author)) continue
      Object.assign(d,{status:'Superseded',reviewed:Date.now(),reviewer:label(me),reason:message})
      await q('UPDATE relay_staffing SET body=? WHERE id=?',JSON.stringify(d),d.id)
      await notify([d.author],'STAFF','Proposal superseded · '+message)
    }
    await log(me,'Direct action · '+message)
    return
  }
  if(action==='restoreUser'){
    if(!company){
      check(input.position==='Member'&&team===mine.team)
      check((await q('SELECT person FROM relay_former_members WHERE person=? AND team=?',input.personId,mine.team)).length>0)
    }
    const [removed]=await q("SELECT * FROM relay_people WHERE id=? AND username=? AND role='member' AND status='removed'",input.personId,username)
    check(removed,'Removed account unavailable. Refresh first.',409)
    check((await q('SELECT name FROM relay_teams WHERE name=?',team)).length,'Choose an existing team.',400)
    check(['Member','Team lead'].includes(input.position),'Choose a role.',400)
    const lead=input.position==='Team lead'
    if(lead) check(!await leader(team),'This team already has a lead. Choose Member or another team.',409)
    await q('DELETE FROM relay_former_members WHERE person=?',removed.id)
    await q('INSERT INTO relay_roster VALUES (?,?,?)',removed.id,team,lead?1:0)
    await q('INSERT INTO relay_titles VALUES (?,?) ON CONFLICT(person) DO UPDATE SET title=excluded.title',removed.id,input.position)
    const secret=token()
    await resetAccess(q,removed.id,secret)
    await log(me,'Restored '+label(removed)+' · '+team+' · '+input.position+' · awaiting activation')
    return secret
  }
  if(action==='suspendUser'||action==='reactivateUser'){
    check(company||(existing&&!existing.lead&&existing.team===mine.team))
    check(person&&person.id===input.personId&&person.status===input.previous&&existing.team===input.from&&existing.lead===input.lead,'Account changed. Refresh first.',409)
    if(action==='suspendUser'){
      check(['active','pending'].includes(person.status),'Account cannot be suspended.',409)
      await q('DELETE FROM relay_sessions WHERE person=?',person.id)
      await q("UPDATE relay_people SET status='suspended',invitation=NULL,expires=NULL WHERE id=?",person.id)
      await release(person.id,existing.team,'Access suspended in ')
      await log(me,'Suspended '+label(person)+' · '+existing.team)
      return
    }
    check(person.status==='suspended','Account is not suspended.',409)
    const secret=person.password_hash?undefined:token()
    if(secret) await resetAccess(q,person.id,secret)
    else await q("UPDATE relay_people SET status='active' WHERE id=?",person.id)
    await log(me,'Reactivated '+label(person)+' · '+existing.team+(secret?' · awaiting activation':''))
    return secret
  }
  if(action==='removeDirect'){
    check(company||(existing&&!existing.lead&&existing.team===mine.team))
    check(person && person.id===input.personId,'Account changed. Refresh first.',409)
    await release(person.id,existing.team)
    if(!existing.lead) await q('INSERT INTO relay_former_members VALUES (?,?)',person.id,existing.team)
    await q('DELETE FROM relay_roster WHERE person=?',person.id)
    await q('DELETE FROM relay_sessions WHERE person=?',person.id)
    await q("UPDATE relay_people SET status='removed',password_hash=NULL,invitation=NULL WHERE id=?",person.id)
    for(const row of await q('SELECT body FROM relay_staffing')){
      const d=JSON.parse(row.body)
      if(d.status!=='Pending'||(d.author!==person.id&&d.subject!==person.id)) continue
      if(existing.lead && d.author===person.id && d.team===existing.team) continue
      Object.assign(d,{status:'Declined',reviewed:Date.now(),reviewer:label(me),reason:'Account removed by '+label(me)})
      await q('UPDATE relay_staffing SET body=? WHERE id=?',JSON.stringify(d),d.id)
    }
    await log(me,'Direct removal · '+label(person)+' · '+existing.team)
    return
  }
  if(action==='reset'){
    check(person && person.status!=='suspended' && (company?existing.lead:(!existing.lead && existing.team===mine.team)),'Only the direct manager can reset access.')
    const secret=token()
    await resetAccess(q,person.id,secret)
    await log(me,'Reset access for '+label(person))
    return secret
  }
  if(action==='staffDecision'){
    const [record]=await q('SELECT body FROM relay_staffing WHERE id=?',clean(input.id,64))
    check(record,'Proposal unavailable.',404)
    const d=JSON.parse(record.body)
    check(d.status==='Pending','This proposal is already decided.',409)
    const fallback=company && !(await q("SELECT 1 FROM relay_roster r JOIN relay_people p ON r.person=p.id WHERE r.team=? AND r.leads=1 AND p.status='active'",d.team)).length
    check(fallback || (me.id!==d.author && (d.review==='company'?company:mine.lead && mine.team===d.team)))
    if(fallback) d.managementOverride=true
    check(typeof input.approve==='boolean','Select a decision.',400)
    d.reason=clean(input.reason,400)
    check(input.approve||d.reason,'Explain the decline.',400)
    let secret
    if(input.approve){
      const [source]=await q("SELECT id FROM relay_people WHERE id=? AND status='active'",d.author)
      check(source||fallback,'Proposer no longer active. Decline and resubmit.',409)
      if(d.review==='company'&&!fallback){
        const prior=await membership(q,d.author)
        check(prior.lead && prior.team===d.team,'Proposer is no longer this team’s lead.',409)
      }
      if(d.kind==='Hire') secret=await enroll(d,false)
      else {
        const [p]=await q("SELECT * FROM relay_people WHERE id=? AND role='member' AND status='active'",d.subject)
        const before=p && await membership(q,p.id)
        check(p && !before.lead && before.team===d.from,'Membership changed. Decline this stale proposal.',409)
        if(d.kind==='Transfer'){
          await release(p.id,d.from)
          await q('DELETE FROM relay_roster WHERE person=?',p.id)
          await q('INSERT INTO relay_roster VALUES (?,?,0)',p.id,d.team)
        }else if(d.kind==='Remove'){
          await q('INSERT INTO relay_former_members VALUES (?,?)',p.id,d.from)
          await release(p.id,d.from)
          await q('DELETE FROM relay_roster WHERE person=?',p.id)
          await q('DELETE FROM relay_sessions WHERE person=?',p.id)
          await q("UPDATE relay_people SET status='removed',password_hash=NULL,invitation=NULL WHERE id=?",p.id)
        }else if(d.kind==='Lead promotion'){
          await q('UPDATE relay_roster SET leads=0 WHERE team=?',d.team)
          await q('UPDATE relay_roster SET leads=1 WHERE person=?',p.id)
        }
        if(d.kind!=='Remove'){
          await q('INSERT INTO relay_titles VALUES (?,?) ON CONFLICT(person) DO UPDATE SET title=excluded.title',p.id,d.title)
          await notify([p.id],'STAFF','Approved · '+d.kind+' · '+d.team)
        }
      }
    }
    d.status=input.approve?'Approved':'Declined'
    d.reviewed=Date.now()
    d.reviewer=label(me)
    await q('UPDATE relay_staffing SET body=? WHERE id=?',JSON.stringify(d),d.id)
    await notify([d.author],'STAFF',d.kind+' · '+d.status)
    await log(me,(fallback?'No active lead · ':'')+d.status+' · '+d.kind+' · @'+d.username+' · '+d.team)
    return secret
  }
  check(['hire','newLead','addDirect','transfer','promotion','removeMember'].includes(action))
  const display=clean(input.display,50)
  const title=clean(input.title,60)||(action==='newLead'?'Team lead':'Member')
  const reason=clean(input.reason,400)
  const target=company?team:mine.team
  check(target && (await q('SELECT name FROM relay_teams WHERE name=?',target)).length,'Choose an existing team.',400)
  const d={id:token(),author:me.id,by:label(me),username,display,title,team:target,status:'Pending',created:Date.now(),review:company?'lead':'company',proposal:reason}
  if(['hire','newLead','addDirect'].includes(action)){
    check(!q.settings.aliases?.some(a=>a.username===username),'Username reserved.',409)
    check(/^[a-z][a-z0-9._-]{2,31}$/.test(username)&&!['company','admin'].includes(username)&&display,'Provide a full name and a valid username.',400)
    check(!(await q('SELECT id FROM relay_people WHERE username=?',username)).length,'Username reserved.',409)
    if(action==='newLead'||action==='addDirect'){
      check(company||(action==='addDirect'&&(!team||team===mine.team)))
      const pending=(await q('SELECT body FROM relay_staffing')).map(r=>JSON.parse(r.body))
      check(!pending.some(d=>d.status==='Pending'&&d.username===username),'Username has a pending proposal.',409)
      if(action==='addDirect') return enroll(d,false)
      check(company)
      check(!await leader(target),'This team already has a lead. A replacement requires a promotion.',409)
      return enroll(d,true)
    }
    d.kind='Hire'
  }else{
    check(person && !existing.lead && person.status==='active','Select an active member.',400)
    d.subject=person.id
    d.display=person.display
    d.from=existing.team
    if(action==='transfer'){
      check(reason,'Include a transfer reason.',400)
      check(company && existing.team!==target,'Only company management may initiate transfers.')
      d.kind='Transfer'
    }else{
      check(!company && existing.team===mine.team)
      check(reason,'Include a reason.',400)
      d.kind=action==='removeMember'?'Remove':input.lead===true?'Lead promotion':'Promotion'
    }
  }
  const reviewer=company?await leader(target):manager
  check(reviewer,'Set up management and a receiving lead first.',409)
  const pending=(await q('SELECT body FROM relay_staffing')).map(r=>JSON.parse(r.body))
  check(!pending.some(r=>r.status==='Pending'&&r.username===username),'There is already a pending proposal for this username.',409)
  await q('INSERT INTO relay_staffing VALUES (?,?)',d.id,JSON.stringify(d))
  await notify([reviewer],'STAFF',d.kind+' awaiting approval · '+target)
  await log(me,'Proposed '+d.kind+' · @'+username+' · '+target)
}

async function snapshot(q,me){
  if(me.role==='admin') return platformView(q,me)
  await ensureDirectory(q)
  const admin=me.role==='company'
  const mine=await membership(q,me.id)
  const teams=(await q('SELECT name FROM relay_teams ORDER BY name')).map(t=>t.name)
  const raw=admin||mine.lead||isCare(mine)?await q('SELECT * FROM relay_cases'):
    await q('SELECT * FROM relay_cases WHERE reporter=? OR assignee=?',me.id,me.id)
  const removed=raw.filter(r=>JSON.parse(r.body).deleted)
  const bin=admin?removed.map(r=>JSON.parse(r.body)).sort((a,b)=>b.deleted.at-a.deleted.at):[]
  const rows=raw.filter(r=>!JSON.parse(r.body).deleted)
  const tickets=rows.filter(r=>admin||r.reporter===me.id||r.assignee===me.id||
    (mine.lead && JSON.parse(r.body).team===mine.team)||(isCare(mine)&&JSON.parse(r.body).customer)).map(row=>JSON.parse(row.body)).sort((a,b)=>b.created-a.created)
  const people=(await q('SELECT j.title,p.id,p.username,p.display,p.status,p.role,p.last_seen,r.team,r.leads,f.team AS former_team FROM relay_people p LEFT JOIN relay_former_members f ON f.person=p.id LEFT JOIN relay_roster r ON p.id=r.person LEFT JOIN relay_titles j ON j.person=p.id WHERE p.role!=\'admin\' ORDER BY p.username'))
    .filter(p=>admin||p.id===me.id||(mine.lead&&p.status==='removed'&&p.former_team===mine.team)||(mine.team && p.team===mine.team && (p.status==='active'||mine.lead)))
    .map(p=>({...profile(p),title:p.title||'',lastSeen:(admin||mine.lead)?Number(p.last_seen)||null:null,team:p.team||'',lead:p.leads===1}))
  const events=admin?await q('SELECT actor,message,at_ms FROM relay_events ORDER BY at_ms DESC LIMIT 200'):[]
  const requests=(admin||isCare(mine)?await q('SELECT body FROM relay_requests'):
    await q('SELECT body FROM relay_requests WHERE requester=?',me.id))
    .map(r=>JSON.parse(r.body)).filter(r=>!r.deleted).sort((a,b)=>b.created-a.created)
  const vacant=admin?teams.filter(team=>!people.some(p=>p.team===team&&p.lead&&p.status==='active')):[]
  const careFallback=vacant.some(team=>team.toLowerCase()===q.settings.care.toLowerCase())
  const routing=isCare(mine)||admin?await q("SELECT p.display,p.username,r.team FROM relay_people p LEFT JOIN relay_roster r ON p.id=r.person WHERE p.status='active' AND p.role='member'"):[]
  const proposals=(admin||mine.lead)?(await q('SELECT body FROM relay_staffing')).map(r=>JSON.parse(r.body)).filter(d=>admin||d.team===mine.team||d.author===me.id).sort((a,b)=>b.created-a.created):[]
  const incoming=admin||mine.lead?rows.map(r=>JSON.parse(r.body)).filter(t=>t.handoff&&(admin?vacant.includes(t.handoff.to):t.handoff.to===mine.team)).map(t=>({id:t.id,team:t.team,summary:t.summary,version:t.version,handoff:t.handoff})):[]
  const guides=(await q('SELECT body FROM relay_guides')).map(r=>JSON.parse(r.body)).filter(g=>!g.deleted)
  return {customers:admin?await directory(q):isCare(mine)?(await directory(q)).filter(c=>!c.deleted):[],bin,vacant,careFallback,guides,careTeam:q.settings.care,serviceDefaults:q.settings.services,client:{base:q.client.space==='base',code:q.client.code,name:q.client.name},services:await categories(q),proposals,incoming,me:{...profile(me),...mine,care:isCare(mine)},teams,people,events,tickets,requests,routing,alerts:await inbox(q,me.id)}
}

async function dispatch(root,input,session,ip,bootstrap){
  const authenticating=['login','activate'].includes(input.action)
  const code=authenticating?(clean(input.workspace,20)||'ABC').toUpperCase():(session.includes('.')?session.split('.')[0]:'ABC')
  const [client]=code==='PLATFORM'?await root("SELECT * FROM platform_clients WHERE space='base'"):await root(clientQuery+' WHERE c.code=?',code)
  check(client,'Invalid workspace or login.',401)
  if(code!=='PLATFORM'&&client.access_state!=='active'&&input.action!=='logout'){
    check(false,authenticating?'Company access is disabled. Contact the platform administrator.':'Sign in to continue.',authenticating?403:401)
  }
  const q=await workspaceQuery(root,client)
  const now=Date.now()
  const {action}=input
  const username=clean(input.username,32).toLowerCase()
  const password=typeof input.password==='string' && input.password.length<=128?input.password:''
  const sessionId=hash(session)
  async function notify(ids,target,message){
    for(const recipient of new Set(ids.filter(Boolean))){
      await q('INSERT INTO relay_alerts (id,recipient,created,target,message) VALUES (?,?,?,?,?)',token(),recipient,now,target,message)
    }
  }
  async function careIds(){
    return (await q("SELECT p.id FROM relay_people p JOIN relay_roster r ON p.id=r.person WHERE p.status='active' AND lower(r.team)=lower(?)",q.settings.care)).map(p=>p.id)
  }
  async function getCase(id,includeDeleted=false){
    const [row]=await q('SELECT * FROM relay_cases WHERE id=?',id)
    if(row && (includeDeleted||!JSON.parse(row.body).deleted)) return row
  }
  async function managerId(){
    return (await q("SELECT id FROM relay_people WHERE role='company'"))[0]?.id
  }
  async function leadId(team){
    const [lead]=await q("SELECT p.id FROM relay_people p JOIN relay_roster r ON p.id=r.person WHERE p.status='active' AND r.team=? AND r.leads=1",team)
    return lead?.id
  }
  async function log(actor,message){
    await q('INSERT INTO relay_events VALUES (?,?,?,?)',token(),now,label(actor),message)
  }
  async function start(person){
    check(code!=='PLATFORM'||person.role==='admin','Use your company code.',403)
    const secret=(person.role==='admin'?'PLATFORM':client.code)+'.'+token()
    await q('DELETE FROM relay_sessions WHERE expires<=?',now)
    await q('INSERT INTO relay_sessions VALUES (?,?,?)',hash(secret),person.id,now+8*hour)
    await q('UPDATE relay_people SET last_seen=? WHERE id=?',now,person.id)
    person.last_seen=now
    await log(person,'Signed in')
    return {data:await snapshot(q,person),cookie:secret}
  }
  if(action==='logout'){
    await q('DELETE FROM relay_sessions WHERE digest=?',sessionId)
    return {data:{},cookie:''}
  }
  if(['activate','login'].includes(action)){
    const bucket=hash(ip)
    await q('DELETE FROM relay_attempts WHERE expires<=?',now)
    const [attempt]=await q('SELECT attempts FROM relay_attempts WHERE bucket=?',bucket)
    check(!attempt||attempt.attempts<12,'Too many attempts. Try again in 15 minutes.',429)
    async function reject(){
      await q('INSERT INTO relay_attempts VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=relay_attempts.attempts+1',bucket,now+900000)
      return {status:401,data:{error:'Invalid login or expired activation code.'}}
    }
    if(action==='login'){
      const [person]=await q('SELECT * FROM relay_people WHERE username=? AND status=?',username,'active')
      if(!await matches(password,person?.password_hash)) return reject()
      return start(person)
    }
    const code=hash(clean(input.code,100))
    const [admin]=await q("SELECT id FROM relay_people WHERE role='admin'")
    let person
    if(client.space==='base' && !admin && bootstrap && code===bootstrap){
      person={id:token(),username:'admin',display:'Administrator',role:'admin'}
      await q('INSERT INTO relay_people (id,username,display,role,status) VALUES (?,?,?,?,?)',person.id,'admin',person.display,'admin','pending')
    } else {
      ;[person]=await q("SELECT * FROM relay_people WHERE invitation=? AND expires>? AND status='pending'",code,now)
    }
    if(!person) return reject()
    check(password.trim().length>=12,'Use 12–128 characters for your password.',400)
    await q("UPDATE relay_people SET password_hash=?, status='active', invitation=NULL, expires=NULL WHERE id=?",await digest(password),person.id)
    person.status='active'
    await log(person,'Activated account')
    return start(person)
  }
  const [me]=await q("SELECT p.* FROM relay_people p JOIN relay_sessions s ON s.person=p.id WHERE s.digest=? AND s.expires>? AND p.status='active'",sessionId,now)
  check(me,'Sign in to continue.',401)
  const admin=me.role==='company'
  if(platformActions.includes(action)) check(me.role==='admin')
  if(me.role==='admin'){
    if(platformActions.includes(action)){
      const invite=await clientAccess(q,input)
      return {data:{...await platformView(q,me),invite}}
    }
    check(['state','password','profile'].includes(action),'The platform administrator manages companies only.')
  }
  if(action==='inbox'||action==='read'){
    if(action==='read'){
      if(input.all===true) await q('UPDATE relay_alerts SET seen=1 WHERE recipient=? AND seen=0',me.id)
      else await q('UPDATE relay_alerts SET seen=1 WHERE recipient=? AND id=?',me.id,clean(input.id,64))
    }
    return {data:{alerts:await inbox(q,me.id),user:me.id}}
  }
  if(me.role!=='admin') await ensureDirectory(q)
  let invite
  if(['createProfile','updateProfile','deleteProfile','restoreProfile'].includes(action)){
    check(admin||(['createProfile','updateProfile'].includes(action)&&isCare(await membership(q,me.id))))
    await manageCustomer(q,input,me,log)
  } else if(['renameTeam','renameService'].includes(action)){
    check(admin)
    await renameCategory(q,input,log,me)
  } else if(['hire','newLead','addDirect','suspendUser','reactivateUser','restoreUser','removeDirect','demoteDirect','moveLead','leadDirect','transferDirect','transfer','promotion','removeMember','staffDecision','reset'].includes(action)){
    invite=await personnel(q,me,input,notify,log)
  } else if(action==='createService'){
    check(admin)
    const name=clean(input.name,50)
    check(name && !(await categories(q)).some(n=>n.toLowerCase()===name.toLowerCase()),'Provide a unique service name.',400)
    await q('INSERT INTO relay_services VALUES (?)',name)
    await log(me,'Added service '+name)
  } else if(action==='createTeam'){
    check(admin)
    const name=clean(input.team,40).replace(/\s+/g,' ')
    check(/^[a-z0-9][a-z0-9 &._+-]{1,39}$/i.test(name),'Enter a team name of 2–40 characters.',400)
    check(!(await q('SELECT name FROM relay_teams WHERE lower(name)=lower(?)',name)).length,'This team already exists.',409)
    await q('INSERT INTO relay_teams VALUES (?)',name)
    await log(me,'Created team '+name)
  } else if(action==='editMember'){
    const mine=await membership(q,me.id)
    check(admin||mine.lead)
    const [member]=await q("SELECT p.*,j.title,r.team,r.leads FROM relay_people p JOIN relay_roster r ON r.person=p.id LEFT JOIN relay_titles j ON j.person=p.id WHERE p.id=? AND p.role='member' AND p.status!='removed'",clean(input.personId,64))
    check(member&&(admin||(member.team===mine.team&&member.leads===0)))
    check(member.username===input.previousUsername&&member.display===input.previousDisplay&&(member.title||'')===input.previousTitle,'Member details changed. Refresh before editing.',409)
    const title=clean(input.title,60)
    check(title,'Enter a job title of up to 60 characters.',400)
    await updateProfile(q,member,input,log,me)
    if(title!==member.title){
      await q('INSERT INTO relay_titles VALUES (?,?) ON CONFLICT(person) DO UPDATE SET title=excluded.title',member.id,title)
      await log(me,'Job title changed · '+label(member)+' · '+(member.title||'Unset')+' → '+title)
    }
  } else if(action==='profile'||action==='password'){
    const changing=action==='password'||!!input.password
    check(!changing||password.trim().length>=12,'Use 12–128 characters.',400)
    check(typeof input.current==='string' && input.current.length<=128 && await matches(input.current,me.password_hash),'Current password incorrect.',400)
    if(action==='profile') await updateProfile(q,me,input,log)
    if(changing) await q('UPDATE relay_people SET password_hash=? WHERE id=?',await digest(password),me.id)
    await q('DELETE FROM relay_sessions WHERE person=? AND digest<>?',me.id,sessionId)
    await log(me,changing?'Changed password and ended other sessions':'Saved profile and ended other sessions')
  } else if(['deleteIncident','restoreIncident','editCustomer'].includes(action)){
    check(admin)
    const id=clean(input.id,60)
    const restoring=action==='restoreIncident'
    const editing=action==='editCustomer'
    const customer=editing?customerFrom(input):null
    if(editing) check(customer && (input.company==null||typeof input.company==='string'&&input.company.length<=100),'Provide valid customer details.',400)
    if(editing && id.startsWith('REQ-')){
      const [record]=await q('SELECT body FROM relay_requests WHERE id=?',id)
      check(record,'Request unavailable.',404)
      const r=JSON.parse(record.body)
      check(!r.ticketId && r.customer && (r.customerVersion||0)===input.version,'Customer record changed. Refresh first.',409)
      customer.id=r.customer.id
      r.customer=customer
      r.customerVersion=input.version+1
      await q('UPDATE relay_requests SET body=? WHERE id=?',JSON.stringify(r),id)
      await log(me,'Edited customer details · '+id)
      return {data:await snapshot(q,me)}
    }
    const row=await getCase(id,restoring)
    check(row,'Incident unavailable.',404)
    const t=JSON.parse(row.body)
    check(t.version===input.version && Boolean(t.deleted)===restoring,'Incident changed. Refresh first.',409)
    let message
    if(editing){
      message=t.customer?'Edited customer details':'Added customer details'
      if(t.customer?.id) customer.id=t.customer.id
      else customer.id=(await intakeCustomer(q,input,admin)).id
      t.customer=customer
    }else if(restoring){
      delete t.deleted
      message='Restored incident'
      if(!t.closed && row.assignee){
        const [active]=await q("SELECT p.id FROM relay_people p JOIN relay_roster r ON r.person=p.id WHERE p.id=? AND p.status='active' AND r.team=?",row.assignee,t.team)
        if(!active){
          row.assignee=null
          t.owner='Unassigned'
          t.stage='Open'
          message+=' · Former owner unavailable, returned to queue'
        }
      }
    }else{
      t.deleted={at:now,by:label(me)}
      message='Moved incident to recycle bin'
    }
    if(t.requestId){
      const [record]=await q('SELECT body FROM relay_requests WHERE id=?',t.requestId)
      if(record){
        const r=JSON.parse(record.body)
        if(editing) r.customer=customer
        r.deleted=!!t.deleted
        await q('UPDATE relay_requests SET body=? WHERE id=?',JSON.stringify(r),r.id)
      }
    }
    if(!editing){
      const [record]=await q('SELECT body FROM relay_guides WHERE id=?',id)
      if(record){
        const guide=JSON.parse(record.body)
        guide.deleted=!!t.deleted
        await q('UPDATE relay_guides SET body=? WHERE id=?',JSON.stringify(guide),id)
      }
    }
    t.version++
    t.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\n'+message)
    await q('UPDATE relay_cases SET body=?,assignee=? WHERE id=?',JSON.stringify(t),row.assignee,id)
    await log(me,message+' · '+id)
  } else if(action==='assignIncident'){
    check(admin)
    const row=await getCase(clean(input.id,60))
    check(row,'Incident unavailable.',404)
    const t=JSON.parse(row.body)
    check(!t.closed && input.version===t.version,'Incident changed or closed. Refresh first.',409)
    const team=clean(input.team,40)
    const [next]=await q("SELECT p.* FROM relay_people p JOIN relay_roster r ON r.person=p.id WHERE p.username=? AND p.role='member' AND p.status='active' AND r.team=?",username,team)
    check(next,'Choose an active member of the selected team.',400)
    check(next.id!==row.assignee||team!==t.team,'Select a different owner.',400)
    const message='Assigned by management · '+(t.team||'No team')+' / '+t.owner+' → '+team+' / '+label(next)+(t.handoff?' · Superseded handoff to '+t.handoff.to:'')
    const recipients=[row.assignee,row.reporter,await leadId(t.team),await leadId(team)]
    if(t.handoff) recipients.push(await leadId(t.handoff.to))
    delete t.handoff
    t.team=team
    t.owner=label(next)
    t.version++
    t.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\n'+message)
    await q('UPDATE relay_cases SET body=?,assignee=? WHERE id=?',JSON.stringify(t),next.id,t.id)
    await notify([next.id],t.id,'Incident assigned to you by management')
    await notify(recipients.filter(id=>id!==next.id),t.id,'Incident assignment changed by management')
    await log(me,t.id+' · '+message)
  } else if(['handoff','decideHandoff','cancelHandoff','publishGuide'].includes(action)){
    const mine=await membership(q,me.id)
    const row=await getCase(clean(input.id,60))
    check(row && (!admin || action==='decideHandoff'||action==='cancelHandoff'))
    const t=JSON.parse(row.body)
    const manages=mine.lead && mine.team===t.team
    const assigned=row.assignee===me.id
    const reason=clean(input.reason,1000)
    check(input.version===t.version,'The case changed. Refresh first.',409)
    if(action==='publishGuide'){
      check(manages && t.closed,'Only the responsible lead can publish a resolved case.')
      const title=clean(input.title,100)
      check(title && reason && !/@/.test(title+reason),'Write a reusable title and solution without contact details.',400)
      const guide={id:t.id,service:t.service,title,steps:reason,keywords:'',team:t.team}
      await q('INSERT INTO relay_guides VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',t.id,JSON.stringify(guide))
      await log(me,'Published company guide from '+t.id)
      return {data:await snapshot(q,me)}
    }
    check(!t.closed,'Reopen the case first.',409)
    let message
    if(action==='handoff'){
      check((assigned||manages) && !t.handoff)
      const to=clean(input.to,40)
      check((await q('SELECT name FROM relay_teams WHERE name=?',to)).length,'Select a receiving team.',400)
      const next=await leadId(to)||await managerId()
      check(next && to!==t.team && reason,'Choose another team with a reviewer and include a reason.',400)
      t.handoff={to,reason,at:now,by:label(me)}
      message='Requested handoff to '+to+' · '+reason
      await notify([next],t.id,'Review incoming handoff')
    }else{
      const h=t.handoff
      check(h,'No pending handoff.',409)
      if(action==='cancelHandoff'){
        check(admin||assigned||manages)
        message='Cancelled handoff to '+h.to
        await notify([row.assignee,await leadId(h.to),await leadId(t.team)],t.id,'Handoff cancelled')
      }else{
        check((mine.lead && mine.team===h.to)||(admin && !await leadId(h.to)))
        check(typeof input.approve==='boolean' && (input.approve||reason),'Give a reason for declining.',400)
        message=(input.approve?'Accepted':'Declined')+' handoff to '+h.to+' · '+reason
        if(input.approve){
          const username=clean(input.username,32)
          const [next]=await q("SELECT p.* FROM relay_people p JOIN relay_roster r ON p.id=r.person WHERE r.team=? AND p.username=? AND p.status='active'",h.to,username||me.username)
          check(next,'Choose an active teammate.',400)
          await notify([row.assignee,await leadId(t.team),row.reporter],t.id,'Handoff accepted · '+h.to)
          t.team=h.to
          t.owner=label(next)
          row.assignee=next.id
          t.stage='In progress'
          message+=' · Assigned to '+label(next)
          await notify([next.id],t.id,'Transferred incident assigned to you')
        }else await notify([row.assignee,await leadId(t.team)],t.id,'Handoff declined')
      }
      delete t.handoff
    }
    t.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\n'+message)
    t.version++
    await q('UPDATE relay_cases SET body=?,assignee=? WHERE id=?',JSON.stringify(t),row.assignee,t.id)
    await log(me,action+' · '+t.id)
  } else if(action==='contact'){
    const row=await getCase(clean(input.id,60))
    const mine=await membership(q,me.id)
    const ticket=row && JSON.parse(row.body)
    check(ticket?.customer && (isCare(mine)||row.assignee===me.id||(mine.lead && mine.team===ticket.team)))
    check(ticket.version===input.version,'This case changed. Refresh before logging the interaction.',409)
    const text=clean(input.text,1000),channel=clean(input.channel,20),outcome=clean(input.outcome,40)
    const due=clean(input.due,10)
    check(text && channels.includes(channel) && ['Contacted','Waiting for customer','Follow-up scheduled','Customer confirmed resolution'].includes(outcome),'Provide valid interaction details.',400)
    if(outcome==='Follow-up scheduled') check(/^\d{4}-\d{2}-\d{2}$/.test(due) && Number.isFinite(Date.parse(due)) && new Date(due).toISOString().slice(0,10)===due,'Choose a follow-up date.',400)
    if(outcome==='Customer confirmed resolution') check(ticket.stage==='Resolved','Resolve the incident before confirming closure.',400)
    ticket.contacts ||= []
    ticket.contacts.unshift({at:now,actor:label(me),channel,text,outcome,due:outcome==='Follow-up scheduled'?due:''})
    ticket.version++
    ticket.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\nCustomer contact · '+channel+' · '+outcome)
    await q('UPDATE relay_cases SET body=? WHERE id=?',JSON.stringify(ticket),ticket.id)
    await log(me,'Logged customer contact for '+ticket.id)
    await notify([row.assignee,await leadId(ticket.team)].filter(id=>id!==me.id),ticket.id,'Customer contact updated')
  } else if(action==='request'){
    const mine=await membership(q,me.id)
    check(!isCare(mine),'Customer Care can create incidents directly.')
    const summary=clean(input.summary,100),details=clean(input.details,1500)
    const {service,level}=input
    check(summary && details && validCategory(await categories(q),service,level),'Enter a summary, impact, service and priority.',400)
    const request={id:'REQ-'+token().slice(0,10).toUpperCase(),created:now,requester:label(me),
      summary,details,service,level,customer:await intakeCustomer(q,input,admin),status:'Pending',team:mine.team}
    await q('INSERT INTO relay_requests VALUES (?,?,?)',request.id,me.id,JSON.stringify(request))
    const reviewers=await careIds()
    reviewers.push(await managerId())
    await notify(reviewers.filter(id=>id!==me.id),request.id,'New incident request awaiting review')
    await log(me,'Requested incident '+request.id)
  } else if(['ticket','approve','decline'].includes(action)){
    const mine=await membership(q,me.id)
    let request,requester
    if(action!=='ticket'){
      check(isCare(mine)||admin,'Only Customer Care and company management can review requests.')
      const [record]=await q('SELECT * FROM relay_requests WHERE id=?',clean(input.requestId,60))
      check(record,'Request unavailable.',404)
      request=JSON.parse(record.body)
      check((request.customerVersion||0)===(input.customerVersion||0),'Customer details changed. Refresh before reviewing.',409)
      requester=record.requester
      check(request.status==='Pending','This request has already been reviewed. Refresh the queue.',409)
      check(requester!==me.id,'Another reviewer must handle your request.')
      request.reviewer=label(me)
      request.reviewed=now
      request.reason=clean(input.reason,600)
      if(action==='decline'){
        check(request.reason,'Explain why this request was declined.',400)
        request.status='Declined'
        await q('UPDATE relay_requests SET body=? WHERE id=?',JSON.stringify(request),request.id)
        await notify([requester],request.id,'Request declined · View reason')
        await log(me,'Declined '+request.id)
        return {data:await snapshot(q,me)}
      }
      input={summary:request.summary,service:request.service,level:request.level,stage:'Open',
        team:clean(input.team,40),owner:clean(input.owner,100)||'Unassigned',note:request.details}
      check(input.team,'Select a receiving team.',400)
    }
    const id=clean(input.id,60)
    const row=id?await getCase(id):null
    check(!id||row,'Ticket unavailable.',404)
    const old=row?JSON.parse(row.body):null
    check(row||admin||isCare(mine),'Only Customer Care and company management can create incidents. Submit a request instead.')
    const team=input.team===undefined?(old?old.team||'':mine.team):clean(input.team,40)
    check(!team||(await q('SELECT name FROM relay_teams WHERE name=?',team)).length,'Unknown team.',400)
    if(row) check(team===(old.team||''),'Request a handoff to change teams.')
    const manages=admin||(!row && isCare(mine))||(mine.lead && team===mine.team)
    check(!row||manages||row.reporter===me.id||row.assignee===me.id)
    check(!old||old.version===input.version,'Ticket changed. Close the editor and refresh.',409)
    const summary=clean(input.summary,100),note=clean(input.note,1500)
    const {service,level,stage}=input
    check(validCategory(await categories(q),service,level)&&['Open','In progress','Resolved','Pending'].includes(stage),'Invalid ticket fields.',400)
    let owner=clean(input.owner,100)
    let assignee=null
    if(admin && old?.closed && stage!=='Resolved' && owner===old.owner){
      const [active]=await q("SELECT p.id FROM relay_people p JOIN relay_roster r ON r.person=p.id WHERE p.id=? AND p.status='active' AND r.team=?",row.assignee,team)
      if(!active) owner='Unassigned'
    }
    if(!manages){
      if(row){
        check(owner===old.owner,'Only management or your team lead can reassign tickets.')
        check(row.assignee===me.id || (stage===old.stage && level===old.level && summary===old.summary && service===old.service),'Only the assigned person can change this ticket. You can add notes.')
        assignee=row.assignee
      } else {
        check(owner==='Unassigned'||owner===label(me))
        assignee=owner==='Unassigned'?null:me.id
      }
    } else if(owner!=='Unassigned'){
      const candidate=(await q("SELECT * FROM relay_people WHERE status='active' AND role='member'")).find(p=>label(p)===owner)
      if(team && candidate && owner!==old?.owner) check((await membership(q,candidate.id)).team===team,'Owner must belong to the selected team.')
      if(team && old && old.team!==team && candidate) check((await membership(q,candidate.id)).team===team,'Select an owner from the new team.')
      check(candidate||old?.owner===owner,'Choose an active owner.',400)
      check(candidate||stage==='Resolved','Reassign this ticket to an active person.',400)
      assignee=candidate?.id||row.assignee
    }
    if(stage==='Pending' && old?.stage!=='Pending') check(note,'Record what is pending.',400)
    if(old?.handoff) check(stage!=='Resolved','Complete or cancel the pending handoff first.',409)
    const values={summary,service,level,stage,owner,team}
    const error=validate(values,note,old?.stage)
    check(!error,error,400)
    const ticket=old||{id:'INC-'+token().slice(0,10).toUpperCase(),created:now,history:[],version:0,reporter:request?.requester||label(me)}
    if(!row) check(team,'Choose a receiving team.',400)
    if(!row) ticket.customer=request?request.customer||null:await intakeCustomer(q,input,admin||isCare(mine))
    const previousTeam=ticket.team
    const previousStage=ticket.stage
    const changed=Object.keys(values).filter(k=>ticket[k]!==values[k]).map(k=>k+' → '+values[k])
    check(changed.length||note,'Add a note or make a change.',400)
    if(ticket.closed && stage!=='Resolved'){
      await q('DELETE FROM relay_guides WHERE id=?',ticket.id)
      delete ticket.resolution
      delete ticket.resolvedBy
    }
    if(stage==='Resolved' && !ticket.closed){ticket.resolution=note;ticket.resolvedBy=label(me)}
    ticket.closed=stage==='Resolved'?ticket.closed||now:null
    if(previousStage==='Resolved' && stage!=='Resolved') changed.unshift('Reopened')
    ticket.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\n'+[changed.join(' · '),note].filter(Boolean).join('\n'))
    if(request){
      ticket.requestId=request.id
      ticket.history.push('Approved from '+request.id+' · Requested by '+request.requester)
      request.status='Approved'
      request.ticketId=ticket.id
      request.assignedTeam=team
      await q('UPDATE relay_requests SET body=? WHERE id=?',JSON.stringify(request),request.id)
      await notify([requester],request.id,'Request approved · '+ticket.id)
      await log(me,'Approved '+request.id+' → '+ticket.id)
    }
    if(row && (note||stage!==previousStage)){
      ticket.responses ||= []
      ticket.responses.unshift({actor:label(me),at:now,stage,text:note})
    }
    ticket.version++
    Object.assign(ticket,values)
    if(row) await q('UPDATE relay_cases SET assignee=?,body=? WHERE id=?',assignee,JSON.stringify(ticket),ticket.id)
    else await q('INSERT INTO relay_cases VALUES (?,?,?,?)',ticket.id,requester||me.id,assignee,JSON.stringify(ticket))
    const recipients=new Map()
    if(!row || previousTeam!==team || row.assignee!==assignee){
      const lead=await leadId(team)
      if(!lead && team && !assignee){
        const manager=await managerId()
        if(manager) recipients.set(manager,'Unassigned incident · No active lead')
      }
      if(lead) recipients.set(lead,(!row||previousTeam!==team)?'New incident in your team':'Team assignment updated')
      if(assignee && (!row||row.assignee!==assignee)) recipients.set(assignee,lead===assignee?'Team incident assigned to you':'Incident assigned to you')
    }
    if(row && previousStage===stage && note){
      for(const id of [row.reporter,assignee,await leadId(team)].filter(Boolean)) if(id!==me.id&&!recipients.has(id)) recipients.set(id,'Response added to incident')
    }
    if(row && previousStage!==stage){
      const interested=[row.reporter,assignee,await leadId(team)]
      if(ticket.customer && (stage==='Resolved'||previousStage==='Resolved')) interested.push(...await careIds())
      for(const id of interested.filter(Boolean)) if(!recipients.has(id)) recipients.set(id,'Incident status · '+stage)
    }
    for(const [recipient,message] of recipients) await notify([recipient],ticket.id,message)
    await log(me,(row?'Updated ':'Created ')+ticket.id+(row && stage!==previousStage?' · '+previousStage+' → '+stage:''))
  } else check(action==='state','Unknown operation.',400)
  return {data:{...await snapshot(q,me),invite}}
}

function createHandler(store,bootstrap,local=false){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Content-Type','application/json')
    try{
      if(req.method==='GET'){
        await store(q=>q('SELECT 1 FROM relay_people LIMIT 1'))
        return res.end(JSON.stringify({service:'Relay workplace',database:'ready'}))
      }
      check(req.method==='POST','POST required.',405)
      check(req.headers['content-type']?.split(';')[0]==='application/json' && req.headers['x-relay']==='1')
      check(!req.headers.origin || req.headers.origin===(local?'http://':'https://')+req.headers.host)
      let body=req.body
      if(body===undefined){
        body=''
        req.setEncoding('utf8')
        for await(const chunk of req){body+=chunk;check(body.length<=12000,'Request too large.',413)}
      }
      if(typeof body==='string') body=JSON.parse(body)
      check(body && typeof body==='object' && JSON.stringify(body).length<=12000,'Invalid request.',400)
      const cookieName=local?'relay':'__Host-relay'
      const session=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.split('=')[1]||''
      const ip=local?'local':req.headers['x-vercel-forwarded-for']||req.headers['x-real-ip']||'shared'
      const result=await store(q=>dispatch(q,body,session,ip,bootstrap))
      if(result.cookie!==undefined) res.setHeader('Set-Cookie',cookieName+'='+result.cookie+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(result.cookie?28800:0)+(local?'':'; Secure'))
      res.statusCode=result.status||200
      res.end(JSON.stringify(result.data))
    }catch(error){
      res.statusCode=error.status||500
      if(!error.status) console.error('Relay request failed',error.code||error.name)
      res.end(JSON.stringify({error:error.status?error.message:'Workspace unavailable. Retry in a moment.'}))
    }
  }
}
module.exports=createHandler(postgresStore,process.env.RELAY_SETUP_HASH||'81668dba1e026ee24bda3d194bcff0f2b653d5799db87a59a7b6b1c55ab9fb05')
module.exports.createHandler=createHandler
module.exports.hash=hash

