import { uniqueId } from './id.mjs';
import { allProducts, places, placeById, productById, today, total, toBase, formatQty } from './domain.mjs';
import { pendingUnits } from './planning.mjs';
import { newInvoiceLine, parseSlip, saveInvoice } from './invoices.mjs';

const opt=(value,label,selected,h)=>`<option value="${h(value)}" ${value===selected?'selected':''}>${h(label)}</option>`;
const label=(name,control)=>`<label class="field">${name}${control}</label>`;
const action=(id,title)=>`<button type="button" class="button outline" data-invoice="${id}">${title}</button>`;
function jpeg(canvas){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('写真を変換できません。')),'image/jpeg',0.9));}
async function photo(file) {
  if(file.size>24*1024*1024)throw Error('写真が大きすぎます。明細部分を撮影してください。');
  const image=new Image(), url=URL.createObjectURL(file);
  try {
    image.src=url;await image.decode();
    const ratio=Math.min(1,2400/Math.max(image.width,image.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));
    const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
    return await jpeg(canvas);
  } catch {throw Error('写真を開けません。JPEGまたはPNGで選び直してください。');}
  finally {URL.revokeObjectURL(url);}
}
function exampleImage() {
  const canvas=document.createElement('canvas'); canvas.width=1120;canvas.height=590;
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='black';
  ['納品書','仕入先: 鮮魚便（仮）','伝票番号: DEMO-1701','納品日: '+today(),'生ほたて　 D-002　 1.5 kg　 単価 2400 円/kg','真あじ　 D-006　 12 尾　 単価 350 円/尾'].forEach((v,i)=>{
    ctx.font=i<4?'38px Meiryo, "Hiragino Sans", sans-serif':'36px "Yu Gothic", "Hiragino Sans", sans-serif';
    ctx.fillText(v,44,62+80*i);
  });
  return jpeg(canvas);
}

