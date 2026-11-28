import { today, validDate, offsetDate, productById, recipeProducts, places, saturdayBook, formatQty } from './domain.mjs';
import { consumptionPreview } from './operations.mjs';
import { openSalesImport } from './sales-import-ui.mjs';
import { positions, references, firstStaff, weekOf, lastWeek, rollingHours, rollingLimit, hoursText, savePerson, saveSlot, saveWish, closeDay, saveWeek, countProducts, weekTotals, saveRecipe, baseUnits } from './operations.mjs';
import { assignCover, coverCandidates, setCoverage, timeMinutes, weeklyDifferences, saveReview } from './review.mjs';
import { businessDayStatus, setBusinessHoliday, weeklyCloseCoverage, weeklyReceipts, priceMissingReceipt } from './operations.mjs';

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
    form.onsubmit = async event => {
      event.preventDefault();
      const submitButton=form.querySelector('[type=submit]'); if(submitButton.disabled)return;submitButton.disabled=true;
      try {
        const data = Object.fromEntries(new FormData(form));
        const message = await submit(data);
        document.querySelector('#dialog').close();
        render();
        toast(message || '保存しました');
      } catch (error) { showFormError(form, error);submitButton.disabled=false; }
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
      coverageList() +
      (ops.hidden.includes('open') ? select('focusSlot','参照する勤務枠',weeklySlots.map(s => [s.id,shortDate(s.date)+' '+s.start+' '+positions[s.position]+' '+(person(s.staff)?.name || '空き')]),focus?.id) : '') +
      (focus ? area('選択中の勤務枠', `<div class="op-line"><div><strong>${shortDate(focus.date)}　${focus.start}–${focus.end}</strong><small>${positions[focus.position]}　${e(focus.staff ? person(focus.staff).name : '担当者未定')}</small></div><div class="order-buttons">${manager && focus.actual == null && !ops.slots.some(s=>s.coverFor===focus.id) ? button('editSlot',focus.coverFor?'補充枠の配置':'配置を編集',focus.id) : ''}${focus.staff&&(manager||(focus.staff===firstStaff&&focus.date<=today()))?button('actual','欠勤・早上がり',focus.id):''}</div></div>`) : '') +
      `<div class="op-board">${ops.layout.filter(key => !ops.hidden.includes(key)).map(key => area(titles[key], blocks[key](), key === 'open' ? '' : `<span class="op-note">${shortDate(referenceDate)}</span>`)).join('')}</div>` +
      (manager ? button('layout','表示項目と順番を変更') : '');
  }
  function peoplePage() {
    return area('スタッフ一覧', note('勤務時間は各スタッフとも、連続するどの7日間でも28時間未満です。') + ops.people.map(p => `<div class="op-line"><div><strong>${e(p.name)}</strong><small>ホール ${p.hall}　厨房 ${p.kitchen}</small></div>${manager ? button('person','編集',p.id) : ''}</div>`).join(''), manager ? button('person','スタッフ追加','','primary') : '');
  }
  function attendance() {
    const selectable = weeklySlots.filter(s => s.staff && (manager || s.staff === firstStaff));
    return weekBar() + area('勤務変更・実働の入力', selectable.length ? selectable.map(s => {
      const w = rollingHours(ops,s.staff,s.date);
      const warning = w.total >= rollingLimit ? `<small class="negative">${shortDate(w.start)}〜${shortDate(w.end)}の実働・予定合計 ${hoursText(w.total)}。勤務枠を確認してください。</small>` : '';
      return `<div class="op-line"><div><strong>${shortDate(s.date)}　${e(person(s.staff).name)}</strong><small>${positions[s.position]}　${s.start}–${s.end}　予定 ${hoursText(s.duration)}</small>${warning}</div><div><b>${s.actual == null ? '未入力' : hoursText(s.actual)}</b>${s.date <= today() || manager ? button('actual',s.date>today()?'予定変更':s.actual==null?'入力':'修正',s.id) : ''}</div></div>`;
    }).join('') : note('この週には対象の勤務がありません。'));
  }
  function wishes() {
    const rows = ops.wishes.filter(w => w.date >= week && w.date <= end && (manager || w.staff === firstStaff)).sort((a,b) => a.date.localeCompare(b.date));
    return weekBar() + area('勤務希望・休み希望', rows.length ? rows.map(w => `<div class="op-line"><strong>${shortDate(w.date)}　${e(person(w.staff).name)}</strong><span>${e(wishText(w.staff,w.date))}</span>${button('wish','編集',w.staff+'/'+w.date)}</div>`).join('') : note('この週には登録された希望がありません。'), button('wish','希望を登録','','primary'));
  }
  function editSlot(slot) {
    writable();
    if (slot?.coverFor) return coverForm(slot.id);
    if (slot && ops.slots.some(s=>s.coverFor===slot.id)) return editActual(slot.id);
    const date = slot?.date || (today() >= week && today() <= end ? today() : week);
    const form = dialog(slot ? '勤務枠・担当者の編集' : '勤務枠の追加',
      field('date','勤務日',date,'type="date" required') +
      select('position','ポジション',Object.entries(positions),slot?.position || 'hall') +
      `<div class="field-grid">${field('start','開始',slot?.start || '17:00','type="time" required')}${field('end','終了',slot?.end || '21:00','required placeholder="21:00" pattern="([01][0-9]|2[0-3]):[0-5][0-9]|24:00"')}</div>` +
      field('breakMin','休憩（分）',slot?.breakMin ?? 0,'type="number" min="0" max="1439" required') +
      select('staff','担当者',[['','担当者未定'], ...staffOptions],slot?.staff || '') + '<div class="op-context" aria-live="polite"></div>', '勤務枠を保存', async data => {
        let id;
        await commit(next => {
          const sameShift=slot?.staff && slot.date===data.date && slot.start===data.start && slot.position===data.position;
          const shortened=sameShift && slot.staff===data.staff && data.end<slot.end;
          if(sameShift && (!data.staff || shortened)) {
            if(slot.date<today())throw new Error('終了した勤務の欠勤・早上がりは「実働入力」から退勤時刻と実働を記録してください。');
            setCoverage(next.operations,slot.id,{planned:true,kind:shortened?'early':'absent',end:data.end,breakMin:shortened?slot.breakMin-Number(data.breakMin):slot.breakMin},role);
            id=next.operations.slots.find(s=>s.coverFor===slot.id).id;
          }else id=saveSlot(next.operations,{...data,id:slot?.id}).id;
        });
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
        dialog('勤務枠を取り消しますか？', note(shortDate(slot.date)+'　'+slot.start+'–'+slot.end+'　'+positions[slot.position]), 'この枠を取り消す', async () => {
          await commit(next => { next.operations.slots = next.operations.slots.filter(s => s.id !== slot.id); });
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
      '希望を保存', async data => {
        await commit(next => saveWish(next.operations,{...data,staff:manager ? data.staff : firstStaff}));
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
  function coverageList() {
    const gaps=weeklySlots.filter(s=>s.coverFor);
    if(!gaps.length)return '';
    return area('欠勤・早上がりの補充枠',gaps.map(g=>{
      const source=ops.slots.find(s=>s.id===g.coverFor);
      return `<div class="order-line"><div><strong>${shortDate(g.date)}　${g.start}–${g.end}　${positions[g.position]}</strong><p>${e(person(source.staff)?.name)}の${source.coverageKind==='absent'?'欠勤':'早上がり'} ／ ${g.staff?'補充済み · '+e(person(g.staff)?.name):'補充が必要'}</p></div>${manager && g.actual==null?button('cover',g.staff?'担当を変更':'代わりの人を選ぶ',g.id):''}</div>`;
    }).join(''));
  }
  function coverForm(id) {
    writable();
    const slot=ops.slots.find(s=>s.id===id), candidates=coverCandidates(ops,slot);
    const summary=note(shortDate(slot.date)+' '+slot.start+'–'+slot.end+'　'+positions[slot.position]);
    const options=[['','担当者未定'],...candidates.filter(c=>!c.unavailable).map(c=>[c.person.id,c.person.name])];
    dialog('補充枠の担当を選ぶ',summary+candidates.map(c=>`<div class="op-line"><div><strong>${e(c.person.name)}</strong><small>${e(c.wish)} · ${positions[slot.position]} ${c.skill} · 7日間で追加可 ${hoursText(c.remaining)}</small></div><span>${e(c.unavailable||'配置可')}</span></div>`).join('')+
      select('staff','補充する担当者',options,slot.staff),'補充枠を保存',data=>commit(s=>assignCover(s.operations,id,data.staff,role)));
  }
  function editActual(id) {
    const s = ops.slots.find(s => s.id === id);
    if (!s || (!manager && s.staff !== firstStaff)) return;
    const future=s.date>today(), current=s.actual??s.plannedMinutes??s.duration;
    const gap=ops.slots.find(row=>row.coverFor===id);
    const f=dialog(future?'予定変更と補充枠':'実働・欠員の登録',note(shortDate(s.date)+'　'+person(s.staff).name+'　'+s.start+'–'+s.end+'　'+positions[s.position])+
      select('kind','勤務状況',[['normal','通常勤務'],['early','早上がり'],['absent','欠勤']],s.coverageKind??'normal')+
      '<div data-early>'+field('end','早上がり時刻',gap?.start??s.start,'type="time"')+field('gapBreak','補充枠で取る休憩（分）',gap?.breakMin??0,'type="number" min="0" step="1"')+'</div>'+
      (future?'':`<div class="field-grid" data-actual-time>${field('hours','休憩を除く実働（時間）',Math.floor(current/60),'type="number" min="0" max="24" required')}${field('minutes','分',current%60,'type="number" min="0" max="59" required')}</div>`)+
      '<p class="op-context" data-gap-preview aria-live="polite"></p>',future?'予定変更を保存':'実働を保存', async data=>{
        let w;
        await commit(next=>{
          setCoverage(next.operations,id,{kind:data.kind,end:data.end,breakMin:data.gapBreak,minutes:data.kind==='absent'?0:Number(data.hours)*60+Number(data.minutes)},role);
          w=rollingHours(next.operations,s.staff,s.date);
        });
        if(w.total>=rollingLimit)return '実働を記録しました。'+shortDate(w.start)+'〜'+shortDate(w.end)+'の合計は28時間以上です。';
      });
    const preview=event=>{
      const kind=f.elements.kind.value,early=kind==='early', absent=kind==='absent';
      f.querySelector('[data-early]').hidden=!early;
      const fields=f.querySelector('[data-actual-time]');
      if(fields){fields.hidden=absent;for(const el of fields.querySelectorAll('input'))el.disabled=absent;}
      f.querySelector('[data-gap-preview]').textContent=kind==='normal'?'補充枠なし':'補充する時間帯　'+(absent?s.start:f.elements.end.value)+'–'+s.end;
      if(!future && early && ['end','gapBreak'].includes(event?.target.name) && f.elements.end.value){
        const worked=Math.max(0,timeMinutes(f.elements.end.value)-timeMinutes(s.start)-s.breakMin+Number(f.elements.gapBreak.value));
        f.elements.hours.value=Math.floor(worked/60);f.elements.minutes.value=worked%60;
      }
    };
    f.oninput=preview;preview();
  }
  function editLayout() {
    writable();
    const form = dialog('表示項目と順番', ops.layout.map((key,index) => `<div class="op-reorder" data-key="${key}"><label><input type="checkbox" ${ops.hidden.includes(key) ? '' : 'checked'}> ${references[key]}</label>${button('up','上へ',key)}${button('down','下へ',key)}</div>`).join(''), '表示を保存', async () => {
      const rows = [...form.querySelectorAll('[data-key]')];
      if (!rows.some(row => row.querySelector('input').checked)) throw new Error('表示項目を1つ以上選んでください。');
      await commit(next => { next.operations.layout = rows.map(r => r.dataset.key); next.operations.hidden = rows.filter(r => !r.querySelector('input').checked).map(r => r.dataset.key); });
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
    const coverage=weeklyCloseCoverage(ops,week);
    const receipts=weeklyReceipts(state,week);
    const needsReceiptCheck=receipts.unpriced>0 || (r && (r.purchases!==receipts.total || !receipts.items.length));
    const rate = cost => r?.revenue && cost != null ? (cost/r.revenue*100).toFixed(1) + '%' : '—';
    const moneyLine = (title, value) => `<div class="op-line"><span>${title}</span><strong>${yen(value)}</strong></div>`;
    const status=coverage.complete?'全拠点の営業日を確認済み':coverage.pending?'未確認 '+coverage.pending+' 店舗日':'対象週の終了待ち';
    const theoryLabel=coverage.complete?rate(t.theory):'集計中';
    return weekBar() + `<div class="cost-metrics"><div><span>理論原価率</span><strong>${theoryLabel}</strong><small>${status}</small></div><div><span>実績原価率</span><strong>${rate(t.actual)}</strong><small>${r?'入力済みの売上・仕入・棚卸から算出':'週次金額・棚卸の入力待ち'}</small>${needsReceiptCheck?button('reconcile','仕入照合を確認'):''}</div></div>` +
      area('週次集計', moneyLine('週の売上合計',r?.revenue) + moneyLine('理論原価（営業締め登録分）',t.days || coverage.complete ? t.theory : null) + moneyLine('実績原価',t.actual) + (r?.revenue === 0 ? note('売上が0円の週は原価率を算出できません。') : ''), manager ? button('week','週次金額を入力','','primary') : '') +
      coveragePane(coverage) + `<div id="weekly-receipts" tabindex="-1" aria-label="入荷明細と週報の仕入を照合">${reconciliation(r,receipts)}</div>` + differences() + area('棚卸と仕入',moneyLine('日曜開始時の在庫額',r?.opening) + moneyLine('週の仕入合計',r?.purchases) + moneyLine('土曜終了時の在庫額',r?.closing));
  }
  function coveragePane(coverage) {
    const labels={closed:'営業締め済',holiday:'休業',pending:'未確認'};
    return area('店舗別の営業締め',coverage.stores.map(({site,days},i)=>{
      const pending=days.filter(d=>d.status==='pending').length;
      return `<details><summary>${e(site)}　${pending?'未確認 '+pending+'日':'全日確認済み'}</summary>${days.map(d=>
        `<div class="op-line"><span>${shortDate(d.date)}　${labels[d.status]}</span>${manager && d.date<=today()?button('businessDay','営業日を開く',i+'|'+d.date):''}</div>`).join('')}</details>`;
    }).join(''));
  }
  function reconciliation(report,rec) {
    const difference=report?report.purchases-rec.total:null;
    const delta=difference>0?'＋'+yen(difference):yen(difference);
    const priced=rec.items.length-rec.unpriced;
    const rows=rec.items.map(row=>`<div class="order-line"><div><strong>${e(row.product.name)}</strong><p>${shortDate(row.date)} ／ ${e(row.lot)} ／ ${formatQty(row.qty,row.product)} ${row.product.unit}</p></div><div>${row.amount===null?'単価未入力':yen(row.amount)}${manager && row.amount===null?button('receiptPrice','単価を入力',row.id):''}</div></div>`).join('');
    return area('入荷明細と週報の仕入を照合',`<div class="op-line"><span>入荷日基準・単価入力済み小計（${priced}件）</span><strong>${yen(rec.total)}</strong></div><div class="op-line"><span>週報の仕入合計 − 入力済み小計</span><strong>${delta}</strong></div>`+
      note(!rec.items.length?'この週の入荷記録は0件です。仕入伝票と週報を確認してください。':rec.unpriced?'単価未入力 '+rec.unpriced+'件。差額は未入力分を除いた参考値です。':'登録済みの入荷明細を集計しました。未登録の仕入・伝票との一致は別途確認してください。')+
      (rows?`<details><summary>入荷明細（${rec.items.length}件）</summary>${rows}</details>`:''));
  }
  function businessDayControls(entry) {
    const closed=businessDayStatus(ops,view.site,view.businessDate)==='holiday';
    if (entry) return {closed,html:''};
    const editable=manager && validDate(view.businessDate) && view.businessDate<=today();
    const html=note(closed?'休業日として登録済み':'営業日未確認')+(editable?button('holiday',closed?'休業登録を解除':'休業日として登録'):'');
    return {closed,html};
  }
  function differences() {
    const rows=weeklyDifferences(state,week);
    if(!rows)return area('食材別の棚卸差異',note('この週は土曜終了時の帳簿または棚卸実測が未登録です。'));
    const signed=n=>n==null?'単価未登録':(n<0?'−':n>0?'＋':'')+Math.abs(n).toLocaleString('ja-JP');
    return area('食材別の棚卸差異',note('実測 − 帳簿。差額の大きい順に表示します。')+rows.map(row=>{
      const p=row.product,u=baseUnits(p),logs=row.note??[];
      return `<details class="variance-row"><summary><span><strong>${e(p.name)}</strong><small>帳簿 ${row.expected.toLocaleString()} ${u} ／ 実測 ${row.measured.toLocaleString()} ${u}</small></span><b>${signed(row.difference)} ${u}（${row.difference<0?'不足':row.difference>0?'超過':'一致'}）<small>${signed(row.impact)}${row.impact==null?'':' 円'}</small></b></summary><div class="variance-body"><p>仕入単価（円 / ${p.unit}）　前週 ${yen(row.previousPrice)} → 今週 ${yen(row.unitPrice)}</p><p>記録済みの廃棄　${row.waste.toLocaleString()} ${u}</p>${row.rates.map(r=>'<p>歩留率　'+r.label+' '+r.rate.toFixed(1)+'%</p>').join('')}${logs.map(l=>`<p>確認メモ　${e(l.memo)}</p>`).join('')}${manager?button('review','確認メモを記録',p.id):''}</div></details>`;
    }).join(''));
  }
  function editWeek() {
    writable();
    const r=ops.weeks[week], previous=ops.weeks[offsetDate(week,-7)];
    const book=saturdayBook(state,end);
    const counted=countProducts(state,week);
    const rec=weeklyReceipts(state,week);
    const form=dialog('週次金額と土曜の棚卸',note(shortDate(week)+' 〜 '+shortDate(end)+'　全拠点合計') +
      field('revenue','週の売上合計（円）',r?.revenue,moneyInput) + field('purchases','週の仕入合計（円）',r?.purchases,moneyInput) +
      (rec.canApply?`<button class="button outline" type="button" data-apply-receipts>入荷明細の合計 ${yen(rec.total)} を仕入欄に入れる</button>`+note('伝票上の仕入合計と照合してから保存してください。'):note(rec.unpriced?'入荷単価未入力 '+rec.unpriced+'件。入力済みの小計 '+yen(rec.total):'この週の入荷明細はありません。'))+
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
    const applyButton=form.querySelector('[data-apply-receipts]');
    if (applyButton) applyButton.onclick=()=>{form.elements.purchases.value=String(rec.total);form.dataset.dirty='yes';preview();form.elements.purchases.focus();};
    form.addEventListener('invalid',()=>{const check=form.querySelector('[data-only-differences]');if(check?.checked){check.checked=false;preview();}},true);
    preview();
  }
  function daily() {
    const entry = ops.closes.find(c => c.date === view.businessDate && c.site === view.site);
    const holidayControls=businessDayControls(entry);
    return area('営業終了後の販売数', `<div class="field-grid">${field('businessDate','営業日',view.businessDate,'type="date"')}${select('site','対象拠点',siteNames.map(s => [s,s]),view.site)}</div>` +
      holidayControls.html+(entry ? note('営業締め反映済み') + (entry.salesImport ? importSummary(entry.salesImport) : '') + (entry.sales.map(s => `<div class="op-line"><strong>${e(s.name)}</strong><span>${s.count}食 · 1食 ${yen(s.unitCost)}</span></div>`).join('') || note('販売数0食')) +
        (entry.consumption?.length?'<h3>仕込みとの精算</h3>'+consumptionLines(entry.consumption):'') :
        holidayControls.closed?'':note('販売数からレシピの使用量を計算し、仕込みで記録済みの分を差し引きます。') + (manager ? '<div class="order-buttons">'+button('close','販売数を入力','','primary')+button('salesCsv','販売CSVを読み込む')+'</div>' : '')));
  }
  function importSummary(info){
    const labels={sale:'符号どおりに集計',reverse:'返品として減算',omit:'対象外'};
    const details=info.menuMap.map(([key,id])=>e(key)+' → '+e(id==='omit'?'対象外':ops.recipes.find(r=>r.id===id)?.name??id));
    return note('販売CSV　'+info.fileName+' ／ 対象 '+info.selectedRows+'行 ／ 重複除外 '+info.duplicateRows+'行 ／ 対象外 '+info.omittedRows+'行 ／ 減算 '+info.reversedRows+'行')+
      '<details><summary>取込時の対応を確認</summary>'+note('CSV全体 '+info.fileRows+'行 ／ CSV上の店舗 '+(info.sourceSite||'列なし')+' ／ 営業日列 '+(info.scopedDate?'あり':'なし'))+
      '<p>'+details.join('<br>')+'</p>'+info.statusMap.map(([key,action])=>note((key||'空欄')+' → '+labels[action])).join('')+
      (info.similarRows?note('固有の明細IDがなく、同じ内容の '+info.similarRows+'行を別の販売として集計しました。'):'')+'</details>';
  }
  function consumptionLines(rows) {
    return rows.map(row=>{
      const p=productById(row.product,ops), unit=baseUnits(p);
      const qty=n=>Number(n).toLocaleString('ja-JP')+' '+unit;
      const result=row.carryTo?' ／ '+e(row.carryTo)+'に繰越':row.excessNote?' ／ '+({waste:'廃棄',meal:'まかない',other:'その他'}[row.excessUse]??'記録')+' · '+e(row.excessNote):'';
      return `<div class="op-line"><div><strong>${e(p.name)}</strong><small>販売分 ${qty(row.required)} ／ 仕込み済 ${qty(row.prepared)}${row.carryIn?' ／ 前回から繰越 '+qty(row.carryIn):''}</small><p>今回の追加出庫 ${qty(row.additional)}${row.excess?' ／ 仕込み残 '+qty(row.excess)+result:''}</p></div></div>`;
    }).join('');
  }
  function editClose(salesImport) {
    writable();
    if(businessDayControls().closed)return;
    const scope={date:view.businessDate,site:view.site};
    const {legacy}=consumptionPreview(state,scope);
    const allPrep=Object.fromEntries(legacy.map(ev=>[ev.id,'prep']));
    const candidates=consumptionPreview(state,{...scope,legacy:allPrep}).rows;
    const importedCounts=new Map(salesImport?.totals);
    const read=data=>({...data,...scope,...(salesImport?{salesImport}:{}),legacy:Object.fromEntries(legacy.map(ev=>[ev.id,data['legacy-'+ev.id]])),
      leftovers:Object.fromEntries(candidates.map(({product:id})=>[id,{action:data['left-'+id],date:data['date-'+id],note:data['note-'+id]}]))});
    const priorFields=legacy.map(ev=>{
      const p=productById(ev.productId,ops), lot=state.lots.find(l=>l.id===ev.lotId);
      const label=p.name+' '+ev.qty+' '+baseUnits(p)+' ／ '+lot.code+' ／ '+(ev.memo||ev.actor);
      return select('legacy-'+ev.id,label,[['','用途を選択'],['prep','販売分の仕込みに充当'],['other','販売分の仕込みには含めない']],'');
    }).join('');
    const extras=candidates.map(({product:id})=>`<fieldset class="op-ingredient" data-excess="${e(id)}" hidden><legend>${e(productById(id,ops).name)}の仕込み残</legend>`+
      select('left-'+id,'残量の扱い',[['','実物を確認して選択'],['carry','保存状態・期限を確認して指定営業日に繰越'],['waste','廃棄として記録'],['meal','まかないとして記録'],['other','その他の使用として記録']],'')+
      field('date-'+id,'繰越先の営業日',offsetDate(scope.date,1),'type="date"')+field('note-'+id,'確認した使途・理由','','maxlength="120"')+'</fieldset>').join('');
    const f=dialog('営業締めの販売数',note(scope.date+'　'+scope.site) + (salesImport?importSummary(salesImport):'') + ops.recipes.map(r => field(r.id,r.name+'（食）',importedCounts.get(r.id)||0,'type="number" min="0" step="1" required'+(salesImport?' readonly':''))).join('') +
      (priorFields?'<h3>旧形式の出庫を確認</h3>'+priorFields:'')+'<div aria-live="polite" data-consumption></div>'+extras,'在庫と理論原価に反映',
      data=>commit(next=>closeDay(next,read(data))));
    const preview=()=>{
      const body=f.querySelector('[data-consumption]');
      try {
        const data=read(Object.fromEntries(new FormData(f))), {rows}=consumptionPreview(state,data);
        body.innerHTML=consumptionLines(rows);
        for(const container of f.querySelectorAll('[data-excess]')) {
          const id=container.dataset.excess, active=rows.some(r=>r.product===id && r.excess>0);
          container.hidden=!active;
          const choice=f.elements['left-'+id].value;
          f.elements['date-'+id].parentElement.hidden=choice!=='carry';
          f.elements['note-'+id].parentElement.hidden=!['waste','meal','other'].includes(choice);
        }
      }catch(error){body.textContent=error.message;}
    };
    f.addEventListener('input',preview);f.addEventListener('change',preview);preview();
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
      case 'cover': return coverForm(id);
      case 'review': return dialog('差異の確認メモ',note(shortDate(week)+'〜'+shortDate(end)+' ／ '+productById(id,ops).name)+field('memo','確認した理由や次回の確認事項','','required maxlength="240"'),'メモを保存',data=>commit(next=>saveReview(next,week,id,data.memo,role)));
      case 'person': return editPerson(id);
      case 'wish': return editWish(id);
      case 'layout': return editLayout();
      case 'week': return editWeek();
      case 'reconcile': return page.querySelector('#weekly-receipts')?.focus();
      case 'businessDay': {
        const [siteIndex,date]=id.split('|');
        view.site=siteNames[Number(siteIndex)];view.businessDate=date;view.costTab='daily';
        break;
      }
      case 'holiday': {
        writable();
        const closed=businessDayControls().closed;
        return dialog(closed?'休業登録を解除':'休業日として登録',note(view.site+' ／ '+shortDate(view.businessDate)),closed?'解除して未確認に戻す':'休業を登録',()=>commit(next=>setBusinessHoliday(next,view.site,view.businessDate,!closed,role)));
      }
      case 'receiptPrice': {
        writable();
        const receipt=weeklyReceipts(state,week).items.find(row=>row.id===id);
        if (!receipt) return;
        return dialog('入荷単価を登録',note(shortDate(receipt.date)+' ／ '+receipt.product.name+' ／ '+receipt.lot)+field('price','仕入単価（円 / '+receipt.product.unit+'）','',moneyInput),'単価を保存',data=>commit(next=>priceMissingReceipt(next,week,id,data.price,role)));
      }
      case 'close': return editClose();
      case 'salesCsv':
        writable();
        if(!businessDayControls().closed)openSalesImport({scope:{date:view.businessDate,site:view.site},ops,openDialog,onReady:editClose});
        return;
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
