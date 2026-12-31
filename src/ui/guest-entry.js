export function mountGuestEntry({ panel, form, input, error, guestButton, backButton,
  welcomeContent, footer, description, store, account, protect, onContinue, isBlocked = () => false }) {
  let mode = 'welcome', profile = null, entryType='guest',checkTimer=0,sequence=0,busy=false,entryGeneration=0;
  const doc=panel.ownerDocument,warning=doc.querySelector('#guest-warning');
  const offlineLabel=doc.createElement('label');offlineLabel.className='guest-offline';offlineLabel.innerHTML='<input type="checkbox"> Play offline (provisional guest)';form.appendChild(offlineLabel);
  input.maxLength=16;
  doc.querySelector('.welcome-create').addEventListener('click',()=>{entryType='create';openGuest();});
  doc.querySelector('.welcome-login').addEventListener('click',async()=>{if(isBlocked()||busy)return;try{const {loginFrostAccount}=await import('./frost-account-ui.js');onContinue(await loginFrostAccount());}catch(problem){description.textContent=problem.message;}});
  function clearError() { error.textContent = ''; input.setAttribute('aria-invalid', 'false'); }
  function showError(problem) {
    error.textContent = problem.message;
    input.setAttribute('aria-invalid', String(problem.code === 'nickname'));
  }
  function reset() {
    input.blur?.();
    entryGeneration++;
    clearTimeout(checkTimer);sequence++;mode = 'welcome'; panel.classList.remove('is-guest'); form.hidden = true;
    welcomeContent.hidden = false; footer.hidden = false;
    description.textContent = 'Your adventure begins here.';
    input.value = ''; clearError();
  }
  function openGuest() {
    if (isBlocked()||busy) return;
    mode = 'guest'; panel.classList.add('is-guest'); form.hidden = false;
    welcomeContent.hidden = true; footer.hidden = true;
    description.textContent = entryType==='create'?'Create your Frost ID.':'Choose your nickname.';
    form.querySelector('.guest-description').textContent=description.textContent;
    offlineLabel.hidden=entryType==='create';offlineLabel.querySelector('input').checked=false;
    if(warning)warning.textContent=entryType==='create'?'Save your secret login code securely.':'Guest names are provisional offline. Bind in Settings to protect progress.';
    clearError();
    try { profile = store.load(); input.value = profile?.nickname || ''; }
    catch (problem) { showError(problem); }
    input.focus({ preventScroll: true });
  }
  guestButton.addEventListener('click',()=>{entryType='guest';openGuest();});
  backButton.addEventListener('click', () => {
    if (isBlocked()) return;
    reset(); guestButton.focus({ preventScroll: true });
  });
  input.addEventListener('input',()=>{clearError();clearTimeout(checkTimer);const ticket=++sequence;checkTimer=setTimeout(async()=>{if(!account)return;const r=await account.availability(input.value);if(ticket!==sequence||mode!=='guest')return;error.textContent=r.message;input.setAttribute('aria-invalid',String(r.state==='invalid'||r.state==='taken'));},350);});
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (mode !== 'guest' || isBlocked()||busy) return;
    const generation=entryGeneration;
    busy=true;clearTimeout(checkTimer);sequence++;const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try { profile = account?await account.register(input.value,{offline:offlineLabel.querySelector('input').checked}):store.save(input.value);if(generation!==entryGeneration)return;if(entryType==='create')await protect(); }
    catch (problem) { showError(problem); return; }
    finally{busy=false;submit.disabled=false;}
    if(generation!==entryGeneration)return;
    mode = 'complete';
    input.blur?.();
    onContinue(profile);
  });
  return { reset, snapshot: () => ({ mode, profile, error: error.textContent }) };
}
