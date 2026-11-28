import { uniqueId } from './id.mjs';
import { wholeFishEstimate } from './fugu-yield.mjs';
import { plannedPrepCredits } from './operations.mjs';
import { validOrderReviews } from './order-review.mjs';
import { fuguParts, offsetDate, placeById, places, productById, roles, today, toBase, transact, validDate, wholeFugu } from './domain.mjs';

const check = (condition, message) => { if (!condition) throw new Error(message); };
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
export const sites = [...new Set(places.map(place => place.site))];
export const baseUnit = product => product.unit === 'kg' ? 'g' : product.unit;
export function integer(value, label, min = 1, max = 1e9) {
  const n = Number(value);
  check(String(value ?? '').trim() && Number.isSafeInteger(n) && n >= min && n <= max, label + 'を' + min + '〜' + max + 'の整数で入力してください。');
  return n;
}
const text = (value, label, max) => {
  const result = String(value ?? '').trim();
  check(result && result.length <= max, label + 'を' + max + '文字以内で入力してください。');
  return result;
};
const validSite = site => check(sites.includes(site), '拠点を選んでください。');
export const pendingUnits = order => order.ordered - order.received - order.cancelled;
export function orderStatus(order) {
  if (pendingUnits(order)) return order.received ? '一部納品' : '納品待ち';
  return order.cancelled ? (order.received ? '一部納品・残り欠品' : '欠品・取消') : '納品済み';
}
export function saveSupplier(state, data, role) {
  check(role === 'manager', '仕入先の設定はマネージャーが行います。');
  const weekdays = Array.from(new Set(data.weekdays.map(Number))).sort();
  check(weekdays.length && weekdays.every(n => Number.isInteger(n) && n >= 0 && n < 7), '営業曜日を1日以上選んでください。');
  const closed = [...new Set(String(data.closed ?? '').split(/[\s,、]+/).filter(Boolean))].sort();
  check(closed.every(validDate), '休市日は YYYY-MM-DD の形式で入力してください。');
  check(/^([01]\d|2[0-3]):[0-5]\d$/.test(data.cutoff), '締切時刻を入力してください。');
  const supplier = {id:data.id || uniqueId(), name:text(data.name, '仕入先名', 60),
    cutoff:data.cutoff, lead:integer(data.lead, '発注から納品までの日数', 0, 30), weekdays, closed};
  const suppliers = state.purchasing.suppliers;
  const index = suppliers.findIndex(s => s.id === supplier.id);
  if (index < 0) suppliers.push(supplier); else suppliers[index] = supplier;
}
export function orderCalendar(supplier, needDate) {
  const previousOpen = from => {
    let date = from;
    for (let i=0; i<370; i++, date=offsetDate(date,-1)) {
      if (supplier.weekdays.includes(weekday(date)) && !supplier.closed.includes(date)) return date;
    }
    return null;
  };
  const delivery = previousOpen(needDate);
  const cutoffDate = delivery && previousOpen(offsetDate(delivery,-supplier.lead));
  return {delivery, cutoffDate, time:supplier.cutoff};
}
export function deadlineText(calendar, instant = new Date()) {
  if (!calendar.cutoffDate) return '営業日を確認';
  const day = today(instant);
  const time = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(instant);
  if (calendar.cutoffDate < day || (calendar.cutoffDate === day && time > calendar.time)) return '締切経過・仕入先に確認';
  return calendar.cutoffDate === day ? '本日締切' : '発注前';
}
export function saveNeed(state, data) {
  validSite(data.site);
  check(validDate(data.date), '使用日を選んでください。');
  const item = {id:data.id || uniqueId(),site:data.site,date:data.date,kind:data.kind};
  if (data.kind === 'recipe') {
    const recipe = state.operations.recipes.find(r => r.id === data.product);
    check(recipe, '予約コースを選んでください。');
    Object.assign(item,{product:recipe.id, name:recipe.name, quantity:integer(data.quantity,'予約人数',1,100000),
      lines:recipe.lines.map(line => ({...line}))});
  } else {
    const p = productById(data.product,state.operations);
    check(data.kind === 'item' && p, '食材を選んでください。');
    Object.assign(item,{product:p.id,name:p.name,quantity:integer(data.quantity,'必要量'),lines:[{product:p.id,base:1}]});
  }
  const needs = state.purchasing.needs, index = needs.findIndex(n => n.id === item.id);
  if (index < 0) needs.push(item); else needs[index] = item;
}
export function placeOrder(state, data, role, at = new Date().toISOString()) {
  validSite(data.site);
  const purchasing = state.purchasing, supplier = purchasing.suppliers.find(s => s.id === data.supplier);
  const product = productById(data.product,state.operations);
  check(supplier && product && roles[role], '品目・仕入先・担当を確認してください。');
  check(validDate(data.due), '納品予定日を入力してください。');
  const box = data.unit === '箱';
  const ordered = box ? integer(data.quantity,'発注箱数',1,100000) : toBase(data.quantity,data.unit,product);
  const size = box ? integer(data.size,'1箱あたりの予定数量') : 1;
  check(ordered * size <= 1e9, '発注量が大きすぎます。');
  const actor=data.actorId ? state.operations.people.find(p=>p.id===data.actorId)?.name : roles[role].name;
  check(actor,'発注担当者を選んでください。');
  const order = {id:uniqueId(),product:product.id, site:data.site,supplier:supplier.id,supplierName:supplier.name,
    unit:box?'箱':baseUnit(product),size,ordered,received:0,cancelled:0,due:data.due,at,actor,receipts:[]};
  purchasing.orders.push(order);
  return order;
}
export function receiveOrder(state, id, data, role, at = new Date().toISOString()) {
  const order = state.purchasing.orders.find(o => o.id === id);
  check(order && roles[role], '対象の発注を確認してください。');
  if (data.operationId && order.receipts.some(r=>r.eventId===data.operationId)) return state;
  const p = productById(order.product,state.operations);
  const units = integer(data.units,'今回受け取る数量',1,pendingUnits(order));
  const actual = order.unit === '箱' ? integer(data.actual,'実際に届いた正味数量') : units;
  check(placeById(data.place)?.site === order.site,'発注先の店舗内の保管場所を選んでください。');
  const price = data.price == null || data.price === '' ? null : integer(data.price,'仕入単価',0);
  const next = transact(state,{type:'in',productId:p.id,placeId:data.place,code:data.code,quantity:actual,unit:baseUnit(p),
    received:data.received ?? today(new Date(at)),expiryType:data.expiryType || '不明',expiry:data.expiry,supplier:order.supplierName,
    memo:'発注分の検収',operationId:data.operationId},role,at);
  const event = next.events.at(-1);
  event.orderId = order.id;
  event.unitPrice = price;
  const updated = next.purchasing.orders.find(o => o.id === id);
  updated.received += units;
  updated.receipts.push({units, eventId:event.id, at, actor:roles[role].name});
  return next;
}
export function changePending(state, id, data, role, at = new Date().toISOString()) {
  const order = state.purchasing.orders.find(o => o.id === id);
  check(order && pendingUnits(order) > 0 && roles[role], '納品待ちの発注を選んでください。');
  const reason = text(data.reason,'変更理由',100);
  if (data.action === 'cancel') order.cancelled += pendingUnits(order);
  else {
    check(data.action === 'reschedule' && validDate(data.due),'新しい納品予定日を入力してください。');
    order.due = data.due;
  }
  (order.changes ??= []).push({action:data.action, due:order.due,reason,actor:roles[role].name,at});
}
export function saveForecast(state, {site,date,mode,counts={}}, role, at=new Date().toISOString()) {
  validSite(site);
  check(validDate(date) && roles[role], '使用日・担当者を確認してください。');
  check(!state.operations.closes.some(c=>c.site===site && c.date===date),'営業締め済みの日は変更できません。');
  check(!(state.operations.holidays??[]).some(c=>c.site===site && c.date===date),'休業日の通常営業見込みは変更できません。');
  check(['zero','meals','unset'].includes(mode),'通常営業の見込みを選んでください。');
  const items=[];
  if (mode==='meals') {
    for (const recipe of state.operations.recipes) {
      const count=counts[recipe.id];
      if (count==null || count==='') continue;
      const quantity=integer(count,'見込み食数',0,100000);
      if (quantity) items.push({product:recipe.id,name:recipe.name,quantity,lines:recipe.lines.map(l=>({...l}))});
    }
    check(items.length,'1食以上の見込みを入力するか「0食で確認」を選んでください。');
  }
  const records=(state.purchasing.forecasts??[]).filter(f=>f.site!==site || f.date!==date);
  if (mode!=='unset') records.push({site,date,items,actor:roles[role].name,at});
  state.purchasing.forecasts=records;
}
export function setLotCheck(state,lotId,date,include,role,at=new Date().toISOString()) {
  const lot=state.lots.find(l=>l.id===lotId);
  check(roles[role] && validDate(date) && lot && !lot.expiry && lot.qty>0,'使用日と期限不明のロットを確認してください。');
  const entries=(state.purchasing.lotChecks??[]).filter(e=>e.lotId!==lotId || e.date!==date);
  if(include) entries.push({lotId,date,actor:roles[role].name,at});
  state.purchasing.lotChecks=entries;
}
export function validPlanningExtras(state) {
  if(!validOrderReviews(state))return false;
  const {forecasts=[],lotChecks=[]}=state.purchasing;
  const audit=r=>typeof r?.actor==='string' && !!r.actor && Number.isFinite(Date.parse(r.at)) && validDate(r.date);
  const unique=(rows,key)=>new Set(rows.map(key)).size===rows.length;
  return Array.isArray(forecasts) && forecasts.every(f=>audit(f) && sites.includes(f.site) && Array.isArray(f.items) &&
    f.items.every(i=>typeof i.name==='string' && typeof i.product==='string' && Number.isSafeInteger(i.quantity) && i.quantity>0 && i.quantity<=100000 &&
      Array.isArray(i.lines) && i.lines.length && i.lines.every(l=>productById(l.product,state.operations) && Number.isSafeInteger(l.base) && l.base>0 && l.base<=1000000))) &&
    unique(forecasts,f=>f.site+'|'+f.date) && Array.isArray(lotChecks) && lotChecks.every(e=>audit(e) && state.lots.some(l=>l.id===e.lotId)) && unique(lotChecks,e=>e.lotId+'|'+e.date);
}
export function wholeRate(state,part,site=sites[0],asOf=today()) {
  return wholeFishEstimate(state,part,site,asOf);
}
function planningSupplies(state,site,day) {
  const supplies=[];
  for (const lot of state.lots) {
    if (lot.qty>0 && placeById(lot.placeId)?.site===site && lot.received<=day) {
      supplies.push({product:lot.productId, lot, arrival:lot.received, expires:lot.expiry, remaining:lot.qty, allocated:new Map()});
    }
  }
  for (const order of state.purchasing.orders) {
    if (order.site===site && order.due>=day && pendingUnits(order)>0) {
      supplies.push({product:order.product,arrival:order.due,remaining:pendingUnits(order)*order.size,allocated:new Map()});
    }
  }
  return supplies.sort((a,b)=>(a.expires||'9999').localeCompare(b.expires||'9999') || Number(!a.lot)-Number(!b.lot) || a.arrival.localeCompare(b.arrival));
}
// A whole fish supplies every part. Previously allocated flesh cannot be sold again as a whole fish.
function takeSupply(supply, wanted, partId) {
  const allocated=partId ? supply.allocated.get(partId)||0 : Math.max(0,...supply.allocated.values());
  const taken=Math.min(wanted,supply.remaining-allocated);
  if(partId) supply.allocated.set(partId,allocated+taken);
  else supply.remaining-=taken;
  return taken;
}
export function purchasePlan(state,site,through,day=today()) {
  const storeDates=records=>records.filter(c=>c.site===site && c.date>=day && c.date<=through).map(c=>c.date);
  const holidays=new Set(storeDates(state.operations.holidays??[]));
  const closed=new Set([...storeDates(state.operations.closes),...holidays]);
  const inRange=r=>r.site===site && r.date>=day && r.date<=through && !closed.has(r.date);
  const needs=state.purchasing.needs.filter(n=>!n.cancelled && inRange(n));
  const forecasts=(state.purchasing.forecasts??[]).filter(inRange);
  const demands=new Map();
  function addDemand(date,item) {
    if(!demands.has(date))demands.set(date,new Map());
    const entries=demands.get(date);
    for(const l of item.lines)entries.set(l.product,(entries.get(l.product)||0)+l.base*item.quantity);
  }
  for(const n of needs)addDemand(n.date,n);
  for(const f of forecasts)for(const item of f.items)addDemand(f.date,item);
  const supplies=planningSupplies(state,site,day), parts=fuguParts(state.operations);
  const rates=new Map(parts.map(part=>[part.id,wholeRate(state,part,site,day)]));
  const checks=new Set((state.purchasing.lotChecks??[]).map(c=>c.lotId+'|'+c.date));
  const lines=[],shortages=new Map(),lotIssues=new Map();
  let rawStock=0,rawPending=0;
  function record(id,amount,date) {
    if (!amount)return;
    const prev=shortages.get(id);
    shortages.set(id,{product:id,quantity:(prev?.quantity||0)+amount,firstDate:prev?.firstDate??date,date});
  }
  function allocate(id,date,quantity,partId='') {
    let available=0,expected=0,proposed=0,expired=0,unconfirmed=0,missing=quantity;
    const eligible=[];
    for(const s of supplies) {
      if(s.product!==id || s.arrival>date || s.remaining<=0)continue;
      if(s.lot && !s.expires) {
        const included=checks.has(s.lot.id+'|'+date);
        lotIssues.set(s.lot.id+'|'+date,{lot:s.lot,date,included});
        if(!included){unconfirmed+=s.remaining;continue;}
      } else if(s.expires && s.expires<date){
        expired+=s.remaining;
        lotIssues.set(s.lot.id+'|'+date,{lot:s.lot,date,included:false});
        continue;
      }
      eligible.push(s);
    }
    const effectiveExpiry=s=>s.expires || (s.lot ? date : '9999');
    eligible.sort((a,b)=>effectiveExpiry(a).localeCompare(effectiveExpiry(b)));
    function use(s,wanted) {
      const taken=takeSupply(s,wanted,partId);
      missing-=taken;
      if(s.lot)available+=taken;else if(s.proposal)proposed+=taken;else expected+=taken;
    }
    // Reuse a part already expected from fish allocated to another part on an earlier
    // service date before cutting additional whole stock or ordering additional fish.
    if(partId)for(const s of eligible) {
      const sparePart=Math.max(0,...s.allocated.values())-(s.allocated.get(partId)||0);
      if(sparePart && missing)use(s,Math.min(missing,sparePart));
    }
    for(const s of eligible)if(missing)use(s,missing);
    return {available,expected,proposed,expired,unconfirmed,missing};
  }
  // Use actual lots / expected receipts before hypothetical purchases. Each new proposed
  // batch may cover another part but never a previous day's shortfall.
  function rawDemand(date,quantity,partId='') {
    const used=allocate(wholeFugu,date,quantity,partId);
    if(used.missing){
      const batch={product:wholeFugu,arrival:date,proposal:true,remaining:used.missing,allocated:new Map()};
      takeSupply(batch,used.missing,partId);supplies.push(batch);
      record(wholeFugu,used.missing,date);
    }
    return used;
  }
  for(const date of [...demands.keys()].sort()) {
    const entries=demands.get(date), prep=plannedPrepCredits(state,site,date);
    const raw=entries.get(wholeFugu);
    if(raw){
      const prepared=Math.min(raw,prep.get(wholeFugu)||0), used=rawDemand(date,raw-prepared);
      lines.push({date,product:wholeFugu,required:raw,prepared,...used});
    }
    for(const [id,required] of entries){
      if(id===wholeFugu)continue;
      const prepared=Math.min(required,prep.get(id)||0),used=allocate(id,date,required-prepared);
      const rate=rates.get(id);
      lines.push({date,product:id,required,prepared,...used,rate});
      if(used.missing && rate?.rate>0)rawDemand(date,Math.ceil(used.missing*100/rate.rate),id);
      else if(!rate)record(id,used.missing,date);
    }
  }
  // Raw totals represent original supply usable on the selected final date, not the sum of co-product allocations.
  for(const s of planningSupplies(state,site,day).filter(s=>s.product===wholeFugu && s.arrival<=through)){
    if(!s.lot)rawPending+=s.remaining;
    else if(s.expires ? s.expires>=through : checks.has(s.lot.id+'|'+through))rawStock+=s.remaining;
  }
  const reviewed=new Set([...closed,...forecasts.map(f=>f.date)]);
  const length=Math.round((Date.parse(through+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86400000)+1;
  const uncheckedDays=Math.max(0,length-reviewed.size);
  let firstUnchecked=day;
  while(firstUnchecked<=through && reviewed.has(firstUnchecked))firstUnchecked=offsetDate(firstUnchecked,1);
  return {lines,shortages:[...shortages.values()],needs,forecasts,rawStock,rawPending,lotIssues:[...lotIssues.values()],uncheckedDays,firstUnchecked:uncheckedDays?firstUnchecked:null,closed,holidays};
}
