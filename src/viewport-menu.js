const menus={
  KeyZ:{title:'着色方式',options:[
    ['wireframe','线框','4',-1,0,'▧'],
    ['solid','实体','6',1,0,'●'],
    ['rendered','渲染','8',0,-1,'◉'],
    ['material','材质预览','2',0,1,'◐'],
  ]},
  Tab:{title:'模式',options:[
    ['object','物体模式','4',-1,0,'□'],
    ['edit','编辑模式','6',1,0,'✥'],
    ['collision','碰撞体查看','8',0,-1,'◇'],
    ['texture','纹理绘制','9',.83,-.72,'▦'],
  ]},
};

export function bindViewportMenu(host,{available,current,choose}){
  const overlay=document.createElement('div');
  overlay.className='viewport-menu';
  overlay.hidden=true;
  const ring=document.createElement('div');
  ring.className='viewport-menu-ring';
  ring.setAttribute('role','menu');
  overlay.append(ring);
  host.append(overlay);

  let pointer, pending, active, highlighted, center;
  const held=new Set();
  function highlight(option){
    highlighted=option;
    for(const button of ring.querySelectorAll('button')){
      button.classList.toggle('hovered',button.dataset.value===option?.[0]);
    }
  }
  function close(option){
    const key=pending?.key;
    clearTimeout(pending?.timer);
    pending=active=highlighted=undefined;
    overlay.hidden=true;
    if(option&&available())choose(key,option[0]);
  }
  function open(){
    if(!available()){close();return;}
    const {key}=pending;
    active=menus[key];
    const rect=host.getBoundingClientRect();
    const xPadding=Math.min(182,rect.width/2);
    const yPadding=Math.min(154,rect.height/2);
    center={
      x:Math.max(xPadding,Math.min(rect.width-xPadding,(pointer?.x??(rect.left+rect.width/2))-rect.left)),
      y:Math.max(yPadding,Math.min(rect.height-yPadding,(pointer?.y??(rect.top+rect.height/2))-rect.top)),
    };
    ring.style.left=center.x+'px';
    ring.style.top=center.y+'px';
    ring.style.setProperty('--pie-x',Math.max(26,Math.min(128,rect.width/2-59))+'px');
    ring.style.setProperty('--pie-y',Math.max(32,Math.min(114,rect.height/2-26))+'px');
    ring.setAttribute('aria-label',active.title);
    const title=document.createElement('span');
    title.className='viewport-menu-title';
    title.textContent=active.title;
    ring.replaceChildren(title);
    for(const option of active.options){
      const [value,label,digit,x,y,icon]=option;
      const button=document.createElement('button');
      button.type='button';
      button.dataset.value=value;
      button.tabIndex=-1;
      button.setAttribute('role','menuitemradio');
      button.setAttribute('aria-checked',String(current(key)===value));
      button.setAttribute('aria-keyshortcuts',digit);
      button.style.setProperty('--x',String(x));
      button.style.setProperty('--y',String(y));
      const glyph=document.createElement('span');
      glyph.textContent=icon;
      glyph.setAttribute('aria-hidden','true');
      const shortcut=document.createElement('kbd');
      shortcut.textContent=digit;
      button.append(glyph,label,shortcut);
      button.onpointerdown=event=>event.preventDefault();
      button.onclick=()=>close(option);
      ring.append(button);
    }
    overlay.hidden=false;
  }

  document.addEventListener('pointermove',event=>{
    if(active){
      const button=event.target.closest('.viewport-menu button');
      if(button){highlight(active.options.find(option=>option[0]===button.dataset.value));return;}
      const rect=host.getBoundingClientRect();
      const dx=event.clientX-rect.left-center.x,dy=event.clientY-rect.top-center.y;
      if(!host.contains(event.target)||Math.hypot(dx,dy)<24){highlight(undefined);return;}
      const score=option=>(dx*option[3]+dy*option[4])/Math.hypot(option[3],option[4]);
      highlight(active.options.reduce((best,option)=>score(option)>score(best)?option:best));
      return;
    }
    pointer=event.target.matches?.('#viewport canvas')?{x:event.clientX,y:event.clientY}:undefined;
  });
  window.addEventListener('keydown',event=>{
    if(active){
      event.preventDefault();
      event.stopImmediatePropagation();
      if(event.repeat)return;
      if(event.key==='Escape'){close();return;}
      const digit=event.key;
      const option=active.options.find(option=>option[2]===digit||event.code==='Numpad'+option[2]);
      if(option)close(option);
      return;
    }
    if(held.has(event.code)){event.preventDefault();return;}
    if(pending)return;
    if(!menus[event.code]||event.repeat||event.isComposing||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||!available())return;
    const canvas=host.querySelector('canvas');
    const target=event.target;
    if(target!==canvas&&!(pointer&&target===document.body))return;
    event.preventDefault();
    held.add(event.code);
    pending={key:event.code,timer:setTimeout(open,240)};
  },true);
  window.addEventListener('keyup',event=>{
    if(held.delete(event.code))event.preventDefault();
    if(event.code!==pending?.key)return;
    const shortTab=!active&&pending.key==='Tab';
    close(highlighted);
    if(shortTab){
      const canvas=host.querySelector('canvas');
      const next=host.parentElement.querySelector('.tools button:not([hidden]):not(:disabled)');
      (document.activeElement===canvas?next:canvas)?.focus({preventScroll:true});
    }
  },true);
  overlay.addEventListener('click',event=>{if(!event.target.closest('button'))close();});
  document.addEventListener('pointerdown',event=>{if(pending&&!overlay.contains(event.target))close();},true);
  window.addEventListener('blur',()=>{pointer=undefined;held.clear();close();});
  return ()=>close();
}
