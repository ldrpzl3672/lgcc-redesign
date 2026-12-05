export const previewTestDataEnabled = location.hostname === 'lgcc-preview.pages.dev' ||
  location.hostname === 'localhost' || location.hostname === '127.0.0.1';

export async function previewFixtureEditor(db,controls) {
  if (!previewTestDataEnabled) return;
  const panel=document.createElement('section');
  panel.className='full-editor';
  panel.innerHTML='<h3>Preview Test Data</h3><p>Create labeled sample menu, event and golf records. Delete the batch when you’re finished testing.</p><div data-fixture></div><p role="status"></p>';
  controls.append(panel);
  const list=panel.querySelector('[data-fixture]');
  const status=panel.querySelector('[role=status]');
  await act('read');

  function button(label,callback) {
    const node=document.createElement('button');
    node.type='button';
    node.textContent=label;
    node.onclick=callback;
    list.append(node);
    return node;
  }

  async function act(action) {
    const controls=[...list.querySelectorAll('button')];
    controls.forEach(control=>{control.disabled=true;});
    status.textContent='Working…';
    try {
      const {data,error}=await db.rpc('manage_preview_fixtures',{p_action:action});
      if(error) throw error;
      list.replaceChildren();
      status.textContent=({create:'Test records are ready.',delete:'The test batch and its linked activity were deleted.',golf:'Test group is signed in.'})[action.split(':')[0]]??'';
      if(!data) {
        button('Create test data',()=>act('create'));
        return;
      }
      const summary=document.createElement('p');
      summary.textContent='Test menu item, two test events and two test golfers.';
      list.append(summary);
      if(data.join_code){
        const code=document.createElement('p');
        code.textContent='Test group join code: '+data.join_code;
        list.append(code);
      } else button('Start test playing group',()=>act('golf'));
      button('Delete all preview test data',()=>confirmDelete(data.batch_id));
    } catch(error) {
      status.textContent=error.message||'Unable to update preview test data.';
    } finally {
      controls.forEach(control=>{control.disabled=false;});
    }
  }

  function confirmDelete(batchId) {
    list.replaceChildren();
    const warning=document.createElement('p');
    warning.textContent='Delete this test batch, including its linked test orders, event entries and group check-ins?';
    list.append(warning);
    button('Confirm deletion',()=>act('delete:'+batchId));
    button('Keep test data',()=>act('read'));
  }
}
