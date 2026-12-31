const legacyKey='tree-zhesi-er/v1';
const dateKey=legacyKey+'/savedAt';
const limit=5;
const failure='浏览器未能保存。请下载工程保留进度，并检查本站存储权限或剩余空间。';
const temporary='此浏览器无法使用本地数据库。工程库仅在本标签页暂存，关闭前请下载工程。';

// One small catalog and separately keyed payloads. Listing projects never
// deserializes meshes. The catalog and payloads change in one transaction.
function projectStore() {
  let connection, memory;
  function connect() {
    if(!connection) connection=new Promise(resolve=>{
      const fallback=()=>{ memory=new Map(); resolve(null); };
      let request;
      try { request=indexedDB.open('tree-zhesi-er/projects',1); }
      catch { fallback();return; }
      request.onupgradeneeded=()=>request.result.createObjectStore('records');
      request.onerror=request.onblocked=fallback;
      request.onsuccess=()=>{
        const db=request.result;
        if(memory){db.close();return;}
        db.onversionchange=()=>{ db.close();connection=undefined; };
        resolve(db);
      };
    });
    return connection;
  }

  async function run(action,write=false) {
    const db=await connect();
    if(!db) {
      const rows=memory.get('catalog')||[];
      const result=action(rows,{
        put:(value,key)=>memory.set(key,value),delete:key=>memory.delete(key),
        get:key=>({result:memory.get(key)})
      });
      if(write) memory.set('catalog',rows);
      return typeof result==='function'?result():result;
    }
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('records',write?'readwrite':'readonly');
      const store=tx.objectStore('records'), request=store.get('catalog');
      let result;
      request.onsuccess=()=>{
        const rows=request.result||[];
        result=action(rows,store);
        if(write) store.put(rows,'catalog');
      };
      tx.oncomplete=()=>resolve(typeof result==='function'?result():result);
      tx.onabort=()=>reject(new Error(failure));
    });
  }
  return {
    get temporary(){return Boolean(memory);},
    list:()=>run(rows=>rows.filter(row=>row.kind!=='draft')),
    read:id=>run((rows,store)=>{
      const item=rows.find(row=>id?row.id===id:row.kind==='draft');
      if(!item) return;
      const body=store.get(item.id);
      return ()=>({...item,body:body.result});
    }),
    remove:id=>run((rows,store)=>{
      const i=rows.findIndex(row=>row.id===id&&row.kind!=='draft');
      if(i>=0) { rows.splice(i,1);store.delete(id); }
    },true),
    put:(item,body,lastDraft)=>run((rows,store)=>{
      if(item.kind==='draft') {
        const i=rows.findIndex(row=>row.kind==='draft');
        if(i>=0) {
          const previous=rows[i];
          if(previous.id!==lastDraft) {
            // Someone edited another tab since our last read. Keep their
            // version as a recovery point instead of silently discarding it.
            previous.kind='backup';
            previous.title='另一标签页 · '+previous.title;
          } else {
            rows.splice(i,1);store.delete(previous.id);
          }
        }
      }
      rows.unshift(item);
      store.put(body,item.id);
      let backups=0;
      for(let i=0;i<rows.length;i++) if(rows[i].kind==='backup' && ++backups>limit) {
        store.delete(rows[i].id);
        rows.splice(i--,1);
      }
    },true)
  };
}

export function createProjectLibrary({state,validate,restore,notify,download,canOpen=()=>true}) {
  const store=projectStore();
  let tail=Promise.resolve(), lastDraft, dialog;
  function queue(action) {
    const next=tail.then(action);
    tail=next.catch(()=>{});
    return next;
  }
  function write(data,kind,title,body=JSON.stringify(data)) {
    const id=globalThis.crypto?.randomUUID?.() || Date.now()+'-'+Math.random().toString(36).slice(2);
    const item={id,kind,title,at:Date.now(),copies:data.models.length,colors:{...data.colors}};
    let mirrored=false;
    if(kind==='draft') {
      // A synchronous copy also covers a page close before IDB commits.
      try {
        localStorage.setItem(legacyKey,body);mirrored=true;
        localStorage.setItem(dateKey,String(item.at));
      } catch { /* Larger projects live in IndexedDB alone. */ }
    }
    return queue(async()=>{
      try { await store.put(item,body,lastDraft); }
      catch { if(!mirrored) throw new Error(failure); return; }
      if(kind==='draft') {
        lastDraft=id;
        if(store.temporary&&!mirrored) throw new Error(failure);
      }
    });
  }
  async function load() {
    await tail;
    let draft,legacy;
    try {draft=await store.read();lastDraft=draft?.id;}
    catch {notify('读取工程库失败，将尝试从浏览器自动档恢复。');}
    try {
      const body=localStorage.getItem(legacyKey);
      if(body) legacy={body,at:Number(localStorage.getItem(dateKey))||0};
    } catch { /* Private browsing may disable localStorage. */ }
    const candidates=[draft,legacy].filter(Boolean).sort((a,b)=>b.at-a.at);
    for(const row of candidates) {
      try {
        const data=JSON.parse(row.body);validate(data);
        return data;
      } catch { /* Try the other copy before falling back to a new sheet. */ }
    }
    if(candidates.length) notify('自动档无法读取，请从工程库的恢复点或下载的文件打开。');
    return null;
  }
  async function save() {
    try {
      const data=state();validate(data);
      await write(data,'draft',data.name);
    } catch {notify(failure);}
  }
  function backup(data,reason='打开前') {
    return write(data,'backup',reason+' · '+data.name);
  }

  function open() {
    if(!canOpen()) {notify('请先完成或取消当前操作，再打开工程库。');return;}
    dialog??=projectDialog({
      state,restore,validate,backup,download,store,
      list:()=>queue(()=>store.list()),
      saveAs:title=>{const data=state();validate(data);return write(data,'named',title);},
      remove:id=>queue(()=>store.remove(id))
    });
    return dialog();
  }
  return {load,save,backup,open};
}

