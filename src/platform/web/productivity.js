// Only fixed categories leave the device. The salted project key stays local.
const pref = "humanoit.usage";
const historyKey = pref + ".days";
const host = "https://humanoit.dev";
export function countsEnabled() {
  try {
    return location.origin === host && !navigator.webdriver && navigator.doNotTrack !== "1" &&
      !navigator.globalPrivacyControl &&
      localStorage.getItem(pref) !== "off";
  } catch { return false; }
}
async function send(event, detail, project) {
  if(!countsEnabled())return;
  const make=async()=>{
    if(!countsEnabled())return;
    let id=localStorage.getItem(pref);
    if(!id){id=crypto.randomUUID();localStorage.setItem(pref,id);}
    let continued=false;
    if(project){
      const input=new TextEncoder().encode(id+'|'+project);
      const digest=await crypto.subtle.digest('SHA-256',input);
      const key=Array.from(new Uint8Array(digest,0,16),v=>v.toString(16).padStart(2,'0')).join('');
      if(localStorage.getItem(pref)!==id)return;
      const days=JSON.parse(localStorage.getItem(historyKey)||'{}');
      const day=Math.floor(Date.now()/86400000);
      continued=days[key]!==undefined && days[key]<day;
      days[key]??=day;
      if(Object.keys(days).length>512)delete days[Object.keys(days)[0]];
      localStorage.setItem(historyKey,JSON.stringify(days));
    }
    return {id,op:crypto.randomUUID(),event,detail,continued};
  };
  const data=navigator.locks?await navigator.locks.request(pref,make):await make();
  if(!data)return;
  for(let attempt=0;attempt<2;attempt++){
    if(!countsEnabled()||localStorage.getItem(pref)!==data.id)return;
    try{
      const r=await fetch('/api/productivity',{method:'POST',credentials:'omit',redirect:'error',
        keepalive:true,referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      if(r.status<500)return;
    }catch{ /* Retry once with the same operation ID. */ }
    if(!attempt)await new Promise(resolve=>setTimeout(resolve,1500));
  }
}
const minutes=new Map();
export function work(event,detail='',project=''){
  if(event==='edit'){
    const minute=Math.floor(Date.now()/60000);
    if(minutes.get(detail)===minute)return;
    minutes.set(detail,minute);
  }
  void send(event,detail,project).catch(()=>{});
}

export function projectKey(origin){
  return origin?.file?JSON.stringify([origin.folderId,origin.file]):origin?.id||''
}
