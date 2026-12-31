const express=require('express'),app=express(),http=require('http').createServer(app),io=require('socket.io')(http);
const zlib=require('zlib'),fs=require('fs');
function icon(n){
  const raw=Buffer.alloc((n*3+1)*n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){const d=Math.hypot(x-n/2,y-n/2)/n,cross=(Math.abs(x-n/2)<n/40||Math.abs(y-n/2)<n/40)&&d<.42;
    raw.set(d<.07?[255,79,163]:cross||(d>.26&&d<.32)?[62,230,255]:[20,17,43],y*(n*3+1)+1+x*3)}
  const crc=b=>{let c=-1;for(const v of b){c^=v;for(let k=0;k<8;k++)c=c>>>1^(0xedb88320&-(c&1))}return(c^-1)>>>0};
  const chunk=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]),l=Buffer.alloc(4),c=Buffer.alloc(4);l.writeUInt32BE(d.length);c.writeUInt32BE(crc(b));return Buffer.concat([l,b,c])};
  const h=Buffer.alloc(13);h.writeUInt32BE(n,0);h.writeUInt32BE(n,4);h[8]=8;h[9]=2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',h),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
for(const n of [192,512]){const png=icon(n);app.get(`/icon-${n}.png`,(q,res)=>res.type('png').send(png))}
app.get('/manifest.json',(q,res)=>res.json({name:'Лазерный бой AR',short_name:'Лазер AR',start_url:'/',display:'standalone',orientation:'portrait',background_color:'#14112b',theme_color:'#14112b',
  icons:[192,512].map(n=>({src:`/icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png'}))}));
app.get('/.well-known/assetlinks.json',(q,res)=>res.sendFile(__dirname+'/assetlinks.json'));
app.get('/',(q,res)=>res.send(fs.readFileSync(__dirname+'/index.html','utf8').replace('<title>','<link rel="manifest" href="/manifest.json"><title>')));
const rooms={};
const MODES={duel:[2,2],ffa:[2,8],team:[4,4],bomb:[3,3]};
const send=r=>io.to(r.code).emit('state',{code:r.code,host:r.host,mode:r.mode,phase:r.phase,result:r.result,
  bomb:r.bomb&&{left:Math.max(0,Math.ceil((r.bomb.end-Date.now())/1000)),scene:r.bomb.scene},players:r.players});
function end(r,text){r.phase='lobby';r.result=text;clearTimeout(r.timer);clearTimeout(r.round);r.bomb=null;send(r)}
function check(r){
  if(r.phase!=='play')return send(r);
  const alive=r.players.filter(p=>p.hp>0),teams=new Set(alive.map(p=>p.team));
  if(r.mode==='bomb'){
    if(!teams.has(1))return end(r,'Победили атакующие');
    if(!teams.has(0)&&!r.bomb)return end(r,'Победил защитник');
  }else if(teams.size<=1)return end(r,!alive.length?'Ничья':r.mode==='team'?`Победила команда ${alive[0].team+1}`:`Победил ${alive[0].name}`);
  send(r);
}
io.on('connection',s=>{
  let r;
  const me=()=>r&&r.players.find(p=>p.id===s.id);
  const enter=(room,name,cb)=>{r=room;s.join(r.code);r.players.push({id:s.id,name:String(name||'Игрок').slice(0,14),team:0,hp:100,sig:null,last:0});cb({id:s.id});send(r)};
  s.on('create',(name,cb)=>{if(r)return;let c;do c=String(1000+Math.random()*9000|0);while(rooms[c]);
    enter(rooms[c]={code:c,host:s.id,mode:'duel',phase:'lobby',result:'',players:[]},name,cb)});
  s.on('join',(c,name,cb)=>{const x=rooms[c];if(r)return;
    if(!x)return cb({error:'Лобби с таким кодом нет'});
    if(x.phase!=='lobby'||x.players.length>=8)return cb({error:'Лобби занято или игра уже идёт'});
    enter(x,name,cb)});
  const host=()=>r&&r.host===s.id&&r.phase==='lobby';
  s.on('mode',m=>{if(host()&&MODES[m]){r.mode=m;send(r)}});
  s.on('shuffle',()=>{if(host()){r.players.push(r.players.shift());send(r)}});
  s.on('scan',(id,sig)=>{const p=r&&r.phase==='lobby'&&r.players.find(p=>p.id===id);if(p&&Array.isArray(sig)&&sig.length===4){p.sig=sig;send(r)}});
  s.on('start',cb=>{if(!host())return;const [a,b]=MODES[r.mode],n=r.players.length;
    if(n<a||n>b)return cb(`Нужно игроков: ${a===b?a:a+'–'+b}`);
    if(r.players.some(p=>!p.sig))return cb('Сначала отсканируйте всех');
    r.players.forEach((p,i)=>{p.hp=100;p.team=r.mode==='team'?i%2:r.mode==='bomb'?(i<2?0:1):i});
    r.phase='play';r.result='';r.bomb=null;
    if(r.mode==='bomb')r.round=setTimeout(()=>{if(!r.bomb)end(r,'Время вышло, победил защитник')},180000);
    send(r)});
  s.on('shoot',id=>{const p=me();if(!p||r.phase!=='play'||p.hp<=0||Date.now()-p.last<350)return;p.last=Date.now();
    const t=r.players.find(x=>x.id===id);
    if(!t||t===p||t.team===p.team||t.hp<=0)return;
    t.hp-=25;io.to(t.id).emit('hit');s.emit('confirm',t.name);check(r)});
  s.on('plant',scene=>{const p=me();if(!p||r.mode!=='bomb'||r.phase!=='play'||p.team!==0||p.hp<=0||r.bomb)return;
    r.bomb={end:Date.now()+45000,scene};r.timer=setTimeout(()=>end(r,'Бомба взорвалась, победили атакующие'),45000);send(r)});
  s.on('defuse',()=>{const p=me();if(p&&r.phase==='play'&&p.team===1&&p.hp>0&&r.bomb)end(r,'Бомба обезврежена, победил защитник')});
  s.on('disconnect',()=>{if(!r)return;r.players=r.players.filter(p=>p.id!==s.id);
    if(!r.players.length){clearTimeout(r.timer);clearTimeout(r.round);delete rooms[r.code];return}
    if(r.host===s.id)r.host=r.players[0].id;
    if(r.phase==='play'&&r.mode==='bomb')end(r,'Игрок вышел, раунд отменён');else check(r)});
});
http.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
