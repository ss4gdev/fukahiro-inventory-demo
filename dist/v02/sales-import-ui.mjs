import { aggregateSalesCsv, columnLabels, decodeSalesFile, inferColumns, parseSalesCsv, previouslyImported, scopeSalesCsv, suggestedMenu, suggestedStatus } from './sales-import.mjs';

const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const choices=(pairs,selected)=>pairs.map(([key,label])=>`<option value="${escapeHtml(key)}" ${key===selected?'selected':''}>${escapeHtml(label)}</option>`).join('');
const statusChoices=[['','選択してください'],['sale','販売数量として加算（負数は減算）'],['reverse','返品として減算'],['omit','対象外として除く']];
const unique=values=>[...new Set(values)];
function example(scope,recipe){
  const rows=[['営業日','店舗','メニュー名','販売数量','取引区分','明細ID'],
    [scope.date,scope.site,recipe,2,'売上','A01'],[scope.date,scope.site,recipe,2,'売上','A01'],
    [scope.date,scope.site,recipe,1,'返品','A02'],[scope.date,scope.site,recipe,1,'取消','A03']];
  return rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\n');
}
export function openSalesImport({scope,ops,openDialog,onReady}) {
  openDialog('販売CSVを読み込む',`<form class="op-form" id="sales-csv-form">
    <p class="op-note">営業日 ${escapeHtml(scope.date)}　対象拠点 ${escapeHtml(scope.site)}</p>
    <label class="field">販売明細またはメニュー別集計のCSV<input type="file" accept=".csv,text/csv" name="salesFile"></label>
    <p class="op-note">カンマ区切り、UTF-8・Shift_JIS対応。メニューと販売数量の列が必要です。</p>
    <button type="button" class="button outline" data-sample>サンプルCSVで試す</button>
    <div data-columns></div><div data-source></div><div data-mapping></div><div data-preview aria-live="polite"></div>
    <div data-confirmation hidden><label><input type="checkbox" name="confirmed" required> 営業日・店舗、差引販売数、重複・取消の扱いを確認しました</label>
    <button type="submit" class="button primary full">営業締めに進む</button></div></form>`,true);
  const form=document.querySelector('#sales-csv-form');
  const part=name=>form.querySelector('[data-'+name+']');
  let parsed,fileName,isSample=false,columns={},csvSite='',records=[],menus=[],statuses=[],result,loadToken=0;
  const showError=error=>{
    result=null;
    part('preview').innerHTML='<p class="error-box" role="alert">'+escapeHtml(error.message)+'</p>';
    part('confirmation').hidden=true;
  };
  const menuPairs=()=>menus.map((v,i)=>[v,form.elements['menu'+i].value]);
  const statusPairs=()=>statuses.map((v,i)=>[v,form.elements['status'+i].value]);
  function preview(){
    form.elements.confirmed.checked=false;
    try{
      const menuMap=menuPairs(),statusMap=statusPairs();
      const summary=aggregateSalesCsv(records,{columns,recipes:ops.recipes,menuMap:new Map(menuMap),statusMap:new Map(statusMap)});
      const draft={...scope,...summary,fileName,signature:parsed.signature,sourceSite:csvSite,scopedDate:columns.date>=0,
        fileRows:parsed.records.length,selectedRows:records.length,menuMap:menuMap.filter(([,value])=>value),statusMap};
      const prior=previouslyImported(ops,draft);
      if(prior)throw new Error(prior.date+' '+prior.site+'で同じCSVの対象明細を使用済みです。');
      part('preview').innerHTML='<h3>差引販売数</h3>'+ (summary.totals.map(([id,n])=>`<div class="op-line"><strong>${escapeHtml(ops.recipes.find(r=>r.id===id).name)}</strong><span>${n}食</span></div>`).join('')||'<p>取込対象の販売は0食です。</p>')+
        `<p class="op-note">CSV全体 ${draft.fileRows}行 ／ この営業日・店舗 ${draft.selectedRows}行 ／ 同一明細IDの重複除外 ${draft.duplicateRows}行 ／ 対象外 ${draft.omittedRows}行 ／ 減算 ${draft.reversedRows}行</p>` +
        (draft.similarRows?`<p class="error-box">明細IDがなく、全列が同じ行が${draft.similarRows}行あります。すべて別の販売として数えます。元の明細と照合してください。</p>`:'');
      result=draft;part('confirmation').hidden=false;
    }catch(error){showError(error);}
  }
  function mapValues(){
    part('mapping').innerHTML='';
    try{
      records=scopeSalesCsv(parsed,columns,{date:scope.date,csvSite});
      menus=unique(records.map(r=>r.menu));statuses=columns.status>=0?unique(records.map(r=>r.status)):[];
      const recipes=[['','レシピを選択'],...ops.recipes.map(r=>[r.id,r.name]),['omit','対象外（在庫に反映しない）']];
      part('mapping').innerHTML='<h3>メニューとレシピの対応</h3>'+menus.map((label,i)=>
        `<label class="field">${escapeHtml(label)}<select name="menu${i}">${choices(recipes,suggestedMenu(label,ops,scope.site))}</select></label>`).join('')+
        (statuses.length?'<h3>取引区分の扱い</h3>'+statuses.map((label,i)=>
          `<label class="field">${escapeHtml(label||'空欄')}<select name="status${i}">${choices(statusChoices,isSample&&label==='取消'?'omit':suggestedStatus(label))}</select></label>`).join(''):
          '<p class="op-note">取引区分の列を使わず、負数は減算します。取消済みの行が含まれる場合は元のCSVを確認してください。</p>');
      preview();
    }catch(error){showError(error);}
  }
  function source(){
    const sites=columns.site>=0?unique(parsed.records.map(r=>r[columns.site]).filter(Boolean)):[];
    csvSite=sites.includes(scope.site)?scope.site:'';
    part('source').innerHTML=(columns.site>=0?`<label class="field">CSV上で${escapeHtml(scope.site)}に対応する店舗<select name="csvSite">${choices([['','店舗を選択'],...sites.map(s=>[s,s])],csvSite)}</select></label>`:
      '<p class="op-note">店舗列がないため、選んだ拠点のファイルであることを確認してください。</p>')+
      (columns.date<0?'<p class="op-note">営業日列がないため、選んだ営業日だけのファイルを使用してください。</p>':'');
    mapValues();
  }
  function load(text,name,sample){
    part('columns').innerHTML='';part('source').innerHTML='';part('mapping').innerHTML='';
    try{
      parsed=parseSalesCsv(text);fileName=String(name).slice(0,140);isSample=sample;columns=inferColumns(parsed.header);
      const headers=[[-1,'使用しない'],...parsed.header.map((name,i)=>[i,(i+1)+'列目　'+name])];
      part('columns').innerHTML='<h3>'+escapeHtml(fileName)+'</h3><div class="field-grid">'+Object.entries(columnLabels).map(([key,label])=>
        `<label class="field">${escapeHtml(label)}${key==='menu'||key==='qty'?'（必須）':''}<select data-column="${key}">${choices(headers,columns[key])}</select></label>`).join('')+'</div>';
      source();
    }catch(error){showError(error);}
  }
  form.elements.salesFile.onchange=async event=>{
    const file=event.target.files[0],token=++loadToken;
    if(!file)return;
    part('columns').innerHTML='';part('source').innerHTML='';part('mapping').innerHTML='';part('preview').textContent='読み込み中';part('confirmation').hidden=true;result=null;
    try{
      if(file.size>3*1024*1024)throw new Error('CSVは3MB以内で読み込んでください。');
      const bytes=await file.arrayBuffer();
      if(token===loadToken)load(decodeSalesFile(bytes),file.name,false);
    }catch(error){if(token===loadToken)showError(error);}
  };
  part('sample').onclick=()=>{
    loadToken++;form.elements.salesFile.value='';
    load(example(scope,ops.recipes[0]?.name||'刺身盛り合わせ'),'デモ販売明細.csv',true);
  };
  part('columns').onchange=event=>{columns[event.target.dataset.column]=Number(event.target.value);source();};
  part('source').onchange=event=>{csvSite=event.target.value;mapValues();};
  part('mapping').onchange=preview;
  form.onsubmit=event=>{event.preventDefault();if(result && form.elements.confirmed.checked)onReady(result);};
}
