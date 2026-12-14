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

async function membership(q,id){
  const [r]=await q('SELECT team,leads FROM relay_roster WHERE person=?',id)
  return {team:r?.team||'',lead:r?.leads===1}
}
const isCare=membership=>membership.team.toLowerCase()==='customer care'
const validCategory=(service,level)=>['Payments','Identity','Network','Data platform','Workplace'].includes(service)&&['Critical','High','Medium','Low'].includes(level)
async function snapshot(q,me){
  const admin=me.role==='admin'
  const mine=await membership(q,me.id)
  const teams=(await q('SELECT name FROM relay_teams ORDER BY name')).map(t=>t.name)
  const rows=admin||mine.lead?await q('SELECT * FROM relay_cases'):
    await q('SELECT * FROM relay_cases WHERE reporter=? OR assignee=?',me.id,me.id)
  const tickets=rows.filter(r=>admin||r.reporter===me.id||r.assignee===me.id||
    (mine.lead && JSON.parse(r.body).team===mine.team)).map(row=>JSON.parse(row.body)).sort((a,b)=>b.created-a.created)
  const people=(await q('SELECT p.id,p.username,p.display,p.status,p.role,p.last_seen,r.team,r.leads FROM relay_people p LEFT JOIN relay_roster r ON p.id=r.person ORDER BY p.username'))
    .filter(p=>admin||p.id===me.id||(mine.team && p.team===mine.team && p.status==='active'))
    .map(p=>({...profile(p),lastSeen:admin?Number(p.last_seen)||null:null,team:p.team||'',lead:p.leads===1}))
  const events=admin?await q('SELECT actor,message,at_ms FROM relay_events ORDER BY at_ms DESC LIMIT 200'):[]
  const requests=(admin||isCare(mine)?await q('SELECT body FROM relay_requests'):
    await q('SELECT body FROM relay_requests WHERE requester=?',me.id))
    .map(r=>JSON.parse(r.body)).sort((a,b)=>b.created-a.created)
  const routing=isCare(mine)?await q("SELECT p.display,p.username,r.team FROM relay_people p LEFT JOIN relay_roster r ON p.id=r.person WHERE p.status='active'"):[]
  return {me:{...profile(me),...mine,care:isCare(mine)},teams,people,events,tickets,requests,routing}
}

