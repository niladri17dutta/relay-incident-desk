'use strict'
const $ = id => document.getElementById(id)
const form = document.querySelector('#ticketForm')
const dialog = document.querySelector('dialog')
const fields = form.elements
const owners = ['Unassigned']
const services = ['Payments','Identity','Network','Data platform','Workplace']
const metrics = ['All incidents','In progress','Overdue','Resolved']
let visible, editing, workplace=null

let tickets=[]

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
  if(!workplace || workplace.me.role==='admin') return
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
  visible=tickets.filter(t=>matches(t,filter) && (!$("teamFilter").value || (t.team||"-")===$("teamFilter").value) && (!$('priority').selectedIndex || t.level===$('priority').value)
    && [t.id,t.summary,t.owner,t.service,t.customer?.name,t.customer?.email,t.customer?.company,t.resolution,...t.history].join(' ').toLowerCase().includes(query))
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
    cell(node('button',t.summary),node('small',[t.id,t.customer?.name,t.service,t.team||'No team'].filter(Boolean).join(' · ')))
    cell(node('span',t.level,'badge '+['red','orange','blue','gray'][levels.indexOf(t.level)]))
    cell(node('span',t.stage,'badge '+['gray','blue','green','orange'][stages.indexOf(t.stage)]))
    if(workplace.me.role==='company' && !t.closed) cell(node('div',t.owner),assignmentButton(t))
    else cell(t.owner)
    cell(node('span',sla(t),overdue(t)||sla(t)==='Missed'?'red':''))
    return row
  }))
}
function clearFilters(status='All statuses') {
  $('status').value=status
  $('priority').selectedIndex=0
  $('teamFilter').value=''
  $('search').value=''
  render()
}
function updateDue() {
  const level=fields.level.value
  $('due').textContent='Resolution target · '+minutes[levels.indexOf(level)]/60+'h from creation'+
    (editing?' · '+new Date(deadline({...editing,level})).toLocaleString():'')
  $('noteLabel').textContent=fields.stage.value==='Resolved' && editing?.stage!=='Resolved'?'Resolution and response (required)':fields.stage.value==='Pending'?'Reason pending and next steps':'Response or work note'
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
  renderCaseActions(ticket)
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
  data.team=fields.team.value
  return submitTicket({...data,note,id:editing?.id,version:editing?.version})
}
$('add').onclick=()=>(workplace.me.care||workplace.me.role==='company')?openTicket(null):requestEditor()
$('close').onclick=()=>dialog.close()
$('clear').onclick=()=>clearFilters()
for(const id of ['status','priority','sort','search','teamFilter']) $(id).oninput=render
$('download').onclick=()=>{
  const data=[['ID','Summary','Team','Service','Priority','Status','Owner','Deadline UTC','SLA','Resolution','Resolved by','Last update'],
    ...visible.map(t=>[t.id,t.summary,t.team||"",t.service,t.level,t.stage,t.owner,new Date(deadline(t)).toISOString(),sla(t),t.closed?t.resolution||'':'',t.closed?t.resolvedBy||'':'',t.history[0]||''])]
  const csv=data.map(row=>row.map(csvCell).join(',')).join('\r\n')
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}))
  link.download='relay-incidents.csv'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
render()
setInterval(()=>{ if(workplace && workplace.me.role!=='admin' && view<4 && !document.querySelector('dialog[open]') && !document.activeElement.closest('tbody,#metrics')) render() },30000)



