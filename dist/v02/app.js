import { uniqueId } from './id.mjs';
import { usePurposes, usageIsSettled, allProducts, places, roles, productById as lookupProduct, placeById, today, total, toBase, correctionDelta, formatQty, expiryStatus, transact, correct } from './domain.mjs';
import { createStore } from './storage.mjs';
import { seedV02 } from './seed-v02.mjs';
import { renderPurchasing, resetPurchasingView, showPendingOrders } from './order-ui.mjs';
import { renderOperations, resetOperationsView } from './operations-ui.mjs';
import { newYieldView, renderYieldPage } from './fugu-yield-ui.mjs';
import { sourceProduct } from './fugu-yield.mjs';
import { openInvoices } from './invoice-ui.mjs';

const $ = (q, root = document) => root.querySelector(q);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tabs = [{id:'orders',label:'今日の発注',short:'発注'}, {id:'inventory',label:'在庫一覧',short:'在庫'}, {id:'movement',label:'入出庫'}, {id:'lots',label:'ロットと期限',short:'期限'}, {id:'history',label:'権限と履歴',short:'履歴'}, {id:'costs',label:'週次原価率',short:'原価'}, {id:'shifts',label:'シフト管理',short:'シフト'}];
const dateLabel = s => s ? `${Number(s.slice(5,7))}/${Number(s.slice(8,10))}` : '未記入';
const timeLabel = s => new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(s));
let state, warning = '', role = 'staff', tab = 'inventory', filter = {search:'',site:'',place:'',expiry:'all'}, historyFilter = {type:'all',actor:'all'}, lastReceipt = null;
const shared = !!document.querySelector('meta[name="v02-store"][content="shared"]');
const store = createStore(shared);
let inventoryScroll = 0, inventoryFilters = {...filter};
let yieldView = newYieldView();
const productById = id => lookupProduct(id, state.operations);
const openYieldButton = '<button class="button outline" data-open-yield>フグの歩留まり</button>';
const movementLabels = { in:'入荷', out:'使用', correction:'訂正', initial:'初期在庫', process:'加工元出庫', recovery:'部位入庫', processUndo:'加工取消' };
async function persist(next, reset = false) {
  state = await store.save(next,role,reset);
  warning = '';
}
function commit(change) {
  const draft=structuredClone(state);
  const result=change(draft);
  return persist(result?.lots ? result : draft);
}
function toast(message) { $('#toast').textContent = message; $('#toast').classList.add('show'); clearTimeout(toast.timer); toast.timer=setTimeout(()=>$('#toast').classList.remove('show'),4500); }
function badge(lot) {const s=expiryStatus(lot);return `<span class="badge ${s.key}">${s.text}</span>`;}
function activeLots() {return state.lots.filter(l=>l.qty>0);}
function matches(l) {
  const p=productById(l.productId), place=placeById(l.placeId);
  return (!filter.search || `${p.name} ${p.code} ${l.code}`.toLowerCase().includes(filter.search.toLowerCase())) && (!filter.site||place.site===filter.site) && (!filter.place||place.id===filter.place);
}
function grouped() {
  const map=new Map();
  state.lots.forEach(l=>{const key=l.productId+'|'+l.placeId;if (!map.has(key)) map.set(key,{productId:l.productId,placeId:l.placeId,lots:[],qty:0});const row=map.get(key);row.lots.push(l);row.qty+=l.qty;});
  return [...map.values()].filter(row => row.lots.some(matches));
}
function shell() {
  const activeTab = tab === 'fugu-yield' ? 'movement' : tab;
  $('#app').innerHTML = `<aside class="sidebar"><a class="brand" href="#inventory" aria-label="深廣 在庫一覧"><span>深廣</span></a><div class="workspace-label">在庫管理 v.02</div><nav aria-label="メインメニュー">${tabs.map(t=>`<button data-tab="${t.id}" class="nav-item ${activeTab===t.id?'active':''}" ${activeTab===t.id?'aria-current="page"':''}><span>${t.label}</span></button>`).join('')}</nav><div class="sidebar-actions">${role==="manager"?'<button class="reset-link" data-reset>v.02 を初期化</button>':""}</div></aside>
  <div class="app-main"><header class="topbar"><div class="breadcrumb">深廣 v.02 <span>/</span> <strong>${tab==='fugu-yield' ? '入出庫 / フグの歩留まり' : tabs.find(t=>t.id===activeTab).label}</strong></div><div class="v02-service"><span>${shared?"共有デモ":"端末内デモ"}</span><button class="text-action" data-refresh>最新に更新</button></div><div class="role-control"><label for="role-select">役割</label><select id="role-select" aria-label="役割"><option value="staff" ${role==='staff'?'selected':''}>スタッフ</option><option value="manager" ${role==='manager'?'selected':''}>マネージャー</option></select></div></header>
  <main id="main">${warning?`<p class="error-box" role="alert">${esc(warning)}</p>`:''}<div id="page"></div><footer class="page-footer">${document.querySelector('meta[name="v02-invite"]')?'<button data-invite>他の端末で開く</button>':''}${role==="manager"?'<button data-reset>v.02 を初期化</button>':""}</footer></main></div>
  <nav class="mobile-nav" aria-label="モバイルメニュー">${tabs.map(t=>`<button data-tab="${t.id}" aria-label="${t.label}" class="${activeTab===t.id?'active':''}" ${activeTab===t.id?'aria-current="page"':''}><span>${t.short || t.label}</span></button>`).join('')}</nav>`;
  $('#role-select').addEventListener('change',e=>{if(!allowDiscard($('#yield-form'))){e.target.value=role;return;}role=e.target.value;lastReceipt=null;render();toast(`${roles[role].label}に切り替えました`);});
  $('#app').onclick=onAction;
  renderPage();
}
function render() {shell();}
function navigate(next, updateHash = true, discardConfirmed = false) {
  const form = tab === 'fugu-yield' ? $('#yield-form') : tab === 'movement' && next === 'fugu-yield' ? $('#movement-form') : null;
  if (next !== tab && !discardConfirmed && !allowDiscard(form)) {
    if (!updateHash) history.pushState(null, '', '#' + tab);
    return false;
  }
  if (updateHash && location.hash !== '#' + next) history.pushState(null, '', '#' + next);
  if (tab === 'inventory') inventoryScroll=window.scrollY;
  if (tab !== next) {
    if (tab === 'inventory') inventoryFilters={...filter};
    if (next === 'inventory') filter={...inventoryFilters};
  }
  tab=next;lastReceipt=null;render();window.scrollTo({top:next==='inventory'?inventoryScroll:0,behavior:'instant'});
  return true;
}
function heading(title,action='') {return `<div class="page-heading"><h1>${title}</h1>${action}</div>`;}
function filtersHTML() {
  const sites = [...new Set(places.map(p => p.site))];
  const locations = places.filter(p => !filter.site || p.site === filter.site);
  return `<div class="filters stock-filters"><label class="search-field"><span>商品・ロットを検索</span><input id="search" type="search" placeholder="商品名、商品コード、ロット番号" value="${esc(filter.search)}"></label><div class="select-filters"><label><span>拠点</span><select id="site-filter"><option value="">すべての拠点</option>${sites.map(s=>`<option ${filter.site===s?'selected':''}>${esc(s)}</option>`).join('')}</select></label><label><span>保管場所</span><select id="place-filter"><option value="">すべての保管場所</option>${locations.map(p=>`<option value="${p.id}" ${filter.place===p.id?'selected':''}>${esc(filter.site?p.name:p.site+' / '+p.name)}</option>`).join('')}</select></label></div></div>`;
}
function bindFilters(callback) {
  $('#search')?.addEventListener('input',e=>{filter.search=e.target.value;callback();});
  $('#site-filter')?.addEventListener('change',e=>{filter.site=e.target.value;filter.place='';renderPage();});
  $('#place-filter')?.addEventListener('change',e=>{filter.place=e.target.value;callback();});
}
function renderPage() {
  if(tab==='orders') renderPurchasing({page:$('#page'),state,role,commit,render,openDialog,toast,showFormError});
  if(tab==='fugu-yield') renderYieldPage({page:$('#page'), state, role, view:yieldView, render, persist, openDialog, openMovement, allowDiscard, showFormError, toast, esc});
  if(tab==='inventory') inventoryPage();
  if(tab==='movement') movementPage();
  if(tab==='lots') lotsPage();
  if(tab==='history') historyPage();
  if(tab==='shifts' || tab==='costs') renderOperations({
    page:$('#page'), tab, role, state, render, openDialog, toast, showFormError,
    commit
  });
}
function inventoryPage() {
  const lots=activeLots();
  const due=lots.filter(l=>expiryStatus(l).key === 'soon').length;
  const unknown=lots.filter(l=>!l.expiry).length;
  $('#page').innerHTML=heading('在庫一覧',`<div class="inventory-tools">${openYieldButton}<button class="button primary" data-open-movement="in">入出庫を登録</button></div>`) +
    `<section class="panel inventory-panel">${filtersHTML()}<div class="stock-list-heading"><strong id="inventory-count" aria-live="polite"></strong><button class="text-action" data-clear-filters hidden>絞り込みを解除</button></div><div id="inventory-results"></div></section>
    <section class="stock-expiry" aria-label="全拠点の期限"><strong>全拠点の期限</strong><button data-expiry="soon">3日以内 <b>${due} ロット</b></button><button data-expiry="unknown">期限不明 <b>${unknown} ロット</b></button></section>`;
  updateInventory();bindFilters(updateInventory);
}
function updateInventory() {
  const rows=grouped();
  $('#inventory-count').textContent=`場所別在庫　${rows.length}件`;
  $('.stock-list-heading [data-clear-filters]').hidden=!(filter.search || filter.site || filter.place);
  $('#inventory-results').innerHTML=rows.length?`<div class="stock-columns"><span>商品・保管場所</span><span>在庫数量</span><span>操作</span></div>${rows.map(row=>{
    const p=productById(row.productId), place=placeById(row.placeId);
    const live=row.lots.filter(l=>l.qty>0);
    const matchingLot=filter.search.trim() && live.find(l=>l.code.toLowerCase() === filter.search.trim().toLowerCase());
    return `<article class="inventory-row stock-row"><button class="stock-detail" data-detail="${p.id}" data-place="${place.id}" aria-label="${esc(p.name+' '+place.site+' '+place.name+'の詳細')}"><span class="stock-identity"><strong>${esc(p.name)}</strong><span>${esc(place.site)} / ${esc(place.name)}</span></span><span class="stock-balance"><strong>${formatQty(row.qty,p)}</strong> ${esc(p.unit)}<small>${live.length ? live.length+' ロット' : '在庫ゼロ'}</small></span></button><div class="stock-actions"><button class="button outline" data-open-movement="in" data-product="${p.id}" data-place="${place.id}">入荷</button><button class="button subtle" data-open-movement="out" data-product="${p.id}" data-place="${place.id}" data-lot="${matchingLot?.id || ''}" ${!live.length?'disabled':''}>使用</button></div></article>`;
  }).join('')}`:empty('該当する在庫がありません','商品名・ロット番号・場所を確認してください。');
}
function openStockDetail(productId, placeId) {
  const p=productById(productId), place=placeById(placeId);
  const lots=state.lots.filter(l=>l.productId===productId && l.placeId===placeId).sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999'));
  openDialog('場所別の在庫詳細',`<div class="stock-detail-head"><p>${esc(place.site)} / ${esc(place.name)}</p><h3>${esc(p.name)}</h3><strong>${formatQty(total(state,p.id,place.id),p)} <small>${p.unit}</small></strong><p>${p.code} · ${p.category}</p></div><h3 class="stock-subhead">ロット別の残量</h3>${lots.map(l=>`<div class="detail-lot"><div><b>${esc(l.code)}</b><small>${l.expiry ? esc(l.expiryType)+' '+esc(l.expiry) : '期限不明'}</small></div><strong>${formatQty(l.qty,p)} ${p.unit}</strong>${p.stage==='raw' && l.qty ? `<button class="button outline" data-process-lot="${esc(l.id)}">歩留計量</button>` : ''}<button class="button outline" data-use-lot="${esc(l.id)}" ${!l.qty?'disabled':''}>使用</button></div>`).join('')}<button class="button primary full" data-new-lot>この場所に入荷</button>`);
  const content=$('.dialog-content');
  content.querySelector('[data-new-lot]').onclick=()=>openMovement('in',p.id,place.id);
  content.querySelectorAll('[data-use-lot]').forEach(b=>{b.onclick=()=>openMovement('out',p.id,place.id,b.dataset.useLot);});
  content.querySelectorAll('[data-process-lot]').forEach(b => {
    b.onclick = () => {
      Object.assign(yieldView,{section:'measure', mode:p.partId ? 'part' : 'whole', partId:p.partId || 'fugu', sourceId:b.dataset.processLot});
      $('#dialog').close(); navigate('fugu-yield');
    };
  });
}
function empty(title,desc,clear=false) {return `<div class="empty"><h3>${title}</h3><p>${desc}</p>${clear?'<button class="button outline" data-clear-filters>絞り込みを解除</button>':''}</div>`;}
function movementPage() {
  $('#page').innerHTML=heading('入出庫','<div class="inventory-tools"><button class="button primary" data-invoices>仕入伝票から入庫</button>'+openYieldButton+'</div>')+
  `<div class="movement-layout"><section class="panel form-panel">${movementHTML('in')}</section></div>`;
  bindMovement($('.form-panel'));
}
function options(items,value,label) {return items.map(i=>`<option value="${esc(i.id)}" ${i.id===value?'selected':''}>${esc(label(i))}</option>`).join('');}
function movementHTML(type,productId='fugu',placeId='',lotId='') {
  const p=productById(productId), available=state.lots.filter(l=>l.productId===productId&&l.placeId===placeId&&l.qty>0).sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999'));
  const lotOptions=available.map(l=>`<option value="${l.id}" ${l.id===lotId?'selected':''}>${esc(l.code)} · 残り${formatQty(l.qty,p)} ${p.unit} · ${l.expiry?dateLabel(l.expiry):'期限不明'}</option>`).join('');
  return `<form id="movement-form" novalidate><div class="segmented" aria-label="登録する操作"><button type="button" data-movement-type="in" class="${type==='in'?'selected':''}" aria-pressed="${type==='in'}">発注なしの入荷</button><button type="button" data-movement-type="out" class="${type==='out'?'selected':''}" aria-pressed="${type==='out'}">使用する</button></div>${type==='in'?'<div class="order-receipt-link"><button type="button" class="text-action" data-pending-receipts>発注済みの品目を検収する</button></div>':''}<input type="hidden" name="type" value="${type}"><div class="field-grid"><label class="field">商品<select name="productId">${options(allProducts(state.operations),productId,p=>p.name)}</select></label><label class="field">保管場所<select name="placeId"><option value="">場所を選択</option>${options(places,placeId,p=>p.site+' / '+p.name)}</select></label></div><p class="current-stock">この場所の在庫 <strong>${placeId ? formatQty(total(state,productId,placeId),p)+' '+p.unit : '場所を選択してください'}</strong></p>
  ${type==='out'?`<label class="field">使用するロット <span class="required">必須</span><select name="lotId" ${!available.length?'disabled':''}>${lotOptions||'<option value="">この場所に在庫がありません</option>'}</select></label><div id="selected-lot-note" class="lot-note"></div>`:''}
  <label class="field" for="quantity">${type==='in'?'入荷':'使用'}数量 <span class="required">必須</span></label><div class="quantity-input"><input id="quantity" name="quantity" type="text" inputmode="${p.unit==='kg'?'decimal':'numeric'}" placeholder="0" autocomplete="off" maxlength="16" aria-describedby="unit-help form-error"><select name="unit" aria-label="数量の単位">${(p.unit==='kg'?['kg','g']:[p.unit]).map(u=>`<option>${u}</option>`).join('')}</select></div><p id="unit-help" class="helper">${p.unit==='kg'?'1 kg = 1,000 g。kgは小数第3位まで。':`${p.unit}は整数で入力してください。`}</p>
  ${type==='in'?`<div class="form-divider"></div><h3 class="form-section-title">ロット情報</h3><div class="field-grid"><label class="field">ロット番号 <span class="required">必須</span><input name="code" value="DEMO-${String(state.lots.length+1).padStart(3,'0')}" maxlength="40"></label><label class="field">入荷日 <span class="required">必須</span><input name="received" type="date" value="${today()}" max="${today()}"></label></div><div class="field-grid"><label class="field">期限の種類<select name="expiryType"><option>消費期限</option><option>賞味期限</option><option>不明</option></select></label><label class="field">期限日 <span id="expiry-required" class="required">必須</span><input name="expiry" type="date" aria-describedby="expiry-help"></label></div><p id="expiry-help" class="helper">期限が分からない場合は「不明」を選択。</p><label class="field">仕入先 <span class="optional">任意</span><input name="supplier" placeholder="例：仕入先A（仮）" maxlength="60"></label>`:''}
  ${type==='out'?'<div class="field-grid"><label class="field">用途<select name="purpose">'+Object.entries(usePurposes).map(([key,label])=>'<option value="'+key+'">'+esc(label)+'</option>').join('')+'</select></label><label class="field">対象営業日<input name="businessDate" type="date" value="'+today()+'" required></label></div>':'<label class="field">仕入単価（円 / '+p.unit+'・任意）<input type="number" name="unitPrice" min="0" step="1" inputmode="numeric"></label>'}
  <label class="field">メモ <span class="optional">任意</span><input name="memo" placeholder="${type==='in'?'例：午前の納品':'例：仕込みに使用'}" maxlength="120"></label><div id="movement-preview" class="movement-preview" aria-live="polite">登録後の残量：数量入力後に表示</div><p id="form-error" class="error-box" role="alert" tabindex="-1" hidden></p><button class="button primary submit-button" type="submit" ${type==='out'&&!available.length?'disabled':''}>${type==='in'?'入荷':'使用'}を登録する</button><p class="form-caption">記録者：${roles[role].name}</p></form>`;
}
function balanceReview(p, loc, code, before, delta, lotBefore, label) {
  const qty = value=>`${formatQty(value,p)} ${p.unit}`;
  const sign = delta < 0 ? '−' : delta > 0 ? '＋' : '';
  const grams = p.unit==='kg'?`<small class="review-conversion">${Math.abs(delta).toLocaleString('ja-JP')} g</small>`:'';
  return `<p class="review-target">${esc(p.name)} · ${esc(loc.site)} / ${esc(loc.name)}</p><p class="review-scope">ロット ${esc(code || '未入力')} · 在庫単位 ${p.unit}</p><dl class="balance-review"><dt>この場所の現在量</dt><dd>${qty(before)}</dd><dt>${esc(label)}</dt><dd>${sign}${qty(Math.abs(delta))}${grams}</dd><dt>保存後の場所合計</dt><dd>${qty(before+delta)}</dd></dl><p class="review-scope">対象ロット ${qty(lotBefore)} → ${qty(lotBefore+delta)}</p>`;
}
function bindMovement(root) {
  const form=$('#movement-form',root), controls=form.elements;
  const pendingButton=root.querySelector('[data-pending-receipts]');
  if(pendingButton)pendingButton.onclick=()=>{const form=pendingButton.closest('form');if(!allowDiscard(form))return;showPendingOrders(placeById(form.elements.placeId.value)?.site);if($('#dialog').open)$('#dialog').close();navigate('orders',true,true);};
  const operationId=uniqueId();
  const initial=Object.fromEntries(new FormData(form));
  function changeTarget(type,productId,placeId,lotId) {
    if (!allowDiscard(form)) {
      controls.productId.value=initial.productId;controls.placeId.value=initial.placeId;
      if(controls.lotId)controls.lotId.value=initial.lotId || '';
      preview();return;
    }
    if(root.closest('dialog')) $('#dialog-title').textContent=(type==='in'?'入荷':'使用')+'を登録';
    root.innerHTML=movementHTML(type,productId,placeId,lotId);
    bindMovement(root);root.querySelector('#quantity')?.focus({preventScroll:true});
  }
  form.addEventListener('click',e=>{const b=e.target.closest('[data-movement-type]');if(b && b.dataset.movementType!==controls.type.value)changeTarget(b.dataset.movementType,controls.productId.value,controls.placeId.value);});
  for(const name of ['productId','placeId','lotId']) controls[name]?.addEventListener('change',()=>changeTarget(controls.type.value,controls.productId.value,controls.placeId.value,name==='lotId'?controls.lotId.value:''));
  controls.expiryType?.addEventListener('change',()=>{const unknown=controls.expiryType.value==='不明';controls.expiry.disabled=unknown;$('#expiry-required',form).textContent=unknown?'不要':'必須';if(unknown)controls.expiry.value='';});
  form.addEventListener('input',ev=>{if(!['productId','placeId','lotId'].includes(ev.target.name))form.dataset.dirty='yes';});
  function preview() {
    const p=productById(controls.productId.value), loc=placeById(controls.placeId.value);
    const isIn=controls.type.value==='in', lot=state.lots.find(l=>l.id===controls.lotId?.value);
    if(!isIn) $('#selected-lot-note',form).innerHTML=lot?`${badge(lot)}<span>${lot.expiryType}${lot.expiry?' '+esc(lot.expiry):''} · 入荷 ${esc(lot.received)}</span>`:'';
    const box=$('#movement-preview',form);
    if(!loc){box.textContent='保管場所を選択してください。';return;}
    try {
      const qty=toBase(controls.quantity.value,controls.unit.value,p);
      if (!isIn && (!lot || qty>lot.qty)) throw new Error('使用数量が対象ロットの残量を超えています。');
      box.innerHTML=balanceReview(p,loc,isIn?controls.code.value:lot.code,total(state,p.id,loc.id),isIn?qty:-qty,lot?.qty||0,isIn?'入荷による増加':'使用による減少');
    } catch(error) {
      box.textContent=controls.quantity.value?error.message:'数量を入力すると、この場所と対象ロットの保存後残量が表示されます。';
    }
  }
  function updateInput() { form.dataset.dirty='yes';$('.error-box',form).hidden=true;form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));preview(); }
  form.addEventListener('input',updateInput);form.addEventListener('change',updateInput);preview();
  form.addEventListener('submit',async e=>{
    e.preventDefault(); const button=$('[type="submit"]',form);if(button.disabled)return;button.disabled=true;
    try {const input=Object.fromEntries(new FormData(form));const next=transact(state,{...input,operationId},role);const entry=next.events.at(-1);if(input.type==='in' && input.unitPrice!==''){const price=Number(input.unitPrice);if(!Number.isSafeInteger(price)||price<0)throw new Error('仕入単価を確認してください。');entry.unitPrice=price;}await persist(next);const event=next.events.find(e=>e.id===operationId);lastReceipt=event;if(tab==='fugu-yield' && event.type==='in' && event.productId===sourceProduct(yieldView.mode,yieldView.partId)) yieldView.sourceId=event.lotId;$('#dialog').close();render();showReceipt(event);toast('在庫・ロット・履歴に反映しました');}
    catch(error){showFormError(form,error);button.disabled=false;}
  });
}
function showFormError(form,error) {
  const el=$('.error-box',form);
  const storageError=['QuotaExceededError','SecurityError'].includes(error.name);
  el.textContent=error.resultUnknown?error.message:storageError?'未保存です。このブラウザの保存設定を確認してください。':'未保存です。'+error.message;
  el.hidden=false;
  const fields=[['訂正理由','reason'],['保管場所','placeId'],['期限日','expiry'],['入荷日','received'],['ロット番号','code'],['数量','quantity'],['残量','quantity']];
  const name=error.field || fields.find(([s])=>error.message.includes(s))?.[1];
  const input=form.elements?.namedItem(name||'');
  if (input?.focus) {
    el.id ||= 'entry-validation';
    input.setAttribute('aria-invalid','true');
    const ids=new Set((input.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean));
    ids.add(el.id);input.setAttribute('aria-describedby',[...ids].join(' '));
    input.focus();
  } else el.focus();
}
function showReceipt(event) {
  const p=productById(event.productId), lot=state.lots.find(l=>l.id===event.lotId);
  const block=document.createElement('div');block.className='receipt';block.setAttribute('role','status');block.innerHTML=`<div><strong>${esc(p.name)} ${formatQty(event.qty,p)} ${p.unit}を${event.type==='in'?'入荷':'使用'}しました</strong><p>${esc(lot.code)} · ロット残量 ${formatQty(lot.qty,p)} ${p.unit}</p></div><button class="button small" data-show-lots="${p.id}" data-place="${event.placeId}">ロットを見る</button><button class="button small" data-history-entry="${esc(event.id)}">履歴を見る</button>`;$('#page').prepend(block);block.tabIndex=-1;block.focus();
}
function openMovement(type,productId,placeId,lotId) {openDialog(`${type==='in'?'入荷':'使用'}を登録`,movementHTML(type,productId||'fugu',placeId||'',lotId));bindMovement($('.dialog-content'));}
function allowDiscard(form) {
  return !form || form.dataset.dirty !== 'yes' || window.confirm('未保存の入力を破棄しますか？');
}
function openDialog(title,content,wide=false) {
  const d=$('#dialog');
  d.oninput=event=>{const form=event.target.closest('form');if(form)form.dataset.dirty='yes';};
  d.className=wide?'wide':'';
  d.innerHTML=`<div class="dialog-heading"><h2 id="dialog-title" tabindex="-1">${esc(title)}</h2><button class="button small outline dialog-close" data-close>閉じる</button></div><div class="dialog-content">${content}</div>`;
  d.querySelector('[data-close]').onclick=()=>{if(allowDiscard($('form',d)))d.close();};
  d.oncancel=event=>{if(!allowDiscard($('form',d)))event.preventDefault();};
  if(!d.open)d.showModal();
  $('#dialog-title',d).focus({preventScroll:true});d.scrollTop=0;
}
function lotsPage() {
  $('#page').innerHTML=heading('ロットと期限')+`<section class="panel">${filtersHTML()}<div class="filter-chips" aria-label="期限の絞り込み">${[['all','すべて'],['soon','3日以内'],['past','期限を経過'],['unknown','期限不明'],['empty','残量ゼロ']].map(([key,label])=>`<button data-lot-filter="${key}" class="chip ${filter.expiry===key?'active':''}" aria-pressed="${filter.expiry===key}">${label}</button>`).join('')}</div><div class="list-caption"><span id="lot-count"></span><span>期限の早い順</span></div><div id="lot-results"></div></section>`;
  updateLots();bindFilters(updateLots);
}
function updateLots() {
  const lots=state.lots.filter(matches).filter(l=>filter.expiry==='empty'?l.qty===0:l.qty>0&&(filter.expiry==='all'||expiryStatus(l).key===filter.expiry)).sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999'));
  $('#lot-count').textContent=`${lots.length}ロット`;
  $('#lot-results').innerHTML=lots.length?`<div class="lot-grid">${lots.map(l=>{
    const p=productById(l.productId),place=placeById(l.placeId);
    return `<article class="lot-card"><div class="lot-card-top"><span class="lot-code">${esc(l.code)}</span>${badge(l)}</div><div class="lot-product"><div><h3>${esc(p.name)}</h3><p>${place.site} / ${place.name}</p></div></div><div class="lot-quantity"><span>ロット残量</span><strong>${formatQty(l.qty,p)} <small>${p.unit}</small></strong></div><dl class="lot-details"><div><dt>${l.sourceLotId?'加工日':'入荷日'}</dt><dd>${esc(l.received)}</dd></div><div><dt>${l.expiryType==='不明'?'期限':l.expiryType}</dt><dd>${l.expiry?esc(l.expiry):'不明（未確認）'}</dd></div><div><dt>${l.sourceLotId?'加工後重量':'入荷数量'}</dt><dd>${formatQty(l.receivedQty,p)} ${p.unit}</dd></div><div><dt>仕入先</dt><dd>${esc(l.supplier)}</dd></div>${l.sourceLotId?`<div><dt>加工元ロット</dt><dd>${esc(state.lots.find(parent=>parent.id===l.sourceLotId)?.code)}</dd></div>`:''}</dl><button class="button outline full" data-open-movement="out" data-product="${p.id}" data-place="${place.id}" data-lot="${l.id}" ${l.qty===0?'disabled':''}>このロットから使用 </button></article>`;
  }).join('')}</div>`:empty('該当するロットがありません','検索や期限の条件を変更してください。',true);
}
function historyPage() {
  $('#page').innerHTML=heading('権限と履歴')+`<section class="permissions-card"><div><div><h2>現在の権限：${roles[role].label}</h2><p>${roles[role].name}</p></div></div><div class="permission-tags"><span>閲覧・入出庫：可</span><span class="${role==='manager'?'':'muted'}">数量の訂正：${role==='manager'?'可能':'マネージャーのみ'}</span></div><details><summary>権限一覧</summary><div class="permission-table"><div><strong>操作</strong><strong>スタッフ</strong><strong>マネージャー</strong></div><div><span>在庫・ロット・全履歴の閲覧</span><span>可</span><span>可</span></div><div><span>入荷・使用の登録</span><span>可</span><span>可</span></div><div><span>理由付きの数量訂正</span><span>不可</span><span>可</span></div></div></details></section><section class="panel"><div class="section-title"><div><h2>操作履歴 <span id="history-count" class="count"></span></h2></div></div><div class="history-filters"><label>操作<select id="history-type">${[['all','すべての操作'],...Object.entries(movementLabels)].map(([v,l])=>`<option value="${v}" ${v===historyFilter.type?'selected':''}>${l}</option>`).join('')}</select></label><label>担当者<select id="history-actor">${[['all','すべての担当者'],['staff','スタッフ'],['manager','マネージャー']].map(([v,l])=>`<option value="${v}" ${v===historyFilter.actor?'selected':''}>${l}</option>`).join('')}</select></label></div><div id="history-results"></div></section>`;
  updateHistory();$('#history-type').onchange=e=>{historyFilter.type=e.target.value;updateHistory();};$('#history-actor').onchange=e=>{historyFilter.actor=e.target.value;updateHistory();};
}
function updateHistory() {
  const entries=[...state.events].reverse().filter(e=>(historyFilter.type==='all'||e.type===historyFilter.type)&&(historyFilter.actor==='all'||(e.type!=='initial'&&e.role===historyFilter.actor)));
  $('#history-count').textContent=`${entries.length}件`;
  $('#history-results').innerHTML=entries.length?`<div class="history-list">${entries.map(e=>{
    const p=productById(e.productId), place=placeById(e.placeId),lot=state.lots.find(l=>l.id===e.lotId),correction=e.type==='correction';
    return `<article class="history-entry" data-event-id="${esc(e.id)}" tabindex="-1"><div class="event-content"><div class="event-top"><span class="event-type ${e.type}">${movementLabels[e.type]}</span><time datetime="${e.at}">${timeLabel(e.at)}</time><span>${esc(e.actor)}</span></div><h3>${esc(p.name)}<span class="event-quantity">${correction?`${formatQty(e.fromQty,p)} → ${formatQty(e.toQty,p)}`:`${e.type==='initial'?'':e.after<e.before?'−':'+'}${formatQty(e.originalQty??e.qty,p)}`} <small>${p.unit}</small></span></h3><p class="event-place">${place.site} / ${place.name}<span>·</span>${esc(lot.code)}</p><p class="event-balance">ロット残量 ${formatQty(e.before,p)} → ${formatQty(e.after,p)} ${p.unit}${correction?'（訂正時）':'（記録時）'}</p>${e.purpose?'<p>用途　'+esc(usePurposes[e.purpose] || '調理・仕込み（旧記録）')+(e.businessDate?' ／ 営業日 '+esc(e.businessDate):'')+'</p>':''}${e.memo&&e.type!=='initial'?`<p class="event-memo">${correction?'<strong>訂正理由</strong> ':''}${esc(e.memo)}</p>`:''}${e.corrected?`<p class="corrected-note">訂正済み · 現在の登録数量 ${formatQty(e.qty,p)} ${p.unit}</p>`:''}</div>${e.batchId?`<div class="event-action"><button class="button small outline" data-yield-link="${esc(e.batchId)}">加工記録</button></div>`:''}${['in','out'].includes(e.type)?`<div class="event-action">${usageIsSettled(state,e)?'<span>営業締めで精算済み</span>':role==='manager'?`<button class="button small outline" data-correct="${e.id}">数量を訂正</button>`:'<span class="manager-only">訂正は<br>マネージャー</span>'}</div>`:''}</article>`;
  }).join('')}</div>`:empty('該当する履歴がありません','操作や担当者の条件を変更してください。');
}
function openCorrection(eventId) {
  if(role!=='manager'){toast('訂正はマネージャーの操作です');return;}
  const event=state.events.find(e=>e.id===eventId);
  const p=productById(event.productId), lot=state.lots.find(l=>l.id===event.lotId), loc=placeById(lot.placeId);
  const action=event.type==='in'?'入荷':'使用';
  openDialog('登録した数量を訂正',`<form id="correction-form" novalidate><div class="correction-summary"><strong>${esc(p.name)}</strong><p>${esc(loc.site)} / ${esc(loc.name)} · ${esc(lot.code)}</p><p>訂正前の${action}数量 <strong>${formatQty(event.qty,p)} ${p.unit}</strong></p></div><label class="field" for="correct-quantity">正しい${action}数量</label><div class="quantity-input"><input id="correct-quantity" name="quantity" inputmode="${p.unit==='kg'?'decimal':'numeric'}" value="${event.qty/(p.unit==='kg'?1000:1)}" maxlength="16" aria-describedby="correction-error"><select name="unit" aria-label="訂正数量の単位">${(p.unit==='kg'?['kg','g']:[p.unit]).map(u=>`<option>${u}</option>`).join('')}</select></div><label class="field">訂正理由<textarea name="reason" rows="2" maxlength="120" aria-describedby="correction-error"></textarea></label><div class="movement-preview" aria-live="polite"></div><p class="error-box" id="correction-error" role="alert" tabindex="-1" hidden></p><button class="button primary full" type="submit">訂正を登録する</button></form>`);
  const form=$('#correction-form'), f=form.elements, operationId=uniqueId();
  function preview() {
    const box=$('.movement-preview',form);
    try {
      const qty=toBase(f.quantity.value,f.unit.value,p), delta=correctionDelta(event,qty);
      box.innerHTML=balanceReview(p,loc,lot.code,total(state,p.id,loc.id),delta,lot.qty,'訂正による'+(delta<0?'減少':delta>0?'増加':'増減'));
      if(lot.qty+delta<0)box.textContent='訂正後のロット残量がマイナスになります。数量を確認してください。';
    } catch(error){box.textContent=error.message;}
  }
  form.oninput=()=>{form.dataset.dirty='yes';preview();};preview();
  form.onsubmit=async e=>{
    e.preventDefault();const b=$('[type="submit"]',form);if(b.disabled)return;b.disabled=true;
    try{await persist(correct(state,eventId,f.quantity.value,f.unit.value,f.reason.value,role,undefined,operationId));$('#dialog').close();render();toast('数量を訂正し、理由を履歴に残しました');}
    catch(error){showFormError(form,error);b.disabled=false;}
  };
}
function resetDialog() {
  openDialog('初期データに戻しますか？',`<div class="reset-content"><p>v.02 の在庫・発注・シフト・原価を初期データに戻します。${shared?"同じ共有サーバーを使うすべての端末に反映されます。":""}</p><div class="reset-actions"><button class="button outline" id="cancel-reset">戻る</button><button class="button primary" id="confirm-reset">初期データに戻す</button></div><p class="error-box" role="alert" tabindex="-1" hidden></p></div>`);
  $('#cancel-reset').onclick=()=>$('#dialog').close();$('#confirm-reset').onclick=async()=>{if(role!=='manager')return;try{await persist(seedV02(),true);resetPurchasingView();resetOperationsView();yieldView=newYieldView();filter={search:'',site:'',place:'',expiry:'all'};inventoryFilters={...filter};inventoryScroll=0;historyFilter={type:'all',actor:'all'};$('#dialog').close();navigate('orders',true,true);toast('v.02 を初期データに戻しました');}catch(error){showFormError($('.reset-content'),error);}};
}
function onAction(e) {
  const b=e.target.closest('button');if(!b||b.disabled)return;
  if(b.hasAttribute('data-refresh'))return refresh(true);
  if(b.hasAttribute('data-invite'))return showInvitations();
  if(b.hasAttribute('data-invoices'))return openInvoices({state,role,shared,commit,openDialog,render,toast,esc});
  if(b.dataset.tab)navigate(b.dataset.tab);
  if(b.hasAttribute('data-open-yield')) { yieldView.section='measure'; navigate('fugu-yield'); }
  if(b.dataset.yieldLink) {
    const batch=state.fuguBatches?.find(x=>x.id===b.dataset.yieldLink);
    if(batch) {
      Object.assign(yieldView,{mode:batch.mode,section:'records',sourceId:''});
      navigate('fugu-yield');
      const entry=[...document.querySelectorAll('.yield-history')].find(d=>d.dataset.batch===batch.id);
      if(entry){entry.open=true;entry.querySelector('summary').focus();}
    }
  }
  if(b.dataset.detail)openStockDetail(b.dataset.detail,b.dataset.place);
  if(b.dataset.openMovement)openMovement(b.dataset.openMovement,b.dataset.product,b.dataset.place,b.dataset.lot);
  if(b.dataset.expiry){if(!navigate('lots'))return;filter={search:'',site:'',place:'',expiry:b.dataset.expiry};renderPage();}
  if(b.dataset.showLots){if(!navigate('lots'))return;filter={search:productById(b.dataset.showLots).code,site:'',place:b.dataset.place,expiry:'all'};renderPage();}
  if(b.dataset.lotFilter){filter.expiry=b.dataset.lotFilter;renderPage();}
  if(b.hasAttribute('data-clear-filters')){filter={search:'',site:'',place:'',expiry:'all'};renderPage();}
  if(b.dataset.historyEntry) {
    historyFilter={type:'all',actor:'all'};navigate('history');
    const entry=[...document.querySelectorAll('[data-event-id]')].find(el=>el.dataset.eventId===b.dataset.historyEntry);
    entry?.focus();
  }
  if(b.dataset.correct)openCorrection(b.dataset.correct);
  if(b.hasAttribute('data-reset'))resetDialog();
}
// Keep a composition-confirming Enter available to the IME without submitting its form.
let composing = false, imeEnter = false;
document.addEventListener('compositionstart',()=>{composing=true;},true);
document.addEventListener('compositionend',()=>{composing=false;},true);
document.addEventListener('keydown',event=>{
  if (event.key === 'Enter' && (composing || event.isComposing || event.keyCode === 229)) {
    imeEnter=true;setTimeout(()=>{imeEnter=false;},0);
  }
},true);
document.addEventListener('submit',event=>{
  if (composing || imeEnter) {event.preventDefault();event.stopImmediatePropagation();}
},true);
function hashTab() { const name=location.hash.slice(1);return name==='fugu-yield' ? name : tabs.find(t=>t.id===name)?.id || 'orders'; }
window.addEventListener('hashchange',()=>{if(state)navigate(hashTab(),false);});
const safeToRefresh=()=>!store.busy && !$('#dialog').open && !document.querySelector('#page form[data-dirty="yes"]');
async function refresh(manual=false) {
  if(!manual && (document.hidden || !safeToRefresh()))return;
  if(manual && !allowDiscard(document.querySelector('#page form[data-dirty="yes"]')))return;
  try {
    const next=await store.refresh(true,()=>manual || safeToRefresh());
    if(next){state=next;warning='';render();}
    if(manual)toast('最新の状態を確認しました');
  }catch(error){if(manual)toast(error.message);else if(shared){const label=$('[data-refresh]');if(label)label.textContent='接続を再確認';}}
}
async function start(){
  try{state=await store.refresh();tab=hashTab();render();}
  catch(error){$('#app').innerHTML='<main><h1>深廣 v.02</h1><p role="alert">'+esc(error.message)+'</p><button class="button outline" id="retry-load">読み込み直す</button></main>';$('#retry-load').onclick=start;}
}
async function showInvitations(){
  try{
    const response=await fetch('./api/invitations',{cache:'no-store'});
    if(!response.ok)throw new Error('共有リンクを取得できませんでした。');
    const {links}=await response.json();
    openDialog('他の端末で開く',links.length?'<p>同じWi-Fiのスマホで、この招待リンクを開いてください。PCのデモを起動中に使えます。</p>'+
      links.map((item,i)=>'<div><label class="field">'+esc(item.name)+' の招待リンク<input readonly value="'+esc(item.url)+'"></label><button class="button outline" data-copy-invite="'+i+'">リンクをコピー</button></div>').join('')+
      '<p role="status" data-copy-result></p>':'<p>利用できるネットワークがありません。PCのWi-Fi接続を確認してください。</p>');
    for(const copy of document.querySelectorAll('[data-copy-invite]'))copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(links[Number(copy.dataset.copyInvite)].url);$('[data-copy-result]').textContent='コピーしました';}
      catch{copy.parentElement.querySelector('input').select();$('[data-copy-result]').textContent='選択したリンクをコピーしてください。';}
    };
  }catch(error){toast(error.message);}
}
await start();
setInterval(()=>{if(state)refresh();},2500);
document.addEventListener('visibilitychange',()=>{if(state && !document.hidden)refresh();});
