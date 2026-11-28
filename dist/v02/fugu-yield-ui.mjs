import { uniqueId } from './id.mjs';
import { fuguParts, placeById, productById } from './domain.mjs';
import { cancelYield, measureYield, rateText, recordYield, savePart, sourceProduct, yieldModes, yieldTotals } from './fugu-yield.mjs';
import { sourceLotCost, allocationPreview, confirmAllocation, recipeCostExample, adoptRecipePrices } from './cost-allocation.mjs';

export const newYieldView = () => ({ section: 'measure', mode: 'whole', partId: 'fugu', sourceId: '' });
const grams = n => n.toLocaleString('ja-JP') + ' g';
const differenceText = n => (n > 0 ? '＋' : n < 0 ? '−' : '') + new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 }).format(Math.abs(n)) + ' pt';
const tabs = { measure: '計量・登録', records: '実績・加工履歴', cost:'部位原価', parts: '部位と基準' };
const scope = loc => loc.site + ' / ' + loc.name;
const when = at => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(at));

export function renderYieldPage({ page, state, role, view, render, persist, openDialog, openMovement, allowDiscard, showFormError, toast, esc }) {
  const ops = state.operations, parts = fuguParts(ops);
  const manager = role === 'manager', whole = view.mode === 'whole';
  const selected = parts.find(p => p.id === view.partId) ?? parts[0];
  const visibleParts = whole ? parts : [selected];
  const rawId = sourceProduct(view.mode, selected.id);
  const sourceLots = state.lots.filter(l => l.productId === rawId && l.qty > 0);
  const source = sourceLots.find(l => l.id === view.sourceId);
  const batches = state.fuguBatches ?? [];
  const title = section => `<h2>${section}</h2>`;
  const button = (attribute, text, style = 'outline') => `<button type="button" class="button ${style}" ${attribute}>${text}</button>`;
  const note = text => `<p class="helper">${text}</p>`;
  const errorBox = '<p class="error-box" role="alert" tabindex="-1" hidden></p>';
  const flag = bool => bool ? ' selected' : '';
  const lotFor = id => state.lots.find(l => l.id === id);
  const draft = () => page.querySelector('#yield-form');
  const segment = (items, current, attr, label) => `<nav class="op-tabs yield-tabs" aria-label="${label}">${Object.entries(items).map(([key, name]) =>
    `<button type="button" data-${attr}="${key}" aria-pressed="${current === key}">${name}</button>`).join('')}</nav>`;
  const modes = () => `<div class="yield-modes" role="group" aria-label="歩留率の計算方法">${Object.entries(yieldModes).map(([key, label]) =>
    `<button type="button" data-yield-mode="${key}" aria-pressed="${key === view.mode}"><strong>${label}</strong><small>${key === 'whole' ? '各部位の加工後重量 ÷ 丸魚の加工前重量' : '同じ部位の加工後重量 ÷ その部位の加工前重量'}</small></button>`).join('')}</div>`;

  function measuredRow(part) {
    const ref = whole ? part.wholeRate : part.partRate;
    return `<fieldset class="yield-output" data-output="${part.id}"><legend>${esc(part.name)}</legend>
      <label class="field">加工後重量（g）<input name="weight-${part.id}" inputmode="numeric" maxlength="12" autocomplete="off"></label>
      <div class="yield-row-rate"><span data-line-rate="${part.id}">歩留率 —</span><span class="yield-reference">基準 ${ref == null ? '未設定' : rateText(ref)}</span></div>
      <details><summary>部位ロットの期限（任意）</summary><div class="field-grid">
        <label class="field">期限の種類<select name="kind-${part.id}"><option>不明</option><option>消費期限</option><option>賞味期限</option></select></label>
        <label class="field">期限日<input name="expiry-${part.id}" type="date" disabled></label>
      </div></details></fieldset>`;
  }
  function measurePage() {
    return modes() + `<form id="yield-form" class="yield-layout" novalidate>
      <section class="panel op-panel"><div class="op-title">${title(whole ? '丸魚の計量' : '部位の計量')}
      ${!source ? button('data-yield-example','仮の計量例を試す','subtle') : ''}</div>
      ${whole ? '' : `<label class="field">加工する部位<select name="partId">${parts.map(p => `<option value="${p.id}"${flag(p.id === selected.id)}>${esc(p.name)}</option>`).join('')}</select></label>`}
      <label class="field">加工元ロット<select name="sourceId"><option value="">試算のみ（在庫に反映しない）</option>${sourceLots.map(l =>
        `<option value="${esc(l.id)}"${flag(l.id === source?.id)}>${esc(l.code)} · ${esc(scope(placeById(l.placeId)))} · ${grams(l.qty)}</option>`).join('')}</select></label>
      <div class="yield-source"><span>${esc(productById(rawId, ops).name)}${sourceLots.length ? '' : ' · 入荷ロットなし'}</span>${button('data-yield-receive','加工元を入荷')}</div>
      <label class="field">${whole ? '今回加工する丸魚の重量' : esc(selected.name)+'の加工前重量'}（g）<input name="gross" inputmode="numeric" maxlength="12" autocomplete="off"></label>
      <h3 class="stock-subhead">加工後の実測</h3>${note('量った部位を入力します。空欄は未計量、0 gは計量済みとして記録します。')}
      ${visibleParts.map(measuredRow).join('')}</section>
      <section class="panel op-panel yield-review">${title('歩留率と在庫の確認')}<div id="yield-preview" aria-live="polite" tabindex="-1"></div>
      ${errorBox}<button type="submit" class="button primary full" ${source ? '' : 'disabled'}>加工を記録して在庫に反映</button>
      ${!source ? note('在庫に反映するには加工元ロットを選択してください。') : ''}</section></form>`;
  }
  function outputList(measurement) {
    return `<dl class="yield-values">${measurement.lines.map(line => {
      const rate = line.weight / measurement.gross * 100;
      return `<div><dt>${esc(line.name)}</dt><dd>${grams(line.weight)} · <strong>${rateText(rate)}</strong>
        ${line.standard == null ? '' : `<small>基準 ${rateText(line.standard)} ／ 差 ${differenceText(rate - line.standard)}</small>`}
        ${line.lotId ? `<small>部位ロット ${esc(lotFor(line.lotId).code)}</small>` : ''}</dd></div>`;
    }).join('')}</dl>`;
  }
  function recordsPage() {
    const totals = yieldTotals(batches, view.mode);
    const displayed = batches.filter(b => b.mode === view.mode).reverse();
    return modes() + `<section class="panel op-panel">${title('部位別の実績')}
      ${totals.length ? note('この方式で各部位を計量した記録の、加工後重量合計 ÷ 加工前重量合計です。') +
        `<dl class="yield-values">${totals.map(t => `<div><dt>${esc(t.name)} <small>${t.count}件</small></dt><dd><strong>${rateText(t.weight / t.gross * 100)}</strong><small>${grams(t.weight)} ÷ ${grams(t.gross)}</small></dd></div>`).join('')}</dl>` : note('この方式の実績はまだありません。')}</section>
      <section class="panel op-panel">${title('加工履歴')}${displayed.length ? displayed.map(b => {
        const parent = lotFor(b.sourceId);
        return `<details class="yield-history" data-batch="${esc(b.id)}"><summary>${esc(parent.code)} · ${grams(b.gross)} · ${when(b.at)}${b.cancelled ? ' · 取消済み' : ''}</summary>
          <p>${esc(productById(parent.productId, ops).name)} · ${esc(scope(placeById(parent.placeId)))} · ${esc(b.actor)}</p>
          ${outputList(b)}${note('重量差（加工前 − 加工後合計） '+grams(b.difference))}${b.mode==='whole' && !b.cancelled?button(`data-cost-batch="${esc(b.id)}"`,b.costAllocation?'確定した部位原価':'部位原価を試算'):''}
          ${b.cancelled ? note('取消 '+when(b.cancelled.at)+' · '+esc(b.cancelled.actor)+' · '+esc(b.cancelled.reason)) :
            (manager ? button(`data-cancel-batch="${esc(b.id)}"`,'加工を取り消す') : '')}</details>`;
      }).join('') : note('加工元ロットを選んで記録すると、元と部位のロットをここで確認できます。')}</section>`;
  }
  function partsPage() {
    return `<section class="panel op-panel"><div class="op-title">${title('部位と基準歩留率')}${manager ? button('data-edit-part=""','部位を追加','primary') : ''}</div>
      ${note('方式ごとに深廣の基準値を設定できます。初期の部位名はデモ用です。')}
      ${parts.map(p => `<div class="op-line"><div><strong>${esc(p.name)}</strong><small>丸魚基準　${p.wholeRate == null ? '未設定' : rateText(p.wholeRate)}　／　部位基準　${p.partRate == null ? '未設定' : rateText(p.partRate)}</small></div>
        ${manager ? button(`data-edit-part="${p.id}"`,'基準を編集') : ''}</div>`).join('')}
      ${manager ? '' : note('部位の追加と基準の編集はマネージャーが行います。')}</section>`;
  }
  function openPart(id) {
    const part = parts.find(p => p.id === id);
    const fields = [['wholeRate','丸魚基準（%）'],['partRate','部位基準（%）']];
    openDialog(part ? part.name + 'の基準' : '部位を追加', `<form class="op-form">${part ? '' : '<label class="field">部位名<input name="name" maxlength="30" required></label>'}
      ${fields.map(([key, label]) => `<label class="field">${label}<input name="${key}" inputmode="decimal" value="${part?.[key] ?? ''}" placeholder="未設定"></label>`).join('')}
      ${note('空欄のままでも実測歩留率を記録できます。')}${errorBox}<button type="submit" class="button primary full">部位設定を保存</button></form>`);
    const form = document.querySelector('#dialog form');
    form.oninput = () => { form.dataset.dirty = 'yes'; };
    form.onsubmit = async event => {
      event.preventDefault();
      try {
        const next = structuredClone(state);
        savePart(next.operations, { ...Object.fromEntries(new FormData(form)), id }, role);
        await persist(next); document.querySelector('#dialog').close(); render(); toast('部位設定を保存しました');
      } catch (error) { showFormError(form, error); }
    };
  }
  function openCancel(id) {
    const batch = batches.find(b => b.id === id);
    const parent = lotFor(batch.sourceId);
    openDialog('加工の取消', `<form class="op-form">${note(esc(parent.code)+'に '+grams(batch.gross)+' を戻し、この加工で作った部位ロットの残量を0にします。')}
      ${batch.costAllocation?.adoptedAt?note('この加工で採用した共通レシピ単価は、必要に応じてレシピ設定で更新してください。'):''}
      ${outputList(batch)}<label class="field">取消理由<input name="reason" maxlength="120" required></label>${errorBox}
      <button type="submit" class="button primary full">理由を記録して取り消す</button></form>`);
    const form = document.querySelector('#dialog form');
    form.oninput = () => { form.dataset.dirty = 'yes'; };
    form.onsubmit = async event => {
      event.preventDefault();
      try {
        await persist(cancelYield(state, id, form.elements.reason.value, role));
        document.querySelector('#dialog').close(); render(); toast('加工を取り消しました');
      } catch (error) { showFormError(form, error); }
    };
  }

  const money=value=>Math.round(value).toLocaleString('ja-JP')+'円';
  const costBatches=batches.filter(b=>b.mode==='whole' && !b.cancelled).slice().reverse();
  const costBatch=costBatches.find(b=>b.id===view.costId)??costBatches[0];
  function costResults(a,b) {
    const resultRows=a.lines.map(row=>`<div><dt>${esc(b.lines.find(l=>l.partId===row.partId).name)}</dt><dd>${money(row.yen)}<small>${grams(row.weight)}　係数 ${row.factor} ／ ${money(row.price)}/kg</small><small>部位ロット ${esc(lotFor(row.lotId).code)}</small></dd></div>`).join('');
    const examples=ops.recipes.filter(r=>r.lines.some(line=>a.lines.some(row=>row.partId===line.product))).map(recipe=>{
      const sample=recipeCostExample(ops,recipe,a);
      return `<details><summary>${esc(recipe.name)}　${sample.total===null?'単価未設定':money(sample.total)+' / 食'}</summary>${sample.lines.map(l=>`<p>${esc(l.product.name)}　${l.base.toLocaleString()} ${l.product.unit==='kg'?'g':esc(l.product.unit)}　${l.cost===null?'未設定':money(l.cost)}（${l.allocated?'部位配賦':'登録単価'}）</p>`).join('')}</details>`;
    });
    return `<div class="op-title"><h3>${b.costAllocation?'確定した配賦':'配賦の試算'}</h3><strong>${money(a.amount)}</strong></div>
      <p class="helper">丸魚ロット ${money(a.sourceAmount)}・${grams(a.sourceGrams)} のうち、今回加工した ${grams(a.gross)} 分です。</p>
      <dl class="yield-values">${resultRows}</dl><p>配賦合計　${money(a.lines.reduce((sum,row)=>sum+row.yen,0))}</p>
      <h3 class="stock-subhead">一皿の原価試算</h3>${examples.length?note('1kgあたりの単価は整数円、一皿の金額は材料費を合計して円に丸めます。')+examples.join(''):note('この部位を使うレシピはありません。')}`;
  }
  function costPage() {
    if(!costBatch)return `<section class="panel op-panel">${title('丸魚の部位原価')}${note('丸魚の計量を記録すると、仕入額を部位に配分できます。')}</section>`;
    const b=costBatch,a=b.costAllocation,source=sourceLotCost(state,b);
    const picker=`<label class="field">丸魚の加工記録<select data-cost-picker>${costBatches.map(v=>`<option value="${esc(v.id)}"${flag(v.id===b.id)}>${esc(lotFor(v.sourceId).code)} ／ ${when(v.at)} ／ ${grams(v.gross)} ／ ${v.costAllocation?'確定済み':'未確定'}</option>`).join('')}</select></label>`;
    const date=a?note('配賦確定 '+when(a.at)+(a.adoptedAt?' ／ 共通レシピ単価に採用 '+when(a.adoptedAt):'')):'';
    const entries=b.lines.filter(row=>row.weight>0);
    const receipt=note(esc(source.source.supplier)+' ／ 入荷 '+esc(source.source.received)+(source.invoiceNumber?' ／ 伝票 '+esc(source.invoiceNumber):''));
    const review=receipt+(source.changed?note('確定後に元ロットの仕入額または入荷重量が変更されています。'): '');
    if(a)return `<section class="panel op-panel">${picker}${date}${review}<p>${a.method==='weight'?'重量比で配賦':'重量 × 係数で配賦'}</p>${costResults(a,b)}${manager && !a.adoptedAt && !source.changed?button('data-adopt-cost','レシピに採用する単価を確認','primary'):''}</section>`;
    return `<section class="panel op-panel">${picker}<form id="yield-form" class="op-form" novalidate>${review}
      <label class="field">丸魚の入荷ロット全体の仕入額（円）<input name="sourceAmount" type="number" step="1" min="0" max="100000000000" inputmode="numeric" value="${source.amount??''}" ${source.amount!==null?'readonly':''}></label>
      ${note(esc(source.label)+' ／ 入荷重量 '+grams(source.grams)+' ／ 今回の加工 '+grams(b.gross))}
      ${source.amount===null?note('ここで入力した仕入額は配賦に使用します。週報の入荷単価は「週次原価率」の入荷明細で登録してください。'):''}
      <label class="field">配賦方式<select name="method"><option value="">方式を選択</option><option value="weight">加工後の重量比</option><option value="factor">加工後の重量 × 部位の係数</option></select></label>
      <div data-factor-fields hidden>${entries.map(l=>`<label class="field">${esc(l.name)}の係数<input name="factor-${esc(l.partId)}" type="number" min="0" max="999.99" step="0.01" inputmode="decimal"></label>`).join('')}</div>
      <div data-cost-preview aria-live="polite"></div>${errorBox}
      ${manager?'<label class="count-filter"><input type="checkbox" name="checked">計量済みの部位に全額を配賦する内容を確認した</label><button class="button primary" type="submit">配賦を確定</button>':note('配賦を確定するにはマネージャーに切り替えてください。')}</form></section>`;
  }
  function bindCost() {
    if(!costBatch)return;
    const picker=page.querySelector('[data-cost-picker]');
    picker.onchange=()=>{if(!changeView({costId:picker.value},'[data-cost-picker]'))picker.value=costBatch.id;};
    const form=draft(),a=costBatch.costAllocation;
    if(a) {
      const adopt=page.querySelector('[data-adopt-cost]');
      if(adopt)adopt.onclick=()=>{
        openDialog('共通レシピの計算単価を更新',`<form class="op-form">${note('全拠点で次の営業締めから使います。済んだ締めの原価は保存時の金額です。')}
        ${a.lines.map(row=>`<p>${esc(productById(row.partId,ops).name)}　${ops.prices[row.partId]==null?'未設定':money(ops.prices[row.partId])} → ${money(row.price)}/kg</p>`).join('')}${errorBox}<button class="button primary" type="submit">全拠点のレシピ単価に採用</button></form>`);
        const confirm=document.querySelector('#dialog form');
        confirm.onsubmit=async ev=>{
          ev.preventDefault();const submit=confirm.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;
          try{const next=structuredClone(state);adoptRecipePrices(next,costBatch.id,role);await persist(next);document.querySelector('#dialog').close();render();toast('次の営業締めから使うレシピ単価を更新しました');}
          catch(err){showFormError(confirm,err);submit.disabled=false;}
        };
      };
      return;
    }
    const read=()=>({sourceAmount:form.elements.sourceAmount.value,method:form.elements.method.value,
      factors:Object.fromEntries(costBatch.lines.filter(l=>l.weight>0).map(l=>[l.partId,form.elements['factor-'+l.partId].value]))});
    function preview(ev) {
      if(ev){form.dataset.dirty='yes';if(ev.target.name!=='checked' && form.elements.checked)form.elements.checked.checked=false;}
      const input=read(),box=page.querySelector('[data-cost-preview]');
      page.querySelector('[data-factor-fields]').hidden=input.method!=='factor';
      try{box.innerHTML=costResults(allocationPreview(state,costBatch.id,input),costBatch);}
      catch(error){box.textContent=error.message;}
    }
    form.oninput=preview;preview();
    form.onsubmit=async ev=>{
      ev.preventDefault();if(!manager)return;
      const submit=form.querySelector('[type=submit]');if(submit.disabled)return;submit.disabled=true;
      try{
        if(!form.elements.checked.checked)throw new Error('計量済み部位への配賦金額を確認してください。');
        const next=structuredClone(state);confirmAllocation(next,costBatch.id,read(),role);await persist(next);render();toast('部位原価を確定しました');
      }catch(error){showFormError(form,error);submit.disabled=false;}
    };
  }
  const content = view.section === 'cost' ? costPage() : view.section === 'parts' ? partsPage() : view.section === 'records' ? recordsPage() : measurePage();
  page.innerHTML = `<div class="page-heading"><h1>フグの歩留まり</h1></div><div class="op-workspace">${segment(tabs, view.section, 'yield-section','歩留まりメニュー')}${content}</div>`;
  function readForm() {
    const f = draft().elements;
    const outputs = Object.fromEntries(visibleParts.map(p => [p.id, { weight: f['weight-'+p.id].value, expiryType: f['kind-'+p.id].value, expiry: f['expiry-'+p.id].value }]));
    return { mode: view.mode, partId: selected.id, sourceId: f.sourceId.value, gross: f.gross.value, outputs };
  }
  function preview() {
    const box = page.querySelector('#yield-preview');
    const input = readForm();
    for (const label of page.querySelectorAll('[data-line-rate]')) label.textContent = '歩留率 —';
    try {
      if (!input.gross.trim()) { box.textContent = '加工前と加工後の重量をgで入力してください。'; return; }
      const result = measureYield(ops, input);
      for (const line of result.lines) {
        page.querySelector(`[data-line-rate="${line.partId}"]`).textContent = '歩留率 '+rateText(line.weight / result.gross * 100);
      }
      const parent = source ? `<p class="review-target">${esc(scope(placeById(source.placeId)))} · ${esc(source.code)}</p>` : '';
      const remainder = source && result.gross <= source.qty ? '加工元残量 '+grams(source.qty)+' → '+grams(source.qty - result.gross) :
        source ? '加工前重量が元ロットの残量を超えています。' : '試算のみ';
      box.innerHTML = parent + note('加工前 '+grams(result.gross)) + outputList(result) +
        note('加工後合計 '+grams(result.recovered)+' ／ 重量差 '+grams(result.difference)) + `<p class="yield-balance">${remainder}</p>`;
    } catch (error) { box.textContent = error.message; }
  }
  function changeView(update, selector) {
    if (!allowDiscard(draft())) return false;
    Object.assign(view, update);
    render();
    if (selector) document.querySelector(selector)?.focus({preventScroll:true});
    return true;
  }
  page.onclick = event => {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.dataset.yieldSection && b.dataset.yieldSection !== view.section) changeView({section:b.dataset.yieldSection}, '[data-yield-section][aria-pressed=true]');
    if (b.dataset.yieldMode && b.dataset.yieldMode !== view.mode) changeView({mode:b.dataset.yieldMode, sourceId:''}, '[data-yield-mode][aria-pressed=true]');
    if (b.hasAttribute('data-edit-part')) openPart(b.dataset.editPart);
    if (b.dataset.cancelBatch) openCancel(b.dataset.cancelBatch);
    if (b.dataset.costBatch) changeView({section:'cost',costId:b.dataset.costBatch},'[data-cost-picker]');
    if (b.hasAttribute('data-yield-receive') && allowDiscard(draft())) openMovement('in', rawId, source?.placeId || '');
    if (b.hasAttribute('data-yield-example') && allowDiscard(draft())) {
      const form = draft();
      form.reset();
      form.querySelectorAll('input[type=date]').forEach(el => { el.disabled = true; });
      form.elements.gross.value = '1000';
      form.elements['weight-'+visibleParts[0].id].value = whole ? '600' : '800';
      if (whole && visibleParts[1]) form.elements['weight-'+visibleParts[1].id].value = '200';
      delete form.dataset.dirty;
      preview();
      const result = page.querySelector('#yield-preview');
      result.focus({preventScroll:true});
      if (window.matchMedia('(max-width:760px)').matches) result.scrollIntoView({block:'center'});
    }
  };
  if(view.section==='cost'){bindCost();return;}
  const form = draft();
  if (!form) return;
  form.onchange = event => {
    const el = event.target;
    if (el.name === 'sourceId' || el.name === 'partId') {
      const update = el.name === 'sourceId' ? {sourceId: el.value} : {partId: el.value, sourceId:''};
      if (!changeView(update, `#yield-form [name="${el.name}"]`)) el.value = el.name === 'partId' ? selected.id : (source?.id ?? '');
      return;
    }
    if (el.name.startsWith('kind-')) {
      const date = form.elements['expiry-' + el.name.slice(5)];
      date.disabled = el.value === '不明';
      if (date.disabled) date.value = '';
    }
    preview();
  };
  form.oninput = event => {
    if (['partId','sourceId'].includes(event.target.name)) return;
    form.dataset.dirty = 'yes'; form.querySelector('.error-box').hidden = true; preview();
  };
  const operationId = uniqueId();
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    if (!source || submit.disabled) return;
    submit.disabled = true;
    try {
      await persist(recordYield(state, { ...readForm(), operationId }, role));
      view.section = 'records'; view.sourceId = '';
      render();
      const record = document.querySelector('.yield-history');
      if (record) { record.open = true; record.querySelector('summary').focus({preventScroll:true}); }
      toast('加工を記録し、部位別在庫に反映しました');
    } catch (error) { showFormError(form,error); submit.disabled = false; }
  };
  preview();
}
