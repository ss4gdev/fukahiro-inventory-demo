import { productById } from './domain.mjs';

const demand = (ok,message) => { if(!ok) throw new Error(message); };
const amountOK = n=>Number.isSafeInteger(n) && n>=0 && n<=1e11;
const confirmed = state=>(state.fuguBatches??[]).filter(b=>!b.cancelled && b.costAllocation);
const roundRatio = (n,m,d)=>Number((BigInt(n)*BigInt(m)*2n+BigInt(d))/(2n*BigInt(d)));
export function sourceLotCost(state,batch) {
  const source=state.lots.find(l=>l.id===batch.sourceId);
  demand(source && source.receivedQty>0,'元ロットの入荷重量が設定されていません。');
  const receipt=state.events.find(e=>e.type==='in' && e.lotId===source.id);
  const invoice=receipt?.invoiceId?state.purchasing?.invoices?.find(i=>i.id===receipt.invoiceId):null;
  const entered=receipt?.unitPrice;
  const actual=Number.isSafeInteger(entered) && entered>=0 ? roundRatio(source.receivedQty,entered,1000) : null;
  const prior=confirmed(state).find(b=>b.sourceId===source.id)?.costAllocation;
  return {source,invoiceNumber:invoice?.number,amount:prior?.sourceAmount??actual,grams:source.receivedQty,
    label:prior?'同じ丸魚ロットで確定済み':actual!==null?'検収単価 × 入荷重量':'ロットの仕入額を入力',
    changed:!!prior && (prior.sourceGrams!==source.receivedQty || (actual!==null && prior.sourceAmount!==actual))};
}
function factorValue(input) {
  const raw=String(input??'').trim();
  demand(/^\d{1,3}(?:\.\d{1,2})?$/.test(raw),'部位ごとの係数を0〜999.99で入力してください（小数2桁まで）。');
  return Math.round(Number(raw)*100);
}
export function allocationPreview(state,batchId,data) {
  const batch=state.fuguBatches?.find(b=>b.id===batchId);
  demand(batch && batch.mode==='whole' && !batch.cancelled,'有効な丸魚の加工履歴を選んでください。');
  const source=sourceLotCost(state,batch);
  demand(!source.changed,'確定後に元ロットの仕入額または入荷重量が変わりました。納品記録と確定済みの配賦を確認してください。');
  const raw=String(data.sourceAmount??'').trim();
  demand(source.amount!==null || /^\d+$/.test(raw),'元ロット全量の仕入額を整数円で入力してください。');
  const sourceAmount=source.amount??Number(raw);
  demand(amountOK(sourceAmount),'仕入額の桁数を確認してください。');
  demand(data.method==='weight' || data.method==='factor','配賦方式を選んでください。');
  const previous=confirmed(state).filter(b=>b.id!==batchId && b.sourceId===batch.sourceId);
  const priorGrams=previous.reduce((sum,b)=>sum+b.gross,0);
  const priorYen=previous.reduce((sum,b)=>sum+b.costAllocation.amount,0);
  demand(priorGrams+batch.gross<=source.grams && priorYen<=sourceAmount,'元ロットの重量・仕入額と配賦履歴を確認してください。');
  const amount=Math.max(0,roundRatio(sourceAmount,priorGrams+batch.gross,source.grams)-priorYen);
  const rows=batch.lines.filter(line=>line.weight>0).map(line=>{
    const basis=data.method==='weight'?100:factorValue(data.factors?.[line.partId]);
    return {partId:line.partId,lotId:line.lotId,weight:line.weight,factor:basis/100,score:BigInt(line.weight)*BigInt(basis)};
  });
  const totalScore=rows.reduce((sum,row)=>sum+row.score,0n);
  demand(totalScore>0n,'正の加工後重量と係数を持つ部位が必要です。');
  for(const row of rows){
    const share=BigInt(amount)*row.score;
    row.yen=Number(share/totalScore);row.remainder=share%totalScore;
  }
  const extra=amount-rows.reduce((sum,row)=>sum+row.yen,0);
  const byRemainder=[...rows].sort((a,b)=>a.remainder>b.remainder?-1:a.remainder<b.remainder?1:0);
  for(let i=0;i<extra;i++)byRemainder[i].yen++;
  const lines=rows.map(({partId,lotId,weight,factor,yen})=>({partId,lotId,weight,factor,yen,price:roundRatio(yen,1000,weight)}));
  return {method:data.method,sourceGrams:source.grams,sourceAmount,gross:batch.gross,amount,lines};
}
export function confirmAllocation(state,id,data,role,at=new Date().toISOString()) {
  demand(role==='manager','配賦の確定はマネージャーが行います。');
  const batch=state.fuguBatches?.find(b=>b.id===id);
  demand(!batch?.costAllocation,'この加工の部位原価は確定済みです。');
  const preview=allocationPreview(state,id,data);
  batch.costAllocation={...preview,at};
}
export function recipeCostExample(ops,recipe,allocation) {
  const costs=new Map(allocation.lines.map(row=>[row.partId,row.price]));
  const lines=recipe.lines.map(row=>{
    const product=productById(row.product,ops);
    const allocated=costs.has(row.product),price=allocated?costs.get(row.product):ops.prices[row.product];
    const cost=Number.isFinite(price)?row.base*price/(product.unit==='kg'?1000:1):null;
    return {id:row.product,product,base:row.base,allocated,cost,price};
  });
  return {lines,total:lines.some(line=>line.cost===null)?null:lines.reduce((sum,line)=>sum+line.cost,0)};
}
export function adoptRecipePrices(state,id,role,at=new Date().toISOString()) {
  demand(role==='manager','レシピ単価の採用はマネージャーが行います。');
  const b=state.fuguBatches?.find(b=>b.id===id),a=b?.costAllocation;
  demand(b && !b.cancelled && a && !a.adoptedAt,'未採用の確定済み配賦を選んでください。');
  demand(!sourceLotCost(state,b).changed,'元ロットの仕入額または重量が変更されています。');
  demand(a.lines.every(row=>amountOK(row.price) && row.price<=1e8),'レシピの計算単価の上限を超えています。仕入額を確認してください。');
  for(const row of a.lines) state.operations.prices[row.partId]=row.price;
  a.adoptedAt=at;
}
export function validCostAllocations(state) {
  const sourceGroups=new Map();
  return (state.fuguBatches??[]).every(b=>{
    const a=b.costAllocation;
    if(a===undefined)return true;
    if(!a || b.mode!=='whole' || !['weight','factor'].includes(a.method) || !amountOK(a.sourceAmount) || !amountOK(a.amount)
      || a.amount>a.sourceAmount || a.gross!==b.gross || !Number.isSafeInteger(a.sourceGrams) || a.sourceGrams<a.gross
      || !Number.isFinite(Date.parse(a.at)) || (a.adoptedAt!==undefined&&!Number.isFinite(Date.parse(a.adoptedAt))) || !Array.isArray(a.lines))return false;
    const child=b.lines.filter(row=>row.weight>0);
    const linesOK=a.lines.length>0 && a.lines.length===child.length && a.lines.every((row,i)=>row && row.partId===child[i].partId && row.lotId===child[i].lotId &&
      row.weight===child[i].weight && Number.isSafeInteger(row.weight) && row.weight>0 && Number.isFinite(row.factor) && row.factor>=0 && row.factor<=999.99 &&
      Math.round(row.factor*100)/100===row.factor && (a.method!=='weight'||row.factor===1) && amountOK(row.yen) && row.price===roundRatio(row.yen,1000,row.weight));
    if(!linesOK || !a.lines.some(row=>row.factor>0) || a.lines.reduce((sum,row)=>sum+row.yen,0)!==a.amount)return false;
    if(b.cancelled)return true;
    const group=sourceGroups.get(b.sourceId)??{grams:0,yen:0,sourceGrams:a.sourceGrams,sourceAmount:a.sourceAmount};
    group.grams+=a.gross;
    group.yen+=a.amount;
    sourceGroups.set(b.sourceId,group);
    return group.sourceGrams===a.sourceGrams && group.sourceAmount===a.sourceAmount && group.grams<=a.sourceGrams && group.yen<=a.sourceAmount;
  });
}
