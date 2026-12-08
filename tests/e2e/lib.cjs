// Спільні хелпери e2e: сід бази (емулятор RTDB) і мок Firebase Auth (identitytoolkit) без мережі.
const { chromium, devices } = require('playwright');
const NS='demo-e2e-default-rtdb', DB='http://127.0.0.1:9000';
const ymd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// Сід/читання — від імені «owner» (емулятор пропускає повз правила БД)
const OWNER={headers:{Authorization:'Bearer owner'}};
async function put(path,val){ const r=await fetch(`${DB}/${path}.json?ns=${NS}`,{method:'PUT',body:JSON.stringify(val),...OWNER}); if(!r.ok) throw new Error('seed '+path+' '+r.status); }
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const UID='e2e-student-1', EMAIL='student@test.local';
const idToken=()=>`${b64({alg:'none',typ:'JWT'})}.${b64({iss:'https://securetoken.google.com/demo-e2e',aud:'demo-e2e',auth_time:Math.floor(Date.now()/1e3),user_id:UID,sub:UID,iat:Math.floor(Date.now()/1e3),exp:Math.floor(Date.now()/1e3)+3600,firebase:{identities:{email:[EMAIL]},sign_in_provider:'password'}})}.`;
async function mockAuth(page){
  const user={localId:UID,email:EMAIL,emailVerified:true,providerUserInfo:[{providerId:'password',email:EMAIL,federatedId:EMAIL,rawId:EMAIL}],lastLoginAt:String(Date.now()),createdAt:String(Date.now()-1e6)};
  await page.route(/identitytoolkit\.googleapis\.com/,r=>{const u=r.request().url();
    const j=o=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify(o)});
    if(u.includes('signInWithPassword')) return j({kind:'x',localId:UID,email:EMAIL,displayName:'',idToken:idToken(),registered:true,refreshToken:'rt',expiresIn:'3600'});
    if(u.includes('accounts:lookup')) return j({kind:'x',users:[user]});
    return j({});});
  await page.route(/securetoken\.googleapis\.com/,r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({access_token:idToken(),expires_in:'3600',token_type:'Bearer',refresh_token:'rt',id_token:idToken(),user_id:UID,project_id:'demo-e2e'})}));
}
const SLOT_TIMES=['09:00','10:00','11:00','13:00','14:00','15:00','16:00','17:00'];
const daySlots=()=>Object.fromEntries(SLOT_TIMES.map(t=>[`slot${t.replace(':','')}`,{time:t,available:true}]));
// Дати тестів: +2 і +3 дні від сьогодні
const dayPlus=n=>{const t=new Date(); t.setDate(t.getDate()+n); return ymd(t);};
// Чиста база: розклад, налаштування, послуга, профіль учня. Повертає дату «+2».
async function seed(){
  await fetch(`${DB}/.json?ns=${NS}`,{method:'DELETE',...OWNER});
  await put('timeslots/'+dayPlus(2),daySlots());
  await put('timeslots/'+dayPlus(3),daySlots());
  await put('admin_settings',{lunchEnabled:true,lunchStart:12,lunchEnd:13,workStart:9,workEnd:18,interval:60,studentCanCancel:true,studentCanReschedule:true,minChangeHours:24});
  await put('admin_data/services',[{id:'svc1',name:'Урок водіння',type:'private',price:600,duration:60,active:true}]);
  await put('users/'+UID,{profile:{name:'Тест Учень',phone:'+380501112233',email:EMAIL,studentType:'private',experience:'none',termsAccepted:true,createdAt:Date.now()}});
  return dayPlus(2);
}
// Існуючий запис учня + зайнятий ним слот
async function seedBooking(date,time,id='bk-seed-1'){
  const k='slot'+time.replace(':','');
  await put(`bookings/${UID}/${id}`,{id,date,time,durationHours:1,price:600,serviceId:'svc1',serviceName:'Урок водіння 60 хвилин',serviceType:'private',status:'pending',studentName:'Тест Учень',phone:'+380501112233',createdAt:Date.now()});
  await put(`timeslots/${date}/${k}`,{time,available:false,bookedBy:UID,bookingStart:true});
  return id;
}
// Слот, зайнятий іншим учнем
async function seedTakenByOther(date,time){
  await put(`timeslots/${date}/slot${time.replace(':','')}`,{time,available:false,bookedBy:'other-student',bookingStart:true});
}
const read=async p=>(await fetch(`${DB}/${p}.json?ns=${NS}`,OWNER)).json();
// Запит від імені учня (непідписаний JWT — емулятор приймає) для перевірки правил БД
const readAsStudent=async p=>(await fetch(`${DB}/${p}.json?ns=${NS}&auth=${idToken()}`)).status;
const launch=()=>chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{});
// Чекати, доки значення в БД задовольнить умову (замість фіксованих пауз); stable — умова має ще триматись N мс
async function waitDb(p, pred, { timeout = 8000, stable = 0 } = {}) {
  const t0 = Date.now(); let v
  while (Date.now() - t0 < timeout) {
    v = await read(p)
    if (pred(v)) {
      if (!stable) return v
      await new Promise(r => setTimeout(r, stable))
      v = await read(p)
      if (pred(v)) return v
    }
    await new Promise(r => setTimeout(r, 150))
  }
  return v
}
module.exports={waitDb,readAsStudent,launch,dayPlus,seedBooking,seedTakenByOther,read,chromium,devices,DB,NS,UID,EMAIL,ymd,put,seed,mockAuth};
