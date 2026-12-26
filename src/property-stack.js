export function propertyStack(panel,{name,editable,expansion,valid}){
  const toolbar=document.createElement('details');
  toolbar.className='stack-add';
  const trigger=document.createElement('summary');
  trigger.textContent='添加'+name;
  toolbar.append(trigger);
  const choices=document.createElement('div');
  choices.className='stack-add-choices';
  toolbar.append(choices);
  if(editable)panel.append(toolbar);

  function button(label,run){
    const control=document.createElement('button');
    control.type='button';
    control.textContent=label;
    control.onclick=()=>{if(editable&&valid())run();};
    return control;
  }
  return {
    add(label,run,reason){
      const choice=button(label,()=>{toolbar.open=false;run();});
      choice.disabled=Boolean(reason);
      if(reason)choice.title=reason;
      choices.append(choice);
    },
    card(key,{title,icon,enabled=true,toggle,remove,detail,order}){
      const card=document.createElement('section');
      card.className='stack-card';
      card.dataset.stackCard=key;
      card.classList.toggle('stack-muted',!enabled);
      const header=document.createElement('div');
      header.className='stack-header';
      const body=document.createElement('div');
      body.className='stack-fields';
      body.hidden=expansion.get(key)===false;
      const disclosure=document.createElement('button');
      disclosure.type='button';
      disclosure.onclick=()=>{
        body.hidden=!body.hidden;
        expansion.set(key,!body.hidden);
        updateDisclosure();
      };
      disclosure.className='stack-disclosure';
      function updateDisclosure(){
        disclosure.textContent=(body.hidden?'▸':'▾')+'  '+icon+'  '+title;
        disclosure.setAttribute('aria-expanded',String(!body.hidden));
      }
      updateDisclosure();
      header.append(disclosure);
      if(toggle){
        const visibility=button(enabled?'◉':'○',toggle);
        visibility.setAttribute('aria-label',(enabled?'停用':'启用')+title);
        visibility.title=visibility.getAttribute('aria-label');
        visibility.disabled=!editable;
        header.append(visibility);
      }
      if(order&&editable){
        const handle=button('⠿',()=>{});
        handle.className='stack-handle';
        handle.title='拖动调整顺序，也可用上下方向键';
        handle.setAttribute('aria-label','调整'+title+'顺序');
        handle.draggable=true;
        handle.ondragstart=event=>{event.dataTransfer.setData('application/x-paperfold-modifier',String(order.index));event.dataTransfer.effectAllowed='move';};
        handle.onkeydown=event=>{
          if(!['ArrowUp','ArrowDown'].includes(event.key))return;
          event.preventDefault();
          if(valid())order.move(order.index,order.index+(event.key==='ArrowUp'?-1:1));
        };
        card.ondragover=event=>{if(event.dataTransfer.types.includes('application/x-paperfold-modifier'))event.preventDefault();};
        card.ondrop=event=>{
          const index=event.dataTransfer.getData('application/x-paperfold-modifier');
          if(index==='')return;
          event.preventDefault();
          if(valid())order.move(Number(index),order.index);
        };
        header.append(handle);
      }
      if(remove){
        const deleteButton=button('×',remove);
        deleteButton.setAttribute('aria-label','移除'+title);
        deleteButton.title=deleteButton.getAttribute('aria-label');
        deleteButton.disabled=!editable;
        header.append(deleteButton);
      }
      if(detail){
        const text=document.createElement('p');
        text.className='property-hint';
        text.textContent=detail;
        body.append(text);
      }
      card.append(header,body);
      panel.append(card);
      return body;
    },
  };
}
