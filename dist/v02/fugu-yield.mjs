import { uniqueId } from './id.mjs';
import { fuguParts, placeById, rawPartId, roles, today, toBase, validDate, wholeFugu } from './domain.mjs';

export const yieldModes = { whole: '丸魚から部位別', part: '仕入れた部位の加工前後' };
export const rateText = rate => new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 }).format(rate) + '%';
export const sourceProduct = (mode, partId) => mode === 'whole' ? wholeFugu : rawPartId(partId);
const mass = { unit: 'kg' };
function grams(value, field, label) {
  try { return toBase(value, 'g', mass); }
  catch (cause) {
    const error = new Error(label + 'を確認してください。' + cause.message);
    error.field = field;
    throw error;
  }
}

function referenceRate(value) {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) > 100) throw new Error('基準歩留率は0〜100%を小数第2位までで入力してください。');
  return Number(text);
}

export function savePart(ops, input, role) {
  if (role !== 'manager') throw new Error('部位設定はマネージャーが変更できます。');
  const parts = fuguParts(ops);
  const existing = parts.find(p => p.id === input.id);
  if (input.id && !existing) throw new Error('設定する部位を選んでください。');
  const name = existing?.name ?? String(input.name ?? '').trim();
  if (!name || name.length > 30) throw new Error('部位名を1〜30文字で入力してください。');
  if (parts.some(p => p.id !== existing?.id && p.name === name)) throw new Error('この部位名は登録済みです。');
  const nextId = 1 + Math.max(0, ...parts.map(p => Number(p.id.split('-')[1]) || 0));
  const record = { id: existing?.id ?? 'fp-' + nextId, name, wholeRate: referenceRate(input.wholeRate), partRate: referenceRate(input.partRate) };
  const updated = existing ? parts.map(p => p.id === record.id ? record : p) : [...parts, record];
  if (updated.reduce((sum, p) => sum + Math.round((p.wholeRate ?? 0) * 100), 0) > 10000) throw new Error('丸魚基準の合計が100%を超えています。部位別の基準を確認してください。');
  ops.fuguParts = updated;
  return record;
}

// Both methods use integer grams. A blank output is unmeasured; an explicit zero is a measurement.
export function measureYield(ops, input) {
  if (!Object.hasOwn(yieldModes, input.mode)) throw new Error('計算方法を選んでください。');
  const parts = fuguParts(ops);
  if (input.mode === 'part' && !parts.some(p => p.id === input.partId)) throw new Error('加工する部位を選んでください。');
  const gross = grams(input.gross, 'gross', '加工前重量');
  const lines = [];
  for (const [key, row] of Object.entries(input.outputs ?? {})) {
    if (String(row?.weight ?? '').trim() !== '' && !parts.some(p => p.id === key)) throw new Error('登録済みの部位を選んでください。');
  }
  for (const part of parts) {
    const data = input.outputs?.[part.id];
    if (String(data?.weight ?? '').trim() === '') {
      if (data?.expiry || (data?.expiryType && data.expiryType !== '不明')) throw new Error(part.name + 'の加工後重量も入力してください。');
      continue;
    }
    if (input.mode === 'part' && part.id !== input.partId) throw new Error('加工前と同じ部位の重量を入力してください。');
    const weight = /^0+$/.test(String(data.weight).trim()) ? 0 : grams(data.weight, 'weight-'+part.id, part.name+'の加工後重量');
    const expiryType = data.expiryType || '不明';
    const expiry = data.expiry || '';
    if (!['不明', '消費期限', '賞味期限'].includes(expiryType) || (expiryType === '不明' ? expiry !== '' : !validDate(expiry))) throw new Error(part.name + 'の期限日と期限の種類を確認してください。');
    lines.push({ partId: part.id, name: part.name, weight, standard: input.mode === 'whole' ? part.wholeRate : part.partRate, expiryType, expiry });
  }
  if (!lines.length) throw new Error('少なくとも1部位の加工後重量を入力してください。実測0 gは「0」と入力できます。');
  const recovered = lines.reduce((sum, line) => sum + line.weight, 0);
  if (recovered > gross) throw new Error('加工後重量の合計が加工前重量を超えています。計量値と単位を確認してください。');
  return { mode: input.mode, gross, recovered, difference: gross - recovered, lines };
}

function postBalance(state, lot, delta, type, batchId, role, at, memo) {
  const before = lot.qty;
  lot.qty += delta;
  state.events.push({ id: uniqueId(), type, batchId, lotId: lot.id, productId: lot.productId, placeId: lot.placeId,
    qty: Math.abs(delta), before, after: lot.qty, actor: roles[role].name, role, at, memo });
}

