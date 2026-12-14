const test=require('node:test')
const assert=require('node:assert/strict')
const {deadline,sla,validate,csvCell}=require('./rules')
const ticket={level:'Critical',created:0,summary:'Outage',owner:'Unassigned',stage:'Open'}
test('priority sets the deadline from creation',()=>{
  assert.equal(deadline(ticket),3600000)
  assert.equal(deadline({...ticket,level:'Low'}),86400000)
})
test('deadline boundary',()=>{
  assert.equal(sla(ticket,3540000),'1m left')
  assert.equal(sla(ticket,3600001),'1m overdue')
})
test('resolved result stays fixed',()=>{
  assert.equal(sla({...ticket,closed:3600000},9000000),'Met')
  assert.equal(sla({...ticket,closed:3600001}),'Missed')
})
test('resolution requires owner and note',()=>{
  const done={...ticket,stage:'Resolved'}
  assert.ok(validate(done,'fixed'))
  done.owner='Maya Roy'
  assert.ok(validate(done,' '))
  assert.equal(validate(done,'fixed'),'')
})
test('CSV quotes and formula prefixes',()=>{
  assert.equal(csvCell('a,"b"'),'"a,""b"""')
  assert.equal(csvCell('=1+1'),'"\'=1+1"')
})

