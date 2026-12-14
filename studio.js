'use strict'
const views=['desk','books','lab','analytics','people','requests','customers']
let view=0
const activeCases=()=>tickets.filter(t=>!t.closed).sort((a,b)=>deadline(a)-deadline(b))
const percent=n=>Math.round(n*100)+'%'
const setText=(id,value)=>$(id).textContent=value
function action(text,fn){
  const button=node('button',text)
  button.type='button'
  button.onclick=fn
  return button
}
function card(title,...children){
  const box=node('section','','panel detail')
  box.append(node('h2',title),...children)
  return box
}
function barChart(label,count,ratio,value=''){
  const line=node('div','','line')
  const track=node('div','','track')
  const fill=node('div','','fill')
  fill.style.width=percent(ratio)
  track.append(fill)
  line.append(node('span',label),track,node('b',value||count.toString()))
  return line
}
function stats(pairs){
  const grid=node('div','','stats')
  for(const [label,value] of pairs){
    const item=node('section','','panel detail')
    item.append(node('small',label),node('h2',value))
    grid.append(item)
  }
  return grid
}
function show(i){
  view=i
  views.forEach((id,k)=>{
    $(id).hidden=k!==i
    $('tabs').children[k].setAttribute('aria-pressed',k===i)
  })
  setText('title',['Incident desk','Knowledge base','Capacity lab','Service analytics','People & access','Incident requests','Customers'][i])
  refreshStudio()
}
Array.from($('tabs').children).forEach((button,i)=>button.onclick=()=>show(i))
$('explore').onclick=()=>show(3)
function overview(){
  if(workplace) renderIncoming()
  const active=activeCases(),first=active[0]
  $('review').hidden=!first
  setText('urgent',first?.summary||'All incidents resolved')
  setText('context',first?[first.id,first.service,first.owner].join('   /   '):'No active incidents in your queue.')
  setText('clock',first?sla(first):'')
  $('review').onclick=()=>openTicket(first)
  $('mix').replaceChildren(...services.map(service=>{
    const count=active.filter(t=>t.service===service).length
    return barChart(service,count,count/(active.length||1))
  }))
}
function corpus(){
  const guides=(workplace?.guides||[]).filter(g=>g.id!==editing?.id)
  const samples=workplace?.client?.code==='ABC'?library.map(d=>({...d,service:workplace.serviceDefaults[['Payments','Identity','Network','Data platform','Workplace'].indexOf(d.service)]||d.service})):[]
  return [...guides,...samples].concat(tickets.filter(t=>t.closed && t.id!==editing?.id && !guides.some(g=>g.id===t.id)).map(t=>({
    title:t.summary,keywords:'',service:t.service,id:t.id,
    steps:t.resolution || t.history[0].split('\n').slice(1).join(' ')
  })))
}
function matched(item){
  return item.overlap?'Matched '+item.overlap.join(', ')+' · cosine '+item.score.toFixed(2):item.service
}
function knowledge(){
  const query=$('query').value.trim()
  const docs=corpus()
  const items=query?indexCases(docs)(query):docs
  const grid=node('div','','articles')
  items.forEach(d=>{
    const box=card(d.title,node('small',matched(d)),node('p',d.steps))
    const linked=tickets.find(t=>t.id===d.id)
    if(linked) box.append(action('View case history',()=>openTicket(linked)))
    box.prepend(node('b',d.id+'   /   '+d.service,'tag'))
    grid.append(box)
  })
  $('results').replaceChildren(node('p',items.length?items.length+(items.length===1?' source':' sources')+' · Review procedures before use.':'No matching sources. Try a different symptom.'),grid)
}
$('query').oninput=knowledge
function assist(){
  const target=$('assist')
  const query=fields.summary.value
  const candidates=indexCases(corpus())(query)
  const best=candidates[0]
  target.replaceChildren()
  if(!query.trim() || fields.summary.disabled) return
  const suggestion=route(candidates)
  target.append(node('b',suggestion?'Suggested service · '+suggestion:'Manual review · weak or ambiguous match'))
  if(suggestion && services.includes(suggestion) && fields.service.value!==suggestion){
    target.append(action('Use '+suggestion,()=>{fields.service.value=suggestion;assist()}))
  }
  if(best){
    const details=node('details')
    details.append(node('summary',best.id+' · '+best.title),node('small',matched(best)),node('p',best.steps))
    if(fields.stage.value!=='Resolved') details.append(action('Attach reference',()=>{
      const reference='Review '+best.id+' · '+best.title
      if(!fields.note.value.includes(reference)) fields.note.value=[fields.note.value,reference].filter(Boolean).join('\n')
    }))
    target.append(details)
  }
  const similar=indexCases(activeCases().filter(t=>t!==editing).map(t=>({...t,title:t.summary})))(query)
  if(similar[0]?.score>=.45) target.append(node('p','Possible duplicate · '+similar[0].id+' · '+similar[0].title))
}
fields.summary.oninput=assist
fields.service.onchange=fields.stage.onchange=assist
dialog.addEventListener('close',()=>{editing=null;refreshStudio()})
function simulate(){
  const jobs=activeCases().map(t=>({...t,due:(deadline(t)-Date.now())/60000,priority:levels.indexOf(t.level)}))
  const agents=Number($('agents').value),mean=Number($('mean').value)
  const run=n=>forecast(jobs,n,mean,$('policy').value)
  const result=run(agents),extra=run(agents+1)
  const comparison=card('Expected misses by policy',node('p','Each policy uses the same simulated work durations. Lower is better.'))
  for(const option of $('policy').options){
    const scenario=forecast(jobs,agents,mean,option.value)
    comparison.append(barChart(option.text,0,scenario.expected/(jobs.length||1),scenario.expected.toFixed(2)))
  }
  $('simulation').replaceChildren(stats([
    ['Expected SLA misses',result.expected.toFixed(2)+' / '+jobs.length],
    ['90th percentile clearance',result.p90+' min'],
    ['Misses avoided with one more agent',(result.expected-extra.expected).toFixed(2)]
  ]),comparison,card('Estimated chance of missing SLA',
    node('p','Includes deadlines already missed. These scenario estimates use hypothetical handling times.'),
    ...jobs.map((t,i)=>barChart(t.id+' · '+t.summary,0,result.misses[i],percent(result.misses[i])))))
}
for(const id of ['agents','mean','policy']) $(id).onchange=simulate
function analytics(){
  const closed=tickets.filter(t=>t.closed)
  const active=activeCases()
  const met=closed.filter(t=>t.closed<=deadline(t)).length
  const average=closed.reduce((s,t)=>s+t.closed-t.created,0)/(60000*closed.length)
  const grid=node('div','','grid')
  grid.append(card('Active workload',...owners.map(owner=>{
    const n=active.filter(t=>t.owner===owner).length
    return barChart(owner,n,n/(active.length||1))
  })),card('Resolution targets met',...services.map(service=>{
    const all=closed.filter(t=>t.service===service)
    const n=all.filter(t=>t.closed<=deadline(t)).length
    return barChart(service,n,n/(all.length||1),all.length?n+'/'+all.length:'—')
  })))
  const log=tickets.flatMap(t=>t.history.map((line,i)=>({line,t,i})))
  $('analytics').replaceChildren(stats([
    ['Mean time to resolution',closed.length?Math.round(average)+' min':'—'],
    ['Resolved within SLA',closed.length?percent(met/closed.length):'—'],
    ['Active cases without owner',active.filter(t=>t.owner==='Unassigned').length]
  ]),grid,...(workplace.client.code==='ABC'?[benchmark()]:[]),card('Incident history · '+log.length+' events',...tickets.map(t=>{
    const details=node('details')
    details.append(node('summary',t.id+' · '+t.summary),...t.history.map(item=>node('p',item)))
    return details
  })))
}
function refreshStudio(){
  if(workplace?.me.role==='admin') return
  if(view===4) return renderTeam()
  if(view===5) return renderRequests()
  if(view===6) return renderCustomers()
  ;[overview,knowledge,simulate,analytics][view]()
}
show(0)

function benchmark(){
  const {rows,routed,correct}=evaluateRouting()
  const report=node('details','','panel detail')
  report.append(node('summary','Routing evaluation · '+correct+' correct · '+(routed-correct)+' incorrect · '+(rows.length-routed)+' deferred'),
    node('p','Fixed synthetic examples against the 15 built-in sources only. Coverage is the share automatically routed. Accuracy here excludes deferred cases. These examples cannot establish real-world performance.'),
    stats([['Coverage',percent(routed/rows.length)],['Accuracy on routed cases',routed?percent(correct/routed):'—'],['Manual review',rows.length-routed]]))
  for(const {query,expected,predicted} of rows){
    const item=node('div','','trial')
    item.append(node('span',query),node('span','Expected · '+expected),
      node('span',predicted||'Manual review','badge '+(!predicted?'orange':predicted===expected?'green':'red')))
    report.append(item)
  }
  return report
}


