export function bindSceneMenu({outliner,menu,dialog,paperVisible,pickPaper,onPaperRename,onDelete=()=>{},canEdit=()=>true}){
  const root=outliner.querySelector('[data-scene-node="project"]');
  const nameInput=dialog.querySelector('input');
  const nameLabel=dialog.querySelector('label');
  let menuRow;
  let renameRow;

  function closeMenu(restoreFocus=false){
    if(!menu.matches(':popover-open'))return;
    menu.hidePopover();
    if(restoreFocus)menuRow.focus({preventScroll:true});
  }

  function rename(row,label){
    if(!canEdit())return;
    renameRow=row;
    nameLabel.textContent=label;
    nameInput.value=row.textContent;
    nameInput.setCustomValidity('');
    dialog.showModal();
    nameInput.focus();
    nameInput.select();
  }

  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    if(!canEdit()){dialog.close();return;}
    const name=nameInput.value.trim();
    if(!name){
      nameInput.setCustomValidity('请输入名称。');
      nameInput.reportValidity();
      return;
    }
    renameRow.textContent=name;
    if(renameRow.dataset.sceneNode==='paper')onPaperRename(name,renameRow);
    dialog.close();
  };
  nameInput.oninput=()=>nameInput.setCustomValidity('');
  dialog.querySelector('#scene-rename-cancel').onclick=()=>dialog.close();
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape')event.stopPropagation();
  });

  function treeActions(branch,expandLabel,collapseLabel){
    return [
      [expandLabel,()=>{
        branch.open=true;
        branch.querySelectorAll('details').forEach(item=>item.open=true);
      }],
      [collapseLabel,()=>{
        branch.querySelectorAll('details').forEach(item=>item.open=false);
        branch.open=true;
      }],
    ];
  }

  function actionsFor(row){
    const branch=row.parentElement;
    switch(row.dataset.sceneNode){
      case 'project':
        return [...(canEdit()?[['重命名项目',()=>rename(row,'项目名称')]]:[]),...treeActions(branch,'展开全部页面和分组','折叠全部页面和分组')];
      case 'page':
        return [...(canEdit()?[['重命名页面',()=>rename(row,'页面名称')]]:[]),...treeActions(branch,'展开本页分组','折叠本页分组')];
      case 'group':
        return [[branch.open?'折叠分组':'展开分组',()=>branch.open=!branch.open]];
      case 'paper':
        if(row.dataset.foldPaperId)return [
          ['查看属性',()=>pickPaper(row)],
          ...(canEdit()?[['重命名纸张',()=>rename(row,'纸张名称')],['删除纸张',()=>onDelete(row)]]:[]),
        ];
        return [
          ['查看属性',()=>pickPaper(row)],
          ...(canEdit()?[['重命名纸张',()=>rename(row,'纸张名称')]]:[]),
          [paperVisible.checked?'隐藏纸张':'显示纸张',()=>paperVisible.click()],
        ];
      case 'mechanism':
        return [
          ['查看属性',()=>row.click()],
          ...(canEdit()?[['重命名机构',()=>rename(row,'机构名称')],['删除机构',()=>onDelete(row)]]:[]),
          [branch.querySelector('input').checked?'隐藏机构':'显示机构',()=>branch.querySelector('input').click()],
        ];
    }
  }

  function openMenu(row,actions,x,y){
    closeMenu();
    menuRow=row;
    row.focus({preventScroll:true});
    menu.replaceChildren(...actions.map(([label,run])=>{
      const button=document.createElement('button');
      button.type='button';
      button.setAttribute('role','menuitem');
      button.textContent=label;
      button.onclick=()=>{
        closeMenu(true);
        run();
      };
      return button;
    }));
    menu.showPopover();
    const edge=6;
    const left=Math.max(edge,Math.min(x,window.innerWidth-menu.offsetWidth-edge));
    const top=Math.max(edge,Math.min(y,window.innerHeight-menu.offsetHeight-edge));
    menu.style.left=left+'px';
    menu.style.top=top+'px';
    menu.firstElementChild.focus({preventScroll:true});
  }

  outliner.addEventListener('contextmenu',event=>{
    event.preventDefault();
    const row=event.target.closest('[data-scene-node]')||event.target.closest('.layer')?.querySelector('[data-scene-node]');
    const actions=row?actionsFor(row):treeActions(root.parentElement,'展开全部页面和分组','折叠全部页面和分组');
    openMenu(row||root,actions,event.clientX,event.clientY);
  });
  outliner.addEventListener('keydown',event=>{
    if(event.key!=='ContextMenu'&&!(event.shiftKey&&event.key==='F10'))return;
    const row=event.target.closest('[data-scene-node]');
    if(!row)return;
    event.preventDefault();
    const bounds=row.getBoundingClientRect();
    openMenu(row,actionsFor(row),bounds.left,bounds.bottom);
  });
  menu.addEventListener('keydown',event=>{
    if(event.key==='Escape'||event.key==='Tab'){
      if(event.key==='Escape'){
        event.preventDefault();
        event.stopPropagation();
      }
      closeMenu(true);
      return;
    }
    const buttons=Array.from(menu.children);
    const index=buttons.indexOf(document.activeElement);
    switch(event.key){
      case 'ArrowDown': buttons[(index+1)%buttons.length].focus(); break;
      case 'ArrowUp': buttons[(index+buttons.length-1)%buttons.length].focus(); break;
      case 'Home': buttons[0].focus(); break;
      case 'End': buttons.at(-1).focus(); break;
      default: return;
    }
    event.preventDefault();
  });
  document.addEventListener('pointerdown',event=>{
    if(!menu.contains(event.target))closeMenu();
  });
  outliner.addEventListener('scroll',()=>closeMenu());
  window.addEventListener('resize',()=>closeMenu());
  window.addEventListener('blur',()=>closeMenu());
}
