import './style.css';
import { openPaperSimulation } from './view.ts';
import { openVMechanismSimulation } from './v-simulation.js';
import { bindSceneMenu } from './scene-menu.js';
import { mechanismProperties,mechanismBounds,vFoldForms } from './mechanism-properties.js';

const $ = id => document.getElementById(id);
const groupNames = ['翻页纸机构', '页面', '互动纸机构', '贴纸'];
for(let number=1;number<=10;number++){
  const page=document.createElement('details');
  const title=document.createElement('summary');
  title.textContent=String(number);
  title.dataset.sceneNode='page';
  page.dataset.pageNumber=String(number);
  title.setAttribute('aria-haspopup','menu');
  page.open=number===1;
  page.append(title);
  groupNames.forEach((name,index)=>{
    const group=document.createElement('details');
    const label=document.createElement('summary');
    const hasPaper=number===1&&index===1;
    group.open=hasPaper;
    label.textContent=name;
    label.dataset.sceneNode='group';
    label.setAttribute('aria-haspopup','menu');
    group.append(label);
    if(hasPaper)group.append($('paper-layer').content.cloneNode(true));
    else{
      const empty=document.createElement('p');
      empty.className='empty-group';
      empty.textContent='暂无对象';
      group.append(empty);
    }
    page.append(group);
  });
  $('project-pages').append(page);
}
const paperRow=document.querySelector('[data-layer="paper"]');
const propertyNames={
  object:'物体',constraints:'限制器',modifiers:'修改器',texture:'纹理',material:'材质',
  physics:'物理',render:'渲染',export:'导出',observe:'观察',realism:'拟真',
};
let selectedScene=paperRow;
let activeProperty='physics';

function showProperty(name){
  activeProperty=name;
  document.querySelectorAll('#property-tabs [role="tab"]').forEach(tab=>{
    const active=tab.dataset.property===name;
    tab.setAttribute('aria-selected',String(active));
    tab.tabIndex=active?0:-1;
  });
  const isPaper=selectedScene.dataset.sceneNode==='paper';
  const isDesk=selectedScene.dataset.layer==='desk';
  const mechanism=selectedScene.dataset.sceneNode==='mechanism'&&name==='object';
  $('mechanism-properties').hidden=!mechanism;
  if(mechanism)syncMechanismProperties();
  const available=(isPaper&&['physics','observe'].includes(name))||(isDesk&&name==='observe');
  $('property-physics-panel').hidden=!available;
  $('property-placeholder').hidden=available||mechanism;
  $('paper-properties').hidden=!(isPaper&&name==='physics');
  $('desk-properties').hidden=!(isDesk&&name==='observe');
  $('viewport-properties').hidden=name!=='observe';
  if(!available&&!mechanism){
    const scope=isPaper?'纸对象':selectedScene.textContent.trim();
    $('property-placeholder').innerHTML='';
    const heading=document.createElement('h3');
    heading.textContent=propertyNames[name];
    const message=document.createElement('p');
    message.textContent=['render','export','observe','realism'].includes(name)
      ?'敬请期待'
      :`“${scope}”的${propertyNames[name]}属性 · 敬请期待`;
    $('property-placeholder').append(heading,message);
  }
}

document.querySelectorAll('#property-tabs [role="tab"]').forEach(tab=>{
  tab.tabIndex=tab.dataset.property==='physics'?0:-1;
  tab.onclick=()=>showProperty(tab.dataset.property);
  tab.onkeydown=event=>{
    if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
    event.preventDefault();
    const tabs=[...document.querySelectorAll('#property-tabs [role="tab"]')];
    const index=tabs.indexOf(tab);
    const target=event.key==='Home'?tabs[0]:event.key==='End'?tabs.at(-1)
      :tabs[(index+(event.key==='ArrowDown'?1:tabs.length-1))%tabs.length];
    target.focus();
    target.click();
  };
});

