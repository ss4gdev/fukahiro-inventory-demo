import { uniqueId } from './id.mjs';
import { validateSalesImportForClose } from './sales-import.mjs';
import { offsetDate, validDate, today, products, allProducts, recipeProducts, productById, places } from './domain.mjs';

export const positions = { hall: 'ホール', kitchen: '厨房' };
export const references = { open: '空いている枠', wishes: '勤務希望', skills: 'ポジション別スキル', hours: '連続7日間の追加可能時間' };
export const rollingLimit = 28 * 60;
export const firstStaff = 's1';
export const weekOf = date => offsetDate(date, -new Date(date + 'T00:00:00Z').getUTCDay());
export const lastWeek = date => offsetDate(weekOf(date), -7);
const fail = message => { throw new Error(message); };
function number(value, label, max, whole = false) {
  const n = Number(value);
  if (value == null || String(value).trim() === '' || !Number.isFinite(n) || n < 0 || n > max || (whole && !Number.isInteger(n))) fail(label + 'を正しく入力してください。');
  return n;
}
function minutes(time) {
  if (time === '24:00') return 1440;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('時刻を正しく入力してください。');
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}
function interval(date, start, end) {
  if (!validDate(date)) fail('日付を選んでください。');
  const duration = minutes(end) - minutes(start);
  if (duration <= 0) fail('終了は開始より後にしてください。日をまたぐ勤務は日付ごとに分けて登録できます。');
  return duration;
}
export function hoursText(mins) {
  const abs = Math.abs(mins);
  return (mins < 0 ? '−' : '') + (abs >= 60 || !abs ? Math.floor(abs / 60) + '時間' : '') + (abs % 60 ? abs % 60 + '分' : '');
}
export function rollingHours(ops, staff, date, exceptId = '') {
  const first = offsetDate(date, -6), last = offsetDate(date, 6);
  const nearby = ops.slots.filter(s => s.staff === staff && s.id !== exceptId && s.date >= first && s.date <= last);
  // A shift changes exactly the seven windows containing its date, including those ending later.
  let busiest;
  for (let i = 0; i < 7; i++) {
    const start = offsetDate(first, i), end = offsetDate(date, i);
    let actual = 0, planned = 0;
    for (const slot of nearby) {
      if (slot.date < start || slot.date > end) continue;
      if (slot.actual == null) planned += slot.plannedMinutes ?? slot.duration;
      else actual += slot.actual;
    }
    const total = actual + planned;
    if (!busiest || total > busiest.total) {
      busiest = { start, end, actual, planned, total, remaining:Math.max(0, rollingLimit - 1 - total) };
    }
  }
  return busiest;
}
export function savePerson(ops, input) {
  const name = String(input.name || '').trim();
  if (!name || name.length > 40) fail('氏名を1〜40文字で入力してください。');
  const person = { id: input.id || uniqueId(), name };
  for (const position of Object.keys(positions)) {
    person[position] = number(input[position], '能力値', 3, true);
    if (person[position] < 1) fail('能力値は1〜3で入力してください。');
  }
  const index = ops.people.findIndex(p => p.id === person.id);
  if (index === -1) ops.people.push(person);
  else Object.assign(ops.people[index], person);
}
export function saveSlot(ops, input) {
  const old = ops.slots.find(s => s.id === input.id);
  if (old && old.actual != null) fail('実働を登録した枠は、実働時間から修正してください。');
  const duration = interval(input.date, input.start, input.end) - number(input.breakMin, '休憩時間', 1440, true);
  if (duration <= 0) fail('休憩を除いた勤務時間は1分以上必要です。');
  if (!Object.hasOwn(positions, input.position)) fail('ポジションを選んでください。');
  const staff = input.staff || '';
  if (staff) {
    const person = ops.people.find(p => p.id === staff);
    if (!person) fail('担当者を選んでください。');
    if (ops.slots.some(s => s.id !== old?.id && s.staff === staff && s.date === input.date && s.start < input.end && input.start < s.end)) fail('この担当者は同じ時間帯に別の枠が入っています。');
    const window = rollingHours(ops, staff, input.date, old?.id);
    if (duration > window.remaining) {
      fail(`${window.start} 〜 ${window.end}の合計が${hoursText(window.total + duration)}になります。連続7日間で28時間未満になるよう、時間か担当者を変更してください。`);
    }
  }
  const record = { id: old?.id || uniqueId(), date: input.date, start: input.start, end: input.end, breakMin: Number(input.breakMin), position: input.position, staff, duration, actual: null };
  if (old) {
    Object.assign(old, record);
    if (old.coverageKind==='normal') old.plannedMinutes=duration;
  }
  else ops.slots.push(record);
  return record;
}
export function recordActual(ops, id, value, day = today()) {
  const slot = ops.slots.find(s => s.id === id);
  if (!slot?.staff || slot.date > day) fail('実働は担当者が決まった当日以前の枠に入力できます。');
  const actual = number(value, '休憩を除く実働時間', 1440, true);
  const other = ops.slots.filter(s => s.id !== id && s.date === slot.date && s.staff === slot.staff).reduce((total, s) => total + (s.actual || 0), 0);
  if (actual + other > 1440) fail('1日の実働合計が24時間を超えます。');
  slot.actual = actual;
}
export function saveWish(ops, input) {
  if (!ops.people.some(p => p.id === input.staff) || !validDate(input.date) || !['work','off','clear'].includes(input.type)) fail('担当者・日付・希望を選んでください。');
  if (input.type === 'work') interval(input.date, input.start, input.end);
  ops.wishes = ops.wishes.filter(w => w.staff !== input.staff || w.date !== input.date);
  if (input.type !== 'clear') ops.wishes.push({ staff: input.staff, date: input.date, type: input.type, start: input.start, end: input.end });
}
export const baseUnits = p => p.unit === 'kg' ? 'g' : p.unit;
const scale = p => p.unit === 'kg' ? 1000 : 1;
export function saveRecipe(ops, input) {
  const name = String(input.name || '').trim();
  if (!name || name.length > 60) fail('メニュー名を1〜60文字で入力してください。');
  const lines = recipeProducts(ops).map(p => ({ product: p.id, base: number(input[p.id] || 0, p.name + 'の分量', 1000000, true) })).filter(row => row.base > 0);
  if (!lines.length) fail('食材を1種類以上入力してください。');
  const recipe = { id: input.id || uniqueId(), name, lines };
  const index = ops.recipes.findIndex(r => r.id === recipe.id);
  if (index >= 0) ops.recipes[index] = recipe;
  else ops.recipes.push(recipe);
}
function prepForDay(state,site,date) {
  const events=state.events.filter(ev=>ev.type==='out' && !ev.fromClose &&
    places.find(p=>p.id===ev.placeId)?.site===site && (ev.businessDate || today(new Date(ev.at)))===date);
  const carried=new Map();
  for(const entry of state.operations.closes) {
    if(entry.site!==site)continue;
    for(const row of entry.consumption??[]) if(row.carryTo===date) {
      carried.set(row.product,(carried.get(row.product)||0)+row.excess);
    }
  }
  return {events,carried};
}
export function plannedPrepCredits(state,site,date) {
  if(state.operations.closes.some(c=>c.site===site&&c.date===date)) return new Map();
  const {events,carried}=prepForDay(state,site,date);
  for(const ev of events) if(ev.purpose==='prep')carried.set(ev.productId,(carried.get(ev.productId)||0)+ev.qty);
  return carried;
}
export function consumptionPreview(state,input) {
  const ops = state.operations;
  const need = new Map(), sales = [];
  for (const recipe of ops.recipes) {
    const count = number(input[recipe.id] || 0, recipe.name + 'の販売数', 100000, true);
    if (!count) continue;
    const unitCost = recipe.lines.reduce((sum, line) => {
      const p = productById(line.product, ops), price = ops.prices[line.product];
      if (!Number.isFinite(price)) fail(p.name + 'の計算単価を「レシピ・単価」で設定してください。');
      return sum + line.base / scale(p) * price;
    }, 0);
    sales.push({ name: recipe.name, count, unitCost });
    for (const line of recipe.lines) need.set(line.product, (need.get(line.product) || 0) + count * line.base);
  }
  const {events,carried}=prepForDay(state,input.site,input.date);
  const legacy=events.filter(ev=>!ev.purpose || ev.purpose==='use');
  const prep=events.filter(ev=>ev.purpose==='prep' || (legacy.includes(ev) && input.legacy?.[ev.id]==='prep'));
  const ids=new Set([...need.keys(),...carried.keys(),...prep.map(ev=>ev.productId)]);
  const rows=[...ids].map(product=>{
    const records=prep.filter(ev=>ev.productId===product);
    const prepared=records.reduce((sum,ev)=>sum+ev.qty,0);
    const carryIn=carried.get(product)||0, required=need.get(product)||0;
    const credited=Math.min(required,prepared+carryIn);
    return {product,required,prepared,carryIn,credited,additional:required-credited,excess:prepared+carryIn-credited,prepEvents:records.map(ev=>ev.id)};
  });
  return {sales,rows,legacy};
}
export function closeDay(state, input, dateNow = today(), postedAt = new Date().toISOString()) {
  const ops = state.operations;
  if (!validDate(input.date) || input.date > dateNow) fail('営業日は本日以前を選んでください。');
  if (!places.some(p => p.site === input.site)) fail('拠点を選んでください。');
  if (ops.closes.some(c => c.date === input.date && c.site === input.site)) fail('この営業日・拠点は反映済みです。');
  if (businessDayStatus(ops,input.site,input.date)==='holiday') fail('休業登録を解除してから営業締めを入力してください。');
  validateSalesImportForClose(ops,input);
  const {sales,rows,legacy}=consumptionPreview(state,input);
  if(legacy.some(ev=>!['prep','other'].includes(input.legacy?.[ev.id])))fail('旧形式の出庫ごとに、販売分の仕込みか、その他の使用かを確認してください。');
  const deductions=[];
  for (const row of rows) {
    const id=row.product;
    if(row.excess){
      const choice=input.leftovers?.[id], name=productById(id,ops).name;
      if(choice?.action==='carry'){
        if(!validDate(choice.date) || choice.date<=input.date || businessDayStatus(ops,input.site,choice.date)!=='pending')fail(name+'の繰越先に、未締めの翌日以降の営業日を指定してください。');
        row.carryTo=choice.date;
      }else if(['waste','meal','other'].includes(choice?.action) && typeof choice.note==='string' && choice.note.trim() && choice.note.trim().length<=120) {
        row.excessUse=choice.action;
        row.excessNote=choice.note.trim();
      }else fail(name+'の仕込み残の繰越先または使途を確認してください。');
    }
    let remaining = row.additional;
    const lots = state.lots.filter(lot => lot.productId === id && lot.qty > 0 && lot.received <= input.date && places.find(p => p.id === lot.placeId)?.site === input.site)
      .sort((a,b) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.received.localeCompare(b.received));
    for (const lot of lots) {
      const qty = Math.min(remaining, lot.qty);
      if (qty) deductions.push({ lot, qty });
      remaining -= qty;
      if (!remaining) break;
    }
    if (remaining) fail(productById(id, ops).name + 'の在庫が不足しています。入荷または販売数を確認してください。');
  }
  for (const { lot, qty } of deductions) {
    state.events.push({ id: uniqueId(), type: 'out', lotId: lot.id, productId: lot.productId, placeId: lot.placeId, qty, originalQty: qty, before: lot.qty, after: lot.qty - qty, actor: 'マネージャー', role: 'manager', at: postedAt, memo: input.date + ' 営業締め', fromClose: true, businessDate:input.date });
    lot.qty -= qty;
  }
  ops.closes.push({ date: input.date, site: input.site, sales, consumption:rows, legacyReviewed:legacy.map(ev=>({id:ev.id,as:input.legacy[ev.id]})),
    ...(input.salesImport ? {salesImport:structuredClone(input.salesImport)} : {}) });
}
export function countProducts(state, week) {
  const end = offsetDate(week, 6);
  const ids = new Set(products.map(p => p.id));
  for (const item of state.operations.weeks[week]?.items ?? []) ids.add(item.product);
  for (const lot of state.lots) if (lot.received <= end) ids.add(lot.productId);
  return allProducts(state.operations).filter(p => ids.has(p.id));
}
export function saveWeek(ops, week, input, counted) {
  if (!validDate(week) || weekOf(week) !== week) fail('対象週を確認してください。');
  const opening = number(input.opening, '期首在庫額', 1e10);
  const purchases = number(input.purchases, '仕入合計額', 1e10);
  const revenue = number(input.revenue, '売上合計額', 1e10);
  const itemsToValue = counted ?? allProducts(ops).filter(p => products.includes(p) ||
    Object.hasOwn(input,'qty-' + p.id) || ops.weeks[week]?.items.some(item => item.product === p.id));
  const items = itemsToValue.map(p => {
    const qty = number(input['qty-' + p.id], p.name + 'の棚卸数量', 1e6);
    if (Math.abs(qty * scale(p) - Math.round(qty * scale(p))) > 1e-7) fail(p.name + 'の数量単位を確認してください。');
    const rawPrice = input['price-' + p.id];
    const price = !qty && String(rawPrice ?? '').trim() === '' ? null : number(rawPrice, p.name + 'の棚卸単価', 1e8);
    return { product: p.id, qty, price };
  });
  const closing = Math.round(items.reduce((sum, item) => sum + item.qty * item.price, 0));
  if (closing > opening + purchases) fail('期末在庫額が期首在庫額と仕入額の合計を超えています。入力を確認してください。');
  ops.weeks[week] = { opening, purchases, revenue, items, closing };
}
export function weekTotals(ops, week) {
  const end = offsetDate(week, 6);
  const entries = ops.closes.filter(c => c.date >= week && c.date <= end);
  const theory = Math.round(entries.flatMap(c => c.sales).reduce((sum, sale) => sum + sale.count * sale.unitCost, 0));
  const report = ops.weeks[week];
  return { theory, days: new Set(entries.map(c => c.date)).size, actual: report ? report.opening + report.purchases - report.closing : null };
}

