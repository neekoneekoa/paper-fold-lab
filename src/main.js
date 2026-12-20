import './style.css';
import { openPaperSimulation } from './view.ts';
import { bindSceneMenu } from './scene-menu.js';

const $ = id => document.getElementById(id);
const groupNames = ['翻页纸机构', '页面', '互动纸机构', '贴纸'];
for(let number=1;number<=10;number++){
  const page=document.createElement('details');
  const title=document.createElement('summary');
  title.textContent=String(number);
  title.dataset.sceneNode='page';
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
  const available=(isPaper&&['physics','observe'].includes(name))||(isDesk&&name==='observe');
  $('property-physics-panel').hidden=!available;
  $('property-placeholder').hidden=available;
  $('paper-properties').hidden=!(isPaper&&name==='physics');
  $('desk-properties').hidden=!(isDesk&&name==='observe');
  $('viewport-properties').hidden=name!=='observe';
  if(!available){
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
let workspace = 'fold';
const workspaceDescriptions = {
  sim: '打开、合上和翻页，查看纸机构怎样随书页展开和收拢。',
  layout: '编辑跨页，把底页、纸机构和装饰摆到合适的位置。',
  show: '从头自动翻页，切换到适合观察结构的镜头。',
  make: '按项目查看纸样、裁切、折痕、粘接和装配顺序。',
};
let dimensions = {width:80,height:80,thickness:.2};

function syncDisplay(){
  simulation?.setDisplay({
    paper:$('paper-visible').checked,desk:$('desk-visible').checked,
    grid:$('grid').checked,wire:$('wire').checked,map:!$('map').hidden,
  });
}
function start(mode) {
  folding = mode;
  simulation?.close();
  for (const id of ['crease', 'fold', 'grab']) $(id).setAttribute('aria-pressed', String(id === 'grab' ? !mode : mode));
  $('fold-controls').hidden = !mode;
  $('angle').value = '0';
  $('angle-value').textContent = '0°';
  $('mode-label').textContent = mode ? '沿中线折叠' : '自由抓取';
  $('pattern-size').textContent = `${dimensions.width} × ${dimensions.height} mm`;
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
});
document.querySelectorAll('[data-workspace]').forEach(button=>button.onclick=()=>{
  const previous=workspace;
  workspace=button.dataset.workspace;
  if(previous===workspace)return;
  const editable=workspace==='fold';
  document.querySelectorAll('[data-workspace]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===button)));
  if(!editable)simulation?.cancelDrag();
  $('fold-workspace').hidden=!editable;
  $('workspace-preview').hidden=editable;
  document.querySelectorAll('.menus details').forEach(menu=>{menu.open=false;});
  document.querySelectorAll('[data-fold-command]').forEach(command=>{command.disabled=!editable;});
  if(!editable){
    $('workspace-title').textContent=button.textContent;
    $('workspace-description').textContent=workspaceDescriptions[workspace];
  }
  $('status').textContent=editable?'折纸工作区':'敬请期待';
  $('metrics').textContent='—';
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
const cards=[...document.querySelectorAll('[data-paper]')];
let category='all';
function filterAssets(){
  const query=$('asset-search').value.trim().toLowerCase();
  for(const card of cards)card.hidden=category==='mechanism'||!card.dataset.name.toLowerCase().includes(query);
  const empty=$('asset-empty');
  empty.hidden=cards.some(card=>!card.hidden);
  empty.textContent=category==='mechanism'?'纸机构 · 敬请期待':'没有匹配的资源。';
}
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
for(const id of ['wire','grid','paper-visible','desk-visible'])$(id).onchange=syncDisplay;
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
start(false);
