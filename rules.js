const levels = ['Critical','High','Medium','Low']
const stages = ['Open','In progress','Resolved','Pending']
const minutes = [60,240,480,1440]

function deadline(ticket) {
  return ticket.created + minutes[levels.indexOf(ticket.level)] * 60000
}

function sla(ticket, now = Date.now()) {
  const delta = deadline(ticket) - (ticket.closed ?? now)
  if (ticket.closed != null) return delta >= 0 ? 'Met' : 'Missed'
  const m = Math.ceil(Math.abs(delta)/60000)
  const duration = m < 60 ? m+'m' : Math.floor(m/60)+'h '+m%60+'m'
  return delta < 0 ? duration+' overdue' : duration+' left'
}

function validate(ticket,note,previous) {
  if (!ticket.summary.trim()) return 'Enter a summary.'
  if (ticket.stage !== 'Open' && ticket.owner === 'Unassigned') return 'Assign an owner before starting work.'
  if (ticket.stage === 'Resolved' && previous !== 'Resolved' && !note.trim()) return 'Explain the resolution in a work note.'
  return ''
}

function csvCell(value) {
  const text = String(value)
  return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"'
}

if (typeof module !== 'undefined') module.exports = {deadline,sla,validate,csvCell}