const date=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'medium',hour12:false});

function projectDialog({state,restore,validate,backup,download,store,list,saveAs,remove}) {
  const box=document.createElement('dialog');
  box.id='project-library';
  box.setAttribute('aria-labelledby','library-heading');
  box.innerHTML=`
    <div class="library-head">
      <h2 id="library-heading">工程库</h2>
      <button class="button neutral small" data-close>关闭</button>
    </div>
    <form>
      <input maxlength="60" aria-label="工程名称" placeholder="给工程起个名字" required autofocus>
      <button class="button primary" type="submit">另存当前工程</button>
    </form>
    <p class="library-note"></p>
    <div class="library-body">
      <h3>我的工程</h3>
      <div data-named></div>
      <h3>自动恢复点</h3>
      <div data-backup></div>
    </div>
    <div class="library-status" role="status"></div>`;
  document.body.append(box);
  const find=s=>box.querySelector(s);
  const status=find('.library-status'),field=find('input');
  let busy=false;
  box.addEventListener('keydown',e=>e.stopPropagation());
  box.oncancel=e=>{if(busy)e.preventDefault();};
  find('[data-close]').onclick=()=>box.close();

  async function perform(operation) {
    if(busy) return;
    busy=true;status.textContent='';
    box.setAttribute('aria-busy','true');
    box.querySelectorAll('form,button,.library-body').forEach(el=>el.inert=true);
    try {await operation();}
    catch(error){status.textContent=error.constructor===Error?error.message:failure;}
    finally {
      busy=false;box.removeAttribute('aria-busy');
      box.querySelectorAll('form,button,.library-body').forEach(el=>el.inert=false);
    }
  }
  async function refresh() {
    const rows=await list();
    find('.library-note').textContent=store.temporary?temporary:
      '工程仅保存在此浏览器。打开或导入前自动留档，保留最近 '+limit+' 个恢复点。清除网站数据前请先下载。';
    for(const kind of ['named','backup']) {
      const container=find('[data-'+kind+']');
      container.replaceChildren(...rows.filter(row=>row.kind===kind).map(rowView));
      if(!container.children.length) container.textContent=kind==='named'?'还没有另存的工程。':'还没有恢复点。';
    }
  }
  function rowView(item) {
    const row=document.createElement('article');
    row.innerHTML=`
      <i aria-hidden="true"></i>
      <div><strong></strong><small></small></div>
      <div class="library-actions">
        <button class="button neutral small" data-open>打开</button>
        <button class="button neutral small" data-export-file>下载</button>
        <button class="button small" data-remove>移除</button>
      </div>`;
    row.style.setProperty('--front',item.colors.front);
    row.style.setProperty('--back',item.colors.back);
    row.querySelector('strong').textContent=item.title;
    row.querySelector('small').textContent=date.format(item.at)+' · '+item.copies+' 个副本';
    async function read() {
      const saved=await store.read(item.id);
      if(!saved) {await refresh();throw new Error('此存档已在其他标签页移除。');}
      return saved.body;
    }
    row.querySelector('[data-open]').onclick=()=>perform(async()=>{
      const data=JSON.parse(await read());validate(data);
      await backup(state());
      restore(data);box.close();
    });
    row.querySelector('[data-export-file]').onclick=()=>perform(async()=>{
      const filename=item.title.replace(/[\\/:*?"<>|]/g,'_')+'.zhesi';
      download(await read(),filename,'application/json');
      status.textContent='已请求下载「'+item.title+'」。';
    });
    row.querySelector('[data-remove]').onclick=()=>{
      if(!window.confirm('确认从本机工程库移除「'+item.title+'」？此操作无法撤销。')) return;
      perform(async()=>{await remove(item.id);await refresh();status.textContent='已移除「'+item.title+'」。';});
    };
    return row;
  }
  find('form').onsubmit=e=>{
    e.preventDefault();
    const title=field.value.trim();
    if(!title) {status.textContent='请填写工程名称。';field.focus();return;}
    perform(async()=>{
      await saveAs(title);await refresh();
      find('.library-body').scrollTop=0;
      status.textContent=(store.temporary?'已暂存':'已另存')+'「'+title+'」。';
    });
  };
  return async()=>{
    if(box.open) return;
    field.value=state().name.slice(0,60);
    box.showModal();
    await perform(refresh);
    field.focus();field.select();
  };
}
