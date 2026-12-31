import test from 'node:test';
import assert from 'node:assert/strict';
import {createProjectLibrary} from '../projects.js';

const key='tree-zhesi-er/v1';
const project=name=>({format:'tree-zhesi-er',version:1,name,models:[],colors:{front:'#112233',back:'#ffeedd'}});

// Restricted browsing mode. The browser integration checks also exercise a
// real IndexedDB transaction, including a project over the legacy quota.
function fixture(t) {
  const values=new Map(), notices=[];
  const storage={
    getItem:k=>values.get(k)??null,
    setItem:(k,v)=>{if(v.length>1024) throw new Error('Quota');values.set(k,v);}
  };
  for(const [name,value] of [['localStorage',storage],['indexedDB',undefined]]) {
    const original=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>{if(original) Object.defineProperty(globalThis,name,original);else delete globalThis[name];});
  }
  const current=project('current');
  const library=createProjectLibrary({
    state:()=>current,
    validate:data=>{if(data?.version!==1)throw new Error('invalid');},
    notify:message=>notices.push(message)
  });
  return {values,library,current,notices};
}

test('reads a legacy v1 project and keeps the compatibility mirror current',async t=>{
  const {library,values,current,notices}=fixture(t);
  values.set(key,JSON.stringify(project('legacy')));
  assert.equal((await library.load()).name,'legacy');
  const pending=library.save();
  assert.deepEqual(JSON.parse(values.get(key)),current);
  await pending;
  assert.deepEqual(await library.load(),current);
  assert.deepEqual(notices,[]);
});

test('queued saves capture the state at call time and preserve write order',async t=>{
  const {library,current}=fixture(t);
  const saves=Array.from({length:12},(_,i)=>{current.name='edit '+i;return library.save();});
  current.name='not saved';
  await Promise.all(saves);
  assert.equal((await library.load()).name,'edit 11');
});

test('recovery points do not replace the working draft without IndexedDB',async t=>{
  const {library,current}=fixture(t);
  await library.save();
  await library.backup(project('backup'),'导入前');
  assert.deepEqual(await library.load(),current);
});

test('failed persistent storage warns the user and retains a session copy',async t=>{
  const {library,current,notices,values}=fixture(t);
  await library.save();
  current.name='large';current.sheet='x'.repeat(2048);
  await library.save();
  assert.equal(notices.length,1);
  assert.match(notices[0],/下载工程/);
  assert.equal(JSON.parse(values.get(key)).name,'current');
  assert.equal((await library.load()).name,'large');
});

test('invalid snapshots cannot overwrite a valid draft',async t=>{
  const {library,current,notices}=fixture(t);
  await library.save();
  current.version=2;
  await library.save();
  assert.equal((await library.load()).version,1);
  assert.equal(notices.length,1);
});
