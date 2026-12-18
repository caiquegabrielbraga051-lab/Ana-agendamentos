const express=require('express'),crypto=require('crypto'),Database=require('better-sqlite3'),path=require('path');
const E=process.env,PORT=+E.PORT||3000,OPEN=+E.OPEN_HOUR||9,CLOSE=+E.CLOSE_HOUR||18,STUDIO=E.STUDIO_NAME||'Ana Andrade Nail Design';const CANCEL_DAYS=+E.CANCEL_DAYS||3;
if(!E.SESSION_SECRET||!E.ADMIN_PASSWORD){console.error('Defina SESSION_SECRET e ADMIN_PASSWORD no .env');process.exit(1)}
if(!E.RESEND_API_KEY)console.warn('AVISO: RESEND_API_KEY não definida. Os e-mails NÃO serão enviados.');
const db=new Database(E.DB_PATH||'agenda.db');db.pragma('journal_mode=WAL');
db.exec(`CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY,date TEXT NOT NULL,hour INTEGER NOT NULL,service TEXT,price INTEGER,name TEXT,phone TEXT,email TEXT,status TEXT NOT NULL DEFAULT 'pending',cancel_token TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS uq_slot ON bookings(date,hour) WHERE status IN ('pending','confirmed');
CREATE TABLE IF NOT EXISTS blocks(id INTEGER PRIMARY KEY,date TEXT NOT NULL,hour INTEGER);`);
const SERV={gel:['Esmaltação em gel',40],f1:['Molde F1',70],pm:['Pedicure e manicure',60]};
const D=/^\d{4}-\d{2}-\d{2}$/,pad=n=>String(n).padStart(2,'0'),iso=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const hours=()=>Array.from({length:CLOSE-OPEN},(_,i)=>OPEN+i);
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hits=new Map();const limit=(k,max,ms)=>{const n=Date.now(),a=(hits.get(k)||[]).filter(t=>n-t<ms);a.push(n);hits.set(k,a);return a.length>max};
const app=express();app.disable('x-powered-by');app.use(express.json({limit:'10kb'}));
app.use((q,s,n)=>{s.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin'});n()});
const sig=v=>crypto.createHmac('sha256',E.SESSION_SECRET).update(v).digest('hex');
const eq=(a,b)=>{const x=crypto.createHash('sha256').update(a).digest(),y=crypto.createHash('sha256').update(b).digest();return crypto.timingSafeEqual(x,y)};
const names=v=>String(v).split(',').map(i=>SERV[i]?.[0]||i).join(' + ');
const SEC=E.NODE_ENV==='production'?'; Secure':'';
async function mail(to,subject,html){if(!E.RESEND_API_KEY||!to)return false;try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+E.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:E.MAIL_FROM,to:[to],subject,html})});if(!r.ok)console.error('Falha no e-mail:',r.status,await r.text());return r.ok}catch(e){console.error('Falha no e-mail:',e.message);return false}}
// ---- login do cliente por código enviado ao e-mail
const codes=new Map(),EM=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const user=q=>{const m=(q.headers.cookie||'').match(/(?:^|; )usr=([\w-]+\.\d+)\.([a-f0-9]+)/);if(!m||!eq(m[2],sig('u'+m[1]))||Number(m[1].split('.')[1])<Date.now())return null;return Buffer.from(m[1].split('.')[0],'base64url').toString()};
const needUser=(q,s,n)=>{const u=user(q);if(!u)return s.status(401).json({error:'Faça login'});q.user=u;n()};
app.post('/api/auth/request',async(q,s)=>{const email=String(q.body?.email||'').trim().toLowerCase();if(!EM.test(email)||email.length>120)return s.status(400).json({error:'E-mail inválido'});
 if(limit('a'+q.ip,10,36e5)||limit('e'+email,5,36e5))return s.status(429).json({error:'Muitas tentativas. Tente mais tarde.'});
 const code=String(crypto.randomInt(100000,1000000));codes.set(email,{h:sig('c'+email+code),exp:Date.now()+6e5,n:0});
 if(!E.RESEND_API_KEY){if(E.NODE_ENV==='production')return s.status(500).json({error:'E-mail não configurado'});console.log('[DESENVOLVIMENTO] código de',email,':',code);return s.json({ok:true})}
 const ok=await mail(email,'Seu código de acesso — '+STUDIO,`<div style="font-family:Georgia,serif;text-align:center;padding:24px;color:#4a3a2c"><h2 style="color:#a9792a">${esc(STUDIO)}</h2><p>Seu código de acesso:</p><p style="font-size:32px;letter-spacing:6px"><b>${code}</b></p><p style="color:#8a7766">Vale por 10 minutos.</p></div>`);
 ok?s.json({ok:true}):s.status(502).json({error:'Não foi possível enviar o e-mail'})});
