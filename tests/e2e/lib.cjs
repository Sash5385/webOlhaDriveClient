// Спільні хелпери e2e: сід бази (емулятор RTDB) і мок Firebase Auth (identitytoolkit) без мережі.
const { chromium, devices } = require('playwright');
const NS='demo-e2e-default-rtdb', DB='http://127.0.0.1:9000';
const ymd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
async function put(path,val){ const r=await fetch(`${DB}/${path}.json?ns=${NS}`,{method:'PUT',body:JSON.stringify(val)}); if(!r.ok) throw new Error('seed '+path+' '+r.status); }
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
async function seed(){
  await fetch(`${DB}/.json?ns=${NS}`,{method:'DELETE'});
  const t=new Date(); t.setDate(t.getDate()+2); const d=ymd(t);
  const slots={}; for(let h=9;h<18;h++){ if(h===12) continue; slots[`slot${String(h).padStart(2,'0')}00`]={time:`${String(h).padStart(2,'0')}:00`,available:true}; }
  await put('timeslots/'+d,slots);
  await put('admin_settings',{lunchEnabled:true,lunchStart:12,lunchEnd:13,workStart:9,workEnd:18,interval:60,studentCanCancel:true,studentCanReschedule:true,minChangeHours:24});
  await put('admin_data/services',[{id:'svc1',name:'Урок водіння',type:'private',price:600,duration:60,active:true}]);
  await put('users/'+UID,{profile:{name:'Тест Учень',phone:'+380501112233',email:EMAIL,studentType:'private',experience:'none',termsAccepted:true,createdAt:Date.now()}});
  return d;
}
const launch=()=>chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{});
module.exports={launch,chromium,devices,DB,NS,UID,EMAIL,ymd,put,seed,mockAuth};
