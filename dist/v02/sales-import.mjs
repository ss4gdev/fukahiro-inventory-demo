import { validDate } from './domain.mjs';

const fail=message=>{throw new Error(message);};
const tidy=value=>String(value??'').normalize('NFKC').trim();
const safeId=value=>typeof value==='string' && /^[\w-]{1,100}$/.test(value);
const nonnegative=value=>Number.isSafeInteger(value)&&value>=0;
export const columnLabels={date:'営業日',site:'店舗',menu:'メニュー名・商品コード',qty:'販売数量',status:'取引区分',id:'重複確認用の明細ID'};
const aliases={date:['営業日','営業日付','日付'],site:['店舗','店舗名','店舗コード'],menu:['メニュー名','商品名','品名','商品コード','メニューコード'],
  qty:['販売数量','数量','販売数','注文点数','点数'],status:['取引区分','処理区分','ステータス','状態'],id:['明細ID','売上明細ID','取引明細ID','明細キー']};
export function decodeSalesFile(bytes) {
  if(bytes.byteLength>3*1024*1024)fail('CSVは3MB以内で読み込んでください。');
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{try{return new TextDecoder('shift_jis',{fatal:true}).decode(bytes);}catch{fail('UTF-8またはShift_JISのCSVを選んでください。');}}
}
export function parseSalesCsv(source) {
  const data=String(source).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  if(data.length>3*1024*1024)fail('CSVは3MB以内で読み込んでください。');
  let rows=[],row=[],value='',quoted=false,closed=false;
  function finishRow(){
    row.push(value.trim());
    if(row.some(cell=>cell!==''))rows.push(row);
    if(rows.length>20001 || row.length>128)fail('CSVは明細2万行、128列以内で読み込んでください。');
    row=[];value='';closed=false;
  }
  for(let i=0;i<data.length;i++){
    const c=data[i];
    if(quoted){
      if(c==='"' && data[i+1]==='"'){value+='"';i++;}
      else if(c==='"'){quoted=false;closed=true;}
      else value+=c;
    }else if(c===','){row.push(value.trim());value='';closed=false;}
    else if(c==='\n')finishRow();
    else if(closed && /[ \t]/.test(c))continue;
    else if(c==='"' && !closed && !value){quoted=true;}
    else if(closed || c==='"')fail('引用符の位置を確認してください。');
    else value+=c;
  }
  if(quoted)fail('閉じていない引用符があります。');
  finishRow();
  const [header,...records]=rows;
  if(!header || header.length<2 || !records.length)fail('1行目に見出しのあるカンマ区切りの販売CSVを選んでください。');
  if(records.some(r=>r.length!==header.length))fail('見出しと列数が異なる明細があります。');
  // This checksum identifies repeat uploads. It is never used as authorization.
  let a=2166136261,b=5381;
  for(let i=0;i<data.length;i++){const n=data.charCodeAt(i);a=Math.imul(a^n,16777619)>>>0;b=(Math.imul(b,33)^n)>>>0;}
  return {header,records,signature:[data.length,a,b].join('-')};
}
export function inferColumns(header) {
  const normalized=header.map(tidy);
  return Object.fromEntries(Object.keys(columnLabels).map(key=>{
    const name=aliases[key].find(alias=>normalized.includes(tidy(alias)));
    return [key,name?normalized.indexOf(tidy(name)):-1];
  }));
}
function csvDate(value) {
  const match=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(tidy(value));
  if(!match)return '';
  const day=match[1]+'-'+match[2].padStart(2,'0')+'-'+match[3].padStart(2,'0');
  return validDate(day)?day:'';
}
export function scopeSalesCsv(parsed,columns,context) {
  const used=Object.keys(columnLabels).map(k=>columns[k]).filter(index=>index!==-1);
  if(columns.menu<0 || columns.qty<0)fail('メニューと販売数量の列を選んでください。');
  if(used.some(index=>!Number.isInteger(index)||index<0||index>=parsed.header.length) || new Set(used).size!==used.length)fail('各項目には別々のCSV列を選んでください。');
  if(columns.site>=0 && !context.csvSite)fail('今回取り込むCSV上の店舗を選択してください。');
  const result=[];
  for(const [index,row] of parsed.records.entries()){
    if(columns.site>=0 && row[columns.site]!==context.csvSite)continue;
    if(columns.date>=0){
      const date=csvDate(row[columns.date]);
      if(!date)fail((index+2)+'行目の営業日を読み取れません。');
      if(date!==context.date)continue;
    }
    const menu=row[columns.menu],status=columns.status>=0?row[columns.status]:'';
    if(!menu || menu.length>140)fail((index+2)+'行目のメニュー名を確認してください。');
    if(status.length>140 || context.csvSite?.length>140)fail((index+2)+'行目の店舗または取引区分が長すぎます。列の指定を確認してください。');
    result.push({row:index+2, menu,status,id:columns.id<0?'':row[columns.id],rawQty:row[columns.qty],cells:row});
  }
  if(!result.length)fail('対象の営業日・店舗に一致する行がありません。');
  return result;
}
export function suggestedStatus(value) {
  const label=tidy(value);
  if(['売上','販売','通常','確定','通常売上'].includes(label))return 'sale';
  if(['返品','返金'].includes(label))return 'reverse';
  return '';
}
export function suggestedMenu(label,ops,site){
  for(const close of [...ops.closes].reverse()){
    if(close.site!==site)continue;
    const match=close.salesImport?.menuMap.find(pair=>pair[0]===label);
    if(match && (match[1]==='omit' || ops.recipes.some(r=>r.id===match[1])))return match[1];
  }
  const exact=ops.recipes.filter(r=>tidy(r.name)===tidy(label));
  return exact.length===1?exact[0].id:'';
}
export function aggregateSalesCsv(records,{columns,recipes,menuMap,statusMap}) {
  const totals=new Map(), ids=new Map(), identical=new Set();
  let duplicateRows=0, similarRows=0, omittedRows=0, reversedRows=0;
  for(const r of records) {
    const flat=JSON.stringify(r.cells);
    if(columns.id>=0){
      if(!r.id)fail(r.row+'行目の明細IDが空欄です。');
      if(ids.has(r.id)){
        if(ids.get(r.id)!==flat)fail(r.row+'行目の明細IDは別の内容にも使われています。明細ごとに固有の列を指定するか、ID列の指定を外して内容を確認してください。');
        duplicateRows++;continue;
      }
      ids.set(r.id,flat);
    }else{
      if(identical.has(flat))similarRows++;
      identical.add(flat);
    }
    const status=columns.status>=0?statusMap.get(r.status):'sale';
    if(!['sale','reverse','omit'].includes(status))fail('取引区分「'+(r.status||'空欄')+'」の扱いを確認してください。');
    if(status==='omit'){omittedRows++;continue;}
    const recipe=menuMap.get(r.menu);
    if(recipe==='omit'){omittedRows++;continue;}
    if(!recipes.some(rec=>rec.id===recipe))fail('メニュー「'+r.menu+'」に対応するレシピか「対象外」を選んでください。');
    const raw=tidy(r.rawQty);
    if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(raw))fail(r.row+'行目の数量は食数の整数で入力してください。');
    const n=Number(raw.replaceAll(',',''));
    if(!Number.isSafeInteger(n)||Math.abs(n)>100000)fail(r.row+'行目の数量が範囲外です。');
    const qty=status==='reverse'?-Math.abs(n):n;
    if(qty<0)reversedRows++;
    totals.set(recipe,(totals.get(recipe)||0)+qty);
  }
  for(const [id,n] of totals) if(n<0||n>100000)fail(recipes.find(r=>r.id===id).name+'の差引販売数が0〜100,000食の範囲外です。返品の対象日・数量を確認してください。');
  return {totals:[...totals],duplicateRows,similarRows,omittedRows,reversedRows};
}
export function validSalesImport(record) {
  if(record===undefined)return true;
  const pairList=(value,validKey,validValue)=>Array.isArray(value)&&value.length<=20000&&value.every(p=>Array.isArray(p)&&p.length===2&&validKey(p[0])&&validValue(p[1]))&&new Set(value.map(p=>p[0])).size===value.length;
  const label=value=>typeof value==='string'&&value.length<=140;
  return !!record && label(record.fileName) && !!record.fileName && typeof record.signature==='string' && /^\d+-\d+-\d+$/.test(record.signature) &&
    validDate(record.date) && label(record.site) && label(record.sourceSite) && typeof record.scopedDate==='boolean' &&
    ['fileRows','selectedRows','duplicateRows','similarRows','omittedRows','reversedRows'].every(k=>nonnegative(record[k])&&record[k]<=20000) &&
    record.selectedRows>0 && record.selectedRows<=record.fileRows && record.duplicateRows+record.omittedRows+record.reversedRows<=record.selectedRows && record.similarRows<record.selectedRows &&
    pairList(record.totals,safeId,n=>nonnegative(n)&&n<=100000) && pairList(record.menuMap,label,safeId) && pairList(record.statusMap,label,v=>['sale','reverse','omit'].includes(v));
}
export function previouslyImported(ops,record) {
  return ops.closes.find(c=>c.salesImport?.signature===record.signature && (!record.scopedDate || !c.salesImport.scopedDate || c.date===record.date) &&
    (!record.sourceSite || !c.salesImport.sourceSite || record.sourceSite===c.salesImport.sourceSite));
}
export function validateSalesImportForClose(ops,input) {
  const info=input.salesImport;
  if(info===undefined)return;
  if(!validSalesImport(info) || info.site!==input.site || info.date!==input.date)fail('CSV取込の対象日・店舗を確認してください。');
  if(previouslyImported(ops,info))fail('同じCSVの対象明細は既に営業締めに使用されています。取込履歴を確認してください。');
  const counts=new Map(info.totals);
  if(info.totals.some(([id])=>!ops.recipes.some(r=>r.id===id)) || ops.recipes.some(r=>(counts.get(r.id)||0)!==Number(input[r.id]||0)))fail('販売数がCSVの確認結果と異なります。CSVの対応を確認し直してください。');
}
