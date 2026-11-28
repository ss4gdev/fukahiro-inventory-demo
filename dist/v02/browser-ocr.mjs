const asset=name=>new URL('./vendor/ocr/'+name,import.meta.url).href;
const stages={
  'loading tesseract core':'文字認識エンジンを準備しています',
  'initializing tesseract':'文字認識エンジンを起動しています',
  'loading language traineddata':'日本語・英語の辞書を読み込んでいます',
  'initializing api':'辞書を展開しています',
  'recognizing text':'伝票の文字を読み取っています'
};

// The worker is created before createWorker resolves. Detaching its owner also
// releases it if model initialization is interrupted, e.g. on a slow phone.
export async function recognizeReceipt(blob,{signal,onProgress}) {
  if(signal.aborted)throw signal.reason;
  if(!globalThis.Worker || !globalThis.WebAssembly)throw Error('このブラウザーは写真の文字認識に対応していません。');
  const frame=document.createElement('iframe');
  frame.hidden=true;frame.title='伝票の文字認識';document.body.append(frame);
  let worker,stop,timer;
  const interrupted=new Promise((_,reject)=>{stop=reject;});
  const abort=()=>stop(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  const failure=()=>stop(Error('文字認識エンジンまたは辞書を読み込めませんでした。通信状況を確認して再度お試しください。'));
  let active=true;
  const refreshTimeout=()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>stop(Error('読み取りが進みません。明細部分を撮影し直すか手入力してください。')),90000);
  };
  async function run(){
    onProgress('文字認識エンジンを準備しています…');refreshTimeout();
    await new Promise((resolve,reject)=>{
      const script=frame.contentDocument.createElement('script');script.src=asset('tesseract.min.js');
      script.onload=resolve;script.onerror=()=>reject(Error('文字認識エンジンを読み込めませんでした。'));
      frame.contentDocument.head.append(script);
    });
    if(!active)return;
    const engine=frame.contentWindow.Tesseract;
    worker=await engine.createWorker(['jpn','eng'],engine.OEM.LSTM_ONLY,{
      workerPath:asset('worker.min.js'),workerBlobURL:false,
      corePath:asset('tesseract-core-lstm.wasm.js'),langPath:asset('lang'),
      cachePath:'fkhr-invoice-jpn-eng-v1',errorHandler:failure,
      logger:message=>{
        if(!active)return;
        refreshTimeout();
        const label=stages[message.status];
        if(label)onProgress(label+' '+Math.round(message.progress*100)+'%');
      }
    });
    if(!active){await worker.terminate();return;}
    await worker.setParameters({tessedit_pageseg_mode:engine.PSM.SINGLE_BLOCK,user_defined_dpi:'300'});
    const bytes=await blob.arrayBuffer();
    const {data}=await worker.recognize(bytes);
    const digest=globalThis.crypto?.subtle && await crypto.subtle.digest('SHA-256',bytes);
    const fingerprint=digest?Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join(''):'';
    return {text:String(data.text||'').slice(0,24000),fingerprint};
  }
  try {return await Promise.race([run(),interrupted]);}
  finally {
    active=false;clearTimeout(timer);signal.removeEventListener('abort',abort);
    try {if(worker)await worker.terminate();}finally {frame.remove();}
  }
}