export function openInvoices({state,role,shared,commit,openDialog,render,toast,esc:h}) {
  const dialog=document.querySelector('#dialog');
  const invoices=state.purchasing.invoices??[], catalog=allProducts(state.operations);
  const sorted=[...invoices].reverse().sort((a,b)=>Number(b.status==='draft')-Number(a.status==='draft'));
  openDialog('仕入伝票から入庫',`<div class="invoice-start">${action('new','新しい伝票を読み取る')}<h3>保存した伝票</h3>${sorted.map(v=>`<button type="button" class="invoice-record" data-invoice-record="${h(v.id)}"><strong>${h(v.supplier)}　${h(v.number)}</strong><span>${h(v.received)} ／ ${v.lines.length}明細 ／ ${v.status==='draft'?'下書き':'入庫済み'}</span></button>`).join('')||'<p>まだ保存した伝票はありません。</p>'}</div>`);
  dialog.querySelector('[data-invoice="new"]').onclick=()=>edit();
  for(const button of dialog.querySelectorAll('[data-invoice-record]'))button.onclick=()=>{
    const v=invoices.find(i=>i.id===button.dataset.invoiceRecord);
    if(v.status==='draft')return edit(v);
    openDialog('入庫済みの伝票',`<p><strong>${h(v.supplier)}　${h(v.number)}</strong></p><p>${h(v.received)} 入荷</p>${v.lines.map(line=>`<article class="invoice-record"><strong>${h(productById(line.product,state.operations)?.name)}</strong><span>${h(line.quantity)} ${h(line.unit)} ／ ${h(placeById(line.place)?.site)}　${h(placeById(line.place)?.name)}</span><span>ロット ${h(line.code)} ／ ${line.price===''?'単価未入力':h(line.price)+' 円/'+h(productById(line.product,state.operations)?.unit)}</span></article>`).join('')}`);
  };
  function edit(saved) {
    const draft=saved?structuredClone(saved):{id:uniqueId(),supplier:'',number:'',received:today(),fingerprint:'',lines:[newInvoiceLine()]};
    const input=(key,value,type='text',extra='')=>`<input name="${key}" type="${type}" value="${h(value)}" ${extra}>`;
    openDialog('仕入伝票の下書き',`<form id="invoice-form" novalidate>
      <section class="invoice-reader"><h3>伝票を読み取る</h3>${shared?'<p>写真は共有PCの日本語OCRで読み取ります。</p>':'<p>この端末で写真を読み取ります。初回は文字認識用の辞書をダウンロードします。</p>'}
      ${label('伝票の写真','<input type="file" name="photo" accept="image/*">')}${action('sample','見本の伝票写真で試す')}
      <p role="status" data-ocr-status></p><button class="button outline" type="button" name="stopOcr" hidden>読取を中止して手入力</button><img class="invoice-photo" alt="照合する仕入伝票" hidden>
      <details><summary>読み取った文字・テキストから入力</summary>${label('伝票のテキスト','<textarea name="ocrText" rows="5" maxlength="24000"></textarea>')}${action('parse','文字から下書きを作る')}</details></section>
      <div class="field-grid">${label('仕入先',input('supplier',draft.supplier,'text','maxlength="60" list="invoice-suppliers"'))}${label('伝票番号',input('number',draft.number,'text','maxlength="64"'))}
      ${label('実際の入荷日',input('received',draft.received,'date','max="'+today()+'"'))}</div><datalist id="invoice-suppliers">${state.purchasing.suppliers.map(s=>opt(s.name,s.name,'',h)).join('')}</datalist>
      <div data-invoice-lines></div>${action('add','明細を追加')}
      <label class="invoice-check"><input type="checkbox" name="reviewed">全明細の品目・現物の数量・単価・発注先を照合した</label>
      <p class="error-box" data-invoice-error role="alert" hidden></p><div class="invoice-actions">${action('draft','下書きを保存')}<button class="button primary" type="submit">確認した明細を入庫</button></div></form>`,true);
    const form=dialog.querySelector('#invoice-form'), parts=form.querySelector('[data-invoice-lines]'), status=form.querySelector('[data-ocr-status]'), img=form.querySelector('img'), error=form.querySelector('[data-invoice-error]');
    const field=form.elements;
    let previewUrl='',busy=false,reading;
    field.stopOcr.onclick=()=>reading?.abort();
    dialog.addEventListener('close',()=>{reading?.abort();if(previewUrl)URL.revokeObjectURL(previewUrl);},{once:true});
    const fail=e=>{error.textContent=e.message;error.hidden=false;};
    const sync=()=>{
      for(const k of ['supplier','number','received'])draft[k]=field[k].value;
      for(const [i,row] of [...parts.querySelectorAll('fieldset')].entries())for(const el of row.querySelectorAll('[data-line-key]'))draft.lines[i][el.dataset.lineKey]=el.value;
    };
    function balancesAfterReceipt(){
      const balances=new Map();
      return draft.lines.map(line=>{
        const product=productById(line.product,state.operations), loc=placeById(line.place);
        if(!product || !loc)return '';
        try {
          const key=product.id+'|'+loc.id, before=balances.get(key)??total(state,product.id,loc.id);
          const after=before+toBase(line.quantity,line.unit,product);balances.set(key,after);
          return formatQty(before,product)+' → '+formatQty(after,product)+' '+product.unit+'（この場所）';
        } catch{return '';}
      });
    }
    function draw(){
      const balances=balancesAfterReceipt();
      parts.innerHTML=draft.lines.map((line,i)=>{
        const product=productById(line.product,state.operations), loc=placeById(line.place);
        const orders=state.purchasing.orders.filter(o=>o.product===line.product && o.site===loc?.site && pendingUnits(o)>0);
        const order=orders.find(o=>o.id===line.order);
        const sel=(key,opts)=>`<select data-line-key="${key}">${opts.map(([v,t])=>opt(v,t,line[key],h)).join('')}</select>`;
        const val=(key,extra='')=>`<input data-line-key="${key}" value="${h(line[key])}" ${extra}>`;
        const units=product?.unit==='kg'?['kg','g']:product?[product.unit]:[];
        return `<fieldset class="invoice-line"><legend>明細 ${i+1}</legend>${line.source?'<p class="helper">読取原文　'+h(line.source)+'</p>':''}<div class="field-grid">
          ${label('品目',sel('product',[['','品目を選択'],...catalog.map(p=>[p.id,p.name])]))}
          ${label('保管場所',sel('place',[['','場所を選択'],...places.map(p=>[p.id,p.site+' / '+p.name])]))}
          ${label('現物の数量',val('quantity','inputmode="decimal" maxlength="16"'))}${label('数量の単位',sel('unit',[['','単位を選択'],...units.map(u=>[u,u])]))}
          ${label('仕入単価（円 / '+h(product?.unit||'商品単位')+'）',val('price','inputmode="numeric" placeholder="未入力" maxlength="10"'))}
          ${label('ロット番号',val('code','maxlength="40"'))}${label('期限の種類',sel('expiryType',['不明','賞味期限','消費期限'].map(v=>[v,v])))}
          ${line.expiryType==='不明'?'':label('期限日',val('expiry','type="date"'))}
          ${label('対応する発注',sel('order',[['','選択してください'],['none','発注なし'],...orders.map(o=>[o.id,o.due+' '+o.supplierName+' 残'+pendingUnits(o)+o.unit])]))}
          ${order?.unit==='箱'?label('受け取った箱数',val('boxes','inputmode="numeric"')):''}</div><p class="helper" data-balance>${balances[i]}</p>
          ${draft.lines.length>1?action('remove','この明細を外す'):''}</fieldset>`;
      }).join('');
    }
    function applyText(text,replacing) {
      const parsed=parseSlip(text,state.operations);
      if(replacing && !window.confirm('現在の明細を読み取り結果に置き換えますか？'))return false;
      if(parsed.supplier)field.supplier.value=parsed.supplier;
      if(parsed.number)field.number.value=parsed.number;
      if(parsed.received)field.received.value=parsed.received;
      draft.lines=parsed.lines.length?parsed.lines:[newInvoiceLine()];draw();
      form.dataset.dirty='yes';field.reviewed.checked=false;
      status.textContent=parsed.lines.length?parsed.lines.length+'明細を読み取りました。原票と照合してください。':'品目・数量を抽出できませんでした。原票から明細を入力してください。';
      return true;
    }
    const hasValues=()=>draft.lines.some(l=>l.product||l.quantity||l.code||l.place)||!!field.number.value||!!field.supplier.value;
    async function read(getBlob) {
      if(busy)return;
      sync();if(hasValues() && !window.confirm('伝票の入力を新しい写真に置き換えますか？'))return;
      busy=true;error.hidden=true;status.textContent='写真を準備しています…';
      const controller=new AbortController();reading=controller;
      field.stopOcr.hidden=false;
      for(const el of field)if(el!==field.stopOcr)el.disabled=true;
      try{
        const blob=await getBlob();if(!form.isConnected || !dialog.open || controller.signal.aborted)return;
        if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=URL.createObjectURL(blob);img.src=previewUrl;img.hidden=false;
        field.ocrText.value='';field.number.value='';field.supplier.value='';field.received.value=today();draft.fingerprint='';
        draft.lines=[newInvoiceLine()];draw();form.dataset.dirty='yes';field.reviewed.checked=false;
        for(const el of field)if(el!==field.stopOcr)el.disabled=true;
        let result;
        if(shared){
          status.textContent='共有PCで写真を読み取っています…';
          const response=await fetch(new URL('./api/receipt-ocr',location.href.split('#')[0]),{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob,signal:controller.signal});
          result=await response.json();if(!response.ok)throw Error(result.message||'写真を読み取れませんでした。');
        }else{
          const {recognizeReceipt}=await import('./browser-ocr.mjs');
          result=await recognizeReceipt(blob,{signal:controller.signal,onProgress:message=>{status.textContent=message;}});
        }
        if(!form.isConnected || !dialog.open || controller.signal.aborted)return;
        draft.fingerprint=result.fingerprint;field.ocrText.value=result.text;applyText(result.text,false);
      }catch(e){
        if(!controller.signal.aborted){fail(e instanceof Error?e:Error('写真を読み取れませんでした。'));status.textContent='写真または原票を見ながら入力できます。';}
      }finally{
        if(controller.signal.aborted)status.textContent='読み取りを中止しました。原票を見ながら入力できます。';
        reading=null;busy=false;field.stopOcr.hidden=true;
        for(const el of field)el.disabled=false;
      }
    }
    form.oninput=e=>{if(e.target!==field.reviewed)field.reviewed.checked=false;};
    form.onchange=e=>{
      if(e.target===field.photo && field.photo.files[0]){const file=field.photo.files[0];read(()=>photo(file));return;}
      const key=e.target.dataset.lineKey;if(!key)return;
      const index=[...parts.children].indexOf(e.target.closest('fieldset')),line=draft.lines[index],priorProduct=line.product;
      sync();
      if(key==='product'){
        const unit=productById(line.product,state.operations)?.unit||'';
        const matches=unit && (line.unit===unit || (unit==='kg' && line.unit==='g'));
        if(priorProduct || !matches){line.unit=unit;line.quantity='';}
        line.order='';line.price='';
      }
      if(key==='place')line.order='';
      if(!['product','place','order','expiryType','unit'].includes(key)){
        if(key==='quantity') {
          const values=balancesAfterReceipt();
          parts.querySelectorAll('[data-balance]').forEach((p,n)=>{p.textContent=values[n];});
        }
        return;
      }
      draw();
      const focus=parts.children[index]?.querySelector('[data-line-key="'+key+'"]');focus?.focus({preventScroll:true});
    };
    async function save(confirm) {
      if(busy)return;sync();error.hidden=true;
      if(confirm && !field.reviewed.checked){fail(Error('原票と現物を照合し、確認欄にチェックしてください。'));return;}
      busy=true;form.inert=true;
      try {await commit(next=>saveInvoice(next,draft,role,confirm));dialog.close();render();toast(confirm?draft.lines.length+'明細を入庫しました。':'伝票の下書きを保存しました。');}
      catch(e){fail(e);}finally{busy=false;form.inert=false;}
    }
    form.onclick=e=>{
      const button=e.target.closest('[data-invoice]');if(!button||busy)return;
      const act=button.dataset.invoice;sync();
      if(act==='sample')return read(exampleImage);
      if(act==='draft')return save(false);
      if(act==='parse'){if(!field.ocrText.value.trim()){fail(Error('伝票のテキストを入力してください。'));return;}return applyText(field.ocrText.value,hasValues());}
      if(act==='add'){if(draft.lines.length>=50){fail(Error('伝票は50明細まで登録できます。'));return;}draft.lines.push(newInvoiceLine());}
      if(act==='remove')draft.lines.splice([...parts.children].indexOf(button.closest('fieldset')),1);
      field.reviewed.checked=false;form.dataset.dirty='yes';draw();
    };
    form.onsubmit=e=>{e.preventDefault();save(true);};
    draw();
  }
}
