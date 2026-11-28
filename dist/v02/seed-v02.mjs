import { seed, today, offsetDate, places, wholeFugu, fuguParts, transact, saturdayBook } from './domain.mjs';
import { initialOperations, lastWeek, saveRecipe, saveWeek, saveSlot, countProducts, closeDay } from './operations.mjs';
import { recordYield } from './fugu-yield.mjs';
import { saveNeed, placeOrder } from './planning.mjs';
import { setCoverage } from './review.mjs';
import { seedOrderReviewExample } from './order-review.mjs';

export function seedV02(day=today()) {
  const current=seed(day);
  let state={...current,lots:[],events:[]};
  const week=lastWeek(day), end=offsetDate(week,6), site=places[0].site;
  state.seedDate=offsetDate(week,-7);
  state.operations=initialOperations(day);
  state.operations.closes=[];
  state.operations.fuguParts=fuguParts().map((p,i)=>({...p,wholeRate:i===0?40:10}));
  Object.assign(state.operations.prices,{'fp-2':1200,[wholeFugu]:2000});
  state.purchasing={suppliers:[
    {id:'market',name:'中央市場（仮）',cutoff:'14:00',lead:1,weekdays:[1,2,4,5,6],closed:[]},
    {id:'daily',name:'鮮魚便（仮）',cutoff:'16:30',lead:1,weekdays:[0,1,2,3,4,5,6],closed:[]}
  ],sources:{[wholeFugu]:'market',fugu:'market',scallop:'daily',ponzu:'daily',set:'daily'},needs:[],orders:[],reviews:{}};
  const arrival=(product,quantity,price,date,code)=>{
    state=transact(state,{type:'in',productId:product,placeId:'a-chill',quantity,unit:'g',code,received:date,
      expiryType:'不明',supplier:'中央市場（仮）',memo:'サンプル仕入'},'manager',date+'T08:00:00+09:00');
    state.events.at(-1).unitPrice=price;
    return state.events.at(-1).lotId;
  };
  arrival('scallop',500,2400,offsetDate(week,-2),'V02-S01');
  arrival('scallop',1600,2700,week,'V02-S02');
  const raw=arrival(wholeFugu,4000,2000,week,'V02-F01');
  state=recordYield(state,{mode:'whole',sourceId:raw,gross:4000,outputs:{fugu:{weight:1600},'fp-2':{weight:400}}},
    'manager',week+'T10:00:00+09:00');
  const cut=state.fuguBatches[0].lines[0].lotId;
  state=transact(state,{type:'out',productId:'fugu',placeId:'a-chill',lotId:cut,quantity:100,unit:'g',memo:'サンプル廃棄'},'staff',end+'T20:00:00+09:00');
  state.events.at(-1).purpose='waste';
  closeDay(state,{date:end,site,sashimi:6},day,end+'T21:00:00+09:00');
  const book=saturdayBook(state,end,day);
  const counted=countProducts(state,week);
  const inputs={opening:12000,purchases:16120,revenue:72000};
  for (const p of counted) {
    const diff=p.id==='fugu'?-150:p.id==='scallop'?-40:0;
    inputs['qty-'+p.id]=Math.max(0,(book.get(p.id)||0)+diff)/(p.unit==='kg'?1000:1);
    inputs['price-'+p.id]=state.operations.prices[p.id]??0;
  }
  saveWeek(state.operations,week,inputs,counted);
  state.lots.push(...current.lots);
  state.events.push(...current.events);
  saveRecipe(state.operations,{id:'course-fugu',name:'ふぐコース（仮）',fugu:60,'fp-2':15});
  saveNeed(state,{site,date:offsetDate(day,1),kind:'recipe',product:'course-fugu',quantity:40});
  saveNeed(state,{site,date:offsetDate(day,1),kind:'item',product:'scallop',quantity:6000});
  placeOrder(state,{site,supplier:'daily',product:'scallop',unit:'箱',quantity:3,size:500,due:offsetDate(day,1)},'staff',day+'T08:30:00+09:00');
  let assigned=state.operations.slots.find(s=>s.date===day && s.staff && s.position==='kitchen') ??
    state.operations.slots.find(s=>s.date===day && s.staff);
  if(!assigned){
    const empty=state.operations.slots.find(s=>s.date===day && s.position==='kitchen');
    assigned=saveSlot(state.operations,{...empty,staff:'s2'});
  }
  setCoverage(state.operations,assigned.id,{kind:'early',end:'20:00',breakMin:0,minutes:180},'manager',day);
  seedOrderReviewExample(state,day);
  return state;
}
