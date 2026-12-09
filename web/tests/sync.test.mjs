import test from 'node:test';
import assert from 'node:assert/strict';
import {saveSupabaseConfig, signIn, signOut, uploadSnapshot, downloadSnapshot, SnapshotConflict} from '../src/lib/supabase.js';

test('Supabase client rejects stale writers, preserves the cloud copy offline, and retries',async()=>{
 const originalFetch=globalThis.fetch, originalStorage=globalThis.localStorage;
 const storage=new Map();
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 const user={id:'00000000-0000-0000-0000-000000000001',email:'test@example.invalid',aud:'authenticated'};
 const jwt=[{alg:'HS256',typ:'JWT'},{sub:user.id,exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated'},'test'].map((v,i)=>i===2?v:Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');
 let remote=null,offline=false,revision=0;
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
 globalThis.fetch=async(input,options={})=>{
  const url=new URL(typeof input==='string'?input:input.url);
  assert.equal(url.hostname,'test.supabase.co');
  if(offline)throw new TypeError('offline');
  if(url.pathname==='/auth/v1/token')return json({access_token:jwt,refresh_token:'test-refresh',expires_in:3600,token_type:'bearer',user});
  if(url.pathname==='/auth/v1/logout')return new Response(null,{status:204});
  assert.equal(url.pathname,'/rest/v1/money_snapshots');
  const method=options.method||'GET';
  if(method==='GET')return json(remote);
  const body=JSON.parse(options.body);
  if(method==='PATCH'){
   assert.equal(url.searchParams.get('user_id'),`eq.${user.id}`);
   if(!remote||url.searchParams.get('updated_at')!==`eq.${remote.updated_at}`)return json([]);
  }else if(remote)return json([]);
  remote={data:body.data,updated_at:`2026-12-01T00:00:0${++revision}Z`};
  return json([{updated_at:remote.updated_at}]);
 };
 try{
  saveSupabaseConfig('https://test.supabase.co','public-test-key');
  await signIn('test@example.invalid','test-only-password');
  const first=await uploadSnapshot({accounts:[],transactions:[]},'');
  await assert.rejects(()=>uploadSnapshot({transactions:[{id:'unconfirmed'}]},''),SnapshotConflict);
  const second=await uploadSnapshot({transactions:[{id:'new'}]},first.updated_at);
  await assert.rejects(()=>uploadSnapshot({transactions:[{id:'stale'}]},first.updated_at),SnapshotConflict);
  assert.deepEqual((await downloadSnapshot()).data,{transactions:[{id:'new'}]});
  offline=true;
  await assert.rejects(()=>uploadSnapshot({transactions:[{id:'offline'}]},second.updated_at));
  assert.deepEqual(remote.data,{transactions:[{id:'new'}]});
  offline=false;
  await uploadSnapshot({transactions:[{id:'retry'}]},second.updated_at);
  assert.deepEqual((await downloadSnapshot()).data,{transactions:[{id:'retry'}]});
  await signOut();
 }finally{globalThis.fetch=originalFetch;globalThis.localStorage=originalStorage;}
});