export function recordYield(state, input, role, at = new Date().toISOString()) {
  if (!Object.hasOwn(roles, role)) throw new Error('役割を選択してください。');
  const prior = (state.fuguBatches ?? []).find(b => b.id === input.operationId);
  const measured = measureYield(state.operations, input);
  if (prior) {
    const sameLines = prior.lines.length === measured.lines.length && measured.lines.every(line =>
      prior.lines.some(old => old.partId === line.partId && old.weight === line.weight && old.expiryType === line.expiryType && old.expiry === line.expiry));
    if (prior.mode !== input.mode || prior.role !== role || prior.sourceId !== input.sourceId || prior.gross !== measured.gross || !sameLines) {
      throw new Error('この登録は別の内容で反映済みです。加工履歴を確認してください。');
    }
    return state;
  }
  const index = state.lots.findIndex(l => l.id === input.sourceId && l.productId === sourceProduct(input.mode, input.partId));
  if (index < 0) throw new Error('この計算方法に対応する加工元ロットを選んでください。');
  if (measured.gross > state.lots[index].qty) throw new Error('加工前重量が加工元ロットの残量を超えています。');
  const day = today(new Date(at));
  if (day < state.lots[index].received) throw new Error('加工元ロットの入荷日を確認してください。');
  const next = structuredClone(state);
  const batches = next.fuguBatches ??= [];
  const source = next.lots[index];
  const batch = { id: input.operationId || uniqueId(), ...measured, sourceId: source.id, role, at, actor: roles[role].name };
  postBalance(next, source, -batch.gross, 'process', batch.id, role, at, yieldModes[batch.mode]);
  let number = 1;
  for (const line of batch.lines) {
    line.lotId = null;
    if (line.weight === 0) continue;
    let code;
    do { code = 'FG-' + String(batches.length + 1).padStart(4, '0') + '-' + String(number++).padStart(2, '0'); }
    while (next.lots.some(l => l.code === code));
    const lot = { id: uniqueId(), code, productId: line.partId, placeId: source.placeId, received: day,
      supplier: source.supplier, receivedQty: line.weight, qty: 0, expiryType: line.expiryType, expiry: line.expiry,
      sourceLotId: source.id, batchId: batch.id };
    next.lots.push(lot);
    line.lotId = lot.id;
    postBalance(next, lot, line.weight, 'recovery', batch.id, role, at, '加工元ロット ' + source.code);
  }
  batches.push(batch);
  return next;
}

export function cancelYield(state, batchId, reason, role, at = new Date().toISOString()) {
  if (role !== 'manager') throw new Error('加工の取消はマネージャーが行います。');
  const batch = state.fuguBatches?.find(b => b.id === batchId);
  if (!batch) throw new Error('加工記録が見つかりません。');
  if (batch.cancelled) return state;
  const memo = String(reason ?? '').trim();
  if (!memo || memo.length > 120) throw new Error('取消理由を1〜120文字で入力してください。');
  const children = new Set(batch.lines.map(l => l.lotId).filter(Boolean));
  if (state.events.some(e => children.has(e.lotId) && e.type !== 'recovery')) throw new Error('部位ロットに使用などの履歴があります。加工を取り消せません。');
  const next = structuredClone(state);
  const record = next.fuguBatches.find(b => b.id === batchId);
  const source = next.lots.find(l => l.id === record.sourceId);
  const lots = next.lots.filter(l => children.has(l.id));
  for (const lot of lots) postBalance(next, lot, -lot.qty, 'processUndo', batchId, role, at, memo);
  postBalance(next, source, record.gross, 'processUndo', batchId, role, at, memo);
  record.cancelled = { at, actor: roles[role].name, reason: memo };
  return next;
}

export function yieldTotals(batches, mode) {
  const totals = new Map();
  for (const batch of batches) {
    if (batch.mode !== mode || batch.cancelled) continue;
    for (const line of batch.lines) {
      const row = totals.get(line.partId) ?? { name: line.name, gross: 0, weight: 0, count: 0 };
      row.gross += batch.gross;
      row.weight += line.weight;
      row.count++;
      totals.set(line.partId, row);
    }
  }
  return [...totals.values()];
}

// Only a measured part contributes its source weight. An explicitly measured zero counts.
export function wholeFishEstimate(state, part, site, asOf = today()) {
  const sources = new Map(state.lots.map(lot => [lot.id, lot]));
  let gross = 0, recovered = 0, count = 0;
  for (const batch of state.fuguBatches ?? []) {
    const lot = sources.get(batch.sourceId);
    if (!lot || lot.productId !== wholeFugu || (site && placeById(lot.placeId)?.site !== site)) continue;
    if (batch.mode !== 'whole' || today(new Date(batch.at)) > asOf) continue;
    if (batch.cancelled && today(new Date(batch.cancelled.at)) <= asOf) continue;
    const measured = batch.lines.find(line => line.partId === part.id);
    if (!measured) continue;
    gross += batch.gross;
    recovered += measured.weight;
    count++;
  }
  if (!count) return {rate:part.wholeRate ?? null, basis:part.wholeRate == null ? '基準・実測とも未登録' : '設定した基準・この拠点の実測0件', count, gross};
  return {rate:100*recovered/gross, basis:`丸魚の計量実績 ${count}件・加工前 ${(gross/1000).toLocaleString('ja-JP')} kg`, count, gross};
}
