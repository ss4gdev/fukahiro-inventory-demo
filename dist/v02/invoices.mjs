import { uniqueId } from './id.mjs';
import { allProducts, placeById, productById, roles, today, toBase, transact, validDate } from './domain.mjs';
import { pendingUnits, receiveOrder } from './planning.mjs';

const clean=v=>String(v??'').normalize('NFKC').trim();
const compact=v=>clean(v).replace(/\s+/g,'').toLowerCase();
const requireValue=(condition,message)=>{if(!condition)throw new Error(message);};
export const newInvoiceLine=()=>({product:'',place:'',quantity:'',unit:'',price:'',code:'',order:'',boxes:'',expiryType:'不明',expiry:''});

function candidatePrice(details,quantity,product,priceThenAmount) {
  if(!product || !quantity)return '';
  const explicit=details.match(/([\d,]+(?:\.\d+)?)円\/(\d*(?:kg|g|尾|本|パック|箱))/);
  const stated=details.match(/単価[:¥]?([\d,]+(?:\.\d+)?)/);
  const tail=details.slice(quantity.index+quantity[0].length);
  const table=priceThenAmount && tail.match(/^\s*[¥]?([\d,]+(?:\.\d+)?)\s*(?:円)?\s+[¥]?[\d,]+/);
  const value=explicit?.[1]??stated?.[1]??table?.[1];
  if(!value)return '';
  const basis=explicit?.[2]??quantity[2];
  if(!explicit && product.unit==='kg' && basis==='g')return '';
  const divisor=basis.match(/^(\d*)(kg|g|尾|本|パック|箱)$/);
  if(!divisor)return '';
  const [,count,unit]=divisor;
  const mass=product.unit==='kg' && (unit==='kg'||unit==='g');
  if(!mass && product.unit!==unit)return '';
  const price=Number(value.replaceAll(',',''))*(mass&&unit==='g'?1000:1)/(count?Number(count):1);
  return Number.isSafeInteger(price)&&price>=0&&price<=1e9?String(price):'';
}
export function parseSlip(text,ops) {
  const rows=String(text).slice(0,24000).split(/\r?\n/).map(clean).filter(Boolean);
  const catalog=allProducts(ops);
  const draft={supplier:'',number:'',received:'',lines:[]};
  let priceThenAmount=false;
  for(const row of rows) {
    const s=compact(row);
    const number=s.match(/(?:伝票(?:番号|no\.?|no)|納品書(?:番号|no\.?)|^no\.)[:#]?([a-z0-9][a-z0-9_./-]*)/i);
    const date=s.match(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
    const supplier=row.match(/(?:仕\s*入\s*先|発\s*行\s*元)\s*[:：]?\s*(.+)/);
    if(number)draft.number=number[1].toUpperCase();
    if(supplier)draft.supplier=supplier[1].replace(/\s+/g,'').slice(0,60);
    if(date && !draft.received){const iso=[date[1],date[2].padStart(2,'0'),date[3].padStart(2,'0')].join('-');if(validDate(iso))draft.received=iso;}
    if(number||supplier||date)continue;
    if(s.includes('数量') && s.includes('単価')){priceThenAmount=/数量.*単価.*金額/.test(s);continue;}
    const item=catalog.find(p=>s.includes(compact(p.code))) ?? catalog.find(p=>s.includes(compact(p.name).replace(/\(仮\)$/,'')));
    // Preserve numeric column boundaries and join OCR spaces inside Japanese words.
    const normalized=row.toLowerCase().replace(/(?<=\d)\s+(?=\d)/g,'|').replace(/\s+/g,'').replaceAll('|',' ');
    const details=item?normalized.replace(compact(item.code),' '):normalized;
    const qty=details.match(/([\d,]+(?:\.\d+)?)(kg|g|パック|尾|本)/i);
    if(!item && !qty)continue;
    const line=newInvoiceLine();
    Object.assign(line,{product:item?.id??'',quantity:qty?.[1].replaceAll(',','')??'',unit:qty?.[2]??'',price:candidatePrice(details,qty,item,priceThenAmount),source:row.slice(0,220)});
    draft.lines.push(line);
  }
  return draft;
}
function checkHeader(state,draft) {
  requireValue(Object.hasOwn(roles,draft.role),'記録者を確認してください。');
  requireValue(draft.supplier && draft.supplier.length<=60 && draft.number && draft.number.length<=64,'仕入先と伝票番号を確認してください。');
  requireValue(validDate(draft.received) && draft.received<=today(),'実際の入荷日を本日までの日付で入力してください。');
  requireValue(!draft.fingerprint || /^[a-f0-9]{64}$/.test(draft.fingerprint),'写真を選び直してください。');
  requireValue(draft.lines.length>0 && draft.lines.length<=50,'伝票の明細は1〜50行で登録してください。');
  const invoices=state.purchasing.invoices??[];
  const prior=invoices.find(v=>v.id===draft.id);
  requireValue(prior?.status!=='confirmed','この伝票はすでに入庫済みです。');
  const duplicate=invoices.find(v=>v.id!==draft.id && ((compact(v.supplier)===compact(draft.supplier) && compact(v.number)===compact(draft.number)) || (draft.fingerprint && v.fingerprint===draft.fingerprint)));
  requireValue(!duplicate,duplicate?.status==='draft'?'同じ伝票の下書きがあります。「保存した伝票」から開いてください。':'同じ伝票がすでに入庫されています。');
}
export function saveInvoice(state,input,role,confirm=false,at=new Date().toISOString()) {
  const draft={id:input.id||uniqueId(),supplier:clean(input.supplier),number:clean(input.number),received:input.received,
    fingerprint:input.fingerprint||'',lines:structuredClone(input.lines),role,at,status:confirm?'confirmed':'draft'};
  checkHeader(state,draft);
  let next=structuredClone(state);
  if(confirm)for(const [i,line] of draft.lines.entries()){
    try{
      const product=productById(line.product,state.operations);
      requireValue(product && placeById(line.place),'品目と保管場所を選んでください。');
      const amount=toBase(line.quantity,line.unit,product);
      requireValue(line.order,'対応する発注、または「発注なし」を選んでください。');
      const price=clean(line.price)===''?null:Number(line.price);
      requireValue(price===null || (Number.isSafeInteger(price) && price>=0 && price<=1e9),'単価を0円以上の整数で入力してください。');
      requireValue(line.expiryType==='不明' || (validDate(line.expiry) && line.expiry>=draft.received),'期限日は実際の入荷日以降で入力してください。');
      if(line.order==='none') {
        next=transact(next,{type:'in',productId:line.product,placeId:line.place,code:line.code,quantity:line.quantity,unit:line.unit,
          received:draft.received,expiryType:line.expiryType,expiry:line.expiry,supplier:draft.supplier,memo:'伝票 '+draft.number},role,at);
        next.events.at(-1).unitPrice=price;
      } else {
        const order=next.purchasing.orders.find(o=>o.id===line.order);
        requireValue(order && order.product===line.product && pendingUnits(order)>0 && compact(order.supplierName)===compact(draft.supplier),'品目・仕入先が一致する未検収の発注を選んでください。');
        next=receiveOrder(next,order.id,{place:line.place,code:line.code,price,units:order.unit==='箱'?line.boxes:amount,
          actual:amount,received:draft.received,expiryType:line.expiryType,expiry:line.expiry},role,at);
      }
      const event=next.events.at(-1);
      event.invoiceId=draft.id;
      line.eventId=event.id;
    } catch(e) {throw new Error((i+1)+'行目　'+e.message);}
  }
  const invoices=next.purchasing.invoices??=[];
  const index=invoices.findIndex(v=>v.id===draft.id);
  if(index<0)invoices.push(draft);else invoices[index]=draft;
  return next;
}
export function validInvoices(state) {
  const invoices=state.purchasing.invoices;
  if(invoices===undefined)return state.events.every(e=>!e.invoiceId);
  if(!Array.isArray(invoices))return false;
  const ids=new Set(),keys=new Set(),images=new Set(),linked=new Set(),events=new Map(state.events.map(e=>[e.id,e]));
  for(const i of invoices) {
    const key=JSON.stringify([compact(i.supplier),compact(i.number)]);
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(i.id) || ids.has(i.id) || keys.has(key) || !['draft','confirmed'].includes(i.status) ||
       !Object.hasOwn(roles,i.role) || !validDate(i.received) || !Number.isFinite(Date.parse(i.at)) ||
       typeof i.supplier!=='string' || !i.supplier.trim() || i.supplier.length>60 || typeof i.number!=='string' || !i.number.trim() || i.number.length>64 ||
       (i.fingerprint && (!/^[0-9a-f]{64}$/.test(i.fingerprint) || images.has(i.fingerprint))) ||
       !Array.isArray(i.lines) || !i.lines.length || i.lines.length>50)return false;
    ids.add(i.id); keys.add(key);if(i.fingerprint)images.add(i.fingerprint);
    for(const line of i.lines){
      if(!line || typeof line!=='object' || Object.values(line).some(v=>typeof v!=='string'||v.length>240))return false;
      if(i.status==='draft'){if(line.eventId)return false;continue;}
      const event=events.get(line.eventId);
      if(linked.has(line.eventId) || event?.type!=='in'||event.invoiceId!==i.id || event.productId!==line.product || event.placeId!==line.place ||
        (event.orderId??'none')!==line.order)return false;
      linked.add(line.eventId);
    }
  }
  return state.events.every(e=>!e.invoiceId||linked.has(e.id));
}
