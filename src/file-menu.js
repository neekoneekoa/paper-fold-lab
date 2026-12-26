const shortcutStorageKey='paper-fold.shortcuts.v1';
const recentStorageKey='paper-fold.recent-project.v1';

const defaults={
  new:'Ctrl+N',
  open:'Ctrl+O',
  'open-recent':'Shift+Ctrl+O',
  save:'Ctrl+S',
  'save-incremental':'Ctrl+Alt+S',
  'save-as':'Shift+Ctrl+S',
  quit:'Ctrl+Q',
};

const labels={
  new:'新建',open:'打开',save:'保存','save-incremental':'增量保存',
  'save-as':'另存为',quit:'退出','open-recent':'打开近期文件',
};

function loadShortcuts(){
  try{return {...defaults,...JSON.parse(localStorage.getItem(shortcutStorageKey)??'{}')};}
  catch{return {...defaults};}
}

function displayShortcut(value){return value.replaceAll('+',' ');}

function shortcutFromEvent(event){
  const parts=[];
  if(event.ctrlKey)parts.push('Ctrl');
  if(event.altKey)parts.push('Alt');
  if(event.shiftKey)parts.push('Shift');
  if(event.metaKey)parts.push('Meta');
  const key=event.key.length===1?event.key.toUpperCase():event.key;
  if(['Control','Alt','Shift','Meta'].includes(key))return '';
  parts.push(key===' ' ? 'Space' : key);
  return parts.join('+');
}

function projectSnapshot({projectPages,projectRoot,dimensions,getState,getPageModel,getSimulationSettings,getPattern,getFoldSettings}){
  return {
    format:'paper-fold-project',version:1,
    projectName:projectRoot.textContent.trim(),
    pages:getPageModel?.()??projectPages.innerHTML,
    dimensions:{...dimensions()},
    simulationState:getState?.()??null,
    simulationSettings:getSimulationSettings(),
    pattern:getPattern?.(),
    foldSettings:getFoldSettings?.(),
    savedAt:new Date().toISOString(),
  };
}

