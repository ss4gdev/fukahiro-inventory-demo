import {uniqueId} from './id.mjs';
import {today, validDate, places, productById, roles, offsetDate} from './domain.mjs';

const listed = state => state.purchasing.orderReviews ?? [];
const unitOf = product => product.unit==='kg'?'g':product.unit;
const qty = n => Number.isSafeInteger(n) && n>=0 && n<=1e9;
const requireValue = (condition,message) => {if(!condition)throw new Error(message);};
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const prefix = (old,next) => Array.isArray(next) && old.length<=next.length && old.every((row,i)=>same(row,next[i]));
const validActor = actor => typeof actor==='string' && actor.length>0 && actor.length<=80;
const validMemo = memo => typeof memo==='string' && memo.length<=240;

export function savedSuggestion(state,site,product,decisionDate=today()) {
  return listed(state).find(r=>r.site===site && r.product===product && r.decisionDate===decisionDate);
}
export function captureSuggestion(state,{site,row,through,uncheckedDays=0},role,at=new Date().toISOString()) {
  const decisionDate=today(new Date(at)), item=productById(row?.product,state.operations);
  requireValue(item && roles[role] && places.some(p=>p.site===site),'提案の品目・拠点・役割を確認してください。');
  const existing=savedSuggestion(state,site,item.id,decisionDate);
  if(existing)return existing;
  requireValue(qty(row.quantity) && row.quantity>0 && validDate(row.firstDate) && validDate(through) && decisionDate<=row.firstDate &&
    row.firstDate<=through && qty(uncheckedDays),'提案の数量・使用日を確認してください。');
  const review={id:uniqueId(),site,product:item.id,name:item.name,unit:unitOf(item),decisionDate,useDate:row.firstDate,through,
    quantity:row.quantity,uncheckedDays,at,actor:roles[role].name,decisions:[],outcomes:[]};
  (state.purchasing.orderReviews??=[]).push(review);
  return review;
}
export function recordOrderDecision(state,id,{kind,reason='',orderId},role,at=new Date().toISOString()) {
  const review=listed(state).find(r=>r.id===id), memo=String(reason).trim();
  requireValue(review && roles[role] && validMemo(memo),'判断理由は240文字以内で入力してください。');
  if(kind==='order'){
    const order=state.purchasing.orders.find(o=>o.id===orderId);
    requireValue(order && order.site===review.site && order.product===review.product && (!order.reviewId || order.reviewId===id),'同じ拠点・品目の実発注を選んでください。');
    requireValue(today(new Date(order.at))>=review.decisionDate,'提案日以降に行った発注を選んでください。');
    if(review.decisions.some(d=>d.orderId===order.id))return;
    order.reviewId=id;
  } else {
    requireValue(kind==='skip' && memo,'見送った理由を入力してください。');
    requireValue(!review.decisions.some(d=>d.kind==='order'),'この提案には発注が記録されています。');
  }
  review.decisions.push({kind,orderId:kind==='order'?orderId:null,reason:memo,at,actor:roles[role].name});
}
function observation(value,label) {
  if(value==null || String(value).trim()==='')return null;
  const n=Number(value);
  requireValue(qty(n),label+'は0以上の整数で入力してください。');
  return n;
}
export function recordOrderOutcome(state,id,input,role,at=new Date().toISOString()){
  const r=listed(state).find(row=>row.id===id);
  requireValue(r && role==='manager','実績の確認はマネージャーが行います。');
  requireValue(today(new Date(at))>=r.useDate,'実績は最初の使用日以降に記録できます。');
  const outcome={shortage:observation(input.shortage,'営業中の欠品量'),leftover:observation(input.leftover,'余り'),waste:observation(input.waste,'廃棄量'),
    memo:String(input.memo??'').trim(),actor:roles[role].name,at};
  requireValue(validMemo(outcome.memo) && (outcome.shortage!=null || outcome.leftover!=null || outcome.waste!=null || outcome.memo),'数量または確認メモを入力してください。');
  r.outcomes.push(outcome);
}
export function orderComparison(state,review){
  const orders=state.purchasing.orders.filter(o=>o.reviewId===review.id);
  const skipped=review.decisions.some(d=>d.kind==='skip');
  const actual=orders.length?orders.reduce((n,o)=>n+o.ordered*o.size,0):skipped?0:null;
  const receipts=orders.flatMap(o=>o.receipts);
  const events=new Map(state.events.map(e=>[e.id,e]));
  return {review,orders,actual,delta:actual==null?null:actual-review.quantity,
    approximate:orders.some(o=>o.unit==='箱'),received:receipts.length?receipts.reduce((n,r)=>n+(events.get(r.eventId)?.qty??0),0):null,
    cancelled:orders.reduce((n,o)=>n+o.cancelled*o.size,0),outcome:review.outcomes.at(-1)??null};
}
export function weeklyOrderReview(state,site,week){
  const end=offsetDate(week,6);
  const rows=listed(state).filter(r=>r.site===site && r.decisionDate>=week && r.decisionDate<=end)
    .sort((a,b)=>a.decisionDate.localeCompare(b.decisionDate)||a.name.localeCompare(b.name,'ja')).map(r=>orderComparison(state,r));
  const totals=new Map();
  for(const {review,actual,approximate,outcome} of rows){
    if(actual==null && !outcome)continue;
    const group=totals.get(review.product)??{name:review.name,unit:review.unit,quantity:0,actual:null,approximate:false,shortage:null,leftover:null,waste:null};
    if(actual!=null){
      group.quantity+=review.quantity;group.actual=(group.actual??0)+actual;group.approximate||=approximate;
    }
    for(const key of ['shortage','leftover','waste']){
      if(outcome?.[key]!=null)group[key]=(group[key]??0)+outcome[key];
    }
    totals.set(review.product,group);
  }
  const unlinked=state.purchasing.orders.filter(o=>{
    const date=today(new Date(o.at));return !o.reviewId && o.site===site && date>=week && date<=end;
  });
  return {rows,totals:[...totals.values()],unlinked,awaiting:rows.filter(r=>r.actual==null).length,
    shortages:rows.filter(r=>r.outcome?.shortage>0).length,excesses:rows.filter(r=>r.outcome?.leftover>0).length,
    wasteCases:rows.filter(r=>r.outcome?.waste>0).length,unreviewed:rows.filter(r=>!r.outcome || ['shortage','leftover','waste'].some(k=>r.outcome[k]==null)).length};
}
export function validOrderReviews(state){
  const records=listed(state), keys=new Set(), ids=new Set(), linked=new Map();
  if(!Array.isArray(records))return false;
  for(const r of records){
    if(!r || !/^[a-zA-Z0-9_-]{1,100}$/.test(r.id) || ids.has(r.id) || !places.some(p=>p.site===r.site) || !validDate(r.decisionDate) ||
      !validDate(r.useDate)||!validDate(r.through)||r.useDate<r.decisionDate||r.through<r.useDate||!Number.isFinite(Date.parse(r.at))||today(new Date(r.at))!==r.decisionDate ||
      !qty(r.quantity)||r.quantity===0||!qty(r.uncheckedDays)||!validActor(r.actor)||typeof r.name!=='string'||!r.name||!Array.isArray(r.decisions)||!Array.isArray(r.outcomes))return false;
    const product=productById(r.product,state.operations),key=[r.site,r.product,r.decisionDate].join('|');
    if(!product || r.unit!==unitOf(product) || keys.has(key))return false;
    keys.add(key);ids.add(r.id);
    for(const d of r.decisions){
      if(!d || !validActor(d.actor)||!validMemo(d.reason)||!Number.isFinite(Date.parse(d.at))||!['skip','order'].includes(d.kind))return false;
      if(d.kind==='skip' && (!d.reason || d.orderId!==null))return false;
      if(d.kind==='order'){
        if(typeof d.orderId!=='string'||linked.has(d.orderId))return false;
        linked.set(d.orderId,r);
      }
    }
    if(!r.outcomes.every(o=>o && validActor(o.actor) && validMemo(o.memo) && Number.isFinite(Date.parse(o.at)) &&
      [o.shortage,o.leftover,o.waste].every(v=>v===null||qty(v))))return false;
  }
  for(const order of state.purchasing.orders){
    const review=linked.get(order.id);
    if(!review && order.reviewId==null)continue;
    if(!review||review.id!==order.reviewId||order.site!==review.site||order.product!==review.product||today(new Date(order.at))<review.decisionDate)return false;
    linked.delete(order.id);
  }
  return linked.size===0;
}
export function orderReviewChangesAllowed(before,after,role){
  const old=listed(before),next=listed(after);
  if(next.length<old.length)return false;
  const nextOrders=new Map(after.purchasing.orders.map(order=>[order.id,order]));
  for(const order of before.purchasing.orders.filter(o=>o.reviewId)){
    const updated=nextOrders.get(order.id);
    if(!updated || !['reviewId','product','site','ordered','unit','size','at','supplier','actor'].every(k=>order[k]===updated[k]))return false;
  }
  for(const [i,previous] of old.entries()){
    const current=next[i];
    const {decisions,outcomes,...snapshot}=previous;
    const {decisions:updated,outcomes:results,...newSnapshot}=current;
    if(!same(snapshot,newSnapshot)||!prefix(decisions,updated)||!prefix(outcomes,results)||(role!=='manager'&&results.length!==outcomes.length))return false;
  }
  return role==='manager'||next.slice(old.length).every(r=>!r.outcomes.length);
}
// This fixture annotates an existing fictitious receipt; it never inserts an extra inventory movement.
export function seedOrderReviewExample(state,day=today()){
  const lot=state.lots.find(l=>l.code==='V02-S02');
  const ev=lot && state.events.find(e=>e.type==='in' && e.lotId===lot.id);
  if(!ev || ev.orderId)return;
  const site=places.find(p=>p.id===lot.placeId).site,at=lot.received+'T07:00:00+09:00';
  const row={product:lot.productId,quantity:1500,firstDate:lot.received};
  const review=captureSuggestion(state,{site,row,through:lot.received},'manager',at);
  const order={id:uniqueId(),product:lot.productId,site,supplier:'market',supplierName:lot.supplier,unit:'g',size:1,ordered:ev.qty,
    received:ev.qty,cancelled:0,due:lot.received,at,actor:roles.manager.name,receipts:[{units:ev.qty,eventId:ev.id,at:ev.at,actor:ev.actor}]};
  state.purchasing.orders.push(order);ev.orderId=order.id;
  recordOrderDecision(state,review.id,{kind:'order',orderId:order.id,reason:'追加の来客を見込んだため（仮）'},'manager',at);
  recordOrderOutcome(state,review.id,{shortage:0,leftover:100,waste:0,memo:'次回は予約の追加を確認する（仮）'},'manager',day+'T08:00:00+09:00');
}