app.post('/api/auth/verify',(q,s)=>{const email=String(q.body?.email||'').trim().toLowerCase(),c=codes.get(email);
 if(!c||c.exp<Date.now()||++c.n>5){codes.delete(email);return s.status(400).json({error:'Código expirado. Peça outro.'})}
 if(!eq(sig('c'+email+String(q.body?.code||'')),c.h))return s.status(400).json({error:'Código incorreto'});
 codes.delete(email);const p=Buffer.from(email).toString('base64url')+'.'+(Date.now()+30*864e5);
 s.setHeader('Set-Cookie',`usr=${p}.${sig('u'+p)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${SEC}`);s.json({ok:true})});
app.post('/api/auth/logout',(q,s)=>{s.setHeader('Set-Cookie','usr=; HttpOnly; Path=/; Max-Age=0');s.json({ok:true})});
app.get('/api/me',needUser,(q,s)=>s.json({email:q.user}));
// cada cliente só enxerga os próprios agendamentos
app.get('/api/my',needUser,(q,s)=>{const rows=db.prepare("SELECT id,date,hour,service,price,status,created FROM bookings WHERE email=? AND status!='cancelled' AND date>=? ORDER BY date,hour").all(q.user,iso(new Date()));
 s.json({bookings:rows.map(b=>({id:b.id,date:b.date,hour:b.hour,price:b.price,status:b.status,service:names(b.service),canCancel:Date.now()-new Date(b.created.replace(' ','T')+'Z')<=CANCEL_DAYS*864e5}))})});
function notifyAna(b){mail(E.ADMIN_EMAIL,'Novo pedido de agendamento — '+b.name,`<div style="font-family:Arial,sans-serif;color:#4a3a2c"><h3>Novo pedido 💅</h3><p><b>${esc(b.name)}</b> · WhatsApp <a href="https://wa.me/55${esc(b.phone)}">${esc(b.phone)}</a><br>${esc(b.email)}</p><p>${esc(b.service)} · R$ ${b.price.toFixed(2).replace('.',',')}<br>${esc(b.date.split('-').reverse().join('/'))} às ${pad(b.hour)}:00</p><p>O horário já está bloqueado no site. Confirme com a cliente.</p></div>`)}
// ---- público
app.get('/api/slots',(q,s)=>{const d=q.query.date;if(!D.test(d))return s.status(400).json({error:'Data inválida'});
 const b=db.prepare("SELECT hour FROM bookings WHERE date=? AND status IN ('pending','confirmed')").all(d).map(r=>r.hour),bl=db.prepare('SELECT hour FROM blocks WHERE date=?').all(d);
 s.json({taken:bl.some(x=>x.hour===null)?hours():[...new Set([...b,...bl.map(x=>x.hour).filter(h=>h!==null)])]})});
const insert=db.transaction(b=>{if(db.prepare('SELECT 1 FROM blocks WHERE date=? AND (hour IS NULL OR hour=?)').get(b.date,b.hour))return'blocked';
 try{return db.prepare('INSERT INTO bookings(date,hour,service,price,name,phone,email,cancel_token) VALUES(?,?,?,?,?,?,?,?)').run(b.date,b.hour,b.service,b.price,b.name,b.phone,b.email,b.token).lastInsertRowid}
 catch(e){if(String(e.code).startsWith('SQLITE_CONSTRAINT'))return'taken';throw e}});
app.post('/api/book',needUser,(q,s)=>{if(limit('b'+q.ip,20,36e5))return s.status(429).json({error:'Muitas tentativas. Tente mais tarde.'});
 const b=q.body||{},ids=[...new Set(Array.isArray(b.services)?b.services:[])],sv=ids.length&&ids.length<=3&&ids.every(i=>SERV[i])?[names(ids.join(',')),ids.reduce((a,i)=>a+SERV[i][1],0)]:null,hour=Number(b.hour),name=String(b.name||'').trim(),phone=String(b.phone||'').replace(/\D/g,''),email=q.user,now=new Date();
 if(!sv)return s.status(400).json({error:'Serviço inválido'});if(!D.test(b.date))return s.status(400).json({error:'Data inválida'});
 if(!Number.isInteger(hour)||hour<OPEN||hour>=CLOSE)return s.status(400).json({error:'Horário inválido'});
 const today=iso(now);if(b.date<today||(b.date===today&&hour<=now.getHours())||b.date>iso(new Date(now.getTime()+90*864e5)))return s.status(400).json({error:'Data fora do período permitido'});
 if(name.length<3||name.length>80)return s.status(400).json({error:'Nome inválido'});if(phone.length<10||phone.length>13)return s.status(400).json({error:'Telefone inválido'});
 if(!email||email.length>120||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return s.status(400).json({error:'E-mail inválido'});
 const token=crypto.randomBytes(16).toString('hex'),r=insert({date:b.date,hour,service:ids.join(','),price:sv[1],name,phone,email,token});
 if(r==='taken'||r==='blocked')return s.status(409).json({error:'Horário indisponível'});
 s.status(201).json({ok:true,id:Number(r)});notifyAna({name,phone,email,service:sv[0],price:sv[1],date:b.date,hour});
});
async function sendMail(b){if(!E.RESEND_API_KEY)return;const[y,m,d]=b.date.split('-'),dt=new Date(y,m-1,d).toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
 const row=(a,c)=>`<tr><td style="padding:8px 0;color:#8a7766">${a}</td><td style="padding:8px 0;text-align:right;font-weight:600">${esc(c)}</td></tr>`;
 const html=`<div style="background:#fff7f8;padding:24px;font-family:Georgia,serif;color:#4a3a2c"><div style="max-width:480px;margin:auto;background:#fff;border-radius:18px;padding:28px;border:1px solid #f0d9de"><h1 style="text-align:center;color:#a9792a;font-weight:600;margin:0 0 4px">${esc(STUDIO)}</h1><p style="text-align:center;margin:0 0 18px">Agendamento confirmado 💅</p><p>Olá, ${esc(b.name)}! Seu horário está reservado:</p><table style="width:100%;border-top:1px solid #f0d9de;font-family:Arial,sans-serif;font-size:14px">${row('Serviço',b.service)}${row('Valor','R$ '+b.price.toFixed(2).replace('.',','))}${row('Data',dt)}${row('Horário',pad(b.hour)+':00 (1 hora)')}${E.STUDIO_ADDRESS?row('Endereço',E.STUDIO_ADDRESS):''}</table><p style="text-align:center;margin-top:22px">Esperamos você! ✨</p></div></div>`;
 try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+E.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:E.MAIL_FROM,to:[b.email],subject:'Agendamento confirmado — '+STUDIO,html})});if(!r.ok)console.error('Falha no e-mail:',r.status,await r.text())}catch(e){console.error('Falha no e-mail:',e.message)}}
