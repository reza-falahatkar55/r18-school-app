(function(){
'use strict';
if(window.__r18FullLocalFirstV1)return;
window.__r18FullLocalFirstV1=true;

function r18Tenant(){return String(typeof currentSchoolTenantId==='function'?currentSchoolTenantId():(window.DASTYAR_CONFIG&&window.DASTYAR_CONFIG.school&&window.DASTYAR_CONFIG.school.tenantId)||'');}
function r18TeacherIds(ids){
 if(Array.isArray(ids)&&ids.length)return Array.from(new Set(ids.map(String).filter(Boolean))).sort();
 if(!window.user||window.user.role!=='teacher')return [];
 try{return Array.from(r18TeacherAllowedClassIdSet(window.user)).sort();}catch(e){return [];}
}
window.__r18IsTableHydrated=function(table,classIds){
 if(window.user&&window.user.role==='teacher'){
  if(table==='sa_messages')return window.__r18TeacherMessagesHydrated===true;
  var ids=r18TeacherIds(classIds);
  if(!ids.length)return false;
  return ids.every(function(id){var state=r18GetTeacherClassState(id);return !!(state&&state.baselineComplete===true);});
 }
 var state=readR18TableSyncState();
 return !!(state&&Array.isArray(state.hydrated)&&state.hydrated.indexOf(String(table))>=0);
};
window.__r18EnsureTeacherClassesHydrated=async function(classIds){
 if(!window.user||window.user.role!=='teacher')return true;
 var ids=r18TeacherIds(classIds);
 if(!ids.length)throw new Error('فهرست کلاس‌های مجاز معلم مشخص نیست');
 for(var i=0;i<ids.length;i++){
  var ok=await r18EnsureTeacherClassHydrated(ids[i]);
  if(ok===false)throw new Error('بارگذاری محلی کلاس '+ids[i]+' کامل نشد');
 }
 return true;
};
window.__r18SyncTeacherClassesDelta=async function(classIds){
 if(!window.user||window.user.role!=='teacher'||!navigator.onLine||window.isOffline)return false;
 var ids=r18TeacherIds(classIds),allOk=true;
 for(var i=0;i<ids.length;i++){
  var state=r18GetTeacherClassState(ids[i]);
  if(state&&state.baselineComplete===true){
   var ok=await r18SyncTeacherClassDelta(ids[i]);
   if(ok===false)allOk=false;
  }
 }
 return allOk;
};
window.__r18FetchAllRows=async function(table,options){
 options=options||{};
 var tenant=String(options.tenantId||r18Tenant());
 if(!window.sb||!tenant)return {data:null,error:new Error('شناسه مدرسه یا اتصال Supabase موجود نیست')};
 var query=window.sb.from(table).select(options.select||'*').eq('tenant_id',tenant);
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
window.__r18InitialGlobalCursor=function(){
 var state=readR18TableSyncState();
 if(!state||!state.cursors)throw new Error('watermark اولیه جدول‌ها در دسترس نیست');
 var values=(R18_TABLE_SCOPED_NAMES||[]).map(function(name){return Number(state.cursors[name]);});
 if(!values.length||values.some(function(value){return !Number.isFinite(value)||value<0;}))throw new Error('watermark همه جدول‌های لازم کامل نیست');
 return Math.max.apply(Math,values);
};
window.__r18PersistLocalFirstCache=async function(classIds){
 if(window.user&&window.user.role==='teacher'){
  var ids=r18TeacherIds(classIds).filter(function(id){var state=r18GetTeacherClassState(id);return !!(state&&state.baselineComplete===true);});
  for(var i=0;i<ids.length;i++)await r18PersistTeacherClassSnapshot(ids[i],null,true);
  return true;
 }
 return await persistR18SnapshotBeforeCursor(cache);
};

var oldBelongs=window.r18TeacherDeltaRowBelongsToClass;
window.r18TeacherDeltaRowBelongsToClass=function(table,row,classId){
 if(table==='sa_messages'&&row){
  var classes=row.class_ids;
  if(typeof classes==='string'){try{classes=JSON.parse(classes)}catch(e){classes=[];}}
  if(!Array.isArray(classes))classes=[];
  if(classes.map(String).indexOf(String(classId))>=0)return true;
  var username=String(window.user&&window.user.username||'').toLowerCase();
  var sender=String(row.sender_username||row.from_user||'').toLowerCase();
  var recipient=String(row.to_user||'').toLowerCase();
  var recipients=row.recipient_usernames;
  if(typeof recipients==='string'){try{recipients=JSON.parse(recipients)}catch(e){recipients=[];}}
  if(!Array.isArray(recipients))recipients=[];
  if(username&&(sender===username||recipient===username||recipients.map(function(x){return String(x).toLowerCase()}).indexOf(username)>=0))return true;
  return String(row.kind||'')==='chat'&&classes.length===0;
 }
 return typeof oldBelongs==='function'?oldBelongs(table,row,classId):false;
};

async function persistTeacherMessageMetadata(context){
 if(context&&!isCurrentR18SyncContext(context))throw new Error('Teacher message metadata belongs to an expired session');
 if(!window.DastyarOffline||typeof DastyarOffline.saveClassSnapshot!=='function'||typeof DastyarOffline.loadClassSnapshot!=='function')throw new Error('ذخیره‌ساز پیام‌های معلم در دسترس نیست');
 var key=r18TeacherClassSnapshotKey('__metadata__');
 var payload=await DastyarOffline.loadClassSnapshot(key);
 if(!payload||payload.version!==2||String(payload.tenantId||'')!==String(currentSchoolTenantId()||'')||String(payload.accountId||'')!==r18TeacherClassAccountKey())throw new Error('نسخه محلی اطلاعات پیام‌های معلم معتبر نیست');
 payload.messages=Array.isArray(cache.messages)?cache.messages.slice():[];
 payload.savedAt=Date.now();
 await DastyarOffline.saveClassSnapshot(key,payload);
 if(context&&!isCurrentR18SyncContext(context))throw new Error('Teacher message metadata session changed before read-back');
 var check=await DastyarOffline.loadClassSnapshot(key);
 if(!check||JSON.stringify(check)!==JSON.stringify(payload))throw new Error('تأیید ذخیره محلی پیام‌های معلم ناموفق بود');
}
window.__r18PersistTeacherMessageMetadata=persistTeacherMessageMetadata;

var oldPrepare=window.r18PrepareTeacherClassMetadata;
if(typeof oldPrepare==='function'){
 window.r18PrepareTeacherClassMetadata=async function(){
  if(!window.user||window.user.role!=='teacher'||!navigator.onLine||window.isOffline)return false;
  var context=captureR18SyncContext();if(!context)return false;
  var ids=Array.from(r18TeacherAllowedClassIdSet(window.user)).map(String).sort();
  if(!ids.length)return false;
  var key=r18TeacherClassSnapshotKey('__metadata__');
  var saved=await DastyarOffline.loadClassSnapshot(key);
  var valid=!!(saved&&saved.version===2&&String(saved.tenantId||'')===context.tenantId&&String(saved.accountId||'')===context.userId&&Array.isArray(saved.classIds)&&JSON.stringify(saved.classIds.slice().map(String).sort())===JSON.stringify(ids)&&Array.isArray(saved.classes)&&Array.isArray(saved.messages));
  if(!isCurrentR18SyncContext(context))return false;
  if(valid){
   var found=new Set(saved.classes.map(function(row){return String(row&&row.id||'')}));
   if(!ids.every(function(id){return found.has(id)}))valid=false;
  }
  if(valid){
   cache.classes=saved.classes.slice();cache.messages=saved.messages.slice();cache.users=[window.user];
   r18FilterTeacherCacheToAssignedClasses();
   await r18LoadExistingTeacherClassSnapshots();
   if(!isCurrentR18SyncContext(context))return false;
   window.__dastyarTeacherClassMetadataVerified=true;
   window.__dastyarTeacherClassMetadataTenantId=context.tenantId;
   window.__dastyarTeacherClassMetadataAuthGeneration=context.generation;
   window.__dastyarTeacherClassMetadataIds=ids.join(',');
   window.__r18TeacherMessagesHydrated=true;
   return true;
  }
  var ok=await oldPrepare.apply(this,arguments);
  if(!ok||!isCurrentR18SyncContext(context))return false;
  var response=await r18TableSyncRpc('get_sa_teacher_messages',{},context);
  if(!response||response.error||!Array.isArray(response.data))throw new Error(response&&response.error&&response.error.message||'دریافت اولیه پیام‌های مجاز معلم ناموفق بود');
  if(!isCurrentR18SyncContext(context))return false;
  cache.messages=response.data.slice();
  var metadata={version:2,tenantId:context.tenantId,accountId:context.userId,classIds:ids,classes:(cache.classes||[]).slice(),messages:cache.messages.slice(),savedAt:Date.now()};
  await DastyarOffline.saveClassSnapshot(key,metadata);
  if(!isCurrentR18SyncContext(context))return false;
  var check=await DastyarOffline.loadClassSnapshot(key);
  if(!check||JSON.stringify(check)!==JSON.stringify(metadata))throw new Error('تأیید ذخیره فهرست کلاس‌ها و پیام‌های معلم در IndexedDB ناموفق بود');
  window.__dastyarTeacherClassMetadataVerified=true;
  window.__dastyarTeacherClassMetadataTenantId=context.tenantId;
  window.__dastyarTeacherClassMetadataAuthGeneration=context.generation;
  window.__dastyarTeacherClassMetadataIds=ids.join(',');
  window.__r18TeacherMessagesHydrated=true;
  return true;
 };
}
window.r18LoadTeacherClassMetadataOffline=async function(){
 if(!window.user||window.user.role!=='teacher'||!window.DastyarOffline||typeof DastyarOffline.loadClassSnapshot!=='function')return false;
 var context=captureR18SyncContext();if(!context)return false;
 var payload=await DastyarOffline.loadClassSnapshot(r18TeacherClassSnapshotKey('__metadata__'));
 if(!isCurrentR18SyncContext(context))return false;
 var ids=Array.from(r18TeacherAllowedClassIdSet(window.user)).map(String).sort();
 if(!payload||payload.version!==2||String(payload.tenantId||'')!==context.tenantId||String(payload.accountId||'')!==context.userId||!Array.isArray(payload.classes)||!Array.isArray(payload.messages)||JSON.stringify((payload.classIds||[]).map(String).sort())!==JSON.stringify(ids))return false;
 var allowed=r18TeacherAllowedClassIdSet(window.user);
 var classes=payload.classes.filter(function(row){return row&&allowed.has(String(row.id));});
 if(classes.length!==allowed.size)return false;
 cache.classes=classes;cache.messages=payload.messages.slice();cache.users=[window.user];
 r18FilterTeacherCacheToAssignedClasses();
 await r18LoadExistingTeacherClassSnapshots();
 if(!isCurrentR18SyncContext(context))return false;
 window.__dastyarTeacherClassMetadataVerified=true;
 window.__dastyarTeacherClassMetadataTenantId=context.tenantId;
 window.__dastyarTeacherClassMetadataAuthGeneration=context.generation;
 window.__dastyarTeacherClassMetadataIds=ids.join(',');
 window.__r18TeacherMessagesHydrated=true;
 return true;
};

var oldApply=window.applyDeltaPage;
if(typeof oldApply==='function'){
 window.applyDeltaPage=async function(events,includeTableScoped,context){
  var messageEvents=(Array.isArray(events)?events:[]).filter(function(event){return String(event&&event.table_name||'')==='sa_messages';});
  var otherEvents=(Array.isArray(events)?events:[]).filter(function(event){return String(event&&event.table_name||'')!=='sa_messages';});
  var applied=await oldApply(otherEvents,includeTableScoped,context);
  if(!messageEvents.length)return applied;
  if(!applied||typeof applied!=='object')applied={changed:false,tables:[],special:{}};
  var latest=new Map();
  messageEvents.slice().sort(function(a,b){return Number(a.seq||0)-Number(b.seq||0)}).forEach(function(event){if(event&&event.record_id!=null)latest.set(String(event.record_id),event);});
  var ids=Array.from(latest.values()).filter(function(event){return String(event.operation||'').toUpperCase()!=='DELETE';}).map(function(event){return String(event.record_id);});
  var fetched=[];
  if(ids.length){
   if(context&&context.role==='teacher'){
    var response=await r18TableSyncRpc('get_sa_sync_message_rows',{p_ids:ids},context);
    if(!response||response.error||!Array.isArray(response.data))throw new Error(response&&response.error&&response.error.message||'دریافت تغییرات مجاز پیام‌های معلم ناموفق بود');
    fetched=response.data;
   }else{
    var response=await sb.from('sa_messages').select('*').in('id',ids);
    if(!response||response.error||!Array.isArray(response.data))throw new Error(response&&response.error&&response.error.message||'دریافت تغییرات پیام‌های مدرسه ناموفق بود');
    fetched=response.data;
   }
  }
  if(context&&!isCurrentR18SyncContext(context))return {changed:false,tables:[],special:{}};
  var byId=new Map((Array.isArray(cache.messages)?cache.messages:[]).filter(function(row){return row&&row.id!=null;}).map(function(row){return [String(row.id),row];}));
  var fetchedById=new Map(fetched.filter(function(row){return row&&row.id!=null;}).map(function(row){return [String(row.id),row];}));
  latest.forEach(function(event,id){
   var op=String(event.operation||'').toUpperCase();
   if(op==='DELETE'){byId.delete(id);return;}
   var row=fetchedById.get(id);
   if(!row){byId.delete(id);return;}
   if(context&&context.role==='teacher'&&context.classId&&!r18TeacherDeltaRowBelongsToClass('sa_messages',row,String(context.classId)))return;
   byId.set(id,row);
  });
  var next=Array.from(byId.values()).sort(function(a,b){return String(a.created_at||'').localeCompare(String(b.created_at||''));});
  cache.messages=next;
  applied.changed=true;
  applied.tables=Array.from(new Set((applied.tables||[]).concat(['sa_messages'])));
  applied.special=Object.assign({},applied.special||{},{sa_messages:true});
  if(context&&context.role==='teacher')await persistTeacherMessageMetadata(context);
  return applied;
 };
}

var oldRefresh=window.refreshDeltaUi;
if(typeof oldRefresh==='function'){
 window.refreshDeltaUi=async function(result,context){
  window.__r18DeltaUiApplying=true;
  try{
   await oldRefresh.apply(this,arguments);
   var tables=Array.isArray(result&&result.tables)?result.tables:[];
   if(tables.indexOf('sa_messages')>=0&&typeof window.loadSchoolMessages==='function')await window.loadSchoolMessages('event');
   if(tables.indexOf('sa_weekly_schedules')>=0&&typeof window.loadWeeklySchedules==='function')await window.loadWeeklySchedules(true);
   if((tables.indexOf('sa_homework_tasks')>=0||tables.indexOf('sa_homework_feedback')>=0)&&typeof window.dastyarLoadHomeworkCenter==='function')await window.dastyarLoadHomeworkCenter(true);
   if((tables.indexOf('sa_class_homework')>=0||tables.indexOf('sa_class_homework_feedback')>=0)&&typeof window.dastyarLoadClasswideHomework==='function')await window.dastyarLoadClasswideHomework(true);
   if(tables.indexOf('sa_achievements')>=0&&typeof window.refreshStudentAchievements==='function')await window.refreshStudentAchievements();
  }finally{window.__r18DeltaUiApplying=false;}
 };
}

var oldLoadMessages=window.loadSchoolMessages;
if(typeof oldLoadMessages==='function'){
 window.loadSchoolMessages=async function(forceMode){
  if(!window.__r18IsTableHydrated('sa_messages'))return oldLoadMessages.apply(this,arguments);
  if(forceMode==='manual'&&navigator.onLine&&!window.isOffline){
   if(window.user&&window.user.role==='teacher')await window.__r18SyncTeacherClassesDelta();
   else if(typeof window.syncDelta==='function')await window.syncDelta();
  }
  var box=document.getElementById('chat-list');if(!box||!window.user)return;
  var rows=(Array.isArray(cache.messages)?cache.messages:[]).filter(function(row){return row&&String(row.kind||'')==='chat';}).slice().sort(function(a,b){return String(a.created_at||'').localeCompare(String(b.created_at||''));});
  if(rows.some(function(row){return !!row.audio_url;})&&typeof window.refreshSchoolAudioUrls==='function')await window.refreshSchoolAudioUrls(rows);
  if(typeof window.renderSchoolMessages==='function')window.renderSchoolMessages(rows,box);
  try{localStorage.setItem(schoolMessagesCacheKey(),JSON.stringify({at:Date.now(),rows:rows}));}catch(e){}
  return true;
 };
}

var oldLoadWeekly=window.loadWeeklySchedules;
if(typeof oldLoadWeekly==='function'){
 window.loadWeeklySchedules=async function(force){
  if(window.__dastyarDeltaBaselinePending)return oldLoadWeekly.apply(this,arguments);
  if(!window.user)return oldLoadWeekly.apply(this,arguments);
  var classRows=window.user.role==='teacher'?(typeof myClasses==='function'?myClasses():[]):(Array.isArray(cache.classes)?cache.classes:[]);
  var classIds=classRows.map(function(row){return String(row&&row.id||'');}).filter(Boolean);
  if(window.user.role==='teacher'&&navigator.onLine&&!window.isOffline)await window.__r18EnsureTeacherClassesHydrated(classIds);
  if(!window.__r18IsTableHydrated('sa_weekly_schedules',classIds))return oldLoadWeekly.apply(this,arguments);
  if(navigator.onLine&&!window.isOffline&&!window.__r18DeltaUiApplying){
   if(window.user.role==='teacher')await window.__r18SyncTeacherClassesDelta(classIds);
   else if(typeof window.syncDelta==='function')await window.syncDelta();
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
   return window.user.role==='admin'||weeklyOwnerMatches(row);
  });
  var serverByKey=new Map(serverRows.map(function(row){return [weeklyRecordKey(row),row];}));
  var pending=localRows.filter(function(row){
   if(!row||classIds.indexOf(String(row.class_id))<0||!weeklyOwnerMatches(row))return false;
   var server=serverByKey.get(weeklyRecordKey(row));
   return !server||weeklyTimestamp(row)>weeklyTimestamp(server);
  });
  if(pending.length&&navigator.onLine&&!window.isOffline&&window.sb){
   var uploaded=await window.sb.from('sa_weekly_schedules').upsert(pending,{onConflict:'class_id,owner'}).select('*');
   if(!uploaded||uploaded.error)console.warn('Weekly local changes remain queued for next sync',uploaded&&uploaded.error);
   else if(Array.isArray(uploaded.data)){
    var map=new Map((cache.weekly_schedules||[]).map(function(row){return [String(row.id),row];}));
    uploaded.data.forEach(function(row){map.set(String(row.id),row);});
    cache.weekly_schedules=Array.from(map.values());
    serverRows=cache.weekly_schedules.filter(function(row){return row&&classIds.indexOf(String(row.class_id))>=0&&(window.user.role==='admin'||weeklyOwnerMatches(row));});
    if(typeof persistR18SnapshotBeforeCursor==='function')await persistR18SnapshotBeforeCursor(cache);
   }
  }
  weeklyServerRecords=serverRows;
  if(typeof weeklyLastLoadAt!=='undefined')weeklyLastLoadAt=Date.now();
  if(typeof weeklyLastLoadContextKey!=='undefined'&&typeof weeklyLoadContextKey==='function')weeklyLastLoadContextKey=weeklyLoadContextKey();
  if(typeof renderWeeklyEditor==='function')renderWeeklyEditor();
  if(window.user.role==='teacher'&&typeof renderTeacherTodaySchedule==='function')renderTeacherTodaySchedule();
  return true;
 };
}
})();