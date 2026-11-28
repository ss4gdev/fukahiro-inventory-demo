import { today, validDate, offsetDate, productById, recipeProducts, places, saturdayBook, formatQty } from './domain.mjs';
import { positions, references, firstStaff, weekOf, lastWeek, rollingHours, rollingLimit, hoursText, savePerson, saveSlot, recordActual, saveWish, closeDay, saveWeek, countProducts, weekTotals, saveRecipe, baseUnits } from './operations.mjs';

const freshView = () => ({ shiftWeek:weekOf(today()), costWeek:lastWeek(today()), shiftTab:'schedule', costTab:'report', slotFilter:'open', focus:'', businessDate:today(), site:places[0].site });
let view = freshView();
export function resetOperationsView() { view = freshView(); }
const e = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const siteNames = [...new Set(places.map(p => p.site))];
const shortDate = date => date.slice(5).replace('-', '/') + '（' + '日月火水木金土'[new Date(date + 'T00:00:00Z').getUTCDay()] + '）';
const yen = n => n == null ? '—' : Math.round(n).toLocaleString('ja-JP') + '円';
const option = (value, label, current) => `<option value="${e(value)}" ${value === current ? 'selected' : ''}>${e(label)}</option>`;
const button = (action, label, id = '', style = 'outline') => `<button type="button" class="button ${style}" data-op="${action}" data-id="${e(id)}">${e(label)}</button>`;
const field = (name, label, value, attrs = '') => `<label class="field">${e(label)}<input name="${e(name)}" value="${e(value)}" ${attrs}></label>`;
const select = (name, label, choices, current) => `<label class="field">${e(label)}<select name="${name}">${choices.map(([v,l]) => option(v,l,current)).join('')}</select></label>`;
const area = (title, contents, action = '') => `<section class="panel op-panel"><div class="op-title"><h2>${title}</h2>${action}</div>${contents}</section>`;
const note = text => `<p class="op-note">${e(text)}</p>`;
const tabs = (choices, active) => `<nav class="op-tabs" aria-label="画面の切り替え">${choices.map(([key,label]) => `<button type="button" data-op="section" data-id="${key}" aria-pressed="${key === active}">${label}</button>`).join('')}</nav>`;
const moneyInput = 'type="number" min="0" step="1" required inputmode="numeric"';

