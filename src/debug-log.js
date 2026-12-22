const storageKey='paper-fold.runtime-log.v1';
const maxEntries=1200;

function readEntries(){
  try{return JSON.parse(localStorage.getItem(storageKey)??'[]');}
  catch{return [];}
}

function stringify(value){
  if(value instanceof Error)return `${value.name}: ${value.message}\n${value.stack??''}`;
  if(typeof value==='string')return value;
  try{return JSON.stringify(value);}
  catch{return String(value);}
}

function download(text,name,type='text/plain'){
  const url=URL.createObjectURL(new Blob([text],{type}));
  const link=document.createElement('a');
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function installDebugLog(){
  let entries=readEntries();
  let enabled=localStorage.getItem('paper-fold.debug-enabled')==='true';
  let flushTimer;
  let dirty=false;
  const original={log:console.log,warn:console.warn,error:console.error};
  function record(level,...values){
    if(!enabled&&level!=='error'&&level!=='uncaught-error'&&level!=='unhandled-rejection')return;
    entries.push({time:new Date().toISOString(),level,message:values.map(stringify).join(' ')});
    if(entries.length>maxEntries)entries=entries.slice(-maxEntries);
    dirty=true;
    if(!flushTimer)flushTimer=setTimeout(()=>{
      flushTimer=undefined;
      if(!dirty)return;
      dirty=false;
      try{localStorage.setItem(storageKey,JSON.stringify(entries));}catch{}
    },250);
  }
  function write(level,...values){record(level,...values);original[level](...values);}
  console.log=(...values)=>write('log',...values);
  console.warn=(...values)=>write('warn',...values);
  console.error=(...values)=>write('error',...values);
  window.addEventListener('error',event=>record('uncaught-error',event.error??event.message));
  window.addEventListener('unhandledrejection',event=>record('unhandled-rejection',event.reason));
  record('startup',{userAgent:navigator.userAgent,platform:navigator.platform,debug:enabled});
  document.body.classList.toggle('debug-mode',enabled);

  return {
    record,
    toggle(){
      enabled=!enabled;
      localStorage.setItem('paper-fold.debug-enabled',String(enabled));
      document.body.classList.toggle('debug-mode',enabled);
      record('debug',enabled?'enabled':'disabled');
      return enabled;
    },
    enabled:()=>enabled,
    saveLog(){
      record('diagnostic','runtime log exported');
      download(entries.map(item=>`[${item.time}] ${item.level.toUpperCase()} ${item.message}`).join('\n'),'paper-fold-runtime.log');
    },
    saveSystemInfo(){
      const info={
        application:'PaperFold',userAgent:navigator.userAgent,platform:navigator.platform,
        language:navigator.language,screen:{width:screen.width,height:screen.height,devicePixelRatio},
        viewport:{width:innerWidth,height:innerHeight},online:navigator.onLine,
        hardwareConcurrency:navigator.hardwareConcurrency,webgl:!!document.querySelector('.bench-sim-canvas'),
        debug:enabled,logEntries:entries.length,
      };
      record('diagnostic','system info exported');
      download(JSON.stringify(info,null,2),'paper-fold-system-info.json','application/json');
    },
    clear(){entries=[];localStorage.removeItem(storageKey);record('diagnostic','runtime log cleared');},
  };
}
