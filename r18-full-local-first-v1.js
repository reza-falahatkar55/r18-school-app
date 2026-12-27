(function(){
'use strict';
if(window.__r18FullLocalFirstV1)return;
window.__r18FullLocalFirstV1=true;

function r18CurrentTenant(){
 return String(typeof currentSchoolTenantId==='function'?currentSchoolTenantId():(window.DASTYAR_CONFIG&&window.DASTYAR_CONFIG.school&&window.DASTYAR_CONFIG.school.tenantId)||'');
}

/* Paginated first-baseline reader for manager core tables. */
window.__r18FetchAllRows=async function(table,options){
 options=options||{};
 var tenant=String(options.tenantId||r18CurrentTenant());
 if(typeof sb==='undefined'||!sb||!tenant)return {data:null,error:new Error('شناسه مدرسه یا اتصال Supabase موجود نیست')};
 var query=sb.from(table).select(options.select||'*').eq('tenant_id',tenant);
 if(options.order)query=query.order(options.order,{ascending:options.ascending!==false});
 var all=[],pageSize=500;
 for(var offset=0;offset<100000;offset+=pageSize){
  var result=await query.range(offset,offset+pageSize-1);
  if(!result||result.error||!Array.isArray(result.data))return {data:null,error:result&&result.error||new Error('دریافت صفحه‌بندی‌شده '+table+' ناموفق بود')};
  all=all.concat(result.data);
  if(result.data.length<pageSize)return {data:all,error:null};
  if(offset>=99500)return {data:null,error:new Error('تعداد ردیف‌های '+table+' از سقف صفحه‌بندی امن بیشتر است')};
 }
 return {data:null,error:new Error('صفحه‌بندی '+table+' کامل نشد')};
};

/* The chat screen reads its IndexedDB snapshot. Manual refresh means Delta, never a full table scan. */
var originalLoadMessages=window.loadSchoolMessages;
if(typeof originalLoadMessages==='function'){
 window.loadSchoolMessages=async function(forceMode){
  if(!window.__r18IsTableHydrated||!window.__r18IsTableHydrated('sa_messages'))return originalLoadMessages.apply(this,arguments);
  if(forceMode==='manual'&&navigator.onLine&&!window.isOffline){
   if(user&&user.role==='teacher')await window.__r18SyncTeacherClassesDelta();
   else if(window.__r18SyncManagerDelta)await window.__r18SyncManagerDelta();
  }
  var box=document.getElementById('chat-list');if(!box||!user)return;
  var rows=(Array.isArray(cache.messages)?cache.messages:[]).filter(function(row){return row&&String(row.kind||'')==='chat';}).slice().sort(function(a,b){return String(a.created_at||'').localeCompare(String(b.created_at||''));});
  if(rows.some(function(row){return !!row.audio_url;})&&typeof window.refreshSchoolAudioUrls==='function')await window.refreshSchoolAudioUrls(rows);
  if(typeof window.renderSchoolMessages==='function')window.renderSchoolMessages(rows,box);
  try{localStorage.setItem(schoolMessagesCacheKey(),JSON.stringify({at:Date.now(),rows:rows}));}catch(e){}
  return true;
 };
}

/* Weekly schedules are hydrated once; after that only the table cursor is queried. */
var originalLoadWeekly=window.loadWeeklySchedules;
if(typeof originalLoadWeekly==='function'){
 window.loadWeeklySchedules=async function(force){
  if(window.__dastyarDeltaBaselinePending)return originalLoadWeekly.apply(this,arguments);
  if(!user)return originalLoadWeekly.apply(this,arguments);
  var classRows=user.role==='teacher'?(typeof myClasses==='function'?myClasses():[]):(Array.isArray(cache.classes)?cache.classes:[]);
  var classIds=classRows.map(function(row){return String(row&&row.id||'');}).filter(Boolean);
  if(user.role==='teacher'&&navigator.onLine&&!window.isOffline&&window.__r18EnsureTeacherClassesHydrated)await window.__r18EnsureTeacherClassesHydrated(classIds);
  if(!window.__r18IsTableHydrated||!window.__r18IsTableHydrated('sa_weekly_schedules',classIds))return originalLoadWeekly.apply(this,arguments);
  if(navigator.onLine&&!window.isOffline&&!window.__r18DeltaUiApplying){
   if(user.role==='teacher'&&window.__r18SyncTeacherClassesDelta)await window.__r18SyncTeacherClassesDelta(classIds);
   else if(window.__r18SyncManagerDelta)await window.__r18SyncManagerDelta();
  }
  var localRows=typeof localRead==='function'?localRead(weeklyKey()):[];
  if(!Array.isArray(localRows))localRows=[];
  if(!localRows.length){
   try{
    var legacy=JSON.parse(localStorage.getItem('dastyar_weekly_schedules_v1')||'[]');
    var allowed=new Set(classIds);
    var safe=Array.isArray(legacy)?legacy.filter(function(row){return row&&allowed.has(String(row.class_id))&&weeklyOwnerMatches(row);}):[];
    if(safe.length){localRows=safe;localWrite(weeklyKey(),safe);}
   }catch(e){}
  }
  var serverRows=(Array.isArray(cache.weekly_schedules)?cache.weekly_schedules:[]).filter(function(row){
   if(!row||classIds.indexOf(String(row.class_id))<0)return false;
   return user.role==='admin'||weeklyOwnerMatches(row);
  });
  var serverByKey=new Map(serverRows.map(function(row){return [weeklyRecordKey(row),row];}));
  var pending=localRows.filter(function(row){
   if(!row||classIds.indexOf(String(row.class_id))<0||!weeklyOwnerMatches(row))return false;
   var server=serverByKey.get(weeklyRecordKey(row));
   return !server||weeklyTimestamp(row)>weeklyTimestamp(server);
  });
  if(pending.length&&navigator.onLine&&!window.isOffline&&typeof sb!=='undefined'&&sb){
   var uploaded=await sb.from('sa_weekly_schedules').upsert(pending,{onConflict:'class_id,owner'}).select('*');
   if(!uploaded||uploaded.error)console.warn('Weekly local changes remain queued for next sync',uploaded&&uploaded.error);
   else if(Array.isArray(uploaded.data)){
    var map=new Map((cache.weekly_schedules||[]).map(function(row){return [String(row.id),row];}));
    uploaded.data.forEach(function(row){map.set(String(row.id),row);});
    cache.weekly_schedules=Array.from(map.values());
    serverRows=cache.weekly_schedules.filter(function(row){return row&&classIds.indexOf(String(row.class_id))>=0&&(user.role==='admin'||weeklyOwnerMatches(row));});
    if(window.__r18PersistLocalFirstCache)await window.__r18PersistLocalFirstCache(classIds);
   }
  }
  weeklyServerRecords=serverRows;
  if(typeof weeklyLastLoadAt!=='undefined')weeklyLastLoadAt=Date.now();
  if(typeof weeklyLastLoadContextKey!=='undefined'&&typeof weeklyLoadContextKey==='function')weeklyLastLoadContextKey=weeklyLoadContextKey();
  if(typeof renderWeeklyEditor==='function')renderWeeklyEditor();
  if(user.role==='teacher'&&typeof renderTeacherTodaySchedule==='function')renderTeacherTodaySchedule();
  return true;
 };
}
})();