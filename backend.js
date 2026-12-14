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

async function snapshot(q,me){
  const admin=me.role==='admin'
  const rows=admin?await q('SELECT body FROM relay_cases'):
    await q('SELECT body FROM relay_cases WHERE reporter=? OR assignee=?',me.id,me.id)
  const tickets=rows.map(row=>JSON.parse(row.body)).sort((a,b)=>b.created-a.created)
  const people=admin?(await q('SELECT * FROM relay_people ORDER BY username')).map(profile):[profile(me)]
  const events=admin?await q('SELECT actor,message,at_ms FROM relay_events ORDER BY at_ms DESC LIMIT 200'):[]
  return {me:profile(me),people,events,tickets}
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
  if(action==='password'){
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
  } else if(action==='ticket'){
    const id=clean(input.id,60)
    const [row]=id?await q('SELECT * FROM relay_cases WHERE id=?',id):[]
    check(!id||row,'Ticket unavailable.',404)
    const old=row?JSON.parse(row.body):null
    check(!row||admin||row.reporter===me.id||row.assignee===me.id)
    check(!old||old.version===input.version,'Ticket changed. Close the editor and refresh.',409)
    const summary=clean(input.summary,100),note=clean(input.note,1500)
    const {service,level,stage}=input
    check(['Payments','Identity','Network','Data platform','Workplace'].includes(service)&&
      ['Critical','High','Medium','Low'].includes(level)&&['Open','In progress','Resolved'].includes(stage),'Invalid ticket fields.',400)
    let owner=clean(input.owner,100)
    let assignee=null
    if(!admin){
      if(row){
        check(owner===old.owner,'Only the admin can reassign tickets.')
        check(row.assignee===me.id || (stage===old.stage && level===old.level && summary===old.summary && service===old.service),'Only the assigned person can change this ticket. You can add notes.')
        assignee=row.assignee
      } else {
        check(owner==='Unassigned'||owner===label(me))
        assignee=owner==='Unassigned'?null:me.id
      }
    } else if(owner!=='Unassigned'){
      const candidate=(await q("SELECT * FROM relay_people WHERE status='active'")).find(p=>label(p)===owner)
      check(candidate||old?.owner===owner,'Choose an active owner.',400)
      check(candidate||stage==='Resolved','Reassign this ticket to an active person.',400)
      assignee=candidate?.id||row.assignee
    }
    const values={summary,service,level,stage,owner}
    const error=validate(values,note,old?.stage)
    check(!error,error,400)
    const ticket=old||{id:'INC-'+token().slice(0,10).toUpperCase(),created:now,history:[],version:0,reporter:label(me)}
    const changed=Object.keys(values).filter(k=>ticket[k]!==values[k]).map(k=>k+' → '+values[k])
    check(changed.length||note,'Add a note or make a change.',400)
    if(stage==='Resolved' && !ticket.closed) ticket.resolution=note
    ticket.closed=stage==='Resolved'?ticket.closed||now:null
    ticket.history.unshift(new Date(now).toISOString()+' · '+label(me)+'\n'+[changed.join(' · '),note].filter(Boolean).join('\n'))
    ticket.version++
    Object.assign(ticket,values)
    if(row) await q('UPDATE relay_cases SET assignee=?,body=? WHERE id=?',assignee,JSON.stringify(ticket),ticket.id)
    else await q('INSERT INTO relay_cases VALUES (?,?,?,?)',ticket.id,me.id,assignee,JSON.stringify(ticket))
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

