import { uniqueId } from './id.mjs';
import { allProducts, places, offsetDate, today, productById, wholeFugu, validDate, roles } from './domain.mjs';
import { baseUnit, changePending, deadlineText, orderCalendar, orderStatus, pendingUnits, placeOrder, purchasePlan, receiveOrder, saveForecast, saveNeed, saveSupplier, setLotCheck, sites } from './planning.mjs';
import { lastWeek, weekOf } from './operations.mjs';
import { captureSuggestion, recordOrderDecision, recordOrderOutcome, savedSuggestion, weeklyOrderReview } from './order-review.mjs';

export const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const h=escapeHtml;
const nf=new Intl.NumberFormat('ja-JP',{maximumFractionDigits:3});
const pair=(key,label)=>[key,label];
const choices=(items,active)=>items.map(([key,label])=>`<option value="${h(key)}" ${key===active?'selected':''}>${h(label)}</option>`).join('');
const select=(name,label,items,active)=>`<label class="field">${h(label)}<select name="${name}">${choices(items,active)}</select></label>`;
const input=(name,label,value,attrs='')=>`<label class="field">${h(label)}<input name="${name}" value="${h(value)}" ${attrs}></label>`;
const btn=(action,label,id='',primary=false)=>`<button type="button" class="button ${primary?'primary':'outline'}" data-order="${action}" data-key="${h(id)}">${h(label)}</button>`;
const panel=(title,body,action='')=>`<section class="panel order-panel"><div class="op-title"><h2>${title}</h2>${action}</div>${body}</section>`;
const msg=s=>`<p class="op-note">${h(s)}</p>`;
const numberAttrs='type="number" min="1" max="1000000000" step="1" inputmode="numeric" required';
const dayName='日月火水木金土';
const stamp=value=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
const fresh=()=>({section:'plan',site:sites[0],through:offsetDate(today(),1),supplier:'all',showClosed:false,reviewWeek:lastWeek(today())});
let view=fresh();
export function resetPurchasingView(){ view=fresh(); }
export function showPendingOrders(site) {
  view.section='orders';
  view.showClosed=false;
  if(sites.includes(site))view.site=site;
}
const sections=[['plan','発注候補'],['orders','発注・検収'],['needs','予約・必要量'],['review','週の振り返り'],['suppliers','仕入先']];
const mass=(n,p)=>p.unit==='kg'?`${nf.format(n/1000)} kg（${nf.format(n)} g）`:`${nf.format(n)} ${p.unit}`;
const units=(n,o)=>`${nf.format(n)} ${o.unit}`;