export function renderOperations({ page, tab, role, state, commit, render, openDialog, toast, showFormError }) {
  const ops = state.operations, manager = role === 'manager', shifts = tab === 'shifts';
  const week = shifts ? view.shiftWeek : view.costWeek;
  const end = offsetDate(week, 6);
  const weeklySlots = ops.slots.filter(s => s.date >= week && s.date <= end)
    .sort((a,b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.position.localeCompare(b.position));
  const visibleSlots = weeklySlots.filter(s => view.slotFilter !== 'open' || !s.staff);
  const focus = visibleSlots.find(s => s.id === view.focus) || visibleSlots.find(s => s.date >= today()) || visibleSlots[0];
  const person = id => ops.people.find(p => p.id === id);
  const staffOptions = ops.people.map(p => [p.id, p.name]);
  const currentSection = shifts ? view.shiftTab : view.costTab;
  const writable = () => { if (!manager) throw new Error('マネージャーに切り替えてください。'); };
  const weekBar = () => `<div class="op-period">${button('prev','前週')}<div><b>${week.slice(0,4)}年 ${shortDate(week)} 〜 ${shortDate(end)}</b></div>${button('next','翌週')}</div>`;

  function dialog(title, html, submitLabel, submit) {
    openDialog(title, `<form class="op-form">${html}<p class="error-box" role="alert" tabindex="-1" hidden></p><button type="submit" class="button primary full">${submitLabel}</button></form>`, true);
    const form = document.querySelector('#dialog .op-form');
    form.onsubmit = event => {
      event.preventDefault();
      try {
        const data = Object.fromEntries(new FormData(form));
        const message = submit(data);
        document.querySelector('#dialog').close();
        render();
        toast(message || '保存しました');
      } catch (error) { showFormError(form, error); }
    };
    return form;
  }
  function wishText(id, date) {
    const w = ops.wishes.find(w => w.date === date && w.staff === id);
    return !w ? '未提出' : w.type === 'off' ? '休み希望' : w.start + '–' + w.end;
  }
  function slotList() {
    const dates = [...new Set(visibleSlots.map(s => s.date))];
    const filter = '<div class="op-filter">' + [['open','空き枠'],['all','全枠']].map(([key,label]) => `<button type="button" data-op="slotFilter" data-id="${key}" aria-pressed="${view.slotFilter === key}">${label}</button>`).join('')+'</div>';
    return filter + (dates.length ? dates.map(date => `<div class="op-day"><h3>${shortDate(date)}</h3><div class="op-day-slots">${visibleSlots.filter(s => s.date === date).map(s => `<button type="button" data-op="focus" data-id="${e(s.id)}" class="op-slot ${s.id === focus?.id ? 'chosen' : ''}" aria-pressed="${s.id === focus?.id}"><span>${s.start}–${s.end}</span><strong>${positions[s.position]}</strong><span class="${s.staff ? '' : 'vacancy'}">${e(s.staff ? person(s.staff).name : '空き枠')}</span></button>`).join('')}</div></div>`).join('') : note(view.slotFilter === 'open' ? 'この週に未配置の枠はありません。' : 'この週の勤務枠はまだありません。'));
  }
  function schedule() {
    const referenceDate = focus?.date || week;
    const targetPosition = focus?.position || 'hall';
    const titles = { ...references, open:'週間の勤務枠' };
    const blocks = {
      open: () => slotList(),
      wishes: () => ops.people.map(p => `<div class="op-line"><strong>${e(p.name)}</strong><span>${e(wishText(p.id, referenceDate))}</span></div>`).join(''),
      skills: () => ops.people.map(p => `<div class="op-line"><strong>${e(p.name)}</strong><span>${positions[targetPosition]} <b class="skill-grade">${p[targetPosition]}</b></span></div>`).join(''),
      hours: () => ops.people.map(p => {
        const w = rollingHours(ops,p.id,referenceDate);
        return `<div class="op-line"><div><strong>${e(p.name)}</strong><small>${shortDate(w.start)}〜${shortDate(w.end)}　実働 ${hoursText(w.actual)} · 予定 ${hoursText(w.planned)}</small></div><strong class="${w.total >= rollingLimit ? 'negative' : ''}">${w.total >= rollingLimit ? '28時間以上・要確認' : '追加可 '+hoursText(w.remaining)}</strong></div>`;
      })
    };
    return weekBar() + `<div class="op-summary"><div><span>今週の空き枠</span><strong>${weeklySlots.filter(s => !s.staff).length}<small> / ${weeklySlots.length} 枠</small></strong></div><div>${manager ? button('newSlot','勤務枠を追加','','primary') : button('wish','勤務希望を入力')}</div></div>` +
      (ops.hidden.includes('open') ? select('focusSlot','参照する勤務枠',weeklySlots.map(s => [s.id,shortDate(s.date)+' '+s.start+' '+positions[s.position]+' '+(person(s.staff)?.name || '空き')]),focus?.id) : '') +
      (focus ? area('選択中の勤務枠', `<div class="op-line"><div><strong>${shortDate(focus.date)}　${focus.start}–${focus.end}</strong><small>${positions[focus.position]}　${e(focus.staff ? person(focus.staff).name : '担当者未定')}</small></div>${manager && focus.actual == null ? button('editSlot','配置を編集',focus.id) : ''}</div>`) : '') +
      `<div class="op-board">${ops.layout.filter(key => !ops.hidden.includes(key)).map(key => area(titles[key], blocks[key](), key === 'open' ? '' : `<span class="op-note">${shortDate(referenceDate)}</span>`)).join('')}</div>` +
      (manager ? button('layout','表示項目と順番を変更') : '');
  }
  function peoplePage() {
    return area('スタッフ一覧', note('勤務時間は各スタッフとも、連続するどの7日間でも28時間未満です。') + ops.people.map(p => `<div class="op-line"><div><strong>${e(p.name)}</strong><small>ホール ${p.hall}　厨房 ${p.kitchen}</small></div>${manager ? button('person','編集',p.id) : ''}</div>`).join(''), manager ? button('person','スタッフ追加','','primary') : '');
  }
  function attendance() {
    const selectable = weeklySlots.filter(s => s.staff && (manager || s.staff === firstStaff));
    return weekBar() + area('実働の手入力', selectable.length ? selectable.map(s => {
      const w = rollingHours(ops,s.staff,s.date);
      const warning = w.total >= rollingLimit ? `<small class="negative">${shortDate(w.start)}〜${shortDate(w.end)}の実働・予定合計 ${hoursText(w.total)}。勤務枠を確認してください。</small>` : '';
      return `<div class="op-line"><div><strong>${shortDate(s.date)}　${e(person(s.staff).name)}</strong><small>${positions[s.position]}　${s.start}–${s.end}　予定 ${hoursText(s.duration)}</small>${warning}</div><div><b>${s.actual == null ? '未入力' : hoursText(s.actual)}</b>${s.date <= today() ? button('actual', s.actual == null ? '入力' : '修正',s.id) : ''}</div></div>`;
    }).join('') : note('この週には対象の勤務がありません。'));
  }
  function wishes() {
    const rows = ops.wishes.filter(w => w.date >= week && w.date <= end && (manager || w.staff === firstStaff)).sort((a,b) => a.date.localeCompare(b.date));
    return weekBar() + area('勤務希望・休み希望', rows.length ? rows.map(w => `<div class="op-line"><strong>${shortDate(w.date)}　${e(person(w.staff).name)}</strong><span>${e(wishText(w.staff,w.date))}</span>${button('wish','編集',w.staff+'/'+w.date)}</div>`).join('') : note('この週には登録された希望がありません。'), button('wish','希望を登録','','primary'));
  }
  function editSlot(slot) {
    writable();
    const date = slot?.date || (today() >= week && today() <= end ? today() : week);
    const form = dialog(slot ? '勤務枠・担当者の編集' : '勤務枠の追加',
      field('date','勤務日',date,'type="date" required') +
      select('position','ポジション',Object.entries(positions),slot?.position || 'hall') +
      `<div class="field-grid">${field('start','開始',slot?.start || '17:00','type="time" required')}${field('end','終了',slot?.end || '21:00','required placeholder="21:00" pattern="([01][0-9]|2[0-3]):[0-5][0-9]|24:00"')}</div>` +
      field('breakMin','休憩（分）',slot?.breakMin ?? 0,'type="number" min="0" max="1439" required') +
      select('staff','担当者',[['','担当者未定'], ...staffOptions],slot?.staff || '') + '<div class="op-context" aria-live="polite"></div>', '勤務枠を保存', data => {
        let id;
        commit(next => { id = saveSlot(next.operations,{...data,id:slot?.id}).id; });
        view.shiftWeek = weekOf(data.date); view.focus = id;
        if (data.staff) view.slotFilter = 'all';
      });
    const preview = (event) => {
      const { staff, date, position } = form.elements;
      if (validDate(date.value) && (!event || ['position','date'].includes(event.target.name))) {
        const current = staff.value;
        const keys = ops.layout.filter(key => key !== 'open' && !ops.hidden.includes(key));
        staff.innerHTML = option('','担当者未定',current) + ops.people.map(candidate => {
          const items = { wishes:wishText(candidate.id,date.value), skills:positions[position.value]+' '+candidate[position.value], hours:'追加可 '+hoursText(rollingHours(ops,candidate.id,date.value,slot?.id).remaining) };
          return option(candidate.id,[candidate.name,...keys.map(key => items[key])].join(' ／ '),current);
        }).join('');
      }
      const p = person(staff.value);
      const box = form.querySelector('.op-context');
      if (!p || !validDate(date.value)) {
        box.textContent = '担当者と日付を選ぶと、希望・スキル・追加で組める時間を確認できます。';
        return;
      }
      const w = rollingHours(ops,p.id,date.value,slot?.id);
      box.textContent = '勤務希望 '+ wishText(p.id,date.value) + '　' + positions[position.value] + ' ' + p[position.value] + '　この枠を入れる前の残り ' + hoursText(w.remaining) + '（'+shortDate(w.start)+'〜'+shortDate(w.end)+'・28時間未満）';
    };
    form.oninput = preview; preview();
    if (slot) {
      const cancel = document.createElement('button');
      cancel.className = 'button outline full';
      cancel.type = 'button';
      cancel.textContent = 'この勤務枠を取り消す';
      form.append(cancel);
      cancel.onclick = () => {
        document.querySelector('#dialog').close();
        dialog('勤務枠を取り消しますか？', note(shortDate(slot.date)+'　'+slot.start+'–'+slot.end+'　'+positions[slot.position]), 'この枠を取り消す', () => {
          commit(next => { next.operations.slots = next.operations.slots.filter(s => s.id !== slot.id); });
          view.focus = '';
        });
      };
    }
  }
  function editWish(key) {
    const [id, date] = (key || '').split('/');
    const staff = manager ? id || firstStaff : firstStaff;
    const day = date || (today() >= week && today() <= end ? today() : week);
    const w = ops.wishes.find(w => w.staff === staff && w.date === day);
    const form = dialog('勤務希望を登録', (manager ? select('staff','スタッフ',staffOptions,staff) : note(person(firstStaff).name + 'の希望')) +
      field('date','希望日',day,'type="date" required') + select('type','希望',[['work','出勤希望'],['off','休み希望'],['clear','希望を取り消す']],w?.type || 'work') +
      `<div class="field-grid" data-wish-times>${field('start','開始',w?.start || '17:00','type="time" required')}${field('end','終了',w?.end || '21:00','type="time" required')}</div>`,
      '希望を保存', data => {
        commit(next => saveWish(next.operations,{...data,staff:manager ? data.staff : firstStaff}));
        view.shiftWeek = weekOf(data.date);
      });
    const update = () => { const hide = form.elements.type.value !== 'work'; form.querySelector('[data-wish-times]').hidden = hide; form.elements.start.disabled = form.elements.end.disabled = hide; };
    form.elements.type.onchange = update; update();
  }
  function editPerson(id) {
    writable();
    const p = person(id);
    const levels = ['3','2','1'].map(n => [n,n]);
    dialog('スタッフ詳細', field('name','氏名',p?.name,'required maxlength="40"') +
      `<div class="field-grid">${select('hall','ホールの能力値',levels,String(p?.hall || 1))}${select('kitchen','厨房の能力値',levels,String(p?.kitchen || 1))}</div>`, 'スタッフ情報を保存',
      data => commit(next => savePerson(next.operations,{...data,id})));
  }
  function editActual(id) {
    const s = ops.slots.find(s => s.id === id);
    if (!s || (!manager && s.staff !== firstStaff)) return;
    const current = s.actual ?? s.duration;
    dialog('実働時間を入力', note(shortDate(s.date)+'　'+person(s.staff).name+'　予定 '+hoursText(s.duration)) +
      `<div class="field-grid">${field('hours','実働（時間）',Math.floor(current/60),'type="number" min="0" max="24" required')}${field('minutes','分',current%60,'type="number" min="0" max="59" required')}</div>` + note('休憩を除いた実働を入力してください。欠勤は0時間0分で記録できます。'),
      '実働を保存', data => {
        let w;
        commit(next => {
          recordActual(next.operations,id,Number(data.hours)*60+Number(data.minutes));
          w = rollingHours(next.operations,s.staff,s.date);
        });
        if (w.total >= rollingLimit) return '実働を保存しました。'+shortDate(w.start)+'〜'+shortDate(w.end)+'の合計が28時間以上です。勤務枠を確認してください。';
      });
  }
  function editLayout() {
    writable();
    const form = dialog('表示項目と順番', ops.layout.map((key,index) => `<div class="op-reorder" data-key="${key}"><label><input type="checkbox" ${ops.hidden.includes(key) ? '' : 'checked'}> ${references[key]}</label>${button('up','上へ',key)}${button('down','下へ',key)}</div>`).join(''), '表示を保存', () => {
      const rows = [...form.querySelectorAll('[data-key]')];
      if (!rows.some(row => row.querySelector('input').checked)) throw new Error('表示項目を1つ以上選んでください。');
      commit(next => { next.operations.layout = rows.map(r => r.dataset.key); next.operations.hidden = rows.filter(r => !r.querySelector('input').checked).map(r => r.dataset.key); });
    });
    form.onclick = event => {
      const b = event.target.closest('[data-op]'); if (!b) return;
      const row = b.closest('[data-key]');
      if (b.dataset.op === 'up' && row.previousElementSibling?.dataset.key) row.previousElementSibling.before(row);
      if (b.dataset.op === 'down' && row.nextElementSibling?.dataset.key) row.nextElementSibling.after(row);
      b.focus();
    };
  }

  function report() {
    const r = ops.weeks[week], t = weekTotals(ops,week);
    const coverage = siteNames.map(site => {
      const days = ops.closes.filter(c => c.site === site && c.date >= week && c.date <= end).length;
      return site + ' ' + days + ' / 7日';
    }).join('　');
    const rate = cost => r?.revenue && cost != null ? (cost/r.revenue*100).toFixed(1) + '%' : '—';
    const moneyLine = (title, value) => `<div class="op-line"><span>${title}</span><strong>${yen(value)}</strong></div>`;
    return weekBar() + `<div class="cost-metrics"><div><span>理論原価率</span><strong>${rate(t.days ? t.theory : null)}</strong><small>レシピ原価 × 販売数</small></div><div><span>実績原価率</span><strong>${rate(t.actual)}</strong><small>期首在庫 ＋ 仕入 − 期末在庫</small></div></div>` +
      area('週次集計', moneyLine('売上合計',r?.revenue) + moneyLine('理論原価（営業締め登録分）',t.days ? t.theory : null) + moneyLine('実績原価',t.actual) + note('営業締めの登録日数　'+coverage) + (r?.revenue === 0 ? note('売上が0円の週は原価率を算出できません。') : ''), manager ? button('week','週次金額を入力','','primary') : '') +
      area('棚卸と仕入',moneyLine('日曜開始時の在庫額',r?.opening) + moneyLine('週の仕入合計',r?.purchases) + moneyLine('土曜終了時の在庫額',r?.closing) + (r ? r.items.map(item => {
        const p = productById(item.product, ops);
        return `<div class="op-line"><span>${e(p.name)}</span><span>${item.qty} ${p.unit} × ${yen(item.price)}</span></div>`;
      }).join('') : ''));
  }
  function editWeek() {
    writable();
    const r=ops.weeks[week], previous=ops.weeks[offsetDate(week,-7)];
    const book=saturdayBook(state,end);
    const counted=countProducts(state,week);
    const form=dialog('週次金額と土曜の棚卸',note(shortDate(week)+' 〜 '+shortDate(end)+'　全拠点合計') +
      field('revenue','週の売上合計（円）',r?.revenue,moneyInput) + field('purchases','週の仕入合計（円）',r?.purchases,moneyInput) +
      field('opening','期首在庫額（円）',r?.opening ?? previous?.closing,moneyInput) +
      '<h3>土曜終了時の実測</h3>'+note('在庫がない品目は0を入力してください。空欄は未計数です。')+
      (counted.some(p=>p.stage==='raw') ? note('フグは加工前に残った重量と加工後の部位をそれぞれ計数し、各品目の棚卸単価を入力します。') : '')+
      note(book ? '帳簿は土曜終了時までに記録された全拠点・全ロットの合計です。' : '対象の土曜終了時点の帳簿を比較できる記録がありません。実測のみ入力できます。')+
      (book ? '<label class="count-filter"><input type="checkbox" data-only-differences> 差異のある品目だけ表示</label>' : '')+
      counted.map(p=>{
        const line=r?.items.find(i=>i.product===p.id);
        return `<fieldset class="op-ingredient"><legend>${e(p.name)}</legend><div class="field-grid">${field('qty-'+p.id,'実測数量（'+p.unit+'）',line?.qty,`type="number" min="0" max="1000000" step="${p.unit==='kg'?'0.001':'1'}" required`)}${field('price-'+p.id,'単価（円 / '+p.unit+'）',line?.price ?? ops.prices[p.id],moneyInput.replace('required',''))}</div><p class="stock-valuation" data-item-value="${p.id}"></p></fieldset>`;
      }).join('')+'<div class="op-context" data-count-summary role="status"></div>'+note('保存すると週次原価率に反映されます。ロット別の在庫数量は変更されません。'),
      '週次金額を保存', data=>commit(next=>saveWeek(next.operations,week,data,counted)));
    const preview=()=>{
      let uncounted=0, invalid=0, differences=0, value=0;
      for(const p of counted) {
        const qty=form.elements['qty-'+p.id], price=form.elements['price-'+p.id];
        price.required=qty.valueAsNumber>0;
        const item=form.querySelector(`[data-item-value="${p.id}"]`);
        if(qty.validity.badInput || price.validity.badInput) {invalid++;item.textContent='数量・単価を確認';}
        else if(qty.value==='') {uncounted++;item.textContent='未計数';}
        else if(!qty.validity.valid || !price.validity.valid) {invalid++;item.textContent='数量・単価を確認';}
        else {const amount=qty.valueAsNumber*(price.value ? price.valueAsNumber : 0);value+=amount;item.textContent='計数済み · '+yen(amount);}
        if(book) {
          let mismatch=false;
          const expected=book.get(p.id);
          item.textContent+='　帳簿 '+formatQty(expected,p)+' '+p.unit;
          if(qty.value!=='' && qty.validity.valid) {
            const diff=Math.round(qty.valueAsNumber*(p.unit==='kg'?1000:1))-expected;
            mismatch=diff!==0;
            if(mismatch) differences++;
            const sign=diff<0?'−':diff>0?'＋':'';
            item.textContent+='　差 '+sign+formatQty(Math.abs(diff),p)+' '+p.unit+'（'+(diff<0?'不足':diff>0?'超過':'一致')+'）';
          }
          const row=item.closest('fieldset');
          row.hidden=form.querySelector('[data-only-differences]').checked && !mismatch && !row.contains(document.activeElement);
        }
      }
      form.querySelector('[data-count-summary]').textContent=`未計数 ${uncounted}品目　入力要確認 ${invalid}品目　${book?'差異 '+differences+'品目　':''}${uncounted || invalid?'入力済みの小計':'期末在庫額'} ${yen(value)}`;
    };
    form.oninput=event=>{if(event.target.name)form.dataset.dirty='yes';preview();};
    form.addEventListener('invalid',()=>{const check=form.querySelector('[data-only-differences]');if(check?.checked){check.checked=false;preview();}},true);
    preview();
  }
  function daily() {
    const entry = ops.closes.find(c => c.date === view.businessDate && c.site === view.site);
    return area('営業終了後の販売数', `<div class="field-grid">${field('businessDate','営業日',view.businessDate,'type="date"')}${select('site','対象拠点',siteNames.map(s => [s,s]),view.site)}</div>` +
      (entry ? note('営業締め反映済み') + (entry.sales.map(s => `<div class="op-line"><strong>${e(s.name)}</strong><span>${s.count}食 · 1食 ${yen(s.unitCost)}</span></div>`).join('') || note('販売数0食')) :
        note('当日分の販売数をまとめて入力すると、選んだ拠点の在庫と週の理論原価に反映されます。') + (manager ? button('close','販売数を入力','','primary') : '')));
  }
  function editClose() {
    writable();
    dialog('営業締めの販売数',note(view.businessDate+'　'+view.site) + ops.recipes.map(r => field(r.id,r.name+'（食）',0,'type="number" min="0" step="1" required')).join('') +
      note('保存するとこの拠点の在庫から使用量を差し引きます。同じ営業日の反映は1回です。'),'在庫と理論原価に反映', data => commit(next => closeDay(next,{...data,date:view.businessDate,site:view.site})));
  }
  function recipes() {
    return area('メニュー別レシピ',ops.recipes.map(r => `<div class="op-line"><div><strong>${e(r.name)}</strong><small>${r.lines.map(l => {
      const p = productById(l.product, ops);
      return e(p.name)+' '+l.base+baseUnits(p);
    }).join(' ／ ')}</small></div>${manager ? button('recipe','編集',r.id) : ''}</div>`).join(''),manager ? button('recipe','レシピ追加','','primary') : '') +
      area('理論原価の計算単価',recipeProducts(ops).map(p => `<div class="op-line"><span>${e(p.name)}</span><strong>${ops.prices[p.id] == null ? '未設定' : yen(ops.prices[p.id])+' / '+p.unit}</strong></div>`).join(''),manager ? button('prices','単価を編集') : '');
  }
  function editRecipe(id) {
    writable();
    const r = ops.recipes.find(r => r.id === id);
    dialog('1食分のレシピ',field('name','メニュー名',r?.name,'required maxlength="60"') + note('フグは加工後の各部位を1食で使う重量（g）で登録します。') + recipeProducts(ops).map(p => field(p.id,p.name+'（'+baseUnits(p)+'）',r?.lines.find(l => l.product === p.id)?.base ?? 0,'type="number" min="0" step="1" required')).join(''),
      'レシピを保存',data => commit(next => saveRecipe(next.operations,{...data,id})));
  }
  function prices() {
    writable();
    const ingredients = recipeProducts(ops);
    dialog('食材の計算単価',note('次の営業締めから使う単価です。フグは加工後の部位ごとに円/kgを設定します。') + ingredients.map(p => field(p.id,p.name+'（円 / '+p.unit+'）',ops.prices[p.id],moneyInput.replace('required',''))).join(''),
      '単価を保存',data => commit(next => {
        for (const p of ingredients) {
          if (data[p.id] === '') { delete next.operations.prices[p.id]; continue; }
          const price = Number(data[p.id]);
          if (!Number.isSafeInteger(price) || price < 0 || price > 1e8) throw new Error('単価を確認してください。');
          next.operations.prices[p.id] = price;
        }
      }));
  }
  const sections = shifts ? [['schedule','週間シフト'],['wishes','勤務希望'],['actuals','実働入力'],['people','スタッフ']] : [['report','週次集計'],['daily','営業締め'],['recipes','レシピ・単価']];
  const pages = { schedule, wishes, actuals:attendance, people:peoplePage, report, daily, recipes };
  page.innerHTML = `<div class="page-heading"><h1>${shifts ? 'シフト管理' : '週次原価率'}</h1></div><div class="op-workspace">${tabs(sections,currentSection)}${pages[currentSection]()}</div>`;
  page.onclick = event => {
    const b = event.target.closest('[data-op]'); if (!b) return;
    const id = b.dataset.id;
    switch (b.dataset.op) {
      case 'section': view[shifts ? 'shiftTab' : 'costTab'] = id; break;
      case 'prev': case 'next': view[shifts ? 'shiftWeek' : 'costWeek'] = offsetDate(week,b.dataset.op === 'prev' ? -7 : 7); view.focus = ''; break;
      case 'focus': view.focus = id; break;
      case 'slotFilter': view.slotFilter = id; break;
      case 'newSlot': return editSlot();
      case 'editSlot': return editSlot(focus);
      case 'actual': return editActual(id);
      case 'person': return editPerson(id);
      case 'wish': return editWish(id);
      case 'layout': return editLayout();
      case 'week': return editWeek();
      case 'close': return editClose();
      case 'recipe': return editRecipe(id);
      case 'prices': return prices();
      default: return;
    }
    const selectedSlot = b.dataset.op === 'focus';
    render();
    if (selectedSlot) {
      const target = document.querySelector('[data-op="editSlot"]') || document.querySelector('[data-op="focus"][aria-pressed="true"]');
      target?.focus({preventScroll:true});
      if (window.matchMedia('(max-width:760px)').matches) target?.scrollIntoView({block:'center'});
    }
  };
  page.onchange = event => {
    if (event.target.name === 'businessDate' && event.target.value) view.businessDate = event.target.value;
    else if (event.target.name === 'site') view.site = event.target.value;
    else if (event.target.name === 'focusSlot') { view.focus = event.target.value; view.slotFilter = 'all'; }
    else return;
    render();
  };
}