// ---- admin
app.post('/api/admin/login',(q,s)=>{if(limit('l'+q.ip,10,9e5))return s.status(429).json({error:'Muitas tentativas. Aguarde 15 minutos.'});
 if(!eq(String(q.body?.password||''),E.ADMIN_PASSWORD))return s.status(401).json({error:'Senha incorreta'});
 const exp=String(Date.now()+12*36e5);s.cookie?0:0;s.setHeader('Set-Cookie',`adm=${exp}.${sig(exp)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${E.NODE_ENV==='production'?'; Secure':''}`);s.json({ok:true})});
app.post('/api/admin/logout',(q,s)=>{s.setHeader('Set-Cookie','adm=; HttpOnly; Path=/; Max-Age=0');s.json({ok:true})});
const auth=(q,s,n)=>{const m=(q.headers.cookie||'').match(/(?:^|; )adm=(\d+)\.([a-f0-9]+)/);if(m&&Number(m[1])>Date.now()&&eq(m[2],sig(m[1])))return n();s.status(401).json({error:'Não autorizado'})};
app.get('/api/admin/bookings',auth,(q,s)=>{const{from,to}=q.query;if(!D.test(from)||!D.test(to))return s.status(400).json({error:'Período inválido'});
 s.json({open:OPEN,close:CLOSE,bookings:db.prepare('SELECT * FROM bookings WHERE date BETWEEN ? AND ? ORDER BY date,hour').all(from,to).map(b=>({...b,service:names(b.service)})),blocks:db.prepare('SELECT * FROM blocks WHERE date BETWEEN ? AND ? ORDER BY date,hour').all(from,to)})});
app.post('/api/admin/bookings/:id/cancel',auth,(q,s)=>{db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(+q.params.id);s.json({ok:true})});
app.post('/api/admin/blocks',auth,(q,s)=>{const{date,hour}=q.body||{};if(!D.test(date)||(hour!==null&&!Number.isInteger(hour)))return s.status(400).json({error:'Dados inválidos'});db.prepare('INSERT INTO blocks(date,hour) VALUES(?,?)').run(date,hour);s.json({ok:true})});
app.delete('/api/admin/blocks/:id',auth,(q,s)=>{db.prepare('DELETE FROM blocks WHERE id=?').run(+q.params.id);s.json({ok:true})});
app.post('/api/admin/bookings/:id/confirm',auth,(q,s)=>{const b=db.prepare("SELECT * FROM bookings WHERE id=? AND status='pending'").get(+q.params.id);if(!b)return s.status(404).json({error:'Pedido não encontrado'});
 db.prepare("UPDATE bookings SET status='confirmed' WHERE id=?").run(b.id);s.json({ok:true});sendMail({name:b.name,email:b.email,service:names(b.service),price:b.price,date:b.date,hour:b.hour})});
app.post('/api/cancel',needUser,(q,s)=>{const b=db.prepare('SELECT * FROM bookings WHERE id=? AND email=?').get(+q.body?.id,q.user);
 if(!b||b.status==='cancelled')return s.status(404).json({error:'Agendamento não encontrado'});
 if(Date.now()-new Date(b.created.replace(' ','T')+'Z')>CANCEL_DAYS*864e5)return s.status(403).json({error:`O prazo de cancelamento (${CANCEL_DAYS} dias) passou. Fale com a Ana pelo WhatsApp.`});
 db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(b.id);s.json({ok:true})});
app.use(express.static(path.join(__dirname,'public')));
app.listen(PORT,()=>console.log('Rodando em http://localhost:'+PORT));
