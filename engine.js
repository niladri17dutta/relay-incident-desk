'use strict'
// Synthetic service-desk corpus. Each record contains a resolved symptom and a review checklist.
const library = [
 ['Payments','Checkout gateway timeout','504 slow payment checkout transaction failed latency upstream','Compare gateway and processor response times. Check transaction status before retrying to avoid duplicate charges. Confirm a test order settles once.'],
 ['Payments','Duplicate invoice emails','double receipt sent twice duplicate billing notification payment','Compare invoice IDs and delivery IDs. Separate duplicate delivery from duplicate billing. Verify a single receipt on the next test order.'],
 ['Payments','Refund pending','refund reversal missing credit settlement card','Compare the refund reference with the settlement batch. Check the processor status. Escalate unmatched items to reconciliation.'],
 ['Identity','Single sign-on fails for new hires','sso login sign in onboarding account provisioning employee access denied','Check the onboarding record and application assignment. Compare provisioning timestamps against the last sync. Ask the affected user to verify access.'],
 ['Identity','Verification code delayed','otp mfa authentication code expired phone login','Check delivery status and clock drift. Confirm the enrolled delivery channel through the support portal. Verify a fresh sign-in without collecting codes.'],
 ['Identity','Missing application entitlement','permission role access denied group assignment','Compare the requested role with the approved access record. Route missing approval to the application owner. Verify the approved view.'],
 ['Network','VPN disconnects repeatedly','vpn remote office tunnel connection drops disconnect unstable','Compare affected offices and connection times. Check provider status and client health. Verify a stable session on the affected route.'],
 ['Network','Office Wi-Fi outage','wifi wireless network offline internet connectivity campus','Map reports to the affected floor. Compare wired and wireless connectivity. Confirm recovery on two devices.'],
 ['Network','Name resolution failure','dns hostname domain unreachable lookup network','Check the service status page. Compare reported hostnames with the service catalogue. Escalate inconsistent results to network operations.'],
 ['Data platform','Daily sales sync delayed','etl pipeline job stale data missing records ingestion batch','Compare source and warehouse watermarks. Check the last completed partition. Reconcile row counts before resuming downstream reports.'],
 ['Data platform','Report downloads stall','csv export report download frozen stuck analytics worker','Inspect export queue age and worker capacity. Compare a small export with the affected report. Verify the file row count.'],
 ['Data platform','Dashboard totals mismatch','metrics wrong totals discrepancy revenue dashboard count','Check timezone and aggregation filters. Reconcile one day against the source ledger. Document the first divergent interval.'],
 ['Workplace','Shared calendar out of sync','meeting invite outlook calendar event updates sync','Compare web and desktop calendars. Check the organiser’s event version. Verify a test update on both clients.'],
 ['Workplace','Conference room display offline','projector screen monitor meeting room display blank video','Check input selection and cable seating. Test a known working source. Confirm presentation mode with the room owner.'],
 ['Workplace','Printer queue stalled','printing printer paper queue stuck print','Check device status and consumables. Identify the oldest failed job. Confirm a test page prints.']
].map(([service,title,keywords,steps],i)=>({service,title,keywords,steps,id:'RB-'+(101+i)}))

function terms(text) {
  return text.toLowerCase().replace(/wi-fi/g,'wifi').replace(/sign[- ]on/g,'sso')
    .match(/[a-z0-9]{3,}/g)?.filter(t=>!['the','and','for','with','from','has','are','not','our','after'].includes(t)) || []
}

// Binary term frequency with smoothed IDF, cosine similarity and weighted nearest neighbours.
function indexCases(cases) {
  const docs=cases.map(item=>new Set(terms([item.title,item.keywords,item.service].join(' '))))
  const df=new Map()
  for(const doc of docs) for(const word of doc) df.set(word,(df.get(word)||0)+1)
  const weight=w=>(1+Math.log((1+docs.length)/(1+(df.get(w)||0))))**2
  const mass=set=>[...set].reduce((sum,w)=>sum+weight(w),0)
  const norms=docs.map(mass)
  return query=>{
    const q=new Set(terms(query))
    const length=mass(q)
    if(!length) return []
    return docs.map((doc,i)=>{
      const overlap=[...q].filter(w=>doc.has(w))
      return {...cases[i],overlap,score:mass(overlap)/Math.sqrt(norms[i]*length)}
    }).filter(d=>d.score>0).sort((a,b)=>b.score-a.score)
  }
}

function route(results) {
  const votes=new Map()
  for(const r of results.slice(0,3)) votes.set(r.service,(votes.get(r.service)||0)+r.score**2)
  const [first,second]=[...votes].sort((a,b)=>b[1]-a[1])
  if(!first || results[0].score<0.22 || (second && first[1]<1.4*second[1])) return null
  return first[0]
}

// Simulate independent service durations on identical parallel agents.
// Use the same random draws per ticket across policies for paired comparisons.
function forecast(jobs,agents,mean,policy,runs=1000) {
  let seed=9381
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)+0.5)/4294967296
  const ordered=jobs.map((j,i)=>({...j,i})).sort((a,b)=>a[policy]-b[policy]||a.due-b.due)
  const misses=jobs.map(()=>0),ends=[]
  if(!jobs.length) return {misses,p90:0,expected:0}
  for(let run=0;run<runs;run++){
    const durations=jobs.map(()=>-mean*Math.log(random()))
    const lanes=Array(agents).fill(0)
    for(const job of ordered){
      const next=lanes.indexOf(Math.min(...lanes))
      lanes[next]+=durations[job.i]
      if(lanes[next]>job.due) misses[job.i]++
    }
    ends.push(Math.max(...lanes))
  }
  ends.sort((a,b)=>a-b)
  return {misses:misses.map(n=>n/runs),p90:Math.ceil(ends[Math.ceil(runs*.9)-1]),expected:misses.reduce((a,b)=>a+b,0)/runs}
}
if(typeof module!=='undefined') module.exports={library,indexCases,route,forecast}

// Fixed synthetic evaluation inputs. These are never included in the search index.
const evaluationSet=[
 ['Payments','processor 504 during checkout'],
 ['Payments','card credit reversal overdue'],
 ['Payments','customer billed twice'],
 ['Identity','new employee login denied'],
 ['Identity','otp delivery expired'],
 ['Identity','unable to authenticate'],
 ['Network','vpn tunnel drops'],
 ['Network','wireless outage across campus'],
 ['Network','domain lookup failed'],
 ['Data platform','report export frozen'],
 ['Data platform','sales batch stale'],
 ['Data platform','revenue totals incorrect'],
 ['Workplace','blank projector in meeting room'],
 ['Workplace','calendar invite missing'],
 ['Workplace','printer queue stuck']
]
function evaluateRouting(){
  const search=indexCases(library)
  const rows=evaluationSet.map(([expected,query])=>({expected,query,predicted:route(search(query))}))
  const routed=rows.filter(r=>r.predicted)
  const correct=routed.filter(r=>r.expected===r.predicted)
  return {rows,routed:routed.length,correct:correct.length}
}
if(typeof module!=='undefined') module.exports.evaluateRouting=evaluateRouting
