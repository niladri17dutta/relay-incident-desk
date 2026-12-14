'use strict'
const $ = id => document.getElementById(id)
const form = document.querySelector('#ticketForm')
const dialog = document.querySelector('dialog')
const fields = form.elements
const owners = ['Unassigned','Asha Rao','Kabir Shah','Maya Roy','Dev Kumar']
const services = ['Payments','Identity','Network','Data platform','Workplace']
const key = 'relay.incidents.v1'
const metrics = ['All incidents','In progress','Overdue','Resolved']
let visible, editing, workplace=null

function seed() {
  const samples = [
    ['Checkout returns a gateway timeout',0,0,1,1,83],
    ['Single sign-on fails for new hires',1,0,0,0,42],
    ['VPN disconnects at the Pune office',2,1,1,2,176],
    ['Daily sales sync is delayed',3,1,0,0,58],
    ['Invoice emails arrive twice',0,2,1,3,140],
    ['Shared calendar is out of sync',4,3,0,0,95],
    ['Report downloads stall at 90%',3,2,2,4,620],
    ['Conference room display offline',4,3,2,1,840]
  ]
  return samples.map(([summary,s,l,t,o,age],i)=>{
    const created = Date.now()-age*60000
    const closed = t===2 ? created+3600000 : null
    const history = [entry(created,'Incident logged · '+stages[t]+' · '+owners[o])]
    if (closed) history.unshift(entry(closed,i===6?'Restarted the export worker and verified downloads.':'Reconnected the display and verified video.'))
    return {id:'INC-'+(1048-i),summary,service:services[s],level:levels[l],stage:stages[t],owner:owners[o],created,closed,history}
  })
}
function entry(time,text) { return new Date(time).toLocaleString()+'\n'+text }
function save() {
  try { localStorage.setItem(key, JSON.stringify(tickets)) }
  catch { $('warning').textContent='Storage unavailable. Changes will last only until you reload.' }
}
let tickets
try { tickets = JSON.parse(localStorage.getItem(key)) } catch {}
if (!Array.isArray(tickets) || !tickets.length) { tickets=seed(); save() }

function options(element,values) {
  values.forEach(value=>element.add(new Option(value,value)))
}
options(fields.service,services)
options(fields.owner,owners)
options(fields.level,levels)
options(fields.stage,stages)
options($('status'),['All statuses',...stages,'Overdue'])
options($('priority'),['All priorities',...levels])
$('date').textContent = new Date().toLocaleDateString('en-GB',{dateStyle:'full'})