function downloadSnapshot(snapshot,name){
  const blob=new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;link.download=name.endsWith('.paperfold')?name:`${name}.paperfold`;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function bindFileMenu({
  root,projectPages,projectRoot,getDimensions,getState,restoreState,onProjectLoad,
  resetProject,onStatus,closeApp=()=>window.close(),getPageModel,restorePageModel,getSimulationSettings,getPattern,getFoldSettings,
}){
  const input=document.querySelector('#project-file-input');
  const shortcutDialog=document.querySelector('#shortcut-dialog');
  const shortcutMenu=document.querySelector('#shortcut-menu');
  const capture=document.querySelector('#shortcut-capture');
  const commandText=document.querySelector('#shortcut-dialog-command');
  let shortcuts=loadShortcuts();
  let editingCommand;
  let captureValue='';
  let contextCommand;
  root.dataset.fileMenuBound='true';

  function refreshShortcuts(){
    root.querySelectorAll('[data-shortcut-for]').forEach(node=>{
      const command=node.dataset.shortcutFor;
      node.textContent=displayShortcut(shortcuts[command]??'');
    });
    localStorage.setItem(shortcutStorageKey,JSON.stringify(shortcuts));
  }

  function snapshot(){
    return projectSnapshot({projectPages,projectRoot,dimensions:getDimensions,getState,getPageModel,getSimulationSettings,getPattern,getFoldSettings});
  }

  function saveLocal(){
    const data=snapshot();
    localStorage.setItem(recentStorageKey,JSON.stringify(data));
    onStatus('项目已保存到近期文件。');
    return data;
  }

  function openSnapshot(data){
    if(!data||data.format!=='paper-fold-project'||(!Array.isArray(data.pages)&&typeof data.pages!=='string')){
      onStatus('无法打开该文件。');
      return;
    }
    if(Array.isArray(data.pages))restorePageModel?.(data.pages);
    else projectPages.innerHTML=data.pages;
    if(data.simulationState)restoreState?.(data.simulationState);
    onProjectLoad(data);
    onStatus(`已打开项目「${data.projectName??'未命名项目'}」。`);
  }

  async function readFile(file){
    try{openSnapshot(JSON.parse(await file.text()));}
    catch{onStatus('项目文件格式无效。');}
  }

  function command(action){
    switch(action){
      case 'new':
        resetProject();onStatus('已新建项目。');break;
      case 'open':input.click();break;
      case 'open-recent':
        try{openSnapshot(JSON.parse(localStorage.getItem(recentStorageKey)??''));}
        catch{onStatus('没有可打开的近期文件。');}
        break;
      case 'restore':
        try{openSnapshot(JSON.parse(localStorage.getItem(recentStorageKey)??''));}
        catch{onStatus('没有可恢复的项目。');}
        break;
      case 'save':saveLocal();break;
      case 'save-incremental':saveLocal();onStatus('已保存增量版本。');break;
      case 'save-as':downloadSnapshot(snapshot(),'paper-fold-project');onStatus('项目文件已导出。');break;
      case 'save-copy':downloadSnapshot(snapshot(),'paper-fold-copy');onStatus('项目副本已导出。');break;
      case 'preview':onStatus(`项目包含 ${projectPages.querySelectorAll(':scope > details').length} 页。`);break;
      case 'import':input.click();break;
      case 'export':downloadSnapshot(snapshot(),'paper-fold-project');onStatus('项目文件已导出。');break;
      case 'external-data':onStatus('外部数据管理敬请期待。');break;
      case 'clean':onStatus('未使用数据清理敬请期待。');break;
      case 'reset-shortcuts':shortcuts={...defaults};refreshShortcuts();onStatus('快捷键已恢复默认。');break;
      case 'quit':closeApp();break;
      default:onStatus('该文件功能敬请期待。');
    }
  }

  function editShortcut(action){
    if(!defaults[action])return;
    editingCommand=action;captureValue='';capture.value='';
    commandText.textContent=`${labels[action]}的快捷键`;
    shortcutDialog.showModal();capture.focus();
  }

  function resetShortcut(action){
    if(!defaults[action])return;
    shortcuts[action]=defaults[action];
    refreshShortcuts();
    onStatus(`${labels[action]}快捷键已恢复默认。`);
  }

  function openShortcutMenu(action,x,y){
    contextCommand=action;
    shortcutMenu.showPopover();
    shortcutMenu.style.left=Math.max(6,Math.min(x,window.innerWidth-shortcutMenu.offsetWidth-6))+'px';
    shortcutMenu.style.top=Math.max(6,Math.min(y,window.innerHeight-shortcutMenu.offsetHeight-6))+'px';
    shortcutMenu.querySelector('[data-shortcut-action="edit"]').focus();
  }

  function closeMenus(){root.querySelectorAll('details[open]').forEach(menu=>menu.open=false);}
  root.addEventListener('click',event=>{
    const button=event.target.closest('[data-file-command]');
    if(!button||!root.contains(button))return;
    command(button.dataset.fileCommand);closeMenus();
  });
  root.addEventListener('contextmenu',event=>{
    const target=event.target instanceof Element?event.target:null;
    const button=target?.closest('[data-file-command]');
    if(!button||!root.contains(button)||button.disabled||!defaults[button.dataset.fileCommand])return;
    event.preventDefault();
    openShortcutMenu(button.dataset.fileCommand,event.clientX,event.clientY);
    closeMenus();
  });
  root.addEventListener('pointerdown',event=>{
    if(event.button!==2)return;
    const target=event.target instanceof Element?event.target:null;
    const button=target?.closest('[data-file-command]');
    if(!button||!root.contains(button)||button.disabled||!defaults[button.dataset.fileCommand])return;
    event.preventDefault();
    openShortcutMenu(button.dataset.fileCommand,event.clientX,event.clientY);
    closeMenus();
  });
  shortcutMenu.querySelector('[data-shortcut-action="edit"]').onclick=()=>{
    shortcutMenu.hidePopover();editShortcut(contextCommand);
  };
  shortcutMenu.querySelector('[data-shortcut-action="reset"]').onclick=()=>{
    shortcutMenu.hidePopover();resetShortcut(contextCommand);
  };
  document.addEventListener('pointerdown',event=>{
    if(!shortcutMenu.contains(event.target))shortcutMenu.hidePopover();
  });
  input.addEventListener('change',()=>{const [file]=input.files??[];if(file)readFile(file);input.value='';});
  const cancelButton=shortcutDialog?.querySelector('#shortcut-cancel');
  if(cancelButton)cancelButton.onclick=()=>shortcutDialog.close();
  shortcutDialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();shortcutDialog.close();return;}
    const value=shortcutFromEvent(event);
    if(!value)return;
    event.preventDefault();captureValue=value;capture.value=displayShortcut(value);
  });
  shortcutDialog.querySelector('form').addEventListener('submit',event=>{
    event.preventDefault();
    if(captureValue){shortcuts[editingCommand]=captureValue;refreshShortcuts();onStatus('快捷键已更新。');}
    shortcutDialog.close();
  });

  window.addEventListener('keydown',event=>{
    if(shortcutDialog.open)return;
    const value=shortcutFromEvent(event);
    const action=Object.keys(shortcuts).find(key=>shortcuts[key]===value);
    if(!action)return;
    event.preventDefault();command(action);
  });
  refreshShortcuts();
  return {snapshot,saveLocal,openSnapshot,resetShortcuts(){shortcuts={...defaults};refreshShortcuts();}};
}