let simulation;
let folding = false;
let workspace = 'sim';
let currentBookPage=1;
let savedBookState;
function isBookWorkspace(name=workspace){
  return name==='sim'||name==='layout';
}
const workspaceDescriptions = {
  sim: '打开、合上和翻页，查看纸机构怎样随书页展开和收拢。',
  layout: '编辑跨页，把底页、纸机构和装饰摆到合适的位置。',
  show: '从头自动翻页，切换到适合观察结构的镜头。',
  make: '按项目查看纸样、裁切、折痕、粘接和装配顺序。',
};
let dimensions = {width:80,height:80,thickness:.2};

function bookPages(){
  return [...document.querySelectorAll('#project-pages > details')].map((page,index)=>({
    number:index+1,
    name:page.querySelector(':scope > summary').textContent.trim(),
    objects:[...page.querySelectorAll(':scope > details')].flatMap(group=>
      [...group.querySelectorAll(':scope > .layer [data-scene-node]')].map(row=>({
        id:row.dataset.physicsId??(row.dataset.physicsId=crypto.randomUUID()),
        name:row.textContent.trim(),
        type:row.dataset.mechanism??'paper',
        properties:row.dataset.mechanism?readMechanismProperties(row):undefined,
        visible:row.closest('.layer').querySelector('input[type=checkbox]')?.checked??true,
        ...dimensions,
      }))),
  }));
}
function readMechanismProperties(row){
  try{return mechanismProperties(JSON.parse(row.dataset.mechanismProperties??'{}'));}
  catch{return mechanismProperties();}
}
function syncMechanismProperties(){
  const properties=readMechanismProperties(selectedScene);
  $('mechanism-facing').value=properties.facing;
  $('mechanism-offset-y').value=String(properties.offsetY);
  for(const axis of ['x','y','z'])$('mechanism-scale-'+axis).value=String(properties['scale'+axis.toUpperCase()]);
  const bounds=mechanismBounds(dimensions.width,dimensions.height,properties);
  $('mechanism-offset-y').min=String(bounds.minY);
  $('mechanism-offset-y').max=String(bounds.maxY);
  $('mechanism-scale-x').max=String(bounds.maxScaleX);
  $('mechanism-scale-y').max=String(bounds.maxScaleY);
  document.querySelectorAll('#mechanism-form input,#mechanism-form select').forEach(control=>control.disabled=workspace!=='layout');
}
function applyMechanismProperties(){
  if(workspace!=='layout'||selectedScene.dataset.sceneNode!=='mechanism')return;
  const inputs=[...$('mechanism-form').querySelectorAll('input')];
  if(inputs.some(input=>!Number.isFinite(input.valueAsNumber)))return;
  const properties=mechanismProperties({facing:$('mechanism-facing').value,
    offsetY:$('mechanism-offset-y').valueAsNumber,
    scaleX:$('mechanism-scale-x').valueAsNumber,
    scaleY:$('mechanism-scale-y').valueAsNumber,
    scaleZ:$('mechanism-scale-z').valueAsNumber});
  properties.scaleY=Math.min(properties.scaleY,mechanismBounds(dimensions.width,dimensions.height,properties).maxScaleY);
  const bounds=mechanismBounds(dimensions.width,dimensions.height,properties);
  properties.scaleX=Math.min(properties.scaleX,bounds.maxScaleX);
  properties.offsetY=Math.max(bounds.minY,Math.min(bounds.maxY,properties.offsetY));
  selectedScene.dataset.mechanismProperties=JSON.stringify(properties);
  syncMechanismProperties();
  simulation?.updatePages(bookPages());
}
$('mechanism-form').onsubmit=event=>{event.preventDefault();applyMechanismProperties();};
$('mechanism-form').onchange=applyMechanismProperties;
$('mechanism-form').onkeydown=event=>{
  if(event.key==='Enter'){event.preventDefault();applyMechanismProperties();}
};
for(const label of document.querySelectorAll('[data-scrub]')){
  label.onpointerdown=event=>{
    const input=$(label.dataset.scrub);
    if(event.button!==0||input.disabled)return;
    event.preventDefault();label.setPointerCapture(event.pointerId);
    const start=event.clientX,value=input.valueAsNumber;
    const move=moveEvent=>{
      const step=input.id==='mechanism-offset-y'?.5:.05;
      const next=value+Math.round((moveEvent.clientX-start)/4)*step;
      input.value=String(Math.max(Number(input.min),Math.min(input.max?Number(input.max):Infinity,next)));
    };
    const finish=()=>{
      label.removeEventListener('pointermove',move);
      label.removeEventListener('pointerup',finish);
      label.removeEventListener('pointercancel',cancel);
      applyMechanismProperties();
    };
    const cancel=()=>{input.value=String(value);finish();};
    label.addEventListener('pointermove',move);
    label.addEventListener('pointerup',finish);
    label.addEventListener('pointercancel',cancel);
  };
}

