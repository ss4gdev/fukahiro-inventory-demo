import { uniqueId } from './id.mjs';
import { STORAGE_KEY, isValidState, validDate, productById, places } from './domain.mjs';
import { seedV02 } from './seed-v02.mjs';
import { validPlanningExtras } from './planning.mjs';
import { validInvoices } from './invoices.mjs';
import { validSalesImport } from './sales-import.mjs';
import { validCostAllocations } from './cost-allocation.mjs';

const safeId=id=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const quantity=n=>Number.isSafeInteger(n) && n>=0 && n<=1e9;
const knownSite=site=>places.some(p=>p.site===site);
function validHolidays(ops){
  if (ops.holidays===undefined) return true;
  if (!Array.isArray(ops.holidays)) return false;
  const occupied=new Set(ops.closes.map(c=>c.site+'|'+c.date));
  return ops.holidays.every(h=>{
    if(!h || !knownSite(h.site) || !validDate(h.date))return false;
    const key=h.site+'|'+h.date;
    if(occupied.has(key))return false;
    occupied.add(key);return true;
  });
}
function validPurchasing(s){
  const p=s.purchasing, product=id=>!!productById(id,s.operations);
  if(!p || !Array.isArray(p.suppliers) || !p.suppliers.length || !Array.isArray(p.orders) || !Array.isArray(p.needs) || !p.reviews)return false;
  const supplierIds=new Set(p.suppliers.map(v=>v.id));
  if(!p.suppliers.every(v=>safeId(v.id) && typeof v.name==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.cutoff) &&
    quantity(v.lead) && v.lead<=30 && Array.isArray(v.closed) && v.closed.every(validDate) && Array.isArray(v.weekdays) &&
    v.weekdays.length && v.weekdays.every(n=>Number.isInteger(n)&&n>=0&&n<=6)))return false;
  if(!Object.entries(p.sources??{}).every(([id,supplier])=>product(id)&&supplierIds.has(supplier)))return false;
  if(!p.needs.every(n=>safeId(n.id) && validDate(n.date) && knownSite(n.site) && ['recipe','item'].includes(n.kind) && typeof n.name==='string' &&
    quantity(n.quantity) && n.quantity>0 && Array.isArray(n.lines) && n.lines.length && n.lines.every(l=>product(l.product)&&quantity(l.base)&&l.base>0)))return false;
  const events=new Map(s.events.map(e=>[e.id,e]));
  return p.orders.every(o=>{
    const item=productById(o.product,s.operations);
    return safeId(o.id) && item && supplierIds.has(o.supplier) && knownSite(o.site) && validDate(o.due) && Array.isArray(o.receipts) &&
      (o.unit==='箱'||o.unit===(item.unit==='kg'?'g':item.unit)) && Number.isFinite(Date.parse(o.at)) && quantity(o.size) && o.size>0 &&
      quantity(o.ordered) && o.ordered>0 && quantity(o.received) && quantity(o.cancelled) && o.ordered>=o.received+o.cancelled &&
      o.receipts.every(r=>quantity(r.units) && r.units>0 && events.get(r.eventId)?.orderId===o.id) &&
      o.receipts.reduce((sum,r)=>sum+r.units,0)===o.received;
  });
}
export function validV02(s) {
  try{
    const o=s?.operations;
    return !!(o && Array.isArray(o.people) && o.people.every(p=>safeId(p.id)) && Array.isArray(o.slots) && o.slots.every(l=>safeId(l.id)) &&
      Array.isArray(o.wishes) && Array.isArray(o.recipes) && o.recipes.every(r=>safeId(r.id)&&Array.isArray(r.lines)) &&
      Array.isArray(o.closes) && o.closes.every(c=>validSalesImport(c.salesImport) && (!c.salesImport || (c.salesImport.date===c.date && c.salesImport.site===c.site))) &&
      validHolidays(o) && Array.isArray(o.layout) && Array.isArray(o.hidden) && o.prices && o.weeks &&
      isValidState(s) && s.lots.every(l=>safeId(l.id)) && s.events.every(e=>safeId(e.id)) && validPurchasing(s) && validPlanningExtras(s) &&
      validInvoices(s) && validCostAllocations(s));
  }catch{return false;}
}
export function createStore(shared) {
  let revision=-1, pending=null, busy=false;
  const endpoint=new URL('./api/state',location.href.split('#')[0]);
  const conflict='別の端末で更新されました。入力内容を控え、画面を閉じて「最新に更新」から再確認してください。';
  const verify=frame=>{
    if (!Number.isSafeInteger(frame?.revision) || !validV02(frame.state)) throw new Error('保存データを読み込めません。');
    return frame;
  };
  async function read(onlyChanges=false) {
    if (!shared) {
      let raw=localStorage.getItem(STORAGE_KEY);
      if(raw===null){raw=JSON.stringify({revision:0,state:seedV02()});localStorage.setItem(STORAGE_KEY,raw);}
      const frame=JSON.parse(raw);
      return onlyChanges && frame.revision===revision?null:verify(frame);
    }
    const response=await fetch(endpoint,{cache:'no-store',headers:onlyChanges?{'If-None-Match':'"'+revision+'"'}:{}});
    if(response.status===304)return null;
    if(!response.ok)throw new Error('共有データを取得できません。サーバーとの接続を確認してください。');
    return verify(await response.json());
  }
  function accept(frame){revision=frame.revision;return frame.state;}
  async function refresh(onlyChanges=false, canApply=()=>true){
    const before=revision, frame=await read(onlyChanges);
    if (!frame || busy || before!==revision || frame.revision<revision || !canApply())return null;
    return accept(frame);
  }
  async function save(state,role,reset=false){
    if(busy)throw new Error('保存中です。');
    busy=true;
    try {
      if(!shared){
        const apply=async()=>{
          const stored=await read();
          if(stored.revision!==revision)throw new Error(conflict);
          const frame={revision:revision+1,state};
          localStorage.setItem(STORAGE_KEY,JSON.stringify(frame));
          return accept(frame);
        };
        return navigator.locks ? await navigator.locks.request(STORAGE_KEY,apply) : await apply();
      }
      const body=JSON.stringify({revision,role,reset,state});
      const requestId=pending?.body===body?pending.id:uniqueId();
      pending={body,id:requestId};
      let response,frame;
      // A response may be lost after the server committed. Replay exactly the same write.
      for(let attempt=0;attempt<2;attempt++){
        try{
          response=await fetch(endpoint,{method:'PUT',headers:{'Content-Type':'application/json','X-Request-ID':requestId},body,signal:AbortSignal.timeout(10000)});
          frame=await response.json();break;
        }catch{if(attempt===1)throw Object.assign(new Error('保存結果を照会できません。接続を戻して最新に更新し、登録状況を確認してください。'),{resultUnknown:true});}
      }
      if(response.status===409)throw new Error(conflict);
      if(!response.ok)throw new Error(frame.message||'保存に失敗しました。');
      pending=null;
      return accept(verify(frame));
    } finally {busy=false;}
  }
  return {refresh,save, get busy(){return busy;}};
}