export function businessDayStatus(ops,site,date) {
  if (ops.closes.some(c=>c.site===site && c.date===date)) return 'closed';
  if (ops.holidays?.some(c=>c.site===site && c.date===date)) return 'holiday';
  return 'pending';
}

export function setBusinessHoliday(state,site,date,closed,role,day=today()) {
  const ops=state.operations;
  if (role!=='manager') fail('休業の登録と解除はマネージャーが行います。');
  if (!validDate(date) || date>day || !places.some(p=>p.site===site)) fail('本日以前の日付と拠点を選んでください。');
  const status=businessDayStatus(ops,site,date);
  if (status==='closed') fail('販売数を締めた日は休業に変更できません。');
  if (closed && plannedPrepCredits(state,site,date).size) fail('未精算の仕込みがあります。営業締めで使用量と繰越を確認してください。');
  if (closed && status!=='holiday') (ops.holidays??=[]).push({site,date});
  if (!closed && status==='holiday') ops.holidays=ops.holidays.filter(h=>h.date!==date || h.site!==site);
}

export function weeklyCloseCoverage(ops,week,day=today()) {
  const sites=[...new Set(places.map(p=>p.site))];
  const stores=sites.map(site=>({
    site, days:Array.from({length:7},(_,i)=>{
      const date=offsetDate(week,i);
      return {date,status:businessDayStatus(ops,site,date)};
    })
  }));
  const pending=stores.flatMap(s=>s.days).filter(d=>d.status==='pending').length;
  return {stores,pending,complete:pending===0 && offsetDate(week,6)<day};
}

