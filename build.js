const fs=require('node:fs')
fs.mkdirSync('public',{recursive:true})
for(const file of ['index.html','workplace.js','workplace.css','app.js','studio.js','studio.css','engine.js','rules.js','style.css']){
  fs.copyFileSync(file,'public/'+file)
}
