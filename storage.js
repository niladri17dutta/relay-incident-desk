'use strict'
const schema=[
  'CREATE TABLE IF NOT EXISTS relay_people (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, display TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, password_hash TEXT, invitation TEXT, expires BIGINT, last_seen BIGINT)',
  'CREATE TABLE IF NOT EXISTS relay_teams (name TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS relay_roster (person TEXT PRIMARY KEY REFERENCES relay_people(id), team TEXT NOT NULL REFERENCES relay_teams(name), leads INTEGER NOT NULL)',
  'CREATE UNIQUE INDEX IF NOT EXISTS relay_one_lead ON relay_roster(team) WHERE leads=1',
  'CREATE TABLE IF NOT EXISTS relay_sessions (digest TEXT PRIMARY KEY, person TEXT REFERENCES relay_people(id), expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS relay_cases (id TEXT PRIMARY KEY, reporter TEXT REFERENCES relay_people(id), assignee TEXT REFERENCES relay_people(id), body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS relay_requests (id TEXT PRIMARY KEY, requester TEXT NOT NULL REFERENCES relay_people(id), body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS relay_alerts (id TEXT PRIMARY KEY, recipient TEXT NOT NULL REFERENCES relay_people(id), created BIGINT NOT NULL, target TEXT NOT NULL, message TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS relay_inbox ON relay_alerts(recipient,seen,created)',
  'CREATE TABLE IF NOT EXISTS relay_events (id TEXT PRIMARY KEY, at_ms BIGINT NOT NULL, actor TEXT NOT NULL, message TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS relay_guides (id TEXT PRIMARY KEY, body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS relay_staffing (id TEXT PRIMARY KEY, body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS relay_titles (person TEXT PRIMARY KEY, title TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS relay_services (name TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS relay_attempts (bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires BIGINT NOT NULL)'
]

const registry=[
  'CREATE TABLE IF NOT EXISTS platform_settings (code TEXT PRIMARY KEY, body TEXT NOT NULL)',
  "INSERT INTO relay_teams SELECT 'Backend' WHERE NOT EXISTS (SELECT 1 FROM relay_teams) ON CONFLICT DO NOTHING",
  'CREATE TABLE IF NOT EXISTS platform_access (space TEXT PRIMARY KEY, access_state TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS platform_clients (code TEXT PRIMARY KEY, name TEXT NOT NULL, space TEXT UNIQUE NOT NULL)',
  "INSERT INTO platform_clients VALUES ('ABC','ABC','base') ON CONFLICT DO NOTHING",
  ...['Frontend','Payments','Customer Care'].map(name=>"INSERT INTO relay_teams SELECT '"+name+"' WHERE NOT EXISTS (SELECT 1 FROM platform_settings s JOIN platform_clients c ON c.code=s.code WHERE c.space='base') AND NOT EXISTS (SELECT 1 FROM relay_teams WHERE lower(name)=lower('"+name+"')) ON CONFLICT DO NOTHING"),
  'CREATE TABLE IF NOT EXISTS platform_audit (id TEXT PRIMARY KEY, at_ms BIGINT NOT NULL, message TEXT NOT NULL)'
]
// Only server-generated namespaces can select a client's tables. ABC retains the original tables.
function scoped(root,client){
  if(client.space!=='base' && !/^c[a-f0-9]{16}$/.test(client.space)) throw Error('Invalid workspace')
  const prefix=client.space==='base'?'relay_':client.space+'_'
  const query=(sql,...args)=>root(sql.replaceAll('relay_',prefix),...args)
  query.client=client
  query.root=root
  return query
}
async function provision(q){
  for(const sql of schema) await q(sql)
  await q("INSERT INTO relay_teams VALUES ('Customer Care')")
}
// Short, serialized workspace transactions keep removals and ticket changes atomic.
function localStore(filename=':memory:'){
  const {DatabaseSync}=require('node:sqlite')
  const db=new DatabaseSync(filename)
  for(const statement of [...schema,...registry]) db.exec(statement)
  let tail=Promise.resolve()
  const query=async(sql,...args)=>db.prepare(sql).all(...args)
  return function transaction(fn){
    const next=tail.then(async()=>{
      db.exec('BEGIN IMMEDIATE')
      try{
        const result=await fn(query)
        db.exec('COMMIT')
        return result
      }catch(error){db.exec('ROLLBACK');throw error}
    })
    tail=next.catch(()=>{})
    return next
  }
}

let pool,initialized=false
async function postgresStore(fn){
  if(!process.env.DATABASE_URL) throw Error('Database configuration missing')
  pool ||= new (require('pg').Pool)({connectionString:process.env.DATABASE_URL,max:3,connectionTimeoutMillis:9000})
  const client=await pool.connect()
  const query=async(sql,...args)=>{
    let i=0
    return (await client.query(sql.replace(/\?/g,()=>'$'+(++i)),args)).rows
  }
  try{
    await query('BEGIN')
    await query("SET LOCAL lock_timeout = '8s'")
    await query('SELECT pg_advisory_xact_lock(729531)')
    if(!initialized) for(const statement of [...schema,...registry]) await query(statement)
    const result=await fn(query)
    await query('COMMIT')
    initialized=true
    return result
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{})
    throw error
  }finally{client.release()}
}
module.exports={localStore,postgresStore,scoped,provision}
