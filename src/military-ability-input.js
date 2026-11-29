/** One press activates one ability, even if the browser emits extra keydowns.
 * The controller owns mode/availability checks; consumed combat keys must never
 * leak into the settlement's legacy harvesting input. */
export function createMilitaryAbilityInput(document,{enabled,activate}){
  let held=false;
  function down(event){
    if(!enabled()||event.key.toLowerCase()!=='e'||event.altKey||event.metaKey||event.ctrlKey||event.target?.closest?.('input,textarea,select,[contenteditable=true]'))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(!held&&!event.repeat){held=true;activate();}
  }
  function up(event){if(event.key.toLowerCase()==='e')held=false;}
  function clear(){held=false;}
  document.addEventListener('keydown',down,true);document.addEventListener('keyup',up,true);document.defaultView?.addEventListener('blur',clear);
  return{dispose(){document.removeEventListener('keydown',down,true);document.removeEventListener('keyup',up,true);document.defaultView?.removeEventListener('blur',clear);clear();}};
}
