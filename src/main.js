import './style.css';
import { propertyStack } from './property-stack.js';
import { bindViewportMenu } from './viewport-menu.js';
import { DEFAULT_PAPER_THICKNESS } from './paper-shell.js';
import { bindSceneMenu } from './scene-menu.js';
import { mechanismProperties,mechanismBounds,vFoldForms,rotateAroundWorldAxis } from './mechanism-properties.js';
import { bindFileMenu } from './file-menu.js';
import { installDebugLog } from './debug-log.js';
import { normalizeObservationView, observationViews } from './observation-view.js';
import { normalizeSimulationSettings } from './simulation-settings.ts';
import { paperProperties, paperMaterials, paperTextures, constrainPosition } from './paper-properties.js';

const $ = id => document.getElementById(id);
const debugLog=installDebugLog();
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
  object:'物体',glue:'粘合',constraints:'限制器',modifiers:'修改器',texture:'纹理',material:'材质',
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
  const isMechanism=selectedScene.dataset.sceneNode==='mechanism';
  const mechanism=isMechanism&&name==='object';
  const glue=isMechanism&&name==='glue';
  $('mechanism-properties').hidden=!mechanism;
  $('glue-properties').hidden=!glue;
  $('realism-properties').hidden=name!=='realism';
  if(mechanism)syncMechanismProperties();
  if(glue)syncGlueProperties();
  const observing=name==='observe';
  const available=(isPaper&&name==='physics')||observing;
  $('property-physics-panel').hidden=!available;
  $('property-placeholder').hidden=available||mechanism||glue||name==='realism';
  $('paper-properties').hidden=!(isPaper&&name==='physics');
  $('desk-properties').hidden=!(isDesk&&name==='observe');
  $('viewport-properties').hidden=!observing;
  $('observation-properties').hidden=!(observing&&isBookWorkspace()&&observationPage());
  if(observing)syncObservationProperties();
  const editingPaper=renderPaperEditProperties(name);
  if(editingPaper)$('property-placeholder').hidden=true;
  if(!available&&!mechanism&&!glue&&name!=='realism'&&!editingPaper){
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
let simulationSettings=normalizeSimulationSettings();
let demoTimer;
let demoPlaying=false;
let demoRunId=0;
let simulationStartId=0;
let openPaperSimulation;
let openVMechanismSimulation;
function isBookWorkspace(name=workspace){
  return name==='sim'||name==='layout'||name==='show';
}
const workspaceDescriptions = {
  sim: '打开、合上和翻页，查看纸机构怎样随书页展开和收拢。',
  layout: '编辑跨页，把底页、纸机构和装饰摆到合适的位置。',
  show: '从头自动翻页，切换到适合观察结构的镜头。',
  make: '按项目查看纸样、裁切、折痕、粘接和装配顺序。',
  game: '游戏工作区。',
};
let dimensions = {width:80,height:80,thickness:DEFAULT_PAPER_THICKNESS};
let activeTool='hand';
let shading='solid';
let viewportMode='object';
const closeViewportMenu=bindViewportMenu($('viewport'),{
  available:()=>Boolean(simulation)&&!$('fold-workspace').hidden&&!document.querySelector('dialog[open]')&&!transformMode,
  current:key=>key==='KeyZ'?shading:viewportMode,
  choose(key,value){
    if(key==='KeyZ'){
      shading=value;
      $('wire').checked=value==='wireframe';
    }else{
      viewportMode=value;
      if(value==='object'||value==='edit'){
        selectTool(value==='object'?'hand':'edit');
      }
      if(value==='texture')showProperty('texture');
    }
    syncDisplay();
  },
});
let transformMode=null;
let transformAxis=null;
let editLocked=false;
let editHistory=[];
let editHistoryIndex=-1;
let restoringEditHistory=false;
let lastEditAction;
const editHistoryLimit=50;

function editSnapshot(){
  return {pages:$('project-pages').innerHTML,dimensions:{...dimensions},projectName:document.querySelector('[data-scene-node="project"]').textContent,simulationSettings};
}
function renderEditHistory(){
  const list=$('history-list');
  list.replaceChildren();
  const firstIndex=Math.max(0,editHistory.length-editHistoryLimit-1);
  editHistory.slice(firstIndex).forEach((entry,offset)=>{
    const index=firstIndex+offset;
    const item=document.createElement('li');
    const button=document.createElement('button');
    button.type='button';
    button.dataset.historyIndex=String(index);
    button.textContent=entry.label;
    button.setAttribute('aria-current',String(index===editHistoryIndex));
    button.disabled=index===editHistoryIndex;
    const state=document.createElement('span');
    state.className='history-state';
    state.textContent=index===editHistoryIndex?'当前':index<editHistoryIndex?'已完成':'可重做';
    item.append(button,state);
    list.append(item);
  });
  $('history-summary').textContent=`保留最近 ${Math.max(0,editHistory.length-1)} / ${editHistoryLimit} 步。选择一个状态可跳转到该步骤。`;
}
function recordEditHistory(label='编辑操作'){
  if(restoringEditHistory)return;
  const snapshot=editSnapshot();
  const previous=editHistory[editHistoryIndex]?.snapshot;
  if(previous&&previous.pages===snapshot.pages&&JSON.stringify(previous.dimensions)===JSON.stringify(snapshot.dimensions)&&previous.projectName===snapshot.projectName&&JSON.stringify(previous.simulationSettings)===JSON.stringify(snapshot.simulationSettings))return;
  editHistory=editHistory.slice(0,editHistoryIndex+1);
  editHistory.push({snapshot,label:editHistory.length?'步骤 '+(editHistoryIndex+1)+' · '+label:'初始状态'});
  editHistoryIndex=editHistory.length-1;
  if(editHistory.length>editHistoryLimit+1){
    const removed=editHistory.length-editHistoryLimit-1;
    editHistory.splice(0,removed);
    editHistoryIndex-=removed;
  }
  if($('history-dialog').open)renderEditHistory();
}
function restoreEditSnapshot(snapshot){
  if(!snapshot)return;
  restoringEditHistory=true;
  $('project-pages').innerHTML=snapshot.pages;
  dimensions={...snapshot.dimensions};
  simulationSettings=normalizeSimulationSettings(snapshot.simulationSettings);
  syncSimulationSettings();
  $('paper-width').value=String(dimensions.width);
  $('paper-height').value=String(dimensions.height);
  document.querySelector('[data-scene-node="project"]').textContent=snapshot.projectName;
  selectedScene=document.querySelector('[data-scene-node="paper"]')??document.querySelector('[data-scene-node="project"]');
  showProperty(activeProperty);
  if(isBookWorkspace())start(true);else start(folding);
  restoringEditHistory=false;
}
function undoEdit(){
  if(editHistoryIndex<=0){$('status').textContent='没有可撤销的操作。';return;}
  editHistoryIndex--;restoreEditSnapshot(editHistory[editHistoryIndex].snapshot);renderEditHistory();$('status').textContent='已撤销上一步操作。';
}
function redoEdit(){
  if(editHistoryIndex>=editHistory.length-1){$('status').textContent='没有可重做的操作。';return;}
  editHistoryIndex++;restoreEditSnapshot(editHistory[editHistoryIndex].snapshot);renderEditHistory();$('status').textContent='已重做操作。';
}
function jumpEditHistory(index){
  if(!Number.isInteger(index)||index<0||index>=editHistory.length)return;
  editHistoryIndex=index;
  restoreEditSnapshot(editHistory[index].snapshot);
  renderEditHistory();
  $('status').textContent=index===editHistory.length-1?'已跳转到最新状态。':`已跳转到${editHistory[index].label}。`;
}
function searchMenus(){
  const query=window.prompt('搜索菜单项');
  if(!query)return;
  const candidates=[...document.querySelectorAll('.menus button')].filter(button=>button.textContent.toLowerCase().includes(query.toLowerCase()));
  if(candidates.length){candidates[0].focus();candidates[0].click();}
  else $('status').textContent='没有找到匹配的菜单项。';
}
function renameActive(){
  if(editLocked||!selectedScene)return;
  const current=selectedScene.textContent.trim();
  const name=window.prompt('重命名活动项',current);
  if(!name?.trim())return;
  selectedScene.textContent=name.trim();$('selected-name').textContent=name.trim();
  recordEditHistory('重命名活动项');
  if(selectedScene.dataset.sceneNode==='paper')document.querySelector('#paper-visible')?.setAttribute('aria-label',`显示${name.trim()}`);
  $('status').textContent='已重命名活动项。';
}
function toggleEditLock(){
  editLocked=!editLocked;
  $('lock-check').textContent=editLocked?'☑':'☐';
  syncEditing();
  showProperty(activeProperty);
  $('status').textContent=editLocked?'已锁定物体模式。':'已解除物体模式锁定。';
}
function runEditCommand(command){
  switch(command){
    case 'undo':undoEdit();break;
    case 'redo':redoEdit();break;
    case 'history':renderEditHistory();$('history-dialog').showModal();break;
    case 'adjust-last':$('status').textContent='调整上一步操作敬请期待。';break;
    case 'repeat-last':if(lastEditAction)runEditCommand(lastEditAction);else $('status').textContent='没有可重复的操作。';break;
    case 'repeat-history':$('status').textContent='重复历史敬请期待。';break;
    case 'search':searchMenus();break;
    case 'rename':renameActive();break;
    case 'duplicate':$('status').textContent='复制活动项敬请期待。';break;
    case 'lock':toggleEditLock();break;
    case 'preferences':$('status').textContent='偏好设置敬请期待。';break;
  }
  if(!['undo','redo','history'].includes(command))lastEditAction=command;
}

const workspaceOrder=['sim','fold','layout','show','make','game'];
function escapePrintText(value){
  return String(value).replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}
function printProductionDocument(title,sections){
  const printWindow=window.open('','paper-fold-production-print');
  if(!printWindow){$('status').textContent='无法打开打印窗口，请允许弹出窗口。';return;}
  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapePrintText(title)}</title><style>body{font-family:Arial,"Microsoft YaHei",sans-serif;color:#222;padding:28px}h1{font-size:24px}h2{font-size:18px;border-bottom:1px solid #aaa;padding-bottom:5px;margin-top:24px}li{margin:7px 0}.meta{color:#666}</style></head><body><h1>${escapePrintText(title)}</h1>${sections.map(section=>`<h2>${escapePrintText(section.title)}</h2><ul>${section.items.map(item=>`<li>${escapePrintText(item)}</li>`).join('')}</ul>`).join('')}</body></html>`);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}
function renderProductionWorkspace(){
  const root=$('production-workspace');
  const game=$('game-workspace');
  root.hidden=workspace!=='make';
  game.hidden=workspace!=='game';
  if(workspace!=='make')return;
  const pages=bookPages();
  const mechanisms=pages.flatMap(page=>page.objects.filter(object=>object.type!=='paper').map(object=>({...object,page:page.number})));
  const paperItems=[
    `书页 ${pages.length} 页，规格 ${dimensions.width} × ${dimensions.height} mm`,
    `建议纸张厚度 ${dimensions.thickness} mm`,
    `书本外壳和页面纸张共 ${pages.length} 张`,
  ];
  const componentItems=mechanisms.length
    ? mechanisms.map((object,index)=>`${index+1}. 第 ${object.page} 页 · ${object.name} · ${vFoldForms[object.type]?.name??object.type}`)
    : ['当前项目还没有纸机构，请先在布置工作区添加纸机构。'];
  const assemblyItems=mechanisms.length
    ? mechanisms.map((object,index)=>`${index+1}. 将${object.name}安装到第 ${object.page} 页，按照仿真中的粘合面 1、2 对齐并固定。`)
    : ['添加纸机构后，这里会生成对应的装配顺序。'];
  root.replaceChildren();
  const header=document.createElement('div');
  header.className='production-header';
  const heading=document.createElement('h2');heading.textContent='制作流程';
  const hint=document.createElement('p');hint.textContent='根据当前项目生成材料、纸机构制作和装配清单。';
  header.append(heading,hint);root.append(header);
  const steps=[
    ['1','材料清单','先准备书页、底纸和制作纸机构需要的纸张。',paperItems,'打印材料清单'],
    ['2','纸机构制作','按照电脑中的纸机构尺寸制作对应配料，纸样打印功能将在纸样数据完善后使用。',componentItems,'打印纸样清单'],
    ['3','装配','按照页面编号和粘合面位置，把制作好的纸机构安装到书页。',assemblyItems,'打印装配说明'],
  ];
  steps.forEach(([number,title,description,items,printLabel],index)=>{
    const card=document.createElement('section');card.className='production-step';
    const stepTitle=document.createElement('h3');stepTitle.textContent=`${number}  ${title}`;
    const text=document.createElement('p');text.textContent=description;
    const list=document.createElement('ul');items.forEach(item=>{const li=document.createElement('li');li.textContent=item;list.append(li);});
    const button=document.createElement('button');button.type='button';button.textContent=printLabel;
    button.onclick=()=>printProductionDocument(`${document.querySelector('[data-scene-node="project"]').textContent.trim()} · ${title}`,[{title,items}]);
    card.append(stepTitle,text,list,button);root.append(card);
  });
}
function switchWorkspace(step){
  const index=workspaceOrder.indexOf(workspace);
  const next=workspaceOrder[(index+step+workspaceOrder.length)%workspaceOrder.length];
  document.querySelector(`[data-workspace="${next}"]`)?.click();
}
function saveViewportScreenshot(editor=false){
  const canvas=document.querySelector('.bench-sim-canvas');
  if(!canvas){$('status').textContent='当前没有可保存的视口。';return;}
  const link=document.createElement('a');
  link.href=canvas.toDataURL('image/png');
  link.download=editor?'paper-fold-editor.png':'paper-fold-viewport.png';
  link.click();
  $('status').textContent=editor?'已保存编辑器视口截图。':'已保存屏幕截图。';
}
function runWindowCommand(command){
  switch(command){
    case 'new-window':window.open(window.location.href,'paper-fold-window');break;
    case 'new-main-window':window.open(window.location.href,'paper-fold-main-window');break;
    case 'fullscreen':
      if(document.fullscreenElement)document.exitFullscreen();
      else document.documentElement.requestFullscreen?.();
      break;
    case 'next-workspace':switchWorkspace(1);break;
    case 'previous-workspace':switchWorkspace(-1);break;
    case 'statusbar':
      document.body.classList.toggle('hide-statusbar');
      $('statusbar-check').textContent=document.body.classList.contains('hide-statusbar')?'☐':'☑';
      break;
    case 'screenshot':saveViewportScreenshot(false);break;
    case 'editor-screenshot':saveViewportScreenshot(true);break;
    case 'console':$('status').textContent='系统控制台仅在开发模式提供。';break;
  }
}
function selectTool(tool){
  if(tool==='hand'||tool==='edit')viewportMode=tool==='hand'?'object':'edit';
  activeTool=tool;
  transformMode=null;transformAxis=null;
  document.querySelectorAll('[data-tool]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.tool===tool)));
  document.body.dataset.activeTool=tool;
  document.querySelectorAll('#viewport canvas').forEach(canvas=>canvas.dataset.tool=tool);
  if(tool==='hand'){
    if(!folding)start(false);
    $('status').textContent='手工具：点击选择，拖动移动。G 移动，R 旋转，随后按 X、Y 或 Z 约束轴向。';
    return;
  }
  if(tool==='crease'){
    pickLayer('paper');
    if(!folding)start(true);
    $('status').textContent='压痕笔：点击两个点或拖动绘制弯折线。压痕力和方向将在属性中设置。';
    return;
  }
  const messages={
    pencil:'铅笔：点击两个点或拖动绘制参考线。',
    pen:'水笔：拖动绘制纸面痕迹。',
    glue:'胶水：框选或圆形涂胶，确定连接区域。',
    bucket:'颜料桶：点击区域填充颜色。',
    knife:'小刀：点击两个点或拖动绘制分割线。',
    ruler:'尺子：选择边或两个点显示毫米尺寸。',
    eraser:'橡皮：擦除纸面标记。',
    bezier:'钢笔：创建和编辑路径控制点。',
    compass:'圆规：绘制不同直径的圆和圆弧。',
    scraper:'小刮刀：移除固定胶水或固定分离的胶水。',
    clamp:'固定夹子：临时固定纸面位置。',
    punch:'打孔器：选择直径后打出圆孔。',
    stapler:'订书机：固定纸样或其他物品。',
    edit:'编辑：显示纸样控制点，直接修改点的位置。',
  };
  if(tool==='edit'&&workspace==='layout')showProperty('modifiers');
  syncDisplay();
  $('status').textContent=tool==='edit'&&workspace==='layout'?'编辑模式 · 在修改器中编辑纸张、折线和胶水。':messages[tool]??'工具已选择。';
}

function readPageDecorations(page){
  try{
    const decorations=JSON.parse(page.dataset.decorations??'[]');
    return Array.isArray(decorations)?decorations.filter(id=>['star','heart','flower','lace','scallop'].includes(id)):[];
  }catch{return [];}
}

function bookPages(){
  return [...document.querySelectorAll('#project-pages > details')].map((page,index)=>({
    number:index+1,
    name:page.querySelector(':scope > summary').textContent.trim(),
    paper:readPaperProperties(page),
    decorations:readPageDecorations(page),
    objects:[...page.querySelectorAll(':scope > details')].flatMap(group=>
      [...group.querySelectorAll(':scope > .layer [data-scene-node]')].map(row=>({
        id:row.dataset.physicsId??(row.dataset.physicsId=crypto.randomUUID()),
        name:row.textContent.trim(),
        type:row.dataset.mechanism??'paper',
        properties:row.dataset.mechanism?readMechanismProperties(row):undefined,
        visible:row.closest('.layer').querySelector('input[type=checkbox]')?.checked??true,
        ...dimensions,
        ...(row.dataset.mechanism?{}:{paper:readPaperProperties(row),thickness:readPaperProperties(row).thickness}),
      }))),
  }));
}
function readMechanismProperties(row){
  try{return mechanismProperties(JSON.parse(row.dataset.mechanismProperties??'{}'));}
  catch{return mechanismProperties();}
}
function readPaperProperties(row){
  try{return paperProperties(JSON.parse(row?.dataset.paperProperties??'{}'),dimensions.thickness);}
  catch{return paperProperties({},dimensions.thickness);}
}

function commitMechanismProperties(properties,label,{update=true}={}){
  properties.position=constrainPosition(properties.position,properties.limits,dimensions.width,dimensions.height);
  selectedScene.dataset.mechanismProperties=JSON.stringify(properties);
  if(update)simulation?.updatePages?.(bookPages());
  recordEditHistory(label);
}

function renderPaperEditProperties(name){
  const panel=$('paper-edit-properties');
  const row=selectedScene;
  const mechanism=row.dataset.sceneNode==='mechanism';
  const paper=row.dataset.sceneNode==='paper'||row.dataset.sceneNode==='page';
  const sheetRow=row.dataset.sceneNode==='page'?row.parentElement:row;
  const visible=(name==='modifiers'&&workspace==='layout')||
    ((paper||mechanism)&&['physics','material','texture'].includes(name))||
    (mechanism&&name==='constraints');
  panel.hidden=!visible;
  if(!visible)return false;
  panel.replaceChildren();
  const editor=document.createElement('details');
  editor.open=true;
  const summary=document.createElement('summary');
  summary.textContent=propertyNames[name];
  editor.append(summary);
  panel.append(editor);
  const editable=!editLocked&&(mechanism||row.dataset.sceneNode==='page'?workspace==='layout':workspace==='fold'||workspace==='layout');
  const props=mechanism?readMechanismProperties(selectedScene):null;
  const sheet=props?.paper??(mechanism?paperProperties({},dimensions.thickness):readPaperProperties(sheetRow));
  const saveSheet=()=>{
    if(mechanism){
      props.paper=paperProperties(sheet,dimensions.thickness);
      commitMechanismProperties(props,'修改纸张属性');
    }else{
      sheetRow.dataset.paperProperties=JSON.stringify(paperProperties(sheet,dimensions.thickness));
      if(workspace==='fold'){
        if(name==='physics')start(folding);
        else simulation?.setPaperAppearance?.(sheet);
      }else simulation?.updatePages?.(bookPages());
      recordEditHistory('修改纸张属性');
    }
  };
  function field(title,value,update,options={},container=editor){
    const label=document.createElement('label');
    const input=document.createElement(options.choices?'select':'input');
    if(options.choices){
      for(const choice of options.choices)input.add(new Option(choice,choice));
    }else if(typeof value==='boolean'){
      input.type='checkbox';
      input.checked=value;
    }else{
      input.type='number';
      input.step='any';
      input.min=String(options.min);
      input.max=String(options.max);
      input.required=true;
    }
    if(typeof value!=='boolean')input.value=String(value);
    input.disabled=!editable;
    input.onchange=()=>{
      if(row!==selectedScene||!container.isConnected||editLocked)return;
      if(!input.checkValidity()){input.value=String(value);return;}
      value=options.choices?input.value:input.type==='checkbox'?input.checked:input.valueAsNumber;
      update(value);
    };
    const text=document.createElement('span');
    text.className='property-label';
    const unit=input.type==='number'?['mm','g/m²'].find(unit=>title.endsWith(' '+unit)):undefined;
    text.textContent=unit?title.slice(0,-unit.length-1):title;
    label.className=input.type==='checkbox'?'property-choice':'property-row';
    if(input.type==='checkbox'||unit){
      const control=document.createElement('span');
      if(unit){
        control.className='property-number';
        const suffix=document.createElement('span');
        suffix.className='property-unit';
        suffix.textContent=unit;
        control.append(input,suffix);
        label.append(text,control);
      }else{
        control.append(input,text);
        label.append(control);
      }
    }else label.append(text,input);
    container.append(label);
  }
  if(name==='material'||name==='texture'){
    field(name==='material'?'纸张材质':'表面处理',sheet[name],value=>{sheet[name]=value;saveSheet();},
      {choices:name==='material'?paperMaterials:paperTextures});
    const hint=document.createElement('p');
    hint.className='property-hint';
    hint.textContent='预设随项目保存。实体视图使用统一外观。';
    editor.append(hint);
  }else if(name==='physics'){
    for(const [key,label,min,max] of [
      ['thickness','厚度 mm',.05,5],['hardness','硬度',.1,10],['friction','接触摩擦',0,1],['weight','克重 g/m²',10,1000],
    ])field(label,sheet[key],value=>{sheet[key]=value;saveSheet();},{min,max});
  }else{
    editor.remove();
    renderMechanismStack({panel,row,name,editable,props,field});
  }
  return true;
}
const stackExpansion=new WeakMap();

function renderMechanismStack({panel,row,name,editable,props,field}){
  let expansion=stackExpansion.get(row);
  if(!expansion)stackExpansion.set(row,expansion=new Map());
  const stack=propertyStack(panel,{
    name:propertyNames[name],editable:!editLocked&&(name==='modifiers'?workspace==='layout':editable),
    expansion,valid:()=>row===selectedScene&&!panel.hidden&&!editLocked,
  });
  const save=(label,refresh=false)=>{
    commitMechanismProperties(props,label);
    if(refresh)renderPaperEditProperties(name);
  };
  if(name==='constraints'){
    const definitions={
      spine:['对齐书脊','⌖','机构中心位于书脊平面，世界 X = 0。'],
      boundary:['跨页边界','▣','机构中心限制在跨页的 X、Z 边界内。'],
      range:['移动范围','↔','从世界原点限制 X、Y、Z 各轴的移动距离。'],
    };
    const limits=props.limits;
    limits.cards??=Object.keys(definitions).filter(key=>limits[key]);
    for(const [key,[title]] of Object.entries(definitions)){
      stack.add(title,()=>{
        limits.cards.push(key);
        limits[key]=true;
        expansion.set(key,true);
        save('添加'+title,true);
      },limits.cards.includes(key)?'已添加':'');
    }
    for(const key of limits.cards){
      const [title,icon,detail]=definitions[key];
      const body=stack.card(key,{title,icon,detail,enabled:limits[key],
        toggle:()=>{limits[key]=!limits[key];save('切换'+title,true);},
        remove:()=>{limits.cards=limits.cards.filter(item=>item!==key);limits[key]=false;save('移除'+title,true);},
      });
      if(key==='range')field('各轴上限 mm',limits.distance,value=>{limits.distance=value;save('调整移动范围');},{min:0,max:320},body);
    }
    return;
  }
  if(!props){
    stack.add('纸张',()=>addMechanism('v-fold-quad',true));
    return;
  }
  const quadrilateral=row.dataset.mechanism==='v-fold-quad';
  const reach=Math.min(dimensions.width,dimensions.height)*.3;
  const modifier=props.modifiers??{
    width:reach*2,depth:reach*.8,creaseNearX:0,creaseFarX:0,pressure:1,hasCrease:true,hasGlue:true,legacyLayout:true,
  };
  const change=(label,refresh=false)=>{
    props.modifiers=modifier;
    save(label,refresh);
  };
  stack.add('纸张',()=>{},'当前机构已有纸张底层');
  stack.add('压痕笔',()=>{
    modifier.hasCrease=true;modifier.creaseEnabled=true;
    expansion.set('crease',true);
    change('添加压痕笔',true);
  },modifier.hasCrease?'已添加':'');
  stack.add('胶水',()=>{
    modifier.hasGlue=true;modifier.glueEnabled=true;
    expansion.set('glue',true);
    change('添加胶水',true);
  },modifier.hasGlue?'已添加':'');
  const paper=stack.card('paper',{title:'纸张',icon:'▱'});
  for(const [key,label,min,max] of [['width','宽度 mm',10,160],['depth','深度 mm',5,160]]){
    field(label,modifier[key],value=>{modifier[key]=value;change('修改纸张尺寸',true);},{min,max},paper);
  }
  if(modifier.hasCrease){
    const body=stack.card('crease',{title:'压痕笔',icon:'╱',enabled:modifier.creaseEnabled!==false,
      toggle:()=>{modifier.creaseEnabled=modifier.creaseEnabled===false;change('切换压痕笔',true);},
      remove:()=>{modifier.hasCrease=false;change('移除压痕笔',true);},
    });
    const limit=Math.min(40,modifier.width/2-1);
    if(quadrilateral)for(const [key,label] of [['creaseNearX','近端 X mm'],['creaseFarX','远端 X mm']]){
      field(label,modifier[key],value=>{modifier[key]=value;modifier.legacyLayout=false;change('修改压痕线');},{min:-limit,max:limit},body);
    }
    field('压痕力度',modifier.pressure,value=>{modifier.pressure=value;change('修改压痕力度');},{min:.1,max:10},body);
  }
  if(modifier.hasGlue){
    const body=stack.card('glue',{title:'胶水',icon:'●',enabled:modifier.glueEnabled!==false,
      toggle:()=>{modifier.glueEnabled=modifier.glueEnabled===false;change('切换胶水',true);},
      remove:()=>{modifier.hasGlue=false;change('移除胶水',true);},
    });
    props.glueFaces.forEach((face,index)=>{
      const section=document.createElement('details');
      section.className='stack-glue-face';
      section.open=index===0;
      const title=document.createElement('summary');
      title.textContent=index===0?'左侧':'右侧';
      section.append(title);body.append(section);
      const saveGlue=()=>change('修改胶水');
      field('编号',face.id,value=>{face.id=Math.round(value);saveGlue();},{min:1,max:9999},section);
      field('方向',face.facing==='up'?'朝上':'朝下',value=>{face.facing=value==='朝上'?'up':'down';saveGlue();},{choices:['朝上','朝下']},section);
      for(const axis of ['x','y','z']){
        field('位置 '+axis.toUpperCase()+' mm',face.position[axis],value=>{face.position[axis]=value;saveGlue();},{min:-160,max:160},section);
      }
    });
  }
}
function syncMechanismProperties(){
  const properties=readMechanismProperties(selectedScene);
  for(const axis of ['x','y','z']){
    $('mechanism-position-'+axis).value=String(properties.position[axis]);
    $('mechanism-rotation-'+axis).value=String(properties.rotation[axis]);
  }
  // Map the existing project fields to the world axes shown in the inspector.
  $('mechanism-offset-z').value=String(-properties.offsetY);
  $('mechanism-scale-x').value=String(properties.scaleX);
  $('mechanism-scale-y').value=String(properties.scaleZ);
  $('mechanism-scale-z').value=String(properties.scaleY);
  $('mechanism-subdivisions').value=String(properties.subdivisions);
  const bounds=mechanismBounds(dimensions.width,dimensions.height,properties,vFoldForms[selectedScene.dataset.mechanism]?.shape);
  $('mechanism-offset-z').min=String(-bounds.maxY);
  $('mechanism-offset-z').max=String(-bounds.minY);
  $('mechanism-scale-x').max=String(bounds.maxScaleX);
  $('mechanism-scale-z').max=String(bounds.maxScaleY);
  document.querySelectorAll('#mechanism-form input,#mechanism-form select').forEach(control=>control.disabled=workspace!=='layout');
}
let selectedGlueFace=0;
function syncGlueProperties(){
  const properties=readMechanismProperties(selectedScene);
  const face=properties.glueFaces[selectedGlueFace]??properties.glueFaces[0];
  const sideName=selectedGlueFace===0?'左侧':'右侧';
  $('glue-face-editor-title').textContent=`粘合面 ${selectedGlueFace+1} · ${sideName}`;
  $('glue-facing').value=face.facing;
  for(const axis of ['x','y','z']){
    $('glue-position-'+axis).value=String(face.position[axis]);
    $('glue-rotation-'+axis).value=String(face.rotation[axis]);
  }
  document.querySelectorAll('[data-glue-face]').forEach(button=>{
    const active=Number(button.dataset.glueFace)===selectedGlueFace;
    button.setAttribute('aria-selected',String(active));
    button.tabIndex=active?0:-1;
  });
  document.querySelectorAll('#glue-form input,#glue-form select').forEach(control=>control.disabled=workspace!=='layout');
}
function applyGlueProperties(){
  if(workspace!=='layout'||selectedScene.dataset.sceneNode!=='mechanism')return;
  const inputs=[...$('glue-form').querySelectorAll('input')];
  if(inputs.some(input=>!Number.isFinite(input.valueAsNumber)))return;
  const properties=readMechanismProperties(selectedScene);
  const face=properties.glueFaces[selectedGlueFace];
  face.facing=$('glue-facing').value;
  for(const axis of ['x','y','z']){
    face.position[axis]=$('glue-position-'+axis).valueAsNumber;
    face.rotation[axis]=$('glue-rotation-'+axis).valueAsNumber;
  }
  commitMechanismProperties(properties,'修改胶水');
  syncGlueProperties();
}
document.querySelectorAll('[data-glue-face]').forEach(button=>button.onclick=()=>{
  if(selectedScene.dataset.sceneNode!=='mechanism')return;
  selectedGlueFace=Number(button.dataset.glueFace);
  syncGlueProperties();
});
document.querySelector('#glue-face-list').onkeydown=event=>{
  if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
  event.preventDefault();
  const next=event.key==='Home'?0:event.key==='End'?1:Math.max(0,Math.min(1,selectedGlueFace+(event.key==='ArrowDown'?1:-1)));
  selectedGlueFace=next;
  syncGlueProperties();
  document.querySelector(`[data-glue-face="${next}"]`).focus();
};
$('glue-form').onsubmit=event=>{event.preventDefault();applyGlueProperties();};
$('glue-form').onchange=applyGlueProperties;
$('glue-form').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();applyGlueProperties();}};
function applyMechanismProperties(){
  if(workspace!=='layout'||selectedScene.dataset.sceneNode!=='mechanism')return;
  const inputs=[...$('mechanism-form').querySelectorAll('input')];
  if(inputs.some(input=>!Number.isFinite(input.valueAsNumber)))return;
  const current=readMechanismProperties(selectedScene);
  const properties=mechanismProperties({
    ...current,
    position:{x:$('mechanism-position-x').valueAsNumber,y:$('mechanism-position-y').valueAsNumber,z:$('mechanism-position-z').valueAsNumber},
    rotation:{x:$('mechanism-rotation-x').valueAsNumber,y:$('mechanism-rotation-y').valueAsNumber,z:$('mechanism-rotation-z').valueAsNumber},
    offsetY:-$('mechanism-offset-z').valueAsNumber,
    scaleX:$('mechanism-scale-x').valueAsNumber,
    scaleY:$('mechanism-scale-z').valueAsNumber,
    scaleZ:$('mechanism-scale-y').valueAsNumber,
    subdivisions:$('mechanism-subdivisions').valueAsNumber,
    glueFaces:current.glueFaces});
  properties.scaleY=Math.min(properties.scaleY,mechanismBounds(dimensions.width,dimensions.height,properties,vFoldForms[selectedScene.dataset.mechanism]?.shape).maxScaleY);
  const bounds=mechanismBounds(dimensions.width,dimensions.height,properties,vFoldForms[selectedScene.dataset.mechanism]?.shape);
  properties.scaleX=Math.min(properties.scaleX,bounds.maxScaleX);
  properties.offsetY=Math.max(bounds.minY,Math.min(bounds.maxY,properties.offsetY));
  commitMechanismProperties(properties,'修改机构属性');
  syncMechanismProperties();
}
let transformSnapshot;
let transformPointer;
function selectedMechanism(){
  return workspace==='layout'&&selectedScene?.dataset.sceneNode==='mechanism';
}
function writeMechanismTransform(properties){
  if(!selectedMechanism())return;
  properties.position=constrainPosition(properties.position,properties.limits,dimensions.width,dimensions.height);
  selectedScene.dataset.mechanismProperties=JSON.stringify(mechanismProperties(properties));
  syncMechanismProperties();
  simulation?.updatePages(bookPages());
}
function beginTransform(mode){
  if(!selectedMechanism()){
    $('status').textContent='请先选择一个纸机构。';
    return false;
  }
  transformMode=mode;
  transformAxis=null;
  transformSnapshot=selectedScene.dataset.mechanismProperties??'{}';
  $('status').textContent=mode==='move'?'移动模式：按 X、Y 或 Z 约束轴向，然后拖动视口。':'旋转模式：按 X、Y 或 Z 约束轴向，然后拖动视口。';
  return true;
}
function cancelTransform(){
  if(!transformMode)return;
  if(transformSnapshot!==undefined){
    selectedScene.dataset.mechanismProperties=transformSnapshot;
    syncMechanismProperties();
    simulation?.updatePages(bookPages());
  }
  transformMode=null;transformAxis=null;transformSnapshot=undefined;transformPointer=undefined;
  $('status').textContent='已取消变换。';
}
document.addEventListener('pointerdown',event=>{
  if(!transformMode||!selectedMechanism()||event.button!==0)return;
  if(event.target.closest?.('[data-scrub],input,select,button'))return;
  if(!event.target.closest?.('#viewport'))return;
  const properties=readMechanismProperties(selectedScene);
  transformPointer={id:event.pointerId,startX:event.clientX,base:properties};
  event.preventDefault();
});
document.addEventListener('pointermove',event=>{
  if(!transformPointer||transformPointer.id!==event.pointerId)return;
  const properties=mechanismProperties(transformPointer.base);
  const axis=(transformAxis??'x').toLowerCase();
  const delta=(event.clientX-transformPointer.startX)*.25;
  if(transformMode==='move')properties.position[axis]+=delta;
  else properties.rotation=rotateAroundWorldAxis(properties.rotation,axis,delta*2);
  writeMechanismTransform(properties);
  event.preventDefault();
});
document.addEventListener('pointerup',event=>{
  if(!transformPointer||transformPointer.id!==event.pointerId)return;
  transformPointer=undefined;
  transformMode=null;transformAxis=null;transformSnapshot=undefined;
  recordEditHistory('变换机构');
  $('status').textContent='变换已确认。';
});
$('mechanism-form').onsubmit=event=>{event.preventDefault();applyMechanismProperties();};
$('mechanism-form').onchange=applyMechanismProperties;
$('mechanism-form').onkeydown=event=>{
  if(event.key==='Enter'){event.preventDefault();applyMechanismProperties();}
};
let scrubState;
function scrubStep(input){
  if(input.step&&input.step!=='any')return Number(input.step);
  if(input.id.includes('rotation'))return 1;
  if(input.id.includes('position'))return .5;
  return .05;
}
document.addEventListener('pointerdown',event=>{
  if(event.button!==0||!event.isPrimary)return;
  const input=event.target.closest?.('.property-content input[type=number]:enabled');
  if(!input||input.readOnly||!Number.isFinite(input.valueAsNumber))return;
  scrubState={input,id:event.pointerId,value:input.valueAsNumber,startX:event.clientX,dragged:false};
});
document.addEventListener('pointermove',event=>{
  if(scrubState?.id!==event.pointerId)return;
  const {input,value,startX}=scrubState;
  const delta=event.clientX-startX;
  if(!scrubState.dragged){
    if(Math.abs(delta)<4)return;
    scrubState.dragged=true;
    input.setPointerCapture(event.pointerId);
    input.classList.add('scrubbing');
  }
  event.preventDefault();
  const min=input.min===''?-Infinity:Number(input.min);
  const max=input.max===''?Infinity:Number(input.max);
  const step=scrubStep(input);
  const base=input.step&&input.step!=='any'&&Number.isFinite(min)?min:value;
  const next=base+(Math.round((value-base)/step)+Math.round(delta/4))*step;
  input.value=String(Number(Math.max(min,Math.min(max,next)).toFixed(8)));
});
function finishScrub(event){
  if(scrubState?.id!==event.pointerId)return;
  const {input,value,dragged}=scrubState;
  scrubState=undefined;
  if(!dragged)return;
  input.classList.remove('scrubbing');
  if(event.type==='pointercancel'){
    input.value=String(value);
  }else if(input.valueAsNumber!==value){
    input.dispatchEvent(new Event('change',{bubbles:true}));
    input.closest('#paper-form')?.requestSubmit();
  }
}
document.addEventListener('pointerup',finishScrub);
document.addEventListener('pointercancel',finishScrub);

function updateBookPage(number){
  currentBookPage=number;
  $('current-page').textContent=`${number} / ${bookPages().length}`;
  $('previous-page').disabled=!simulationSettings.enabled||number<=1;
  $('next-page').disabled=!simulationSettings.enabled||number>=$('project-pages').children.length;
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
  simulation?.setSelection?.({type:'none'});
  document.querySelectorAll('[data-layer]').forEach(button=>button.setAttribute('aria-pressed','false'));
  $('paper-properties').hidden=true;
  $('desk-properties').hidden=true;
  showProperty(activeProperty);
}

function syncDisplay(){
  simulation?.setDisplay({
    paper:$('paper-visible').checked,desk:$('desk-visible').checked,
    grid:$('grid').checked,shading,mode:viewportMode,map:!$('map').hidden,
  });
}
function observationPage(number=currentBookPage){
  return $('project-pages').children[number-1];
}
function readObservationView(page){
  try{return normalizeObservationView(JSON.parse(page?.dataset.observationView??'null'));}
  catch{return 'front';}
}
function syncObservationProperties(){
  const view=readObservationView(observationPage());
  const select=$('observation-view');
  select.value=typeof view==='string'?view:'current';
  select.disabled=!simulation?.setObservationView||workspace==='show';
  $('capture-observation-view').disabled=select.disabled;
}
function saveObservationView(view){
  const page=observationPage();
  if(!page||!simulation?.setObservationView||workspace==='show')return;
  const label=observationViews.get(view)?.label??'当前角度';
  page.dataset.observationView=JSON.stringify(view);
  recordEditHistory('设置观察角度');
  syncObservationProperties();
  $('status').textContent=`已将第 ${currentBookPage} 页的最佳观察角度设为${label}。`;
}
function applyDemoView(number){
  const preset=$('demo-view-preset').value;
  if(preset==='auto')simulation?.setObservationView?.(readObservationView(observationPage(number)));
  else simulation?.setView(preset);
}
let demoPage=1;
function stopDemo(){
  demoRunId++;
  demoPlaying=false;
  if(demoTimer)clearTimeout(demoTimer);
  demoTimer=undefined;
  $('demo-play').textContent='继续';
}
function startDemo(replay=false){
  if(workspace!=='show'||!simulation||!simulationSettings.enabled)return;
  const setDemoProgress=value=>{
    $('simulation-progress').value=String(value);
    $('simulation-progress-value').textContent=value+'%';
    simulation.setProgress(value);
  };
  if(replay){
    demoPage=1;
    simulation.setPage(1);
    setDemoProgress(0);
  }
  demoRunId++;
  const run=demoRunId;
  demoPlaying=true;
  $('demo-play').textContent='暂停';
  const schedule=(delay,action)=>{demoTimer=setTimeout(()=>{
    if(!demoPlaying||run!==demoRunId)return;
    action();
  },delay);};
  const pageCount=bookPages().length;
  const playPage=()=>{
    if(demoPage>pageCount){
      stopDemo();
      $('status').textContent='演示已播放完毕。';
      return;
    }
    simulation.setPage(demoPage);
    applyDemoView(demoPage);
    const progress=Number($('simulation-progress').value);
    if(progress<50)setDemoProgress(0);
    schedule(progress<50?700:0,()=>{
      setDemoProgress(50);
      $('status').textContent=`正在演示第 ${demoPage} 页。`;
      schedule(1000,()=>{
        setDemoProgress(100);
        schedule(1000,()=>{
          if(demoPage>=pageCount){
            stopDemo();
            $('status').textContent='演示已播放完毕。';
            return;
          }
          simulation.nextPage();
          demoPage++;
          schedule(850,playPage);
        });
      });
    });
  };
  playPage();
}
async function start(mode, state=simulation?.getState?.()??savedBookState) {
  closeViewportMenu();
  const startId=++simulationStartId;
  folding = mode;
  debugLog.record('workspace',mode?'folding':'book',workspace);
  savedBookState=state;
  simulation?.close();
  simulation=undefined;
  syncObservationProperties();
  if(isBookWorkspace()){
    $('fold-controls').hidden=true;
    $('fold').hidden=true;
    $('grab').hidden=false;
    $('grab').setAttribute('aria-pressed','true');
    $('status').textContent='正在准备 V 型立体纸机构…';
    $('metrics').textContent='仿真模式';
    $('simulation-controls').hidden=workspace==='show';
    $('demo-controls').hidden=workspace!=='show';
    const progress=savedBookState?.progress??50;
    $('simulation-progress').value=String(progress);
    $('simulation-progress-value').textContent=progress+'%';
    try{
      ({openVMechanismSimulation}=await import('./v-simulation.js'));
      if(startId!==simulationStartId)return;
      simulation=openVMechanismSimulation($('viewport'),$('minimap'),$('axis'),{
        ...dimensions,pages:bookPages(),onPageChange:updateBookPage,
        onSelect:selection=>{
          const page=$('project-pages').children[selection.page];
          if(selection.type==='mechanism'){
            [...page.querySelectorAll('[data-physics-id]')]
              .find(row=>row.dataset.physicsId===selection.id)?.click();
          }else if(selection.type==='page'&&page){
            selectedScene=page.querySelector(':scope > summary');
            $('selected-name').textContent=selectedScene.textContent.trim();
            showProperty(activeProperty);
          }else if(selection.type==='cover'||selection.type==='none'){
            selectedScene=document.querySelector('[data-scene-node="project"]');
            $('selected-name').textContent=selection.type==='cover'?'封面':selectedScene.textContent.trim();
            showProperty(activeProperty);
          }
        },
        onMetric:(ms,sleeping)=>{if(isBookWorkspace()&&simulationSettings.enabled)$('metrics').textContent=sleeping?'XPBD · 静止':`XPBD 求解 ${ms.toFixed(1)} ms`;},
      },message=>$('status').textContent=message);
      currentBookPage=savedBookState?.currentPage??currentBookPage;
      updateBookPage(currentBookPage);
      simulation.setPage(currentBookPage);
      syncDisplay();
      simulation.setProgress(progress);
      if(savedBookState)simulation.restoreState(savedBookState);
      simulation.setSimulationSettings(simulationSettings);
      syncSimulationSettings();
      if(workspace==='show')startDemo(true);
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
  $('demo-controls').hidden=true;
  $('fold-controls').hidden = !mode;
  $('angle').value = '0';
  $('angle-value').textContent = '0°';
  $('status').textContent = '正在准备纸面…';
  $('metrics').textContent = '—';
  try {
    ({openPaperSimulation}=await import('./view.ts'));
    if(startId!==simulationStartId)return;
    simulation = openPaperSimulation($('viewport'), $('minimap'), $('axis'), {
      ...dimensions, ...readPaperProperties(document.querySelector('[data-scene-node="paper"]')),
      crease: mode ? { axis: 'x', at: dimensions.width/2, moving: 1 } : undefined,
    }, () => document.querySelector('[name="release"]:checked').value === 'hold',
    message => {if(workspace==='fold')$('status').textContent=message;},
    ms => {if(workspace==='fold'&&simulationSettings.enabled)$('metrics').textContent=`本帧求解 ${ms.toFixed(1)} ms`;});
    syncDisplay();
    simulation.setSimulationSettings(simulationSettings);
    syncSimulationSettings();
  } catch (error) {
    simulation = undefined;
    $('status').textContent = '无法启动三维视口。请检查 WebGL 支持。';
    console.error(error);
  }
}
function pickLayer(layer){
  const paper=layer==='paper';
  const currentPaper=document.querySelector('[data-scene-node="paper"]')??paperRow;
  selectedScene=paper?currentPaper:document.querySelector('[data-layer="desk"]');
  $('paper-properties').hidden=!paper;
  $('desk-properties').hidden=paper;
  $('selected-name').textContent=paper?currentPaper.textContent:'工作台';
  if(paper)simulation?.setSelection?.({type:'page',page:currentBookPage-1});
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
  if(row.dataset.sceneNode==='mechanism')selectedGlueFace=0;
  $('selected-name').textContent=row.textContent.trim();
  document.querySelectorAll('[data-layer]').forEach(button=>button.setAttribute('aria-pressed',String(button===row)));
  $('paper-properties').hidden=row.dataset.sceneNode!=='paper';
  $('desk-properties').hidden=true;
  showProperty(activeProperty);
  const page=row.closest('#project-pages > details');
  if(row.dataset.sceneNode==='mechanism'&&page){
    simulation?.setSelection?.({type:'mechanism',id:row.dataset.physicsId,page:Number(page.dataset.pageNumber)-1});
  }else if(row.dataset.sceneNode==='page'&&page){
    simulation?.setSelection?.({type:'page',page:Number(page.dataset.pageNumber)-1});
  }else if(row.dataset.sceneNode==='paper'){
    simulation?.setSelection?.({type:'page',page:currentBookPage-1});
  }
  if(page&&simulationSettings.enabled){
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
  closeViewportMenu();
  const editable=workspace==='fold';
  const simulationWorkspace=isBookWorkspace();
  document.querySelectorAll('[data-workspace]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===button)));
  syncEditing();
  if(isBookWorkspace(previous)&&isBookWorkspace()){
    stopDemo();
    if(workspace==='show'){
      start(true);
    }else if(previous==='show'){
      start(false);
    }
    showProperty(activeProperty);
    return;
  }
  stopDemo();
  simulation?.cancelDrag();
  if(!simulationWorkspace&&!editable){
    simulationStartId++;
    const state=simulation?.getState?.();
    if(state)savedBookState=state;
    simulation?.close();
    simulation=undefined;
  }
  $('fold-workspace').hidden=!editable&&!simulationWorkspace;
  $('workspace-preview').hidden=editable||simulationWorkspace;
  if(!simulationWorkspace){
    $('simulation-controls').hidden=true;
    $('demo-controls').hidden=true;
  }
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
      renderProductionWorkspace();
    }
  }else{
    start(false);
  }
  showProperty(activeProperty);
  if(!simulationWorkspace&&!editable&&workspace==='game'){
    $('status').textContent='敬请期待';
    $('metrics').textContent='—';
  }else if(workspace==='make'){
    $('status').textContent='制作清单已生成。';
    $('metrics').textContent='制作模式';
  }
});
$('toggle-map').onclick=()=>{$('map').hidden=!$('map').hidden;syncDisplay();};
$('grab').onclick = () => selectTool('hand');
$('fold').onclick = () => selectTool('crease');
document.querySelectorAll('[data-tool]').forEach(button=>{
  if(button.id==='grab'||button.id==='fold')return;
  button.onclick=()=>selectTool(button.dataset.tool);
});
$('reset').onclick = () => start(folding);
$('paper-form').onsubmit=event=>{
  event.preventDefault();
  dimensions={width:$('paper-width').valueAsNumber,height:$('paper-height').valueAsNumber,thickness:dimensions.thickness};
  start(folding);
  recordEditHistory('修改纸张尺寸');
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
const extraCards=[...document.querySelectorAll('[data-asset-category]')];
function syncEditing(){
  const readonly=workspace==='sim'||workspace==='show';
  document.querySelectorAll('#paper-form input,#paper-form button,#paper-properties input,#mechanism-form input,#mechanism-form select,[data-command],#reset').forEach(control=>{
    control.disabled=editLocked|| (control.closest('#mechanism-form')?workspace!=='layout':readonly);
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
  for(const card of [...cards,...mechanismCards,...extraCards]){
    const type=card.dataset.assetCategory??(card.dataset.paper?'paper':'mechanism');
    card.hidden=(category!=='all'&&type!==category)||!card.dataset.name.toLowerCase().includes(query);
  }
  const empty=$('asset-empty');
  empty.hidden=[...cards,...mechanismCards,...extraCards].some(card=>!card.hidden);
  empty.textContent='没有匹配的资源。';
}
function addMechanism(type,fromPaper=false){
  if(workspace!=='layout'||editLocked)return;
  const page=$('project-pages').children[currentBookPage-1];
  const group=page.querySelector(':scope > details');
  const row=document.createElement('div');
  row.className='layer';
  const button=document.createElement('button');
  button.dataset.sceneNode='mechanism';
  button.dataset.physicsId=crypto.randomUUID();
  button.dataset.mechanism=type;
  const reach=Math.min(dimensions.width,dimensions.height)*.3;
  button.dataset.mechanismProperties=JSON.stringify(mechanismProperties({
    modifiers:{width:reach*2,depth:reach*.8,hasCrease:!fromPaper,hasGlue:!fromPaper,legacyLayout:!fromPaper},
  }));
  const count=document.querySelectorAll('[data-scene-node="mechanism"][data-mechanism="'+type+'"]').length+1;
  const name=fromPaper?'新纸张':vFoldForms[type].name;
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
  selectedGlueFace=0;
  showProperty(fromPaper?'modifiers':'object');
  simulation?.updatePages(bookPages());
  recordEditHistory(fromPaper?'新建纸张':'添加机构');
  $('status').textContent=`已添加到第 ${currentBookPage} 页的翻页纸机构。`;
}
for(const card of mechanismCards)card.onclick=()=>addMechanism(card.dataset.mechanism);
function deleteMechanism(row){
  if(workspace!=='layout'||row?.dataset.sceneNode!=='mechanism')return false;
  const page=row.closest('#project-pages > details');
  if(!page)return false;
  const name=row.textContent.trim();
  row.closest('.layer')?.remove();
  const group=page.querySelector(':scope > details');
  if(group&&!group.querySelector('.layer')){
    const empty=document.createElement('p');
    empty.className='empty-group';
    empty.textContent='暂无对象';
    group.append(empty);
  }
  selectedScene=page.querySelector(':scope > summary');
  simulation?.setSelection?.({type:'page',page:Number(page.dataset.pageNumber)-1});
  $('selected-name').textContent=selectedScene.textContent.trim();
  $('mechanism-properties').hidden=true;
  showProperty(activeProperty);
  simulation?.updatePages(bookPages());
  $('status').textContent=`已删除${name}。`;
  return true;
}

for(const card of extraCards)card.onclick=()=>{
  const {asset,assetCategory,description}=card.dataset;
  if(!['sticker','trim','finish'].includes(assetCategory)){
    $('status').textContent=description;
    return;
  }
  if(workspace!=='layout'||editLocked){
    $('status').textContent='请在布置工作区解锁编辑后应用素材。';
    return;
  }
  const page=$('project-pages').children[currentBookPage-1];
  if(!page)return;
  if(assetCategory==='finish'){
    if(selectedScene?.dataset.sceneNode==='mechanism'){
      const properties=readMechanismProperties(selectedScene);
      properties.paper=paperProperties({...properties.paper,texture:asset},dimensions.thickness);
      commitMechanismProperties(properties,'应用装裱');
    }else{
      page.dataset.paperProperties=JSON.stringify({...readPaperProperties(page),texture:asset});
      simulation?.updatePages(bookPages());
      recordEditHistory('应用装裱');
    }
    showProperty(activeProperty);
    $('status').textContent='已应用装裱。切换到材质或渲染模式查看。';
  }else{
    const decorations=readPageDecorations(page);
    const index=decorations.indexOf(asset);
    if(index===-1)decorations.push(asset);
    else decorations.splice(index,1);
    page.dataset.decorations=JSON.stringify(decorations);
    simulation?.updatePages(bookPages());
    recordEditHistory(index===-1?'添加纸面装饰':'移除纸面装饰');
    $('status').textContent=index===-1?'已贴到当前书页。再次点击同一素材可移除。':'已移除纸面装饰。';
  }
};
$('asset-search').oninput=filterAssets;
document.querySelectorAll('[data-category]').forEach(button=>button.onclick=()=>{
  category=button.dataset.category;
  document.querySelectorAll('[data-category]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
  filterAssets();
});
for(const card of cards)card.onclick=()=>{
  const [width,height]=card.dataset.paper.split(',');
  $('paper-width').value=width;
  $('paper-height').value=height;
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
  if(id==='wire')shading=$('wire').checked?'wireframe':'solid';
  syncDisplay();
  if(isBookWorkspace())simulation?.updatePages(bookPages());
};
const sceneChanges=new MutationObserver(()=>{
  if(isBookWorkspace())simulation?.updatePages(bookPages());
  if(workspace==='make')renderProductionWorkspace();
  $('selected-name').textContent=selectedScene.textContent.trim();
  recordEditHistory();
});
sceneChanges.observe($('project-pages'),{childList:true,subtree:true,characterData:true});
bindSceneMenu({
  outliner:document.querySelector('.outliner'),
  menu:$('scene-menu'),
  dialog:$('scene-rename'),
  paperVisible:$('paper-visible'),
  pickPaper:()=>pickLayer('paper'),
  onDelete:deleteMechanism,
  onPaperRename:name=>{
    const visibilityLabel=`显示${name}`;
    $('paper-visible').setAttribute('aria-label',visibilityLabel);
    $('paper-visible').parentElement.title=visibilityLabel;
    if(!$('paper-properties').hidden)$('selected-name').textContent=name;
  },
  canEdit:()=>workspace!=='sim'&&workspace!=='show',
});
showProperty(activeProperty);
document.addEventListener('keydown',event=>{
  if(event.key!=='Delete'&&event.key!=='Backspace')return;
  const target=event.target;
  if(target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement||target instanceof HTMLSelectElement||target.isContentEditable)return;
  if(deleteMechanism(selectedScene))event.preventDefault();
});
$('angle').oninput = () => {
  $('angle-value').textContent = $('angle').value + '°';
  simulation?.aimFold(Number($('angle').value));
};
$('angle').onchange = () => simulation?.finishAngle();
document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => simulation?.setView(button.dataset.view));
$('observation-view').onchange=event=>{
  const view=event.target.value;
  if(!observationViews.has(view))return;
  simulation?.setObservationView?.(view);
  saveObservationView(view);
};
$('capture-observation-view').onclick=()=>{
  const view=simulation?.getCameraView?.();
  if(view)saveObservationView(view);
};
$('demo-view-preset').onchange=()=>applyDemoView(currentBookPage);
$('demo-play').onclick=()=>demoPlaying?stopDemo():startDemo(false);
const openingDialog=$('opening-render-dialog');
const openingCanvas=$('opening-render-canvas');
const openingStatus=$('opening-render-status');
const openingPlay=$('opening-render-play');
let openingRun, openingFrames=[], openingAnimation;
function playOpening(){
  if(!openingFrames.length||!openingDialog.open)return;
  cancelAnimationFrame(openingAnimation);
  const context=openingCanvas.getContext('2d');
  const started=performance.now();
  function draw(now){
    const index=Math.min(openingFrames.length-1,Math.floor((now-started)*15/1000));
    context.drawImage(openingFrames[index],0,0);
    if(index<openingFrames.length-1)openingAnimation=requestAnimationFrame(draw);
  }
  openingAnimation=requestAnimationFrame(draw);
}
$('opening-render-close').onclick=()=>openingDialog.close();
openingDialog.addEventListener('close',()=>{
  openingRun?.abort();
  cancelAnimationFrame(openingAnimation);
  openingFrames.forEach(frame=>frame.close());
  openingFrames=[];
});
openingPlay.onclick=playOpening;
$('render-opening').onclick=async()=>{
  if(!simulation?.renderOpening||openingRun){
    $('status').textContent='请在立体书工作区预渲染开合动画。';
    return;
  }
  stopDemo();
  const activeSimulation=simulation;
  const previousShading=shading;
  const run=new AbortController();
  openingRun=run;
  openingPlay.disabled=true;
  openingStatus.textContent='正在准备动画…';
  openingDialog.showModal();
  shading='rendered';
  try{
    syncDisplay();
    const frames=await activeSimulation.renderOpening(openingCanvas,run.signal,(done,total)=>{
      openingStatus.textContent='正在渲染 '+done+' / '+total+' 帧';
    });
    if(!openingDialog.open||run.signal.aborted){frames.forEach(frame=>frame.close());return;}
    openingFrames=frames;
    openingStatus.textContent='渲染完成，可以回放。';
    openingPlay.disabled=false;
    playOpening();
  }catch(error){
    if(!run.signal.aborted)openingStatus.textContent='渲染失败。'+error.message;
  }finally{
    openingRun=undefined;
    shading=previousShading;
    syncDisplay();
  }
};
$('demo-replay').onclick=()=>startDemo(true);
function syncSimulationSettings(){
  const {enabled,gravityEnabled,gravity,collisions}=simulationSettings;
  $('realism-enabled').checked=enabled;
  $('realism-gravity-enabled').checked=gravityEnabled;
  $('realism-gravity').value=String(gravity);
  $('realism-gravity').disabled=!gravityEnabled;
  $('realism-collisions').checked=collisions;
  for(const id of ['angle','simulation-progress','demo-play','demo-replay'])$(id).disabled=!enabled;
  document.querySelectorAll('[data-book-pose]').forEach(button=>button.disabled=!enabled);
  $('previous-page').disabled=!enabled||currentBookPage<=1;
  $('next-page').disabled=!enabled||currentBookPage>=$('project-pages').children.length;
  if(!enabled)$('metrics').textContent='仿真已暂停';
}
function applySimulationSettings(settings){
  simulationSettings=normalizeSimulationSettings(settings);
  if(!simulationSettings.enabled)stopDemo();
  simulation?.setSimulationSettings(simulationSettings);
  syncSimulationSettings();
  recordEditHistory('设置拟真参数');
  $('status').textContent=simulationSettings.enabled?'拟真设置已应用。':'仿真已暂停。';
}
for(const id of ['realism-enabled','realism-gravity-enabled','realism-gravity','realism-collisions']){
  $(id).onchange=()=>applySimulationSettings({
    enabled:$('realism-enabled').checked,
    gravityEnabled:$('realism-gravity-enabled').checked,
    gravity:$('realism-gravity').valueAsNumber,
    collisions:$('realism-collisions').checked,
  });
}
$('realism-reset').onclick=()=>applySimulationSettings();
document.querySelectorAll('[data-command]').forEach(button=>{
  button.onclick=()=>$(button.dataset.command).click();
});
document.addEventListener('click', event=>{
  for(const menu of document.querySelectorAll('.menus details[open]')){
    if(!menu.contains(event.target)||event.target.closest('button'))menu.open=false;
  }
});

const editMenu=document.querySelector('#edit-menu');
editMenu.addEventListener('click',event=>{
  const button=event.target.closest('[data-edit-command]');
  if(!button)return;
  runEditCommand(button.dataset.editCommand);
  editMenu.open=false;
});
$('history-close').onclick=()=>$('history-dialog').close();
$('history-list').addEventListener('click',event=>{
  const button=event.target.closest('[data-history-index]');
  if(!button)return;
  jumpEditHistory(Number(button.dataset.historyIndex));
});
const windowMenu=document.querySelector('#window-menu');
windowMenu.addEventListener('click',event=>{
  const button=event.target.closest('[data-window-command]');
  if(!button)return;
  runWindowCommand(button.dataset.windowCommand);
  windowMenu.open=false;
});
const helpMenu=document.querySelector('#help-menu');
helpMenu.addEventListener('click',event=>{
  const button=event.target.closest('[data-help-command]');
  if(!button)return;
  const command=button.dataset.helpCommand;
  if(command==='debug'){
    const enabled=debugLog.toggle();
    $('debug-check').textContent=enabled?'☑':'☐';
    $('status').textContent=enabled?'调试模式已开启，运行日志会持续保存。':'调试模式已关闭。';
  }else if(command==='save-log'){
    debugLog.saveLog();$('status').textContent='运行日志已保存。';
  }else if(command==='save-system-info'){
    debugLog.saveSystemInfo();$('status').textContent='系统信息已保存。';
  }else if(command==='report'){
    debugLog.record('report','用户打开了问题报告入口');
    $('status').textContent='问题报告入口敬请期待。';
  }else{
    $('status').textContent=`${button.textContent.trim()}敬请期待。`;
  }
  helpMenu.open=false;
});
if(debugLog.enabled())$('debug-check').textContent='☑';

function pageModel(){
  return [...document.querySelectorAll('#project-pages > details')].map((page,index)=>({
    number:index+1,
    name:page.querySelector(':scope > summary')?.textContent.trim()??String(index+1),
    paperProperties:page.dataset.paperProperties,
    decorations:readPageDecorations(page),
    observationView:readObservationView(page),
    groups:[...page.querySelectorAll(':scope > details')].map(group=>({
      name:group.querySelector(':scope > summary')?.textContent.trim()??'',
      objects:[...group.querySelectorAll(':scope > .layer')].map(layer=>{
        const button=layer.querySelector(':scope > button');
        const visible=layer.querySelector(':scope > label input[type=checkbox]');
        return {
          sceneNode:button?.dataset.sceneNode??'paper',
          name:button?.textContent.trim()??'',
          physicsId:button?.dataset.physicsId,
          mechanism:button?.dataset.mechanism,
          mechanismProperties:button?.dataset.mechanismProperties,
          paperProperties:button?.dataset.paperProperties,
          visible:visible?.checked??true,
        };
      }),
    })),
  }));
}
function restorePageModel(model){
  $('project-pages').replaceChildren();
  model.forEach((pageData,pageIndex)=>{
    const page=document.createElement('details');
    page.dataset.pageNumber=String(pageIndex+1);
    if(pageData.paperProperties)page.dataset.paperProperties=pageData.paperProperties;
    if(Array.isArray(pageData.decorations))page.dataset.decorations=JSON.stringify(pageData.decorations);
    page.dataset.observationView=JSON.stringify(normalizeObservationView(pageData.observationView));
    page.open=pageIndex===0;
    const title=document.createElement('summary');
    title.textContent=pageData.name??String(pageIndex+1);
    title.dataset.sceneNode='page';
    title.setAttribute('aria-haspopup','menu');
    page.append(title);
    (pageData.groups??[]).forEach(groupData=>{
      const group=document.createElement('details');
      group.open=Boolean(groupData.objects?.length);
      const label=document.createElement('summary');
      label.textContent=groupData.name??'';
      label.dataset.sceneNode='group';
      label.setAttribute('aria-haspopup','menu');
      group.append(label);
      const objects=groupData.objects??[];
      if(!objects.length){
        const empty=document.createElement('p');empty.className='empty-group';empty.textContent='暂无对象';group.append(empty);
      }else objects.forEach(data=>{
        const row=document.createElement('div');row.className='layer';
        const button=document.createElement('button');
        button.dataset.sceneNode=data.sceneNode??'paper';
        if((data.sceneNode??'paper')==='paper')button.dataset.layer='paper';
        if(data.physicsId)button.dataset.physicsId=data.physicsId;
        if(data.mechanism)button.dataset.mechanism=data.mechanism;
        if(data.mechanismProperties)button.dataset.mechanismProperties=data.mechanismProperties;
        if(data.paperProperties)button.dataset.paperProperties=data.paperProperties;
        button.textContent=data.name??'';button.setAttribute('aria-haspopup','menu');
        const label=document.createElement('label');
        const visible=document.createElement('input');visible.type='checkbox';visible.checked=data.visible!==false;
        if((data.sceneNode??'paper')==='paper')visible.id='paper-visible';
        visible.setAttribute('aria-label',`显示${button.textContent}`);label.append(visible);
        row.append(button,label);group.append(row);
      });
      page.append(group);
    });
    $('project-pages').append(page);
  });
}
bindFileMenu({
  root:document.querySelector('#file-menu'),
  projectPages:$('project-pages'),
  projectRoot:document.querySelector('[data-scene-node="project"]'),
  getDimensions:()=>dimensions,
  getState:()=>simulation?.getState?.(),
  getSimulationSettings:()=>simulationSettings,
  resetProject:()=>window.location.reload(),
  getPageModel:pageModel,
  restorePageModel,
  onStatus:message=>$('status').textContent=message,
  onProjectLoad:data=>{
    if(!data||!data.dimensions)return;
    selectedScene=document.querySelector('[data-scene-node="paper"]')??document.querySelector('[data-scene-node="project"]');
    if(workspace==='show')stopDemo();
    simulationSettings=normalizeSimulationSettings(data.simulationSettings);
    savedBookState=data.simulationState??null;
    syncSimulationSettings();
    dimensions={...dimensions,...data.dimensions};
    $('paper-width').value=String(dimensions.width);
    $('paper-height').value=String(dimensions.height);
    document.querySelector('[data-scene-node="project"]').textContent=data.projectName??'my little project';
    showProperty(activeProperty);
    if(isBookWorkspace()||workspace==='fold')start(isBookWorkspace()||folding,savedBookState);
  },
});
window.addEventListener('keydown', event => {
  if(event.ctrlKey&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='z'){event.preventDefault();runEditCommand('undo');return;}
  if(event.ctrlKey&&event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='z'){event.preventDefault();runEditCommand('redo');return;}
  if(event.shiftKey&&!event.ctrlKey&&event.key.toLowerCase()==='r'){event.preventDefault();runEditCommand('repeat-last');return;}
  if(event.key==='F2'){event.preventDefault();runEditCommand('rename');return;}
  if(event.key==='F3'){event.preventDefault();runEditCommand('search');return;}
  if(event.ctrlKey&&event.key==='PageDown'){event.preventDefault();switchWorkspace(1);return;}
  if(event.ctrlKey&&event.key==='PageUp'){event.preventDefault();switchWorkspace(-1);return;}
  if(event.key.toLowerCase()==='g'&&activeTool==='hand'){
    event.preventDefault();beginTransform('move');
    return;
  }
  if(event.key.toLowerCase()==='r'&&activeTool==='hand'){
    event.preventDefault();beginTransform('rotate');
    return;
  }
  if(transformMode&&['x','y','z'].includes(event.key.toLowerCase())){
    event.preventDefault();transformAxis=event.key.toLowerCase().toUpperCase();
    $('status').textContent=`${transformMode==='move'?'移动':'旋转'}约束在 ${transformAxis} 轴。`;
    return;
  }
  if(event.key==='Escape'&&transformMode){
    event.preventDefault();cancelTransform();
    return;
  }
  if(workspace==='fold'&&event.key==='Escape'&&!simulation?.cancelDrag()&&!$('assets').hidden){
    setAssets(false);$('library-toggle').focus();
  }
});
start(true);
syncEditing();
recordEditHistory('初始状态');