export function weeklyReceipts(state,week) {
  const end=offsetDate(week,6), lots=new Map(state.lots.map(l=>[l.id,l]));
  const items=[];
  let total=0, unpriced=0;
  for(const receipt of state.events) {
    if (receipt.type!=='in') continue;
    const lot=lots.get(receipt.lotId);
    if (!lot || lot.received<week || lot.received>end) continue;
    const p=productById(receipt.productId,state.operations);
    const amount=Number.isFinite(receipt.unitPrice)?Math.round(receipt.qty*receipt.unitPrice/scale(p)):null;
    if (amount===null) unpriced++; else total+=amount;
    items.push({id:receipt.id,product:p,date:lot.received,lot:lot.code,qty:receipt.qty,unitPrice:receipt.unitPrice,amount});
  }
  items.sort((a,b)=>a.date.localeCompare(b.date) || a.lot.localeCompare(b.lot));
  return {items,total,unpriced,canApply:items.length>0 && unpriced===0};
}

export function priceMissingReceipt(state,week,id,price,role) {
  if (role!=='manager') fail('入荷単価の登録はマネージャーが行います。');
  const item=weeklyReceipts(state,week).items.find(r=>r.id===id);
  if (!item || item.amount!==null) fail('対象週の単価未入力の明細を選んでください。');
  const value=number(price,'入荷単価',1e9,true);
  state.events.find(r=>r.id===id).unitPrice=value;
}
export function initialOperations(day = today()) {
  const week = weekOf(day), previous = lastWeek(day);
  const people = [
    { id:firstStaff, name:'花子', hall:3, kitchen:1 },
    { id:'s2', name:'佐藤', hall:2, kitchen:3 },
    { id:'s3', name:'田中', hall:1, kitchen:2 }
  ];
  const ops = { people, slots:[], wishes:[], layout:Object.keys(references), hidden:[], recipes:[], prices:{fugu:3400,scallop:2800,crab:4200,set:900,ponzu:340,aji:210}, closes:[], weeks:{} };
  for (let i=0; i<7; i++) {
    const date = offsetDate(week, i);
    for (const [position, staff] of [['hall', i % 3 === 0 ? '' : firstStaff], ['kitchen', i % 2 === 0 ? 's2' : '']]) {
      const slot = saveSlot(ops, { date, position, start:'17:00', end:'21:00', breakMin:0, staff });
      if (staff && date < day) slot.actual = i % 2 === 0 ? 210 : 240;
    }
    saveWish(ops, { staff:'s3', date, type:i === 1 ? 'off' : 'work', start:'16:00', end:'22:00' });
  }
  saveRecipe(ops, { id:'sashimi', name:'ふぐとほたての刺身', fugu:60, scallop:30 });
  saveRecipe(ops, { id:'hotpot', name:'ふぐ鍋セット', set:1 });
  for (let i=0; i<7; i++) {
    const date = offsetDate(previous,i);
    ops.closes.push({ date, site:places[0].site, sales:[{name:'ふぐとほたての刺身',count:12+i,unitCost:288},{name:'ふぐ鍋セット',count:3,unitCost:900}] });
    ops.closes.push({ date, site:places[2].site, sales:[{name:'ふぐとほたての刺身',count:4+i,unitCost:288}] });
  }
  const report = { opening:24000, purchases:58000, revenue:165000 };
  for (const p of products) {
    report['qty-' + p.id] = p.unit === 'kg' ? 1.5 : 2;
    report['price-' + p.id] = ops.prices[p.id];
  }
  saveWeek(ops, previous, report);
  return ops;
}