function updateBookPage(number){
  currentBookPage=number;
  $('current-page').textContent=`${number} / ${bookPages().length}`;
  $('previous-page').disabled=number<=1;
  $('next-page').disabled=number>=10;
  const page=document.querySelectorAll('#project-pages > details')[number-1];
  if(!page)return;
  const pageTitle=page.querySelector(':scope > summary');
  document.querySelectorAll('#project-pages > details > summary').forEach(title=>{
    if(title===pageTitle)title.setAttribute('aria-current','page');
    else title.removeAttribute('aria-current');
  });
  page.open=true;
  document.querySelector('.outliner > details').open=true;
  selectedScene=pageTitle;
  $('selected-name').textContent=pageTitle.textContent.trim();
  document.querySelectorAll('[data-layer]').forEach(button=>button.setAttribute('aria-pressed','false'));
  $('paper-properties').hidden=true;
  $('desk-properties').hidden=true;
  showProperty(activeProperty);
}

function syncDisplay(){
  simulation?.setDisplay({
    paper:$('paper-visible').checked,desk:$('desk-visible').checked,
    grid:$('grid').checked,wire:$('wire').checked,map:!$('map').hidden,
  });
}
function start(mode) {
  folding = mode;
  const state=simulation?.getState?.();
  if(state)savedBookState=state;
  simulation?.close();
  if(isBookWorkspace()){
    $('fold-controls').hidden=true;
    $('fold').hidden=true;
    $('grab').hidden=false;
    $('grab').setAttribute('aria-pressed','true');
    $('status').textContent='正在准备 V 型立体纸机构…';
    $('metrics').textContent='仿真模式';
    $('simulation-controls').hidden=false;
    const progress=savedBookState?.progress??50;
    $('simulation-progress').value=String(progress);
    $('simulation-progress-value').textContent=progress+'%';
    try{
      simulation=openVMechanismSimulation($('viewport'),$('minimap'),$('axis'),{
        ...dimensions,pages:bookPages(),onPageChange:updateBookPage,
        onMetric:(ms,sleeping)=>{if(isBookWorkspace())$('metrics').textContent=sleeping?'XPBD · 静止':`XPBD 求解 ${ms.toFixed(1)} ms`;},
      },message=>$('status').textContent=message);
      currentBookPage=savedBookState?.currentPage??currentBookPage;
      updateBookPage(currentBookPage);
      simulation.setPage(currentBookPage);
      simulation.setDisplay({
        paper:$('paper-visible').checked,desk:$('desk-visible').checked,
        grid:$('grid').checked,wire:$('wire').checked,map:!$('map').hidden,
      });
      simulation.setProgress(progress);
      if(savedBookState)simulation.restoreState(savedBookState);
    }catch(error){
      simulation=undefined;
      $('status').textContent='无法启动 V 型立体纸机构。请检查 WebGL 支持。';
      console.error(error);
    }
    return;
  }
  for (const id of ['crease', 'fold', 'grab']) $(id).setAttribute('aria-pressed', String(id === 'grab' ? !mode : mode));
    $('fold').hidden=false;
  $('simulation-controls').hidden=true;
  $('fold-controls').hidden = !mode;
  $('angle').value = '0';
  $('angle-value').textContent = '0°';
  $('status').textContent = '正在准备纸面…';
  $('metrics').textContent = '—';
  try {
    simulation = openPaperSimulation($('viewport'), $('minimap'), $('axis'), {
      ...dimensions, crease: mode ? { axis: 'x', at: dimensions.width/2, moving: 1 } : undefined,
    }, () => document.querySelector('[name="release"]:checked').value === 'hold',
    message => {if(workspace==='fold')$('status').textContent=message;},
    ms => {if(workspace==='fold')$('metrics').textContent=`本帧求解 ${ms.toFixed(1)} ms`;});
    syncDisplay();
  } catch (error) {
    simulation = undefined;
    $('status').textContent = '无法启动三维视口。请检查 WebGL 支持。';
    console.error(error);
  }
}
function pickLayer(layer){
  const paper=layer==='paper';
  selectedScene=paper?paperRow:document.querySelector('[data-layer="desk"]');
  $('paper-properties').hidden=!paper;
  $('desk-properties').hidden=paper;
  $('selected-name').textContent=paper?paperRow.textContent:'工作台';
  document.querySelectorAll('[data-layer]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.layer===layer)));
  showProperty(activeProperty);
}
function setAssets(open){
  $('assets').hidden=!open;
  document.querySelectorAll('[data-assets]').forEach(button=>button.setAttribute('aria-expanded',String(open)));
}
document.querySelectorAll('[data-assets]').forEach(button=>button.onclick=()=>setAssets($('assets').hidden));
document.querySelectorAll('[data-layer]').forEach(button=>button.onclick=()=>pickLayer(button.getAttribute('aria-pressed')==='true'?'paper':button.dataset.layer));
document.querySelector('.outliner').addEventListener('click',event=>{
  const row=event.target.closest('[data-scene-node]');
  if(!row)return;
  selectedScene=row;
  $('selected-name').textContent=row.textContent.trim();
  document.querySelectorAll('[data-layer]').forEach(button=>button.setAttribute('aria-pressed',String(button===row)));
  $('paper-properties').hidden=row.dataset.sceneNode!=='paper';
  $('desk-properties').hidden=true;
  showProperty(activeProperty);
  const page=row.closest('#project-pages > details');
  if(page){
    const number=Number(page.dataset.pageNumber);
    currentBookPage=number;
    $('current-page').textContent=`${number} / 10`;
    $('previous-page').disabled=number<=1;
    $('next-page').disabled=number>=10;
    document.querySelectorAll('#project-pages > details > summary').forEach(title=>{
      if(title===page.querySelector(':scope > summary'))title.setAttribute('aria-current','page');
      else title.removeAttribute('aria-current');
    });
    if(isBookWorkspace())simulation?.setPage(number);
  }
});
document.querySelectorAll('[data-workspace]').forEach(button=>button.onclick=()=>{
  const previous=workspace;
  workspace=button.dataset.workspace;
  if(previous===workspace)return;
  const editable=workspace==='fold';
  const simulationWorkspace=isBookWorkspace();
  document.querySelectorAll('[data-workspace]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===button)));
  syncEditing();
  if(isBookWorkspace(previous)&&isBookWorkspace()){
    return;
  }
  simulation?.cancelDrag();
  $('fold-workspace').hidden=!editable&&!simulationWorkspace;
  $('workspace-preview').hidden=editable||simulationWorkspace;
  $('fold').hidden=!editable;
  document.querySelectorAll('.menus details').forEach(menu=>{menu.open=false;});
  document.querySelectorAll('[data-fold-command]').forEach(command=>{command.disabled=!editable&&!simulationWorkspace;});
  syncEditing();
  if(!editable){
    if(simulationWorkspace){
      start(true);
    }else{
      $('workspace-title').textContent=button.textContent;
      $('workspace-description').textContent=workspaceDescriptions[workspace];
    }
  }else{
    start(false);
  }
  if(!simulationWorkspace&&!editable){
    $('status').textContent='敬请期待';
    $('metrics').textContent='—';
  }
});
$('toggle-map').onclick=()=>{$('map').hidden=!$('map').hidden;syncDisplay();};
$('grab').onclick = () => {if(folding)start(false);};
$('fold').onclick = $('crease').onclick = () => {pickLayer('paper');if(!folding)start(true);};
$('reset').onclick = () => start(folding);
$('paper-form').onsubmit=event=>{
  event.preventDefault();
  dimensions={width:$('paper-width').valueAsNumber,height:$('paper-height').valueAsNumber,thickness:$('paper-thickness').valueAsNumber};
  start(folding);
};
$('simulation-progress').oninput=()=>{
  const value=Number($('simulation-progress').value);
  $('simulation-progress-value').textContent=value+'%';
  simulation?.setProgress?.(value);
};
for(const button of document.querySelectorAll('[data-book-pose]')){
  button.onclick=()=>{
    const progress=button.dataset.bookPose==='expanded'?100:button.dataset.bookPose==='half'?50:0;
    $('simulation-progress').value=String(progress);
    $('simulation-progress-value').textContent=progress+'%';
    simulation?.setProgress?.(progress);
  };
}
$('next-page').onclick=()=>simulation?.nextPage?.();
$('previous-page').onclick=()=>simulation?.previousPage?.();
const cards=[...document.querySelectorAll('[data-paper]')];
const mechanismCards=[...document.querySelectorAll('.asset-card[data-mechanism]')];
function syncEditing(){
  const readonly=workspace==='sim';
  document.querySelectorAll('#paper-form input,#paper-form button,#paper-properties input,#mechanism-form input,#mechanism-form select,[data-command],#reset').forEach(control=>{
    control.disabled=control.closest('#mechanism-form')?workspace!=='layout':readonly;
  });
  mechanismCards.forEach(card=>{
    card.disabled=workspace!=='layout';
    card.title=workspace==='layout'?'添加到当前页的翻页纸机构分组':'请切换到布置工作区添加';
  });
  cards.forEach(card=>{card.disabled=workspace!=='fold';});
}
let category='all';
function filterAssets(){
  const query=$('asset-search').value.trim().toLowerCase();
  for(const card of cards)card.hidden=category==='mechanism'||!card.dataset.name.toLowerCase().includes(query);
  for(const card of mechanismCards)card.hidden=category==='paper'||!card.dataset.name.toLowerCase().includes(query);
  const empty=$('asset-empty');
  empty.hidden=[...cards,...mechanismCards].some(card=>!card.hidden);
  empty.textContent='没有匹配的资源。';
}
for(const card of mechanismCards)card.onclick=()=>{
  if(workspace!=='layout')return;
  const page=$('project-pages').children[currentBookPage-1];
  const group=page.querySelector(':scope > details');
  const row=document.createElement('div');
  row.className='layer';
  const button=document.createElement('button');
  button.dataset.sceneNode='mechanism';
  button.dataset.mechanism=card.dataset.mechanism;
  button.dataset.mechanismProperties=JSON.stringify(mechanismProperties());
  const count=document.querySelectorAll('[data-scene-node="mechanism"][data-mechanism="'+card.dataset.mechanism+'"]').length+1;
  const name=vFoldForms[card.dataset.mechanism].name;
  button.textContent=count===1?name:`${name} ${count}`;
  button.setAttribute('aria-haspopup','menu');
  const label=document.createElement('label');
  const visible=document.createElement('input');
  visible.type='checkbox';
  visible.checked=true;
  visible.setAttribute('aria-label',`显示${button.textContent}`);
  visible.onchange=()=>simulation?.updatePages(bookPages());
  label.append(visible);
  row.append(button,label);
  group.querySelector('.empty-group')?.remove();
  group.append(row);
  page.open=group.open=true;
  button.click();
  showProperty('object');
  simulation?.updatePages(bookPages());
  $('status').textContent=`已添加到第 ${currentBookPage} 页的翻页纸机构。`;
};
$('asset-search').oninput=filterAssets;
document.querySelectorAll('[data-category]').forEach(button=>button.onclick=()=>{
  category=button.dataset.category;
  document.querySelectorAll('[data-category]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
  filterAssets();
});
for(const card of cards)card.onclick=()=>{
  const [width,height]=card.dataset.paper.split(',');
  $('paper-width').value=width;$('paper-height').value=height;$('paper-thickness').value='.20';
  $('paper-visible').checked=true;pickLayer('paper');setAssets(false);$('library-toggle').focus();
  $('paper-form').requestSubmit();
};
const divider=$('tool-resize');
const tools=divider.closest('.tool-dock');
let resizeDrag;
function resizeTools(value){
  const width=Math.round(Math.max(112,Math.min(280,value)));
  tools.parentElement.style.setProperty('--tool-width',width+'px');
  divider.setAttribute('aria-valuenow',String(width));
}
divider.addEventListener('pointerdown',event=>{
  if(event.button!==0)return;
  resizeDrag={id:event.pointerId,x:event.clientX,width:tools.getBoundingClientRect().width};
  divider.setPointerCapture(event.pointerId);
  tools.classList.add('resizing');
});
window.addEventListener('pointermove',event=>{
  if(resizeDrag?.id===event.pointerId)resizeTools(resizeDrag.width+event.clientX-resizeDrag.x);
});
function stopResize(event){
  if(resizeDrag?.id!==event.pointerId)return;
  resizeDrag=undefined;tools.classList.remove('resizing');
}
window.addEventListener('pointerup',stopResize);
window.addEventListener('pointercancel',stopResize);
divider.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const width=Number(divider.getAttribute('aria-valuenow'));
  resizeTools(event.key==='Home'?112:event.key==='End'?280:width+(event.key==='ArrowRight'?10:-10));
});
for(const id of ['wire','grid','paper-visible','desk-visible'])$(id).onchange=()=>{
  syncDisplay();
  if(isBookWorkspace())simulation?.updatePages(bookPages());
};
const sceneChanges=new MutationObserver(()=>{
  if(isBookWorkspace())simulation?.updatePages(bookPages());
  $('selected-name').textContent=selectedScene.textContent.trim();
});
sceneChanges.observe($('project-pages'),{childList:true,subtree:true,characterData:true});
bindSceneMenu({
  outliner:document.querySelector('.outliner'),
  menu:$('scene-menu'),
  dialog:$('scene-rename'),
  paperVisible:$('paper-visible'),
  pickPaper:()=>pickLayer('paper'),
  onPaperRename:name=>{
    const visibilityLabel=`显示${name}`;
    $('paper-visible').setAttribute('aria-label',visibilityLabel);
    $('paper-visible').parentElement.title=visibilityLabel;
    if(!$('paper-properties').hidden)$('selected-name').textContent=name;
  },
  canEdit:()=>workspace!=='sim',
});
showProperty(activeProperty);
$('angle').oninput = () => {
  $('angle-value').textContent = $('angle').value + '°';
  simulation?.aimFold(Number($('angle').value));
};
$('angle').onchange = () => simulation?.finishAngle();
document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => simulation?.setView(button.dataset.view));
document.querySelectorAll('[data-command]').forEach(button=>{
  button.onclick=()=>$(button.dataset.command).click();
});
document.addEventListener('click', event=>{
  for(const menu of document.querySelectorAll('.menus details[open]')){
    if(!menu.contains(event.target)||event.target.closest('button'))menu.open=false;
  }
});
window.addEventListener('keydown', event => {
  if(workspace==='fold'&&event.key==='Escape'&&!simulation?.cancelDrag()&&!$('assets').hidden){
    setAssets(false);$('library-toggle').focus();
  }
});
start(true);
syncEditing();
