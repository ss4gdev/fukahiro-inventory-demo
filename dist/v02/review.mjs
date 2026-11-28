import { fuguParts, offsetDate, productById, saturdayBook, today } from './domain.mjs';
import { recordActual, rollingHours, saveSlot, weeklyReceipts } from './operations.mjs';

export function weeklyDifferences(state, week) {
  const end = offsetDate(week,6), book = saturdayBook(state,end);
  const report = state.operations.weeks[week];
  if (!book || !report) return null;
  const receipts=weeklyReceipts(state,week).items;
  const priorReceipts=weeklyReceipts(state,offsetDate(week,-7)).items;
  const price = (rows, id) => {
    let quantity=0, value=0;
    for (const row of rows) if (row.product.id===id && Number.isFinite(row.unitPrice)) {
      quantity+=row.qty; value+=row.qty*row.unitPrice;
    }
    return quantity ? value/quantity : null;
  };
  const events = state.events.map(e=>({...e,date:e.businessDate??today(new Date(e.at))}));
  const discardedPrep=new Map();
  for (const close of state.operations.closes) {
    if (close.date<week || close.date>end) continue;
    for (const row of close.consumption??[]) {
      if (row.excessUse==='waste') discardedPrep.set(row.product,(discardedPrep.get(row.product)??0)+row.excess);
    }
  }
  const rows = report.items.map(item => {
    const product = productById(item.product,state.operations), scale = product.unit==='kg'?1000:1;
    const measured = Math.round(item.qty*scale), expected = book.get(item.product) ?? 0;
    const difference = measured-expected, related = events.filter(e=>e.productId===item.product);
    const thisWeek = related.filter(e=>e.date>=week && e.date<=end);
    const waste = thisWeek.filter(e=>e.type==='out' && e.purpose==='waste').reduce((n,e)=>n+e.qty,discardedPrep.get(item.product)??0);
    const rates = [];
    if (fuguParts(state.operations).some(p=>p.id===item.product)) {
      for (const [mode,label] of [['whole','丸魚から'],['part','部位の加工前後']]) {
        let weight=0, gross=0;
        for (const batch of state.fuguBatches ?? []) {
          const date=today(new Date(batch.at));
          if (batch.mode!==mode || date<week || date>end || (batch.cancelled && today(new Date(batch.cancelled.at))<=end)) continue;
          const line=batch.lines.find(l=>l.partId===item.product);
          if (line) {weight+=line.weight; gross+=batch.gross;}
        }
        if (gross) rates.push({label,rate:100*weight/gross});
      }
    }
    return {product,measured,expected,difference,impact:item.price==null ? null : Math.round(difference*item.price/scale),
      waste, rates, unitPrice:price(receipts,item.product), previousPrice:price(priorReceipts,item.product),
      note:state.purchasing.reviews[week]?.[item.product]};
  });
  return rows.sort((a,b)=>(a.impact==null)-(b.impact==null) || Math.abs(b.impact)-Math.abs(a.impact) || a.product.name.localeCompare(b.product.name,'ja'));
}
export function saveReview(state, week, product, note, role, at=new Date().toISOString()) {
  if (role!=='manager' || !state.operations.weeks[week]?.items.some(i=>i.product===product)) throw new Error('対象週・食材・役割を確認してください。');
  const memo=String(note??'').trim();
  if (!memo || memo.length>240) throw new Error('確認内容を1〜240文字で入力してください。');
  const notes=state.purchasing.reviews[week]??={};
  (notes[product]??=[]).push({memo,at});
}
export function timeMinutes(time) {
  if (time==='24:00') return 1440;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('時刻を正しく入力してください。');
  return Number(time.slice(0,2))*60+Number(time.slice(3));
}
export function setCoverage(ops,id,data,role,day=today()) {
  const source=ops.slots.find(s=>s.id===id);
  if (!source?.staff || (role!=='manager' && source.staff!=='s1')) throw new Error('担当する勤務枠を確認してください。');
  if (!['normal','early','absent'].includes(data.kind)) throw new Error('変更内容を選んでください。');
  if (source.date>day && role!=='manager') throw new Error('予定の変更はマネージャーが登録します。');
  const future=source.date>day || (data.planned===true && role==='manager' && source.actual==null && source.date===day);
  const start=data.kind==='absent'?source.start:data.end;
  let gapMinutes=0, breakMin=0;
  if (data.kind!=='normal') {
    if (data.kind==='early' && (timeMinutes(start)<=timeMinutes(source.start) || timeMinutes(start)>=timeMinutes(source.end))) throw new Error('早上がり時刻は勤務開始と終了の間を選んでください。');
    breakMin=data.kind==='absent'?source.breakMin:Number(data.breakMin??0);
    if (!Number.isInteger(breakMin) || breakMin<0 || breakMin>source.breakMin) throw new Error('補充枠の休憩は元の休憩時間の範囲で入力してください。');
    gapMinutes=timeMinutes(source.end)-timeMinutes(start)-breakMin;
    if (gapMinutes<=0 || gapMinutes>source.duration) throw new Error('補充枠の実働時間と休憩を確認してください。');
  }
  const gap=ops.slots.find(s=>s.coverFor===id);
  const changed=gap && (data.kind==='normal' || gap.start!==start || gap.breakMin!==breakMin);
  if (changed && (gap.staff || gap.actual!=null)) throw new Error('補充枠に担当者がいます。先に補充枠の割り当てを確認してください。');
  if (!future) {
    const worked=data.kind==='absent'?0:Number(data.minutes);
    if (data.minutes==null || String(data.minutes).trim()==='' || !Number.isInteger(worked) || worked<0) throw new Error('実働時間を正しく入力してください。');
    if (data.kind==='early' && worked>timeMinutes(start)-timeMinutes(source.start)) throw new Error('実働が早上がり時刻までの時間を超えています。');
    recordActual(ops,id,worked,day);
  }
  source.coverageKind=data.kind;
  source.plannedMinutes=data.kind==='normal'?source.duration:source.duration-gapMinutes;
  if (data.kind==='normal') {
    if (gap) ops.slots=ops.slots.filter(s=>s.id!==gap.id);
    return;
  }
  if (!gap || changed) {
    const replacement=saveSlot(ops,{id:gap?.id,date:source.date,start,end:source.end,position:source.position,breakMin,staff:''});
    replacement.coverFor=id;
  }
}
export function coverCandidates(ops,slot) {
  return ops.people.map(person=>{
    const time=rollingHours(ops,person.id,slot.date,slot.id);
    const wish=ops.wishes.find(w=>w.staff===person.id && w.date===slot.date);
    const candidatesWish=!wish?'希望未提出':wish.type==='off'?'休み希望':wish.start+'–'+wish.end+' 希望';
    const overlap=ops.slots.some(other=>other.id!==slot.id && other.staff===person.id && other.date===slot.date && other.start<slot.end && slot.start<other.end);
    const unavailable=ops.slots.find(s=>s.id===slot.coverFor)?.staff===person.id?'元の担当者':overlap?'同時間に配置済み':slot.duration>time.remaining?'7日間の上限':'';
    return {person,wish:candidatesWish,skill:person[slot.position],remaining:time.remaining,unavailable};
  });
}
export function assignCover(ops,id,person,role) {
  const slot=ops.slots.find(s=>s.id===id && s.coverFor);
  if (role!=='manager' || !slot || slot.actual!=null) throw new Error('この補充枠の配置を変更できません。');
  if (person) {
    const candidate=coverCandidates(ops,slot).find(c=>c.person.id===person);
    if (!candidate || candidate.unavailable) throw new Error(candidate?.unavailable || '候補者を確認してください。');
  }
  return saveSlot(ops,{...slot,staff:person});
}