async function dispatch(q,input,session,ip,bootstrap){
  const now=Date.now()
  const {action}=input
  const username=clean(input.username,32).toLowerCase()
  const password=typeof input.password==='string' && input.password.length<=128?input.password:''
  const sessionId=hash(session)
  async function log(actor,message){
    await q('INSERT INTO relay_events VALUES (?,?,?,?)',token(),now,label(actor),message)
  }
  async function start(person){
    const secret=token()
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
    if(!admin && bootstrap && code===bootstrap){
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
  const admin=me.role==='admin'
  let invite
  if(action==='createTeam'){
    check(admin)
    const name=clean(input.team,40).replace(/\s+/g,' ')
    check(/^[a-z0-9][a-z0-9 &._+-]{1,39}$/i.test(name),'Enter a team name of 2–40 characters.',400)
    check(!(await q('SELECT name FROM relay_teams WHERE lower(name)=lower(?)',name)).length,'This team already exists.',409)
    await q('INSERT INTO relay_teams VALUES (?)',name)
    await log(me,'Created team '+name)
  } else if(action==='assignTeam'){
    check(admin)
    const [person]=await q("SELECT * FROM relay_people WHERE username=? AND role='member' AND status!='removed'",username)
    check(person,'Member unavailable.',404)
    const team=clean(input.team,40)
    check(input.team===team && (!team||(await q('SELECT name FROM relay_teams WHERE name=?',team)).length),'Select a valid team.',400)
    const lead=input.lead===true
    check(!lead||(team && person.status==='active'),'Select an active team member as lead.',400)
    const before=await membership(q,person.id)
    if(lead){
      const [current]=await q('SELECT p.username FROM relay_roster r JOIN relay_people p ON r.person=p.id WHERE r.team=? AND r.leads=1',team)
      if(current && current.username!==username){
        check(input.replace===current.username,'Refresh and confirm the existing lead replacement.',409)
        await q('UPDATE relay_roster SET leads=0 WHERE team=?',team)
        await log(me,'Returned @'+current.username+' to member in '+team)
      }
    }
    await q('DELETE FROM relay_roster WHERE person=?',person.id)
    if(team) await q('INSERT INTO relay_roster VALUES (?,?,?)',person.id,team,lead?1:0)
    if(before.team && before.team!==team){
      for(const row of await q('SELECT body FROM relay_cases WHERE assignee=?',person.id)){
        const t=JSON.parse(row.body)
        if(t.closed || t.team!==before.team) continue
        t.owner='Unassigned'
        t.stage='Open'
        t.version++
        t.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\nOwner moved teams. Returned to '+before.team+'.')
        await q('UPDATE relay_cases SET assignee=NULL,body=? WHERE id=?',JSON.stringify(t),t.id)
      }
    }
    await log(me,label(person)+' → '+(team||'No team')+(lead?' · Lead':' · Member'))
  } else if(action==='password'){
    check(password.trim().length>=12,'Use 12–128 characters.',400)
    check(typeof input.current==='string' && input.current.length<=128 && await matches(input.current,me.password_hash),'Current password incorrect.',400)
    await q('UPDATE relay_people SET password_hash=? WHERE id=?',await digest(password),me.id)
    await q('DELETE FROM relay_sessions WHERE person=? AND digest<>?',me.id,sessionId)
    await log(me,'Changed password and ended other sessions')
  } else if(['invite','remove','reset'].includes(action)){
    check(admin)
    let [person]=await q('SELECT * FROM relay_people WHERE username=?',username)
    if(action==='invite'){
      const display=clean(input.display,50)
      check(!person,'Username already reserved. Use a different username.',409)
      check(/^[a-z][a-z0-9._-]{2,31}$/.test(username)&&display,'Enter a name and a 3–32 character username starting with a letter.',400)
      person={id:token(),display,username,role:'member'}
      await q('INSERT INTO relay_people (id,username,display,role,status) VALUES (?,?,?,?,?)',person.id,username,display,'member','pending')
    }
    check(person && person.role==='member' && person.status!=='removed','Unavailable account.',400)
    await q('DELETE FROM relay_sessions WHERE person=?',person.id)
    if(action==='remove'){
      await q('DELETE FROM relay_roster WHERE person=?',person.id)
      await q("UPDATE relay_people SET status='removed',password_hash=NULL,invitation=NULL,expires=NULL WHERE id=?",person.id)
      for(const row of await q('SELECT body FROM relay_cases WHERE assignee=?',person.id)){
        const ticket=JSON.parse(row.body)
        if(ticket.closed) continue
        ticket.owner='Unassigned'
        ticket.stage='Open'
        ticket.version++
        ticket.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\nOwner removed. Returned to queue.')
        await q('UPDATE relay_cases SET assignee=NULL,body=? WHERE id=?',JSON.stringify(ticket),ticket.id)
      }
      await log(me,'Removed '+label(person))
    } else {
      invite=token()
      await q("UPDATE relay_people SET status='pending',password_hash=NULL,invitation=?,expires=? WHERE id=?",hash(invite),now+24*hour,person.id)
      await log(me,(action==='invite'?'Invited ':'Reset access for ')+label(person))
    }
  } else if(action==='request'){
    const mine=await membership(q,me.id)
    check(!isCare(mine),'Customer Care can create incidents directly.')
    const summary=clean(input.summary,100),details=clean(input.details,1500)
    const {service,level}=input
    check(summary && details && validCategory(service,level),'Enter a summary, impact, service and priority.',400)
    const request={id:'REQ-'+token().slice(0,10).toUpperCase(),created:now,requester:label(me),
      summary,details,service,level,status:'Pending',team:mine.team}
    await q('INSERT INTO relay_requests VALUES (?,?,?)',request.id,me.id,JSON.stringify(request))
    await log(me,'Requested incident '+request.id)
  } else if(['ticket','approve','decline'].includes(action)){
    const mine=await membership(q,me.id)
    let request,requester
    if(action!=='ticket'){
      check(isCare(mine),'Only Customer Care can review requests.')
      const [record]=await q('SELECT * FROM relay_requests WHERE id=?',clean(input.requestId,60))
      check(record,'Request unavailable.',404)
      request=JSON.parse(record.body)
      requester=record.requester
      check(request.status==='Pending','This request has already been reviewed. Refresh the queue.',409)
      check(requester!==me.id,'Another Customer Care member must review your request.')
      request.reviewer=label(me)
      request.reviewed=now
      request.reason=clean(input.reason,600)
      if(action==='decline'){
        check(request.reason,'Explain why this request was declined.',400)
        request.status='Declined'
        await q('UPDATE relay_requests SET body=? WHERE id=?',JSON.stringify(request),request.id)
        await log(me,'Declined '+request.id)
        return {data:await snapshot(q,me)}
      }
      input={summary:request.summary,service:request.service,level:request.level,stage:'Open',
        team:clean(input.team,40),owner:clean(input.owner,100)||'Unassigned',note:request.details}
      check(input.team,'Select a receiving team.',400)
    }
    const id=clean(input.id,60)
    const [row]=id?await q('SELECT * FROM relay_cases WHERE id=?',id):[]
    check(!id||row,'Ticket unavailable.',404)
    const old=row?JSON.parse(row.body):null
    check(row||isCare(mine),'Only Customer Care can create incidents. Submit a request instead.')
    const team=input.team===undefined?(old?old.team||'':mine.team):clean(input.team,40)
    check(!team||(await q('SELECT name FROM relay_teams WHERE name=?',team)).length,'Unknown team.',400)
    if(!admin && row) check(team===(old?old.team||'':mine.team),'Only administrators can change team routing.')
    const manages=admin||(!row && isCare(mine))||(mine.lead && team===mine.team)
    check(!row||manages||row.reporter===me.id||row.assignee===me.id)
    check(!old||old.version===input.version,'Ticket changed. Close the editor and refresh.',409)
    const summary=clean(input.summary,100),note=clean(input.note,1500)
    const {service,level,stage}=input
    check(validCategory(service,level)&&['Open','In progress','Resolved'].includes(stage),'Invalid ticket fields.',400)
    let owner=clean(input.owner,100)
    let assignee=null
    if(!manages){
      if(row){
        check(owner===old.owner,'Only the admin or team lead can reassign tickets.')
        check(row.assignee===me.id || (stage===old.stage && level===old.level && summary===old.summary && service===old.service),'Only the assigned person can change this ticket. You can add notes.')
        assignee=row.assignee
      } else {
        check(owner==='Unassigned'||owner===label(me))
        assignee=owner==='Unassigned'?null:me.id
      }
    } else if(owner!=='Unassigned'){
      const candidate=(await q("SELECT * FROM relay_people WHERE status='active'")).find(p=>label(p)===owner)
      if(team && candidate && owner!==old?.owner) check((await membership(q,candidate.id)).team===team,'Owner must belong to the selected team.')
      if(team && old && old.team!==team && candidate) check((await membership(q,candidate.id)).team===team,'Select an owner from the new team.')
      check(candidate||old?.owner===owner,'Choose an active owner.',400)
      check(candidate||stage==='Resolved','Reassign this ticket to an active person.',400)
      assignee=candidate?.id||row.assignee
    }
    const values={summary,service,level,stage,owner,team}
    const error=validate(values,note,old?.stage)
    check(!error,error,400)
    const ticket=old||{id:'INC-'+token().slice(0,10).toUpperCase(),created:now,history:[],version:0,reporter:request?.requester||label(me)}
    const changed=Object.keys(values).filter(k=>ticket[k]!==values[k]).map(k=>k+' → '+values[k])
    check(changed.length||note,'Add a note or make a change.',400)
    if(stage==='Resolved' && !ticket.closed) ticket.resolution=note
    ticket.closed=stage==='Resolved'?ticket.closed||now:null
    ticket.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\n'+[changed.join(' · '),note].filter(Boolean).join('\n'))
    if(request){
      ticket.requestId=request.id
      ticket.history.push('Approved from '+request.id+' · Requested by '+request.requester)
      request.status='Approved'
      request.ticketId=ticket.id
      request.assignedTeam=team
      await q('UPDATE relay_requests SET body=? WHERE id=?',JSON.stringify(request),request.id)
      await log(me,'Approved '+request.id+' → '+ticket.id)
    }
    ticket.version++
    Object.assign(ticket,values)
    if(row) await q('UPDATE relay_cases SET assignee=?,body=? WHERE id=?',assignee,JSON.stringify(ticket),ticket.id)
    else await q('INSERT INTO relay_cases VALUES (?,?,?,?)',ticket.id,requester||me.id,assignee,JSON.stringify(ticket))
    await log(me,(row?'Updated ':'Created ')+ticket.id)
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

