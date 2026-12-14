'use strict'
const fs=require('node:fs')
const http=require('node:http')
const {createHandler,hash}=require('./backend')
const {localStore}=require('./storage')
const path=require('node:path')
const folder=process.env.RELAY_DATA || path.join(__dirname,'.relay-data')
fs.mkdirSync(folder,{recursive:true})
const codeFile=path.join(folder,'activation.txt')
if(!fs.existsSync(codeFile)) fs.writeFileSync(codeFile,require('node:crypto').randomBytes(32).toString('hex'),{mode:0o600})
const handler=createHandler(localStore(path.join(folder,'relay.sqlite')),hash(fs.readFileSync(codeFile,'utf8').trim()),true)
const assets=new Set(['index.html','workplace.js','workplace.css','app.js','studio.js','studio.css','engine.js','rules.js','style.css'])
http.createServer((req,res)=>{
  const url=req.url.split('?')[0]
  if(url==='/api/relay') return handler(req,res)
  const file=url==='/'?'index.html':url.slice(1)
  if(!assets.has(file)){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type',({'js':'text/javascript','css':'text/css','html':'text/html'})[file.split('.').pop()]+'; charset=utf-8')
  fs.createReadStream(path.join(__dirname,file)).pipe(res)
}).listen(8080,'127.0.0.1',()=>console.log('Open http://127.0.0.1:8080/#activate with the local code in '+codeFile))