function node(tag,text,style='') {
  const element=document.createElement(tag)
  element.textContent=text
  element.className=style
  return element
}
const overdue = t => !t.closed && deadline(t)<Date.now()
function render() {
  if(window.refreshStudio) window.refreshStudio()
  const filter=$('status').value
  const query=$('search').value.trim().toLowerCase()
  const matches=(t,name)=>name==='Overdue'?overdue(t):name==='All statuses'||t.stage===name
  $('metrics').replaceChildren(...metrics.map((label,i)=>{
    const name=i?label:'All statuses'
    const button=node('button',label,['gray','blue','red','green'][i])
    button.append(node('b',tickets.filter(t=>matches(t,name)).length),node('i',['▤','◴','!','✓'][i]))
    button.setAttribute('aria-pressed',filter===name && !$('priority').selectedIndex && !query)
    button.onclick=()=>clearFilters(name)
    return button
  }))
  visible=tickets.filter(t=>matches(t,filter) && (!$('priority').selectedIndex || t.level===$('priority').value)
    && [t.id,t.summary,t.owner,t.service].join(' ').toLowerCase().includes(query))
  visible.sort((a,b)=>{
    switch ($('sort').selectedIndex) {
      case 1:return b.created-a.created
      case 2:return levels.indexOf(a.level)-levels.indexOf(b.level)
      default:return Number(!!a.closed)-Number(!!b.closed)||deadline(a)-deadline(b)
    }
  })
  $('count').textContent=visible.length
  $('empty').hidden=!!visible.length
  $('download').disabled=!visible.length
  $('rows').replaceChildren(...visible.map(t=>{
    const row=document.createElement('tr')
    row.onclick=()=>openTicket(t)
    const cell=(...items)=>row.insertCell().append(...items)
    cell(node('button',t.summary),node('small',t.id+'   ·   '+t.service))
    cell(node('span',t.level,'badge '+['red','orange','blue','gray'][levels.indexOf(t.level)]))
    cell(node('span',t.stage,'badge '+['gray','blue','green'][stages.indexOf(t.stage)]))
    cell(t.owner)
    cell(node('span',sla(t),overdue(t)||sla(t)==='Missed'?'red':''))
    return row
  }))
}
function clearFilters(status='All statuses') {
  $('status').value=status
  $('priority').selectedIndex=0
  $('search').value=''
  render()
}
function updateDue() {
  const level=fields.level.value
  $('due').textContent='Resolution target · '+minutes[levels.indexOf(level)]/60+'h from creation'+
    (editing?' · '+new Date(deadline({...editing,level})).toLocaleString():'')
  $('noteLabel').textContent=fields.stage.value==='Resolved' && editing?.stage!=='Resolved'?'Resolution note (required)':'Work note'
}
function openTicket(ticket) {
  editing=ticket
  form.reset()
  if(workplace) prepareEditor(ticket)
  fields.level.value='Medium'
  if(ticket) for(const name of ['summary','service','owner','stage','level']) fields[name].value=ticket[name]
  $('heading').textContent=ticket?.id || 'New incident'
  $('history').replaceChildren(...(ticket?.history||[]).map(line=>node('p',line)))
  $('error').textContent=''
  updateDue()
  assist()
  dialog.showModal()
}
form.onchange=updateDue
form.onsubmit=async event=>{
  event.preventDefault()
  const {note,...data}=Object.fromEntries(new FormData(form))
  for(const k of ['summary','service','owner','stage','level']) data[k]=fields[k].value
  data.summary=data.summary.trim()
  const error=validate(data,note,editing?.stage)
  $('error').textContent=error
  if(error) return
  if(workplace) return submitTicket({...data,note,id:editing?.id,version:editing?.version})
  const now=Date.now()
  const ticket=editing || {id:'INC-'+(1041+tickets.length),created:now,history:[]}
  const changes=Object.keys(data).filter(k=>ticket[k]!==data[k]).map(k=>k+' → '+data[k])
  if(changes.length || note.trim()) ticket.history.unshift(entry(now,[changes.join(' · '),note.trim()].filter(Boolean).join('\n')))
  if(data.stage==='Resolved' && ticket.stage!=='Resolved') ticket.resolution=note.trim()
  ticket.closed=data.stage==='Resolved' ? ticket.closed??now : null
  Object.assign(ticket,data)
  if(!editing) tickets.unshift(ticket)
  save()
  dialog.close()
  $('sort').selectedIndex=1
  clearFilters()
}
$('add').onclick=()=>openTicket(null)
$('close').onclick=()=>dialog.close()
$('clear').onclick=()=>clearFilters()
$('reset').onclick=()=>{
  if(workplace) return
  if(confirm('Replace all local incidents and notes with fresh demo data?')) {
    tickets=seed()
    save()
    $('sort').selectedIndex=0
    clearFilters()
  }
}
for(const id of ['status','priority','sort','search']) $(id).oninput=render
$('download').onclick=()=>{
  const data=[['ID','Summary','Service','Priority','Status','Owner','Deadline UTC','SLA'],
    ...visible.map(t=>[t.id,t.summary,t.service,t.level,t.stage,t.owner,new Date(deadline(t)).toISOString(),sla(t)])]
  const csv=data.map(row=>row.map(csvCell).join(',')).join('\r\n')
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}))
  link.download='relay-incidents.csv'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
render()
setInterval(()=>{ if(!dialog.open && !document.activeElement.closest('tbody,#metrics')) render() },30000)



