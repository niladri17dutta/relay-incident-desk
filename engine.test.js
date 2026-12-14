const test=require('node:test')
const assert=require('node:assert/strict')
const {library,indexCases,route,forecast}=require('./engine')
const search=indexCases(library)
test('ten illustrative service routing checks',()=>{
  for(const [service,examples] of Object.entries({
    Payments:['504 checkout timeout','refund pending'],
    Network:['vpn drops','wifi outage'],
    Identity:['single sign-on fails for new hires','login otp'],
    'Data platform':['daily sales sync','csv export'],
    Workplace:['printer stuck','monitor blank']
  })) for(const q of examples) assert.equal(route(search(q)),service,q)
})
test('empty, unknown and tied inputs defer to an operator',()=>{
  assert.equal(route(search('')),null)
  assert.equal(route(search('unknown symptom')),null)
  assert.equal(route([{service:'A',score:.8},{service:'B',score:.8}]),null)
})
test('shows matching evidence and accepts new cases',()=>{
  const custom=indexCases([...library,{title:'Lighthouse',service:'Workplace',id:'local'}])
  assert.equal(custom('lighthouse')[0].id,'local')
  assert.deepEqual(search('504')[0].overlap,['504'])
})
test('empty simulation',()=>assert.deepEqual(forecast([],1,30,'due'),{misses:[],p90:0,expected:0}))
test('overdue cases always miss and seed is reproducible',()=>{
  const jobs=[{due:-1},{due:40}]
  const result=forecast(jobs,1,30,'due')
  assert.equal(result.misses[0],1)
  assert.deepEqual(result,forecast(jobs,1,30,'due'))
  assert.ok(forecast(jobs,2,30,'due').expected<=result.expected)
})
test('single job agrees with exponential survival probability',()=>{
  const result=forecast([{due:30}],1,30,'due',10000)
  assert.ok(Math.abs(result.expected-Math.exp(-1))<.02)
})
test('priority policy changes dispatch order',()=>{
  const jobs=[{priority:2,due:20},{priority:0,due:60}]
  assert.ok(forecast(jobs,1,30,'priority').misses[0]>forecast(jobs,1,30,'due').misses[0])
})