export function renderPurchasing({page,state,role,commit,render,openDialog,toast,showFormError}) {
  const records=state.purchasing, day=today(), catalog=allProducts(state.operations);
  const product=id=>productById(id,state.operations);
  const suppliers=records.suppliers.map(s=>pair(s.id,s.name));
  const supplierFor=id=>records.suppliers.find(s=>s.id===records.sources?.[id])??records.suppliers[0];
  const plan=purchasePlan(state,view.site,view.through);
  const orders=records.orders.filter(o=>o.site===view.site).slice().reverse();
  const pending=orders.filter(o=>pendingUnits(o)>0);
  const needRows=records.needs.filter(n=>n.site===view.site && !n.cancelled && n.date>=day).sort((a,b)=>a.date.localeCompare(b.date));
  const reviewed=()=>weeklyOrderReview(state,view.site,view.reviewWeek);
  const reviewById=id=>(records.orderReviews??[]).find(r=>r.id===id);
  const linkableOrders=r=>orders.filter(o=>!o.reviewId && o.product===r.product && today(new Date(o.at))>=r.decisionDate);
  const capture=(s,row)=>captureSuggestion(s,{site:view.site,row,through:view.through,uncheckedDays:plan.uncheckedDays},role);
  const doRender=()=>render();
  function form(title,body,label,save) {
    openDialog(title,`<form class="op-form v02-form">${body}<p class="error-box" role="alert" tabindex="-1" hidden></p><button type="submit" class="button primary full">${h(label)}</button></form>`,true);
    const f=document.querySelector('#dialog form');
    f.addEventListener('input',()=>{f.dataset.dirty='yes';});
    f.onsubmit=async event=>{
      event.preventDefault();
      const submit=f.querySelector('[type=submit]'); if(submit.disabled)return;
      const data=Object.fromEntries(new FormData(f)); submit.disabled=true;
      try {await save(data,f);document.querySelector('#dialog').close();doRender();toast('保存しました');}
      catch(error){showFormError(f,error);submit.disabled=false;}
    };
    return f;
  }
  function planPage() {
    const dated=plan.shortages.map(row=>{
      const supplier=supplierFor(row.product);
      return {...row,supplier,calendar:orderCalendar(supplier,row.firstDate)};
    }).filter(row=>view.supplier==='all'||row.supplier.id===view.supplier)
      .sort((a,b)=>(a.calendar.cutoffDate??'9999').localeCompare(b.calendar.cutoffDate??'9999') || a.calendar.time.localeCompare(b.calendar.time));
    const urgent=dated.filter(r=>r.calendar.cutoffDate<=day).length;
    const counters=`<dl class="order-stats"><div><dt>入力分の発注候補</dt><dd>${dated.length}<small>品目</small></dd></div><div><dt>本日締切・経過</dt><dd>${urgent}<small>品目</small></dd></div><div><dt>納品待ち</dt><dd>${pending.length}<small>件</small></dd></div></dl>`;
    const lines=dated.map(r=>{
      const p=product(r.product), c=r.calendar, supplier=r.supplier;
      const existing=savedSuggestion(state,view.site,p.id,day);
      return `<article class="order-line"><div><strong>${h(p.name)}</strong><p>${h(supplier.name)} · ${h(deadlineText(c))}</p><p>発注締切 ${h(c.cutoffDate??'未定')} ${c.time} ／ 納品目安 ${h(c.delivery??'未定')}</p><small>最初の不足日 ${r.firstDate}${r.date!==r.firstDate?' ／ 必要量の集計日 '+r.date:''}</small></div><div class="order-action"><b>${h(mass(r.quantity,p))}</b><div class="order-buttons">${btn('place','発注を記録',r.product,true)}${existing?btn('viewSaved','保存した提案',existing.id):btn('capture','提案を保存',r.product)}</div></div></article>`;
    }).join('');
    const detail=plan.lines.map(r=>{
      const p=product(r.product), unit=baseUnit(p);
      const rate=r.rate ? (r.rate.rate>0?`丸魚からの歩留率 ${nf.format(r.rate.rate)}%（${r.rate.basis}）`:'丸魚の歩留率を要確認。入出庫の「フグの歩留まり」で設定できます。'):'';
      return `<div class="order-line"><div><strong>${h(p.name)}</strong><p>${r.date} 使用分 · 必要 ${nf.format(r.required)} ${unit}</p><p>${r.prepared?'仕込み済み '+nf.format(r.prepared)+' '+unit+' ／ ':''}在庫から充当 ${nf.format(r.available)} ${unit} ／ 納品予定から充当 ${nf.format(r.expected)} ${unit}</p>${r.unconfirmed?msg('期限不明・確認待ち '+nf.format(r.unconfirmed)+' '+unit):''}${r.expired?msg('使用日前に表示期限を迎える在庫 '+nf.format(r.expired)+' '+unit):''}${rate?msg(rate):''}</div><b>不足 ${nf.format(r.missing)} ${unit}</b></div>`;
    }).join('');
    const hasParts=plan.lines.some(r=>r.rate);
    const unknown=plan.lines.filter(r=>r.missing>0 && r.rate && !(r.rate.rate>0));
    const unchecked=unknown.length?msg('丸魚への換算待ち　'+unknown.map(r=>product(r.product).name+' '+nf.format(r.missing)+' g').join('、')+'。部位の基準歩留率または丸魚の計量記録が必要です。'):'';
    const empty=plan.uncheckedDays?'通常営業の見込みが未入力の日があります。入力済みの需要からは発注候補が出ていません。':unknown.length?'歩留率が確認できた品目の追加発注候補はありません。':'入力した需要と今回の仕入先条件では追加発注候補はありません。';
    return counters+forecastStatus()+panel('追加で発注する品目',(lines||msg(empty))+unchecked,btn('place','品目を選んで発注')) +
      panel('必要量の内訳',detail+(hasParts?msg(`${view.through} の使用分として算入可能な加工前の丸魚 ${nf.format(plan.rawStock)} g ／ 期間内の納品予定 ${nf.format(plan.rawPending)} g。同じ丸魚から取れる部位はまとめて換算します。`):'') || msg('使用日と予約人数、または食材の必要量を登録してください。'),btn('need','必要量を追加'))+lotReview();
  }
  function forecastStatus() {
    const date=view.through, forecast=plan.forecasts.find(f=>f.date===date);
    const daily=plan.needs.filter(n=>n.date===date);
    const reserved=daily.filter(n=>n.kind==='recipe').reduce((n,r)=>n+r.quantity,0);
    const regular=forecast?.items.reduce((n,i)=>n+i.quantity,0);
    const status=plan.holidays.has(date)?'休業日':plan.closed.has(date)?'営業締め済み':forecast?'通常営業 '+regular+'食で確認済み':daily.length?(daily.every(n=>n.kind==='recipe')?'予約のみ入力・通常営業は未入力':'必要量を一部入力・通常営業は未入力'):'需要未入力';
    const note=plan.uncheckedDays?msg('集計期間で通常営業の見込みが未確認 '+plan.uncheckedDays+'日。'):'';
    return panel('需要の入力状況',`<div class="order-line"><div><strong>${date}　${status}</strong><p>予約 ${reserved}人 ／ 別途指定の食材 ${daily.filter(n=>n.kind==='item').length}件${forecast?' ／ '+h(forecast.actor)+' '+h(stamp(forecast.at)):''}</p>${note}</div>${plan.closed.has(date)?'':btn('forecast','通常営業の見込みを入力',date)}</div>`+
      (plan.firstUnchecked && plan.firstUnchecked!==date?btn('forecast',plan.firstUnchecked+' の未確認分を入力',plan.firstUnchecked):''));
  }
  function lotReview() {
    if(!plan.lotIssues.length)return '';
    const rows=plan.lotIssues.map(({lot,date,included})=>{
      const p=product(lot.productId),label=lot.expiry?'表示期限 '+lot.expiry+' · 計算対象外':included?'期限不明 · この使用日は確認済み':'期限不明 · 確認待ち';
      return `<div class="order-line"><div><strong>${h(p.name)}</strong><p>${date} 使用分 ／ ${h(lot.code)} ／ ${mass(lot.qty,p)}</p><small>${h(label)}</small></div>${lot.expiry?'':btn('lotCheck',included?'算入を取り消す':'計画への算入を確認',lot.id+'|'+date)}</div>`;
    }).join('');
    return panel('使用日とロットの期限',`<details><summary>対象ロットを確認（${plan.lotIssues.length}件）</summary>${rows}</details>`);
  }
  function orderPage() {
    const list=view.showClosed?orders:pending;
    return panel('発注・検収',`<div class="op-filter">${btn('filter',view.showClosed?'納品待ちだけ表示':'納品済み・欠品も表示')}</div>`+
      (list.map(o=>`<article class="order-record"><div class="order-line"><div><strong>${h(product(o.product).name)}</strong><p>${h(o.supplierName)} ／ 納品予定 ${o.due}</p><small>発注 ${h(stamp(o.at))} · ${h(o.actor)}</small></div><b>${orderStatus(o)}${pendingUnits(o)&&o.due<day?'・納期経過':''}</b></div><p>発注 ${units(o.ordered,o)}　受取 ${units(o.received,o)}　納品待ち ${units(pendingUnits(o),o)}${o.cancelled?'　欠品 '+units(o.cancelled,o):''}</p>${o.unit==='箱'?msg('1箱の予定量 '+nf.format(o.size)+' '+baseUnit(product(o.product))):''}${o.receipts.map(r=>{const e=state.events.find(e=>e.id===r.eventId);return e?msg('検収 '+state.lots.find(l=>l.id===e.lotId).code+' ／ 実測 '+mass(e.qty,product(o.product))):'';}).join('')}${(o.changes??[]).map(c=>msg((c.action==='cancel'?'残りを欠品に変更':'納期を変更')+' · '+c.reason)).join('')}${pendingUnits(o)?`<div class="order-buttons">${btn('receive','納品を登録',o.id,true)}${btn('change','納期変更・欠品',o.id)}</div>`:''}</article>`).join('') || msg('該当する発注はありません。')),btn('place','発注を記録','',true));
  }
  function needsPage() {
    return forecastStatus()+panel('予約・食材の必要量',needRows.map(n=>`<article class="order-line"><div><strong>${h(n.name)}</strong><p>${n.date} · ${n.kind==='recipe'?'コース予約':'食材指定'}</p></div><div class="order-action"><b>${nf.format(n.quantity)} ${n.kind==='recipe'?'人':baseUnit(product(n.product))}</b><div class="order-buttons">${btn('need','変更',n.id)}${btn('cancelNeed','取消',n.id)}</div></div></article>`).join('')||msg('この拠点の予約・必要量はまだありません。'),btn('need','必要量を追加','',true));
  }
  function reviewPage() {
    const summary=reviewed(), end=offsetDate(view.reviewWeek,6);
    const nav=`<div class="order-buttons">${btn('reviewPrev','前週')}${btn('reviewNext','翌週')}${btn('reviewCurrent','今週')}</div>`;
    const period=panel('発注判断をした週',input('reviewDate','週内の日付',view.reviewWeek,'type="date" required')+
      msg(view.reviewWeek+'（日）〜 '+end+'（土） ／ '+view.site)+nav);
    const summaryText=msg('保存提案 '+summary.rows.length+'件 ／ 発注判断未記録 '+summary.awaiting+'件 ／ 結果に未入力 '+summary.unreviewed+'件')+
      msg('営業中に欠品 '+summary.shortages+'件 ／ 余りあり '+summary.excesses+'件 ／ 廃棄あり '+summary.wasteCases+'件');
    const totals=summary.totals.map(g=>{
      const amount=v=>v==null?'未入力':nf.format(v)+' '+h(g.unit);
      return `<div class="order-line"><div><strong>${h(g.name)}</strong><p>${g.actual==null?'発注判断未記録':'判断済みの提案 '+amount(g.quantity)+' ／ 実発注 '+(g.approximate?'約 ':'')+amount(g.actual)}</p><p>入力分の合計　欠品 ${amount(g.shortage)} ／ 余り ${amount(g.leftover)} ／ 廃棄 ${amount(g.waste)}</p></div></div>`;
    }).join('');
    const rows=summary.rows.map(({review:r,orders,actual,delta,approximate,received,cancelled,outcome:o})=>{
      const amount=value=>value==null?'未入力':nf.format(value)+' '+h(r.unit);
      const reasons=r.decisions.filter(d=>d.reason).map(d=>h(d.reason)).join(' ／ ');
      const label=actual==null?'発注判断未記録':actual===0?'見送り':'発注済み';
      const decisions=r.decisions.filter(d=>d.kind==='order').map(d=>{
        const order=orders.find(o=>o.id===d.orderId);
        return order?msg(order.due+' 納品予定 ／ '+order.supplierName+' ／ '+units(order.ordered,order)+(order.unit==='箱'?'（1箱の予定量 '+nf.format(order.size)+' '+r.unit+'）':'')):'';
      }).join('');
      return `<article class="order-record"><div class="order-line"><div><strong>${h(r.name)}</strong><p>${r.decisionDate} の提案 ／ 使用 ${r.useDate}〜${r.through}</p><small>${h(r.actor)}が ${h(stamp(r.at))} に保存${r.uncheckedDays?' · 当時の通常営業見込み未確認 '+r.uncheckedDays+'日':''}</small></div><b>${label}</b></div>
        <p>保存した提案 <strong>${amount(r.quantity)}</strong> ／ 実発注 <strong>${actual==null?'未記録':(approximate?'約 ':'')+amount(actual)}</strong>${delta!=null?' ／ 差 '+(delta>0?'＋':'')+amount(delta):''}</p>
        ${decisions}${orders.length?msg('検収した実量 '+(received==null?'未検収':amount(received))+(cancelled?' ／ 仕入先の欠品・取消 '+(approximate?'約 ':'')+amount(cancelled):'')):''}
        ${reasons?'<p>発注の判断理由　'+reasons+'</p>':''}
        <p>営業中の欠品 ${amount(o?.shortage)} ／ 余り ${amount(o?.leftover)} ／ 廃棄 ${amount(o?.waste)}</p>${o?msg('結果確認 '+stamp(o.at)+' · '+o.actor+(o.memo?' ／ '+o.memo:'')):''}
        <div class="order-buttons">${r.through>=day?btn('reviewOrder','この提案の発注を記録',r.id):''}${linkableOrders(r).length?btn('linkReview','記録済みの発注を選ぶ',r.id):''}${actual==null?btn('skipReview','見送りを記録',r.id):''}${role==='manager'&&r.useDate<=day?btn('outcome','結果を記録',r.id):''}</div></article>`;
    }).join('');
    const loose=summary.unlinked.map(o=>msg(product(o.product).name+' ／ '+stamp(o.at)+' ／ '+units(o.ordered,o)+(o.adjustment?' ／ '+o.adjustment:''))).join('');
    return period+panel('週の比較',summaryText+totals)+panel('提案ごとの実績',rows||msg('この週に保存された提案はありません。発注候補の「提案を保存」または「発注を記録」から残せます。'))+
      (loose?panel('比較する提案がない発注',loose):'');
  }
  function outcomeForm(r) {
    const previous=r.outcomes.at(-1);
    const amount=(name,label)=>input(name,label+'（'+r.unit+'）',previous?.[name]??'','type="number" min="0" max="1000000000" step="1" inputmode="numeric"');
    return form('発注後の結果を記録',msg(view.site+' ／ '+r.name+' ／ 使用 '+r.useDate+'〜'+r.through)+
      msg('この発注判断に対応する数量を入力してください。空欄は未入力、0は確認済みです。比較用に記録し、在庫数量は変更しません。')+
      amount('shortage','営業中に不足した量')+amount('leftover','使用後に繰り越した余り')+amount('waste','廃棄した量')+
      input('memo','原因・次の発注への申し送り',previous?.memo??'','maxlength="240"'),'結果を保存',data=>commit(s=>recordOrderOutcome(s,r.id,data,role)));
  }
  function supplierPage() {
    return panel('仕入先の営業日と発注締切',records.suppliers.map(s=>`<article class="order-line"><div><strong>${h(s.name)}</strong><p>営業 ${s.weekdays.map(i=>dayName[i]).join('・')} ／ 締切 ${s.cutoff}</p><p>納品の${s.lead}日前までに発注　休市日 ${h(s.closed.join('、')||'追加設定なし')}</p><small>${h(catalog.filter(p=>supplierFor(p.id).id===s.id).map(p=>p.name).join('、'))}</small></div>${role==='manager'?btn('supplier','変更',s.id):''}</article>`).join(''),role==='manager'?btn('supplier','仕入先を追加'):'')+
      (role==='manager'?btn('sources','食材ごとの仕入先を変更'):'');
  }
  function needForm(id) {
    const old=records.needs.find(n=>n.id===id);
    const kind=old?.kind??'recipe';
    const f=form(old?'必要量を変更':'必要量を追加',msg(view.site)+input('date','使用日',old?.date??view.through,'type="date" required')+
      select('kind','入力方法',[['recipe','コースの予約人数'],['item','食材の必要量']],kind)+'<div data-need-fields></div>','必要量を保存',data=>commit(s=>saveNeed(s,{...data,id:old?.id,site:view.site})));
    const update=()=>{
      const recipe=f.elements.kind.value==='recipe';
      const items=recipe?state.operations.recipes.map(r=>pair(r.id,r.name)):catalog.map(p=>pair(p.id,p.name));
      f.querySelector('[data-need-fields]').innerHTML=select('product',recipe?'コース':'食材',items,old?.kind===f.elements.kind.value?old.product:items[0][0])+input('quantity','数量',old?.quantity??'',numberAttrs);
      const label=()=>{const p=product(f.elements.product.value);f.elements.quantity.parentNode.firstChild.textContent=recipe?'予約人数（人）':'必要量（'+baseUnit(p)+'）';};
      f.elements.product.onchange=label;label();
    };
    f.elements.kind.onchange=update;update();
  }
  function forecastForm(date) {
    const f=form('通常営業の見込み',msg(view.site+' ／ 予約とは別に販売を見込むメニュー数')+
      input('date','使用日',date,'type="date" min="'+day+'" required')+
      select('mode','確認内容',[['','選択してください'],['meals','見込み食数を入力'],['zero','通常営業は0食で確認'],['unset','未確認に戻す']],'')+
      '<div data-meal-counts></div>', '通常営業の見込みを保存', data=>commit(s=>saveForecast(s,{site:view.site,date:data.date,mode:data.mode,
        counts:Object.fromEntries(s.operations.recipes.map(r=>[r.id,data['count-'+r.id]]))},role)));
    let saved;
    function fields() {
      f.querySelector('[data-meal-counts]').innerHTML=f.elements.mode.value==='meals'?state.operations.recipes.map(r=>input('count-'+r.id,
        r.name+'（食）',saved?.items.find(i=>i.product===r.id)?.quantity??'','type="number" min="0" max="100000" step="1" inputmode="numeric"')).join(''):'';
    }
    function loadDate() {
      saved=(records.forecasts??[]).find(r=>r.site===view.site&&r.date===f.elements.date.value);
      f.elements.mode.value=saved?(saved.items.length?'meals':'zero'):'';
      fields();
    }
    f.elements.date.onchange=loadDate;
    f.elements.mode.onchange=fields;
    loadDate();
  }
  function confirmLot(key) {
    const [id,date]=key.split('|'), lot=state.lots.find(l=>l.id===id);
    if(!lot)return;
    const included=(records.lotChecks??[]).some(r=>r.lotId===id&&r.date===date);
    const label=included?'計画への算入を取り消す':'この使用日の計画に算入';
    return form('期限不明ロットの計画確認',msg(product(lot.productId).name+' ／ '+lot.code+' ／ 使用日 '+date)+
      msg('現物と店舗の運用を確認してください。ここで変更するのは指定日の発注計算に使う残量です。'),label,
      ()=>commit(s=>setLotCheck(s,id,date,!included,role)));
  }
  function purchaseForm(id,linked=null) {
    const selected=product(id)??catalog[0];
    const f=form('発注を記録',msg(view.site)+select('product','発注品目',catalog.map(p=>pair(p.id,p.name)),selected.id)+select('supplier','仕入先',suppliers,supplierFor(selected.id).id)+
      '<div data-order-quantities></div>'+input('due','納品予定日',view.through,'type="date" required')+
      select('actorId','発注した担当者',[['',roles[role].name],...state.operations.people.map(p=>pair(p.id,p.name))],'')+
      '<div data-review-basis></div>'+input('adjustment','数量を調整した理由（任意）','','maxlength="240"'),
      '発注済みとして記録',data=>commit(s=>{
        const order=placeOrder(s,{...data,site:view.site},role);
        const suggestion=plan.shortages.find(r=>r.product===data.product);
        const prior=linked??savedSuggestion(s,view.site,data.product,day);
        const review=prior??(suggestion?capture(s,suggestion):null);
        if(review)recordOrderDecision(s,review.id,{kind:'order',orderId:order.id,reason:data.adjustment},role);
        else if(data.adjustment?.trim())order.adjustment=data.adjustment.trim();
      }));
    const update=()=>{
      const p=product(f.elements.product.value), unit=baseUnit(p), row=plan.shortages.find(r=>r.product===p.id);
      const previous=linked??savedSuggestion(state,view.site,p.id,day);
      f.querySelector('[data-review-basis]').innerHTML=previous?msg('比較する保存済み提案　'+previous.decisionDate+' ／ '+nf.format(previous.quantity)+' '+previous.unit):
        row?msg('今回の提案 '+nf.format(row.quantity)+' '+unit+' を実発注と一緒に保存します。'):msg('この発注には比較する保存済み提案がありません。');
      const calendar=orderCalendar(records.suppliers.find(s=>s.id===f.elements.supplier.value),row?.firstDate??view.through);
      f.elements.due.value=calendar.delivery && calendar.delivery>=day?calendar.delivery:view.through;
      f.querySelector('[data-order-quantities]').innerHTML=select('unit','発注単位',p.unit==='kg'?[['kg','kg'],['g','g'],['箱','箱']]:[[unit,unit],['箱','箱']],p.unit)+
        input('quantity','発注数量',row?row.quantity/(p.unit==='kg'?1000:1):'', 'type="number" min="0.001" step="any" required inputmode="decimal"')+
        '<div data-box></div>'+msg('締切 '+(calendar.cutoffDate??'未定')+' '+calendar.time+' ／ '+deadlineText(calendar));
      const box=()=>{const isBox=f.elements.unit.value==='箱';f.querySelector('[data-box]').innerHTML=isBox?input('size','1箱の予定量（'+unit+'）','',numberAttrs):'';};
      f.elements.unit.onchange=()=>{f.elements.quantity.value='';box();};box();
    };
    f.elements.product.onchange=()=>{f.elements.supplier.value=supplierFor(f.elements.product.value).id;update();};f.elements.supplier.onchange=update;update();
    if(linked){
      // Keep the selected product in FormData while fixing its identity for this saved proposal.
      const option=f.elements.product.selectedOptions[0];f.elements.product.replaceChildren(option);
    }
  }
  function receiveForm(o) {
    const p=product(o.product), locations=places.filter(pl=>pl.site===o.site);
    const operationId=uniqueId();
    const f=form('納品を登録',msg(o.site+' ／ '+o.supplierName+' ／ '+p.name)+msg('発注残 '+units(pendingUnits(o),o))+
      input('units','今回受け取る数量（'+o.unit+'）',pendingUnits(o),numberAttrs)+
      (o.unit==='箱'?input('actual','届いた分の実測合計（'+baseUnit(p)+'）','',numberAttrs):'')+
      select('place','保管場所',locations.map(l=>pair(l.id,l.name)),locations[0].id)+
      input('code','入荷ロット番号','PO-'+operationId.slice(0,8),'maxlength="40" required')+
      input('price','実際の仕入単価（円 / '+p.unit+'・任意）','','type="number" min="0" step="1" inputmode="numeric"')+
      select('expiryType','期限の種類',[['不明','不明'],['消費期限','消費期限'],['賞味期限','賞味期限']],'不明')+
      '<div data-expiry></div><p class="op-context" data-receipt-preview aria-live="polite"></p>','検収して在庫に反映',data=>commit(s=>receiveOrder(s,o.id,{...data,operationId},role)));
    const preview=()=>{const left=pendingUnits(o)-Number(f.elements.units.value),qty=Number((f.elements.actual??f.elements.units).value);
      const before=state.lots.filter(l=>l.placeId===f.elements.place.value&&l.productId===p.id).reduce((n,l)=>n+l.qty,0);
      f.querySelector('[data-receipt-preview]').textContent=qty>0&&left>=0?'場所の在庫 '+mass(before,p)+' → '+mass(before+qty,p)+' ／ 残りの納品待ち '+units(left,o):'受取数量と実測量を確認してください。';};
    f.elements.expiryType.onchange=()=>{f.querySelector('[data-expiry]').innerHTML=f.elements.expiryType.value==='不明'?'':input('expiry','期限日','','type="date" required');};
    f.oninput=preview;f.addEventListener('change',preview);preview();
  }
  function editSupplier(id) {
    const s=records.suppliers.find(row=>row.id===id)??{name:'',cutoff:'14:00',lead:1,weekdays:[1,2,3,4,5],closed:[]};
    form('仕入先の設定',input('name','仕入先名',s.name,'required maxlength="60"')+input('cutoff','発注締切（日本時間）',s.cutoff,'type="time" required')+
      input('lead','納品の何日前までに発注するか',s.lead,'type="number" min="0" max="30" required')+
      '<fieldset class="op-ingredient"><legend>発注と納品ができる曜日</legend><div class="weekday-checks">'+[...dayName].map((d,i)=>`<label><input type="checkbox" name="weekday" value="${i}" ${s.weekdays.includes(i)?'checked':''}>${d}</label>`).join('')+'</div></fieldset>'+
      `<label class="field">臨時の休市日（例 2026-12-31、複数は改行）<textarea name="closed" rows="3">${h(s.closed.join('\n'))}</textarea></label>`,'仕入先を保存',(data,f)=>commit(next=>saveSupplier(next,{...data,id,weekdays:new FormData(f).getAll('weekday')},role)));
  }
  page.innerHTML=`<div class="page-heading order-heading"><h1>今日の発注</h1><time>${day.replaceAll('-','/')}</time></div><nav class="op-tabs order-tabs" aria-label="発注メニュー">${sections.map(([id,label])=>`<button data-order="section" data-key="${id}" aria-pressed="${view.section===id}">${label}</button>`).join('')}</nav>`+
    (view.section==='suppliers'?'':`<div class="order-controls">${select('orderSite','拠点',sites.map(s=>pair(s,s)),view.site)}${view.section==='plan'?input('through','使用予定日まで',view.through,`type="date" min="${day}" required`)+select('planSupplier','仕入先',[['all','すべての仕入先'],...suppliers],view.supplier):''}</div>`)+
    ({plan:planPage,orders:orderPage,needs:needsPage,review:reviewPage,suppliers:supplierPage})[view.section]();
  page.onchange=event=>{
    const el=event.target;
    if(el.name==='orderSite')view.site=el.value;
    else if(el.name==='through'){if(!validDate(el.value)||el.value<day){el.value=view.through;return;}view.through=el.value;}
    else if(el.name==='planSupplier')view.supplier=el.value;
    else if(el.name==='reviewDate'){if(!validDate(el.value))return;view.reviewWeek=weekOf(el.value);}
    else return;doRender();
  };
  page.onclick=event=>{
    const b=event.target.closest('[data-order]');if(!b)return;
    const id=b.dataset.key,o=records.orders.find(row=>row.id===id);
    switch(b.dataset.order){
      case 'section':view.section=id;return doRender();
      case 'filter':view.showClosed=!view.showClosed;return doRender();
      case 'need':return needForm(id);
      case 'forecast':return forecastForm(id||view.through);
      case 'lotCheck':return confirmLot(id);
      case 'place':return purchaseForm(id);
      case 'capture':{
        const row=plan.shortages.find(r=>r.product===id);
        return form('提案を保存',msg(product(id).name+' ／ '+nf.format(row.quantity)+' '+baseUnit(product(id)))+
          msg('使用日 '+row.firstDate+'〜'+view.through+'。この日の最初に保存した提案を週の比較に使います。'),'この数量で提案を保存',async()=>{
          await commit(s=>capture(s,row));view.reviewWeek=weekOf(day);view.section='review';
        });
      }
      case 'viewSaved':view.reviewWeek=weekOf(reviewById(id).decisionDate);view.section='review';return doRender();
      case 'reviewPrev':view.reviewWeek=offsetDate(view.reviewWeek,-7);return doRender();
      case 'reviewNext':view.reviewWeek=offsetDate(view.reviewWeek,7);return doRender();
      case 'reviewCurrent':view.reviewWeek=weekOf(day);return doRender();
      case 'reviewOrder':return purchaseForm(reviewById(id).product,reviewById(id));
      case 'linkReview':{
        const r=reviewById(id), options=linkableOrders(r).map(o=>pair(o.id,stamp(o.at)+' ／ '+o.supplierName+' ／ '+units(o.ordered,o)+' ／ 納品予定 '+o.due));
        return form('記録済みの発注を選ぶ',msg(r.name+' ／ '+r.decisionDate+' の提案 '+nf.format(r.quantity)+' '+r.unit)+
          select('orderId','比較に使う実発注',[['','選んでください'],...options],'')+input('reason','判断理由（任意）','','maxlength="240"'),
          'この提案に発注を紐づける',data=>commit(s=>recordOrderDecision(s,id,{...data,kind:'order'},role)));
      }
      case 'skipReview':return form('発注の見送り',msg(reviewById(id).name+' ／ 実発注を0として記録します。')+
        input('reason','見送り理由','','required maxlength="240"'),'見送りを保存',data=>commit(s=>recordOrderDecision(s,id,{kind:'skip',reason:data.reason},role)));
      case 'outcome':return outcomeForm(reviewById(id));
      case 'supplier':return editSupplier(id);
      case 'sources':return form('食材ごとの仕入先',catalog.map(p=>select(p.id,p.name,suppliers,supplierFor(p.id).id)).join(''),'仕入先を保存',data=>commit(s=>{
        if(role!=='manager'||!catalog.every(p=>s.purchasing.suppliers.some(v=>v.id===data[p.id])))throw new Error('仕入先と役割を確認してください。');
        s.purchasing.sources=data;
      }));
      case 'receive':return receiveForm(o);
      case 'cancelNeed':{
        const n=records.needs.find(row=>row.id===id);
        return form('必要量を取り消す',msg(n.date+' ／ '+n.name+' ／ '+n.quantity),'取り消して再計算',()=>commit(s=>{s.purchasing.needs.find(r=>r.id===id).cancelled=true;}));
      }
      case 'change':return form('納期変更・欠品',msg(product(o.product).name+' ／ 納品待ち '+units(pendingUnits(o),o))+
        select('action','変更内容',[['reschedule','納品予定日を変更'],['cancel','残りをすべて欠品・取消']],'reschedule')+
        input('due','納品予定日',o.due,'type="date"')+input('reason','変更理由','','required maxlength="100"'),'変更を保存',data=>commit(s=>changePending(s,id,data,role)));
    }
  };
}
