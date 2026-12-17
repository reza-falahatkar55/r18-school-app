
(function(){
'use strict';
var root=document.getElementById('school-file-editor'), input=document.getElementById('sfe-input'), canvas=document.getElementById('sfe-canvas'), ctx=canvas.getContext('2d'), status=document.getElementById('sfe-status'), pageSel=document.getElementById('sfe-page-select'), pageLabel=document.getElementById('sfe-page-label');
var pages=[], originals=[], current=0, tool='crop', drag=null, cropBox=null, textPoint=null, pdfMode=false, pdfDoc=null, sourceName='document', history=[], headerHeights=[], textOverlay=null, headerOverlay=null, logoOverlay=null, logoImage=null;
var SFE_SCHOOL_LOGO_DATA_URL='';
function ensureLogoImage(cb){
 var name=activeSchoolLogoName(),year=activeSchoolLogoYear(),key=name+'|'+year;
 if(logoImage&&logoImage.complete&&logoImage.naturalWidth>0&&logoImage.dataset&&logoImage.dataset.schoolLogoKey===key){cb&&cb(logoImage);return;}
 var config=window.DASTYAR_CONFIG||window.DASTYAR_SCHOOL_CONFIG||{};
 var basePath=String((config.deployment||{}).basePath||'/');
 if(basePath.charAt(basePath.length-1)!=='/')basePath+='/';
 // Load the approved WebP as a normal same-origin image. External images inside
 // SVGs loaded through Blob URLs are blocked by browsers, which caused the blank logo.
 var assetUrl=new URL(basePath+'assets/school-crest-approved%20(1).webp?v=20261216-original-art-v2',window.location.origin).href;
 var base=new Image();
 base.onload=function(){
  try{
   var c=document.createElement('canvas');c.width=base.naturalWidth||1254;c.height=base.naturalHeight||1254;
   var x=c.getContext('2d');x.drawImage(base,0,0,c.width,c.height);var sourcePixels=x.getImageData(0,0,c.width,c.height);removeConnectedWhiteBackground(sourcePixels);x.putImageData(sourcePixels,0,0);
   var scale=c.width/1254;
   // Draw the full Persian string in one canvas operation so Arabic shaping
   // and joined glyphs remain intact. Use a straight, bold black 3D-style title.
   x.save();
   x.direction='rtl';x.textAlign='center';x.textBaseline='middle';
   var schoolTitle='مدرسه '+name;
   var nameSize=82*scale;
   x.font='900 '+nameSize+'px Vazirmatn, Tahoma, sans-serif';
   var maxNameWidth=1080*scale, measured=x.measureText(schoolTitle).width;
   if(measured>maxNameWidth){nameSize=nameSize*(maxNameWidth/measured);x.font='900 '+nameSize+'px Vazirmatn, Tahoma, sans-serif';}
   x.lineJoin='round';x.miterLimit=2;
   x.shadowColor='rgba(0,0,0,.58)';x.shadowBlur=4*scale;x.shadowOffsetX=2*scale;x.shadowOffsetY=5*scale;
   x.lineWidth=4*scale;x.strokeStyle='#d5ad50';x.fillStyle='#080808';
   // A restrained dark lower edge gives the title depth without splitting Persian glyphs.
   x.shadowOffsetX=0;x.shadowOffsetY=4*scale;x.fillStyle='#33240d';
   x.fillText(schoolTitle,627*scale,68*scale);
   x.shadowOffsetY=0;x.shadowBlur=0;x.fillStyle='#080808';
   x.strokeText(schoolTitle,627*scale,64*scale);
   x.fillText(schoolTitle,627*scale,64*scale);
   x.restore();
   // Center a larger academic-year label within the original lower ribbon.
   x.save();x.direction='rtl';x.textAlign='center';x.textBaseline='middle';
   var ribbonText='سال تحصیلی'+(year?' '+year:'');
   var ribbonSize=70*scale;
   x.font='900 '+ribbonSize+'px Vazirmatn, Tahoma, sans-serif';
   var maxRibbonWidth=850*scale, ribbonWidth=x.measureText(ribbonText).width;
   if(ribbonWidth>maxRibbonWidth){ribbonSize=ribbonSize*(maxRibbonWidth/ribbonWidth);x.font='900 '+ribbonSize+'px Vazirmatn, Tahoma, sans-serif';}
   x.lineJoin='round';x.lineWidth=4*scale;x.strokeStyle='#a96d12';
   x.shadowColor='rgba(65,35,0,.42)';x.shadowBlur=2*scale;x.shadowOffsetY=2*scale;
   x.fillStyle='#092f62';
   // Raise the label slightly while keeping its visual centre on the ribbon.
   x.strokeText(ribbonText,627*scale,1066*scale);
   x.fillText(ribbonText,627*scale,1066*scale);
   x.restore();
   var result=new Image();
   result.onload=function(){result.dataset.schoolLogoKey=key;logoImage=result;cb&&cb(result);};
   result.onerror=function(){say('ساخت تصویر لوگوی مدرسه ناموفق بود.');};
   result.src=c.toDataURL('image/png');
  }catch(err){say('پردازش تصویر لوگو ناموفق بود: '+(err&&err.message||err));}
 };
 base.onerror=function(){say('تصویر اصلی لوگو بارگذاری نشد؛ مسیر فایل تصویر بررسی شود.');};
 base.src=assetUrl;
}
// Remove only near-white pixels connected to the image boundary. Enclosed white
// details remain part of the original artwork; non-background logo pixels are untouched.
function removeConnectedWhiteBackground(imageData){
 var data=imageData&&imageData.data,w=imageData&&imageData.width,h=imageData&&imageData.height;
 if(!data||!w||!h)return;
 var total=w*h,seen=new Uint8Array(total),queue=new Int32Array(total),head=0,tail=0;
 function isBackground(i){
  var p=i*4,r=data[p],g=data[p+1],b=data[p+2];
  return data[p+3]>0&&Math.min(r,g,b)>=220&&(Math.max(r,g,b)-Math.min(r,g,b))<=30;
 }
 function add(i){if(i>=0&&i<total&&!seen[i]&&isBackground(i)){seen[i]=1;queue[tail++]=i;}}
 for(var xx=0;xx<w;xx++){add(xx);add((h-1)*w+xx);}
 for(var yy=1;yy<h-1;yy++){add(yy*w);add(yy*w+w-1);}
 while(head<tail){
  var i=queue[head++],x=i%w,y=(i-x)/w;
  if(x>0)add(i-1);if(x+1<w)add(i+1);if(y>0)add(i-w);if(y+1<h)add(i+w);
 }
 for(var q=0;q<tail;q++){
  var k=queue[q],o=k*4,oldA=data[o+3],min=Math.min(data[o],data[o+1],data[o+2]);
  var estimatedA=Math.max(0,Math.min(255,255-min));
  var newA=Math.round(oldA*estimatedA/255);
  if(newA<=3){data[o+3]=0;continue;}
  var matte=255-newA/oldA*255,ratio=255/newA;
  data[o]=Math.max(0,Math.min(255,Math.round((data[o]-matte)*ratio)));
  data[o+1]=Math.max(0,Math.min(255,Math.round((data[o+1]-matte)*ratio)));
  data[o+2]=Math.max(0,Math.min(255,Math.round((data[o+2]-matte)*ratio)));
  data[o+3]=newA;
 }
}
function say(t){status.textContent=t;}
function loadScript(url, test){return new Promise(function(resolve,reject){if(test()){resolve();return;}var old=document.querySelector('script[data-sfe-src="'+url+'"]');if(old){old.addEventListener('load',resolve,{once:true});old.addEventListener('error',reject,{once:true});return;}var s=document.createElement('script');s.src=url;s.async=true;s.dataset.sfeSrc=url;s.onload=resolve;s.onerror=function(){reject(new Error('کتابخانه از اینترنت بارگذاری نشد. اتصال اینترنت را بررسی کنید.'));};document.head.appendChild(s);});}
function currentSchoolEditorUser(){return window.user||((typeof user!=='undefined')?user:null);}
function isSchoolEditorManager(){var u=currentSchoolEditorUser();return !!(u&&(u.role==='manager'||u.role==='admin'));}
function isSchoolEditorTeacher(){var u=currentSchoolEditorUser();return !!(u&&u.role==='teacher');}
function isSchoolEditorAllowed(){return isSchoolEditorManager()||isSchoolEditorTeacher();}
function syncSchoolEditorAccess(){var b=document.getElementById('open-school-file-editor-btn'),allowed=isSchoolEditorAllowed(),teacherOnly=isSchoolEditorTeacher();if(b)b.style.display=allowed?'block':'none';['sfe-school-name','sfe-school-year'].forEach(function(id){var el=document.getElementById(id);if(el)el.disabled=teacherOnly;});var duration=document.getElementById('sfe-header-duration');if(duration)duration.disabled=!allowed;if(!allowed&&root.style.display==='block'){root.style.display='none';document.body.style.overflow='';}}
window.openSchoolFileEditor=function(){syncSchoolEditorAccess();if(!isSchoolEditorAllowed()){say('برای استفاده از این ابزار باید با حساب معلم یا مدیر وارد شوید.');return;}root.style.display='block';document.body.style.overflow='hidden';};
window.closeSchoolFileEditor=function(){root.style.display='none';document.body.style.overflow='';};
(function(){
  function clearOrphanedScrollLock(){
    var body=document.body,editor=document.getElementById('school-file-editor');
    if(body&&body.style.overflow==='hidden'&&(!editor||editor.style.display!=='block'))body.style.overflow='';
  }
  window.addEventListener('pageshow',clearOrphanedScrollLock,{passive:true});
  document.addEventListener('visibilitychange',clearOrphanedScrollLock,{passive:true});
  document.addEventListener('pointerup',function(){setTimeout(clearOrphanedScrollLock,0);},{capture:true,passive:true});
  document.addEventListener('touchend',function(){setTimeout(clearOrphanedScrollLock,0);},{capture:true,passive:true});
})();
window.addEventListener('DOMContentLoaded',syncSchoolEditorAccess);setInterval(syncSchoolEditorAccess,10000);
window.sfeSetTool=function(t){saveCurrent();tool=t;drag=null;if(t!=='crop')cropBox=null;renderCurrent();say(t==='crop'?'مستطیل برش را بکشید؛ سپس با دستگیره‌ها تنظیمش کنید.':t==='erase'?'پاک‌کردن فعال است؛ اندازه پاک‌کن را از نوار تنظیم کنید و بکشید.':t==='text'?'متن را بنویسید، محل را لمس کنید، ثبت کنید، جابه‌جا کنید و در پایان فیکس کنید.':'ابزار انتخاب شد.');var es=document.getElementById('sfe-erase-size'),ev=document.getElementById('sfe-erase-size-val');if(es&&ev&&!es._bound){es._bound=1;es.addEventListener('input',function(){ev.textContent=String(es.value);});ev.textContent=String(es.value||28);}};
window.sfeClearCrop=function(){cropBox=null;drag=null;renderCurrent();say('محدودهٔ برش لغو شد.');};
function dataURL(){return canvas.toDataURL('image/png');}
function saveCurrent(){if(pages[current]&&tool!=='crop')pages[current]=dataURL();}
function drawCropOverlay(){if(!cropBox)return;var b=cropBox,x=b.x,y=b.y,w=b.w,h=b.h;ctx.save();ctx.fillStyle='rgba(15,23,42,.32)';ctx.fillRect(0,0,canvas.width,y);ctx.fillRect(0,y+h,canvas.width,canvas.height-y-h);ctx.fillRect(0,y,x,h);ctx.fillRect(x+w,y,canvas.width-x-w,h);ctx.strokeStyle='#0d9488';ctx.lineWidth=Math.max(2,canvas.width/700);ctx.setLineDash([Math.max(5,canvas.width/120),Math.max(3,canvas.width/200)]);ctx.strokeRect(x,y,w,h);ctx.setLineDash([]);var sz=Math.max(10,Math.min(22,canvas.width/60));ctx.fillStyle='#fff';ctx.strokeStyle='#0d9488';[[x,y],[x+w/2,y],[x+w,y],[x,y+h/2],[x+w,y+h/2],[x,y+h],[x+w/2,y+h],[x+w,y+h]].forEach(function(p){ctx.fillRect(p[0]-sz/2,p[1]-sz/2,sz,sz);ctx.strokeRect(p[0]-sz/2,p[1]-sz/2,sz,sz);});ctx.restore();}
function sfeFontSpec(bold,size,family){
  var fam=family||'Vazirmatn, Tahoma, sans-serif';
  return (bold?'bold ':'')+size+'px '+fam;
}

function drawArcText(ctx,str,cx,cy,radius,size,color,bold,family){
  str=String(str||'').replace(/\s+/g,' ').trim();
  if(!str)return;
  ctx.save();
  ctx.fillStyle=color||'#111827';
  ctx.font=sfeFontSpec(bold,size,family);
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  // برای فارسی: کاراکترها را از راست به چپ روی کمان بچین (بدون برعکس‌نویسی)
  var chars=Array.from(str);
  var widths=[], total=0;
  for(var i=0;i<chars.length;i++){var w=Math.max(1,ctx.measureText(chars[i]).width);widths.push(w);total+=w;}
  var angleSpan=Math.min(Math.PI*0.9, Math.max(0.35, total/Math.max(30,radius)));
  // شروع از راست کمان به سمت چپ (RTL visual order)
  var start=-Math.PI/2 + angleSpan/2;
  var acc=0;
  for(var i=0;i<chars.length;i++){
    var mid=acc+widths[i]/2;
    var t=mid/Math.max(1,total);
    var ang=start - angleSpan*t;
    ctx.save();
    ctx.translate(cx+Math.cos(ang)*radius, cy+Math.sin(ang)*radius);
    ctx.rotate(ang+Math.PI/2);
    ctx.fillText(chars[i],0,0);
    ctx.restore();
    acc+=widths[i];
  }
  ctx.restore();
}
function textOverlayBounds(t){
  if(!t) return null;
  var size=t.size||24;
  if(t.arc){
    var r=t.radius||Math.max(40,size*3);
    return {x1:t.x-r-8,y1:t.y-r-8,x2:t.x+r+8,y2:t.y+r+8,handleX:t.x+r,handleY:t.y};
  }
  ctx.save();
  ctx.font=sfeFontSpec(!!t.bold,size,t.family);
  var lines=String(t.text||'').split(/\r?\n/);
  var w=Math.max.apply(null,lines.map(function(line){return ctx.measureText(line).width;}).concat([40]));
  var h=Math.max(size,lines.length*size*1.4);
  ctx.restore();
  return {x1:t.x-w-8,y1:t.y-size-4,x2:t.x+8,y2:t.y+h+8,handleX:t.x+8,handleY:t.y+h+8};
}
function drawTextOverlay(){
  if(!textOverlay||!ctx)return;
  var t=textOverlay,size=t.size||24,family=t.family||'Vazirmatn, Tahoma, sans-serif',bold=!!t.bold;
  ctx.save();
  if(t.arc){
    var rad=t.radius||Math.max(40,size*3);
    t.radius=rad;
    drawArcText(ctx,t.text,t.x,t.y,rad,size,t.color||'#111827',bold,family);
  }else{
    var lines=String(t.text||'').split(/\r?\n/);
    ctx.fillStyle=t.color||'#111827';
    ctx.font=sfeFontSpec(bold,size,family);
    ctx.textAlign='right';ctx.direction='rtl';
    lines.forEach(function(line,i){ctx.fillText(line,t.x,t.y+i*size*1.4);});
  }
  var b=textOverlayBounds(t);
  if(b){
    ctx.strokeStyle='#0d9488';ctx.lineWidth=Math.max(1,canvas.width/600);ctx.setLineDash([6,4]);
    ctx.strokeRect(b.x1,b.y1,b.x2-b.x1,b.y2-b.y1);ctx.setLineDash([]);
    // resize handle
    ctx.fillStyle='#2563eb';ctx.beginPath();ctx.arc(b.handleX,b.handleY,Math.max(8,canvas.width/80),0,Math.PI*2);ctx.fill();
  }
  ctx.restore();
}
function drawHeaderOverlay(){
  if(!headerOverlay||!ctx)return;
  var h=headerOverlay, scale=h.scale||1, x0=h.x||0, y0=h.y||0;
  var w=Math.max(120, (h.baseW||canvas.width)*scale), hh=Math.max(80, (h.baseH||180)*scale);
  ctx.save();
  var bg=(h.bgColor||'#ffffff');
  var tc=(h.textColor||'#111827');
  var bc=(h.borderColor||'#0f766e');
  ctx.fillStyle=bg;
  ctx.strokeStyle=bc;
  ctx.lineWidth=Math.max(2,canvas.width/500);
  ctx.fillRect(x0,y0,w,hh);
  ctx.strokeRect(x0,y0,w,hh);
  var fs=Math.max(12, Math.round(18*scale*(canvas.width/1000||1)));
  var small=Math.max(10, Math.round(14*scale*(canvas.width/1000||1)));
  ctx.fillStyle=tc;ctx.direction='rtl';
  ctx.textAlign='center';
  ctx.font='bold '+fs+'px Vazirmatn, Tahoma, sans-serif';
  ctx.fillText('بسمه تعالی', x0+w/2, y0+hh*0.14);
  ctx.font='bold '+Math.max(fs, Math.round(20*scale*(canvas.width/1000||1)))+'px Vazirmatn, Tahoma, sans-serif';
  ctx.fillText(h.school||'نام مدرسه', x0+w/2, y0+hh*0.30);
  ctx.font=small+'px Vazirmatn, Tahoma, sans-serif';
  if(h.year) ctx.fillText('سال تحصیلی: '+h.year, x0+w/2, y0+hh*0.44);
  ctx.textAlign='right';
  var rx=x0+w*0.95, lx=x0+w*0.05, y1=y0+hh*0.58, gap=Math.max(18, Math.round(26*scale));
  var rightLines=[h.teacher?'نام معلم: '+h.teacher:'', h.subject?'نام درس: '+h.subject:'', 'نام و نام خانوادگی دانش‌آموز: ................................'];
  rightLines.forEach(function(line,i){if(line)ctx.fillText(line,rx,y1+i*gap,w*0.44);});
  ctx.textAlign='left';
  var leftLines=[h.title?'آزمون: '+h.title:'', h.examDate?'تاریخ آزمون: '+h.examDate:'', h.duration?'مدت آزمون: '+h.duration+' دقیقه':'مدت آزمون: ........ دقیقه'];
  leftLines.forEach(function(line,i){if(line)ctx.fillText(line,lx,y1+i*gap,w*0.44);});
  ctx.beginPath();ctx.moveTo(x0+w*0.04,y0+hh-10);ctx.lineTo(x0+w*0.96,y0+hh-10);ctx.stroke();
  ctx.setLineDash([5,4]);ctx.strokeStyle='#2563eb';ctx.strokeRect(x0,y0,w,hh);ctx.setLineDash([]);
  ctx.restore();
}
function activeSchoolLogoName(){
  var field=document.getElementById('sfe-school-name');
  var config=window.DASTYAR_CONFIG||window.DASTYAR_SCHOOL_CONFIG||{};
  var school=config.school||{};
  // The editor's school field is populated from the validated active tenant
  // branding. Read it at the moment the logo is created, not from a stale
  // previously cached logo or the static pilot-school defaults.
  var name=field&&String(field.value||'').trim();
  if(!name)name=window.DASTYAR_SCHOOL_NAME||school.displayName||'';
  return String(name).trim();
}
function activeSchoolLogoYear(){
  var field=document.getElementById('sfe-school-year');
  var school=(window.DASTYAR_CONFIG||window.DASTYAR_SCHOOL_CONFIG||{}).school||{};
  // Match the academic year displayed in the editor and other school reports.
  var year=field&&String(field.value||'').trim();
  if(!year)year=window.DASTYAR_ACADEMIC_YEAR||school.academicYear||'';
  return String(year).trim();
}
function drawSchoolLogo(ctx2,im,L){
 var size=L.size||140;
 ctx2.drawImage(im,L.x,L.y,size,size);
 return 0;
}
function drawLogoOverlay(){
  if(!logoOverlay||!logoImage||!ctx)return;
  var L=logoOverlay, s=L.size||140;
  drawSchoolLogo(ctx,logoImage,L);
  ctx.save();
  ctx.strokeStyle='#2563eb';ctx.lineWidth=Math.max(2,canvas.width/500);ctx.setLineDash([5,4]);
  ctx.strokeRect(L.x,L.y,s,s);ctx.setLineDash([]);
  ctx.fillStyle='#2563eb';ctx.beginPath();ctx.arc(L.x+s,L.y+s,Math.max(8,canvas.width/80),0,Math.PI*2);ctx.fill();
  ctx.restore();
}
function renderCurrent(){if(!pages.length)return;var im=new Image();im.onload=function(){canvas.width=im.naturalWidth;canvas.height=im.naturalHeight;ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(im,0,0);if(tool==='crop')drawCropOverlay();drawHeaderOverlay();drawLogoOverlay();drawTextOverlay();pageSel.value=String(current);pageLabel.textContent='صفحه '+(current+1)+' از '+pages.length;};im.src=pages[current];}
function setPages(arr,name,isPdf){pages=arr;originals=arr.slice();headerHeights=arr.map(function(){return 0;});current=0;cropBox=null;drag=null;textPoint=null;tool='crop';sourceName=name||'document';pdfMode=!!isPdf;history=[];pageSel.innerHTML='';pages.forEach(function(_,i){var o=document.createElement('option');o.value=String(i);o.textContent='صفحه '+(i+1);pageSel.appendChild(o);});renderCurrent();}
window.sfeRemoveWorkingFile=function(){if(!pages.length&&!(input&&input.value)){say('فایلی در ویرایشگر انتخاب نشده است.');return;}if(!confirm('فایل و تغییرات جاری فقط از محیط ویرایش پاک شوند؟ فایل‌های قبلاً ارسال‌شده حذف نمی‌شوند.'))return;pages=[];originals=[];current=0;tool='crop';drag=null;cropBox=null;textPoint=null;pdfMode=false;pdfDoc=null;sourceName='document';history=[];headerHeights=[];if(input)input.value='';pageSel.innerHTML='';ctx.clearRect(0,0,canvas.width,canvas.height);canvas.width=1;canvas.height=1;pageLabel.textContent='';var ocr=document.getElementById('sfe-ocr-text');if(ocr)ocr.value='';say('فایل از ویرایشگر پاک شد؛ فایل‌های ارسال‌شده روی سرور دست‌نخورده باقی مانده‌اند.');};
input.addEventListener('change',async function(){var f=input.files&&input.files[0];if(!f)return;if(f.size>40*1024*1024){say('حداکثر اندازهٔ فایل ۴۰ مگابایت است.');return;}sourceName=f.name.replace(/\.[^.]+$/,'')||'document';say('در حال آماده‌سازی فایل…');try{if(f.type==='application/pdf'||/\.pdf$/i.test(f.name)){if(typeof pdfjsLib==='undefined'&&window.ensureDastyarExternalLibrary)await window.ensureDastyarExternalLibrary('pdfjs');if(typeof pdfjsLib==='undefined')throw new Error('کتابخانهٔ PDF در دسترس نیست.');pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';pdfDoc=await pdfjsLib.getDocument({data:await f.arrayBuffer()}).promise;var arr=[];for(var i=1;i<=pdfDoc.numPages;i++){say('در حال آماده‌سازی صفحه '+i+' از '+pdfDoc.numPages+'…');var p=await pdfDoc.getPage(i),vp=p.getViewport({scale:1.5}),c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);await p.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;arr.push(c.toDataURL('image/png'));}setPages(arr,f.name,true);}else if(f.type.indexOf('image/')===0||/\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name)){var u=await new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(r.result);};r.onerror=rej;r.readAsDataURL(f);});setPages([u],f.name,false);}else throw new Error('این ابزار در حال حاضر عکس و PDF را می‌پذیرد.');}catch(e){say('فایل باز نشد: '+(e.message||e));}});
function point(e){var r=canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(canvas.width,(e.clientX-r.left)*canvas.width/r.width)),y:Math.max(0,Math.min(canvas.height,(e.clientY-r.top)*canvas.height/r.height))};}
function clamp(v,min,max){return Math.max(min,Math.min(max,v));}
function cropHandle(p,b){var tol=Math.max(16,canvas.width*.018),cx=b.x+b.w/2,cy=b.y+b.h/2;var nearL=Math.abs(p.x-b.x)<=tol,nearR=Math.abs(p.x-(b.x+b.w))<=tol,nearT=Math.abs(p.y-b.y)<=tol,nearB=Math.abs(p.y-(b.y+b.h))<=tol;if(nearL&&nearT)return 'nw';if(nearR&&nearT)return 'ne';if(nearL&&nearB)return 'sw';if(nearR&&nearB)return 'se';if(nearT&&p.x>=b.x-tol&&p.x<=b.x+b.w+tol)return 'n';if(nearB&&p.x>=b.x-tol&&p.x<=b.x+b.w+tol)return 's';if(nearL&&p.y>=b.y-tol&&p.y<=b.y+b.h+tol)return 'w';if(nearR&&p.y>=b.y-tol&&p.y<=b.y+b.h+tol)return 'e';if(p.x>b.x&&p.x<b.x+b.w&&p.y>b.y&&p.y<b.y+b.h)return 'move';return null;}
canvas.addEventListener('pointerdown',function(e){if(!pages.length)return;e.preventDefault();try{canvas.setPointerCapture(e.pointerId);}catch(_){}var p=point(e);
 if(logoOverlay){
  var L=logoOverlay, s=L.size||140, hs=Math.max(10,canvas.width/70);
  if(Math.hypot(p.x-(L.x+s), p.y-(L.y+s))<=hs*1.4){drag={mode:'resize-logo',startX:p.x,startY:p.y,startSize:s};return;}
  if(p.x>=L.x&&p.x<=L.x+s&&p.y>=L.y&&p.y<=L.y+s){drag={mode:'move-logo',startX:p.x,startY:p.y,ox:L.x,oy:L.y};return;}
 }
 if(textOverlay){
  var b=textOverlayBounds(textOverlay);
  if(b){
   var hs=Math.max(10,canvas.width/70);
   if(Math.hypot(p.x-b.handleX,p.y-b.handleY)<=hs*1.5){drag={mode:'resize-text',startX:p.x,startY:p.y,startSize:textOverlay.size||24,startRadius:textOverlay.radius||((textOverlay.size||24)*3)};return;}
   if(p.x>=b.x1&&p.x<=b.x2&&p.y>=b.y1&&p.y<=b.y2){drag={mode:'move-text',startX:p.x,startY:p.y,ox:textOverlay.x,oy:textOverlay.y};return;}
  }
 }
 if(headerOverlay){
  var hh=headerOverlay, hs=hh.scale||1, hx=hh.x||0, hy=hh.y||0;
  var hw=Math.max(120,(hh.baseW||canvas.width)*hs), hht=Math.max(80,(hh.baseH||180)*hs);
  if(p.x>=hx&&p.x<=hx+hw&&p.y>=hy&&p.y<=hy+hht){
   drag={mode:'move-header',startX:p.x,startY:p.y,ox:hx,oy:hy};return;
  }
 }
 if(tool==='text')if(tool==='text')if(tool==='text'){textPoint=p;say('محل درج متن انتخاب شد. متن را بنویسید و «ثبت متن قابل‌جابه‌جایی» را بزنید.');return;}
 if(tool==='crop'){var mode=cropBox?cropHandle(p,cropBox):null;if(mode){drag={mode:mode,startX:p.x,startY:p.y,orig:{x:cropBox.x,y:cropBox.y,w:cropBox.w,h:cropBox.h}};}else{cropBox={x:p.x,y:p.y,w:1,h:1};drag={mode:'new',startX:p.x,startY:p.y,orig:{x:p.x,y:p.y,w:1,h:1}};}renderCurrent();return;}
 if(tool==='erase'){
  var brush=Math.max(8,Math.min(120,Number((document.getElementById('sfe-erase-size')||{}).value)||28));
  drag={mode:'erase',x:p.x,y:p.y,brush:brush};history.push(dataURL());
  ctx.fillStyle='#ffffff';ctx.beginPath();ctx.arc(p.x,p.y,brush/2,0,Math.PI*2);ctx.fill();
  return;
 }
});
canvas.addEventListener('pointermove',function(e){if(!drag)return;var p=point(e);if(drag.mode==='move-logo'&&logoOverlay){var logoSize=logoOverlay.size||40;logoOverlay.x=clamp(drag.ox+(p.x-drag.startX),0,canvas.width-logoSize);logoOverlay.y=clamp(drag.oy+(p.y-drag.startY),0,canvas.height-logoSize);renderCurrent();return;}if(drag.mode==='resize-logo'&&logoOverlay){var nd=Math.max(40,Math.min(420,drag.startSize+(p.x-drag.startX)+(p.y-drag.startY)*0.5));logoOverlay.size=nd;var el=document.getElementById('sfe-logo-size'),lab=document.getElementById('sfe-logo-size-val');if(el)el.value=String(Math.round(nd));if(lab)lab.textContent=String(Math.round(nd));renderCurrent();return;}if(drag.mode==='resize-text'&&textOverlay){var delta=(p.x-drag.startX)+(p.y-drag.startY)*0.35;var ns=Math.max(12,Math.min(140,drag.startSize+delta*0.25));textOverlay.size=ns;if(textOverlay.arc){textOverlay.radius=Math.max(40,Math.min(500,(drag.startRadius||ns*3)+delta*0.4));var ar=document.getElementById('sfe-text-arc-radius');if(ar)ar.value=String(Math.round(textOverlay.radius));}var fs=document.getElementById('sfe-font-size');if(fs)fs.value=String(Math.round(ns));renderCurrent();return;}if(drag.mode==='move-header'&&headerOverlay){headerOverlay.x=clamp(drag.ox+(p.x-drag.startX),0,canvas.width);headerOverlay.y=clamp(drag.oy+(p.y-drag.startY),0,canvas.height);var baseW=canvas.width||800;var elx=document.getElementById('sfe-header-x'),ely=document.getElementById('sfe-header-y');if(elx)elx.value=String(Math.round(headerOverlay.x-Math.round(baseW*0.02)));if(ely)ely.value=String(Math.round(headerOverlay.y));renderCurrent();return;}if(drag.mode==='move-text'&&textOverlay){textOverlay.x=clamp(drag.ox+(p.x-drag.startX),0,canvas.width);textOverlay.y=clamp(drag.oy+(p.y-drag.startY),0,canvas.height);renderCurrent();return;}if(tool==='crop'){var d=drag,o=d.orig,dx=p.x-d.startX,dy=p.y-d.startY;if(d.mode==='new'){cropBox={x:Math.min(d.startX,p.x),y:Math.min(d.startY,p.y),w:Math.abs(dx),h:Math.abs(dy)};}else if(d.mode==='move'){cropBox={x:clamp(o.x+dx,0,canvas.width-o.w),y:clamp(o.y+dy,0,canvas.height-o.h),w:o.w,h:o.h};}else{var l=o.x,r=o.x+o.w,t=o.y,b=o.y+o.h;if(d.mode.indexOf('w')>=0)l=clamp(o.x+dx,0,r-10);if(d.mode.indexOf('e')>=0)r=clamp(o.x+o.w+dx,l+10,canvas.width);if(d.mode.indexOf('n')>=0)t=clamp(o.y+dy,0,b-10);if(d.mode.indexOf('s')>=0)b=clamp(o.y+o.h+dy,t+10,canvas.height);cropBox={x:l,y:t,w:r-l,h:b-t};}renderCurrent();}else if(drag.mode==='erase'||tool==='erase'){var brush=drag.brush||Math.max(8,Math.min(120,Number((document.getElementById('sfe-erase-size')||{}).value)||28));ctx.fillStyle='#ffffff';ctx.beginPath();ctx.arc(p.x,p.y,brush/2,0,Math.PI*2);ctx.fill();if(drag.x!=null){ctx.lineWidth=brush;ctx.lineCap='round';ctx.strokeStyle='#ffffff';ctx.beginPath();ctx.moveTo(drag.x,drag.y);ctx.lineTo(p.x,p.y);ctx.stroke();}drag.x=p.x;drag.y=p.y;}});
function endPointer(){if(!drag)return;if(tool==='erase')saveCurrent();drag=null;}
canvas.addEventListener('pointerup',endPointer);canvas.addEventListener('pointercancel',endPointer);
window.sfeApplyCrop=function(){if(tool!=='crop'||!cropBox||cropBox.w<10||cropBox.h<10){say('ابتدا محدودهٔ برش را بکشید و تنظیم کنید.');return;}var b={x:Math.round(cropBox.x),y:Math.round(cropBox.y),w:Math.round(cropBox.w),h:Math.round(cropBox.h)},src=pages[current];history.push(src);var im=new Image();im.onload=function(){var x=clamp(b.x,0,im.naturalWidth-1),y=clamp(b.y,0,im.naturalHeight-1),w=clamp(b.w,1,im.naturalWidth-x),h=clamp(b.h,1,im.naturalHeight-y),c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').drawImage(im,x,y,w,h,0,0,w,h);pages[current]=c.toDataURL('image/png');headerHeights[current]=0;cropBox=null;drag=null;renderCurrent();say('فقط محدودهٔ انتخاب‌شده برش خورد.');};im.onerror=function(){say('برش انجام نشد؛ دوباره تلاش کنید.');};im.src=src;};

window.sfeAddSchoolLogo=function(){
 if(!pages.length){say('ابتدا عکس یا PDF را انتخاب کنید.');return;}
 ensureLogoImage(function(im){
  var size=Math.max(40,Math.min(420,Number((document.getElementById('sfe-logo-size')||{}).value)||140));
  logoOverlay={x:Math.max(0,(canvas.width||400)*0.05), y:Math.max(0,(canvas.height||400)*0.05), size:size};
  var lab=document.getElementById('sfe-logo-size-val'); if(lab) lab.textContent=String(size);
  renderCurrent();
  say('لوگو اضافه شد؛ با انگشت جابه‌جا کنید و از گوشه آبی یا نوار اندازه، کوچک/بزرگ کنید؛ سپس فیکس کنید.');
 });
};
window.sfeUpdateLogoSize=function(){
 if(!logoOverlay)return;
 var size=Math.max(40,Math.min(420,Number((document.getElementById('sfe-logo-size')||{}).value)||140));
 logoOverlay.size=size;
 var lab=document.getElementById('sfe-logo-size-val'); if(lab) lab.textContent=String(size);
 renderCurrent();
};
window.sfePinLogoOverlay=function(){
 if(!logoOverlay){say('لوگوی موقتی برای فیکس وجود ندارد.');return;}
 if(!pages.length)return;
 ensureLogoImage(function(im){
  var L=logoOverlay,src=pages[current];history.push(src);
  var img=new Image();
  img.onload=function(){
   var c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
   var x=c.getContext('2d');x.drawImage(img,0,0);drawSchoolLogo(x,im,L);
   pages[current]=c.toDataURL('image/png');logoOverlay=null;renderCurrent();say('لوگو همراه نام مدرسه روی برگه فیکس شد.');
  };
  img.onerror=function(){say('فیکس لوگو انجام نشد.');};img.src=src;
 });
};
window.sfeCancelLogoOverlay=function(){logoOverlay=null;renderCurrent();say('لوگوی موقت لغو شد.');};
window.sfeApplyText=function(){
 if(!pages.length){say('ابتدا یک فایل انتخاب کنید.');return;}
 var ta=document.getElementById('sfe-text-input'),txt=ta&&ta.value;
 if(!txt||!txt.trim()){say('ابتدا متن را در کادر متن بنویسید.');return;}
 if(!textPoint&&!textOverlay){say('ابتدا ابزار متن را انتخاب و محل درج را روی صفحه لمس کنید.');return;}
 if(tool==='crop'){tool='text';cropBox=null;}
 var pt=textPoint?{x:textPoint.x,y:textPoint.y}:(textOverlay?{x:textOverlay.x,y:textOverlay.y}:{x:canvas.width*0.5,y:canvas.height*0.2});
 var size=Math.max(10,Math.min(120,Number((document.getElementById('sfe-font-size')||{}).value)||24));
 var color=((document.getElementById('sfe-text-color')||{}).value)||'#111827';
 var family=((document.getElementById('sfe-font-family')||{}).value)||'Vazirmatn, Tahoma, sans-serif';
 var bold=!!((document.getElementById('sfe-text-bold')||{}).checked);
 var arc=!!((document.getElementById('sfe-text-arc')||{}).checked);
 var radius=Math.max(40,Math.min(500,Number((document.getElementById('sfe-text-arc-radius')||{}).value)||Math.max(80,size*4)));
 function place(){
  textOverlay={text:String(txt),x:pt.x,y:pt.y,size:size,color:color,family:family,bold:bold,arc:arc,radius:radius};
  textPoint=null;tool='text';renderCurrent();
  say(arc?'متن نیم‌دایره موقتاً اضافه شد؛ جابه‌جا و سپس فیکس کنید.':'متن موقتاً اضافه شد؛ جابه‌جا و سپس فیکس کنید.');
 }
 if(document.fonts&&document.fonts.load){
  document.fonts.load((bold?'bold ':'')+size+'px '+family.split(',')[0].trim()).then(place).catch(place);
 }else place();
};
window.sfePinTextOverlay=function(){
 if(!textOverlay){say('متن موقتی برای فیکس وجود ندارد.');return;}
 if(!pages.length)return;
 var t=textOverlay,src=pages[current];history.push(src);
 var im=new Image();
 im.onload=function(){
  var c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;
  var x=c.getContext('2d');x.drawImage(im,0,0);
  if(t.arc){
   drawArcText(x,t.text,t.x,t.y,t.radius||140,t.size||24,t.color||'#111827',!!t.bold,t.family);
  }else{
   x.fillStyle=t.color||'#111827';
   x.font=sfeFontSpec(!!t.bold,t.size||24,t.family);
   x.textAlign='right';x.direction='rtl';
   String(t.text||'').split(/\r?\n/).forEach(function(line,i){x.fillText(line,clamp(t.x,0,c.width),clamp(t.y+i*(t.size||24)*1.4,t.size||24,c.height));});
  }
  pages[current]=c.toDataURL('image/png');textOverlay=null;renderCurrent();say('متن در محل انتخاب‌شده فیکس شد.');
 };
 im.onerror=function(){say('فیکس متن انجام نشد.');};im.src=src;
};
window.sfeCancelTextOverlay=function(){textOverlay=null;renderCurrent();say('متن موقت لغو شد.');};
window.sfeUndo=function(){cropBox=null;drag=null;if(!history.length){renderCurrent();say('تغییر قابل بازگشتی وجود نداشت؛ صفحه به آخرین ذخیرهٔ کاری برگشت.');return;}pages[current]=history.pop();renderCurrent();};
window.sfeRotate=function(deg){if(!pages.length)return;history.push(dataURL());var c=document.createElement('canvas'),rad=deg*Math.PI/180;c.width=Math.abs(Math.cos(rad))*canvas.width+Math.abs(Math.sin(rad))*canvas.height;c.height=Math.abs(Math.sin(rad))*canvas.width+Math.abs(Math.cos(rad))*canvas.height;var x=c.getContext('2d');x.translate(c.width/2,c.height/2);x.rotate(rad);x.drawImage(canvas,-canvas.width/2,-canvas.height/2);pages[current]=c.toDataURL('image/png');headerHeights[current]=0;renderCurrent();};
window.sfeGoPage=function(n){if(n<0||n>=pages.length)return;saveCurrent();current=n;history=[];cropBox=null;drag=null;textPoint=null;renderCurrent();};
window.sfeDownloadImage=function(){if(!pages.length)return;saveCurrent();var a=document.createElement('a');a.href=pages[current];a.download=sourceName+'-page-'+(current+1)+'.png';a.click();};

window.sfeReadHeaderFormValues=function(){
  function v(id){var el=document.getElementById(id);return el?(el.value||'').trim():'';}
  function n(id,def){var el=document.getElementById(id);var x=Number(el&&el.value);return Number.isFinite(x)?x:def;}
  return {
    school:v('sfe-school-name'),
    title:v('sfe-header-title'),
    year:v('sfe-school-year'),
    subject:v('sfe-header-subject'),
    teacher:v('sfe-header-teacher'),
    examDate:v('sfe-header-date'),
    duration:v('sfe-header-duration'),
    scale:(n('sfe-header-scale',100)/100),
    ox:n('sfe-header-x',0),
    oy:n('sfe-header-y',0),
    bgColor:v('sfe-header-bg-color')||'#ffffff',
    textColor:v('sfe-header-text-color')||'#111827',
    borderColor:v('sfe-header-border-color')||'#0f766e'
  };
};
window.sfeRefreshHeaderFromForm=function(){
  if(!headerOverlay)return;
  var f=window.sfeReadHeaderFormValues();
  var baseW=canvas&&canvas.width?canvas.width:(headerOverlay.baseW||800);
  headerOverlay.school=f.school;
  headerOverlay.title=f.title;
  headerOverlay.year=f.year;
  headerOverlay.subject=f.subject;
  headerOverlay.teacher=f.teacher;
  headerOverlay.examDate=f.examDate;
  headerOverlay.duration=f.duration;
  headerOverlay.scale=f.scale;
  headerOverlay.x=Math.max(0, Math.round(baseW*0.02)+f.ox);
  headerOverlay.y=Math.max(0, 6+f.oy);
  headerOverlay.bgColor=f.bgColor;
  headerOverlay.textColor=f.textColor;
  headerOverlay.borderColor=f.borderColor;
  var lab=document.getElementById('sfe-header-scale-val');
  if(lab) lab.textContent=String(Math.round(f.scale*100))+'٪';
  if(typeof renderCurrent==='function') renderCurrent();
};

window.sfeApplySchoolHeader=async function(){
 if(!isSchoolEditorAllowed()){say('برای ویرایش سربرگ باید با حساب معلم یا مدیر وارد شوید.');return;}
 if(!pages.length){say('ابتدا عکس یا PDF را انتخاب کنید.');return;}
 var school=(document.getElementById('sfe-school-name').value||'').trim(),
     title=(document.getElementById('sfe-header-title').value||'').trim(),
     year=(document.getElementById('sfe-school-year').value||'').trim(),
     subject=(document.getElementById('sfe-header-subject').value||'').trim(),
     teacher=(document.getElementById('sfe-header-teacher').value||'').trim(),
     examDate=(document.getElementById('sfe-header-date').value||'').trim(),
     duration=(document.getElementById('sfe-header-duration').value||'').trim();
 var scalePct=Number((document.getElementById('sfe-header-scale')||{}).value)||100;
 var ox=Number((document.getElementById('sfe-header-x')||{}).value)||0;
 var oy=Number((document.getElementById('sfe-header-y')||{}).value)||0;

 function placeOverlay(pad){
  var baseW=canvas.width||800;
  var baseH=Math.max(120, Math.round((pad||Math.round(baseW*0.24))*0.92));
  var f=(typeof window.sfeReadHeaderFormValues==='function')?window.sfeReadHeaderFormValues():{
   school:school,title:title,year:year,subject:subject,teacher:teacher,examDate:examDate,duration:duration,
   scale:scalePct/100,ox:ox,oy:oy,bgColor:'#ffffff',textColor:'#111827',borderColor:'#0f766e'
  };
  headerOverlay={
   school:f.school,title:f.title,year:f.year,subject:f.subject,teacher:f.teacher,examDate:f.examDate,duration:f.duration,
   x:Math.max(0, Math.round(baseW*0.02)+(f.ox||0)),
   y:Math.max(0, 6+(f.oy||0)),
   scale:f.scale||1,
   baseW:Math.round(baseW*0.96),
   baseH:baseH,
   bgColor:f.bgColor||'#ffffff',
   textColor:f.textColor||'#111827',
   borderColor:f.borderColor||'#0f766e',
   _spaceAdded:true,
   _pad:pad||baseH
  };
  tool='header';
  renderCurrent();
  say('سربرگ آماده است. متن‌ها و رنگ را از فرم تغییر دهید تا همان سربرگ ویرایش شود؛ در پایان فیکس کنید.');
 }

 // اگر هنوز فضای بالای برگه ساخته نشده، یک نوار سفید بالای صفحه اضافه کن تا سربرگ روی متن نیاید
 if(!(headerOverlay&&headerOverlay._spaceAdded)){
  var src=pages[current];
  history.push(src);
  var im=new Image();
  im.onload=function(){
   var pad=Math.max(150, Math.round(im.naturalWidth*0.26));
   var c=document.createElement('canvas');
   c.width=im.naturalWidth; c.height=im.naturalHeight+pad;
   var x=c.getContext('2d');
   x.fillStyle='#ffffff'; x.fillRect(0,0,c.width,c.height);
   x.drawImage(im,0,pad);
   pages[current]=c.toDataURL('image/png');
   // renderCurrent needs canvas dims — temporarily set
   canvas.width=c.width; canvas.height=c.height;
   placeOverlay(pad);
  };
  im.onerror=function(){say('آماده‌سازی فضای سربرگ انجام نشد.');};
  im.src=src;
  return;
 }
 // فقط نوشته‌ها/موقعیت به‌روز شود (فضای بالا قبلاً اضافه شده)
 placeOverlay(headerOverlay._pad||Math.round((canvas.width||800)*0.24));
};
window.sfeUpdateHeaderTransform=function(){
 if(typeof window.sfeRefreshHeaderFromForm==='function'){ window.sfeRefreshHeaderFromForm(); return; }
 if(!headerOverlay)return;
 var scalePct=Number((document.getElementById('sfe-header-scale')||{}).value)||100;
 var ox=Number((document.getElementById('sfe-header-x')||{}).value)||0;
 var oy=Number((document.getElementById('sfe-header-y')||{}).value)||0;
 var baseW=canvas.width||headerOverlay.baseW||800;
 headerOverlay.scale=scalePct/100;
 headerOverlay.x=Math.max(0, Math.round(baseW*0.02)+ox);
 headerOverlay.y=Math.max(0, oy);
 var lab=document.getElementById('sfe-header-scale-val');
 if(lab) lab.textContent=String(scalePct)+'٪';
 renderCurrent();
};
window.sfePinHeaderOverlay=function(){
 if(!headerOverlay){say('سربرگ موقتی برای فیکس وجود ندارد.');return;}
 if(!pages.length)return;
 var h=headerOverlay,src=pages[current];history.push(src);
 var im=new Image();
 im.onload=function(){
  var c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;
  var x=c.getContext('2d');x.drawImage(im,0,0);
  // temporarily point draw helpers at this context size by using a local draw
  var scale=h.scale||1, x0=h.x||0, y0=h.y||0;
  var w=Math.max(120,(h.baseW||c.width)*scale), hh=Math.max(80,(h.baseH||180)*scale);
  x.fillStyle=(h.bgColor||'#ffffff');x.strokeStyle=(h.borderColor||'#0f766e');x.lineWidth=Math.max(2,c.width/500);
  x.fillRect(x0,y0,w,hh);x.strokeRect(x0,y0,w,hh);
  var fs=Math.max(12,Math.round(18*scale*(c.width/1000||1)));
  var small=Math.max(10,Math.round(14*scale*(c.width/1000||1)));
  x.fillStyle=(h.textColor||'#111827');x.direction='rtl';x.textAlign='center';
  x.font='bold '+fs+'px Vazirmatn, Tahoma, sans-serif';
  x.fillText('بسمه تعالی',x0+w/2,y0+hh*0.14);
  x.font='bold '+Math.max(fs,Math.round(20*scale*(c.width/1000||1)))+'px Vazirmatn, Tahoma, sans-serif';
  x.fillText(h.school||'نام مدرسه',x0+w/2,y0+hh*0.30);
  x.font=small+'px Vazirmatn, Tahoma, sans-serif';
  if(h.year)x.fillText('سال تحصیلی: '+h.year,x0+w/2,y0+hh*0.44);
  x.textAlign='right';
  var rx=x0+w*0.95,lx=x0+w*0.05,y1=y0+hh*0.58,gap=Math.max(18,Math.round(26*scale));
  [h.teacher?'نام معلم: '+h.teacher:'',h.subject?'نام درس: '+h.subject:'','نام و نام خانوادگی دانش‌آموز: ................................'].forEach(function(line,i){if(line)x.fillText(line,rx,y1+i*gap,w*0.44);});
  x.textAlign='left';
  [h.title?'آزمون: '+h.title:'',h.examDate?'تاریخ آزمون: '+h.examDate:'',h.duration?'مدت آزمون: '+h.duration+' دقیقه':'مدت آزمون: ........ دقیقه'].forEach(function(line,i){if(line)x.fillText(line,lx,y1+i*gap,w*0.44);});
  x.beginPath();x.moveTo(x0+w*0.04,y0+hh-10);x.lineTo(x0+w*0.96,y0+hh-10);x.stroke();
  pages[current]=c.toDataURL('image/png');headerOverlay=null;headerHeights[current]=0;renderCurrent();say('سربرگ روی صفحه فیکس شد.');
 };
 im.onerror=function(){say('فیکس سربرگ انجام نشد.');};im.src=src;
};
window.sfeCancelHeaderOverlay=function(){headerOverlay=null;renderCurrent();say('سربرگ موقت لغو شد.');};

(function(){
  var ids=['sfe-school-name','sfe-header-title','sfe-header-teacher','sfe-header-subject','sfe-header-date','sfe-school-year','sfe-header-duration'];
  ids.forEach(function(id){
    var el=document.getElementById(id);
    if(el && !el.__sfeHdrLive){
      el.__sfeHdrLive=true;
      el.addEventListener('input', function(){ if(typeof window.sfeRefreshHeaderFromForm==='function') window.sfeRefreshHeaderFromForm(); });
      el.addEventListener('change', function(){ if(typeof window.sfeRefreshHeaderFromForm==='function') window.sfeRefreshHeaderFromForm(); });
    }
  });
})();

window.sfeSendEditedFile=async function(){
 if(!pages.length){say('ابتدا فایل را انتخاب و ویرایش کنید.');return;}
 if(!window.user){say('برای ارسال فایل ابتدا وارد برنامه شوید.');return;}
 var inp=document.getElementById('doc-file');if(!inp){say('قسمت ارسال فایل پیدا نشد.');return;}
 try{saveCurrent();say('در حال آماده‌سازی PDF و ارسال از بخش اصلی فایل‌ها…');await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',function(){return !!(window.jspdf&&window.jspdf.jsPDF);});var J=window.jspdf.jsPDF,doc=null;
  for(var i=0;i<pages.length;i++){var im=await new Promise(function(resolve,reject){var x=new Image();x.onload=function(){resolve(x);};x.onerror=reject;x.src=pages[i];});var orient=im.width>=im.height?'landscape':'portrait';if(!doc)doc=new J({orientation:orient,unit:'pt',format:'a4'});else doc.addPage('a4',orient);var pw=doc.internal.pageSize.getWidth(),ph=doc.internal.pageSize.getHeight(),scale=Math.min((pw-28)/im.width,(ph-28)/im.height),w=im.width*scale,h=im.height*scale;doc.addImage(im,'PNG',(pw-w)/2,(ph-h)/2,w,h);}
  var blob=doc.output('blob'),base=(sourceName||'document').replace(/[^\w\-\u0600-\u06FF]+/g,'_'),file=new File([blob],base+'-edited.pdf',{type:'application/pdf'});var dt=new DataTransfer();dt.items.add(file);inp.files=dt.files;
  var titleInput=document.getElementById('doc-title'),examInput=document.getElementById('doc-exam-name'),subjectInput=document.getElementById('doc-subject-name');var ht=(document.getElementById('sfe-header-title').value||'').trim(),hs=(document.getElementById('sfe-header-subject').value||'').trim();if(titleInput)titleInput.value=ht||base+' - ویرایش‌شده';if(examInput)examInput.value=ht||base+' - ویرایش‌شده';if(subjectInput&&hs)subjectInput.value=hs;
  if(window.onDocFileSelected)window.onDocFileSelected(inp);if(typeof window.uploadSchoolDocument!=='function')throw new Error('تابع ارسال فایل در دسترس نیست.');await window.uploadSchoolDocument();say('نسخهٔ ویرایش‌شده از مسیر اصلی ارسال فایل ثبت شد.');
 }catch(e){say('ارسال نسخهٔ ویرایش‌شده انجام نشد: '+(e.message||e));}
};
window.sfeExportPDF=async function(){if(!pages.length)return;saveCurrent();say('در حال ساخت PDF…');try{await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',function(){return !!(window.jspdf&&window.jspdf.jsPDF);});var J=window.jspdf.jsPDF,doc=null;for(var i=0;i<pages.length;i++){var im=await new Promise(function(resolve,reject){var x=new Image();x.onload=function(){resolve(x);};x.onerror=reject;x.src=pages[i];});var orient=im.width>=im.height?'landscape':'portrait';if(!doc)doc=new J({orientation:orient,unit:'pt',format:'a4'});else doc.addPage('a4',orient);var pw=doc.internal.pageSize.getWidth(),ph=doc.internal.pageSize.getHeight(),scale=Math.min(pw/im.width,ph/im.height),w=im.width*scale,h=im.height*scale;doc.addImage(pages[i],'PNG',(pw-w)/2,(ph-h)/2,w,h);}doc.save(sourceName+'-edited.pdf');say('PDF آماده شد.');}catch(e){say('ساخت PDF انجام نشد: '+(e.message||e));}};
window.sfeExportWordAdvanced=async function(){
 var area=document.getElementById('sfe-ocr-text'),t=area?String(area.value||''):'';
 if(!t.trim()){say('ابتدا متن PDF را استخراج کنید یا برای عکس و PDF اسکن‌شده OCR را اجرا کنید؛ سپس متن را در کادر بازبینی و ویرایش کنید.');return;}
 try{
  say('در حال آماده‌سازی فایل واقعی Word با متن قابل ویرایش…');
  await loadScript('https://unpkg.com/docx@8.5.0/build/index.umd.js',function(){return !!(window.docx&&window.docx.Document&&window.docx.Packer);});
  var api=window.docx,lines=t.replace(/\r/g,'').split('\n'),children=[];
  lines.forEach(function(line){
   var value=String(line==null?'':line);
   if(/^\s*——\s*صفحه\s+\d+\s*——\s*$/.test(value)){
    children.push(new api.Paragraph({children:[new api.TextRun({text:value,bold:true,size:26})],heading:api.HeadingLevel.HEADING_2,alignment:api.AlignmentType.RIGHT,bidirectional:true,spacing:{before:180,after:120}}));
   }else{
    children.push(new api.Paragraph({children:[new api.TextRun({text:value||' '})],alignment:api.AlignmentType.RIGHT,bidirectional:true,spacing:{after:100,line:360}}));
   }
  });
  var wordDoc=new api.Document({sections:[{properties:{page:{margin:{top:900,right:900,bottom:900,left:900}}},children:children}]});
  var blob=await api.Packer.toBlob(wordDoc);
  var base=(sourceName||'document').replace(/\.[^.]+$/,'').replace(/[^\w\-\u0600-\u06FF]+/g,'_')||'document';
  window.downloadFileBlob(blob,base+'-editable.docx');
  say('فایل واقعی DOCX ساخته شد؛ متن داخل Word قابل انتخاب، حذف و ویرایش است.');
 }catch(e){say('ساخت Word واقعی انجام نشد: '+(e&&e.message?e.message:e)+'؛ اتصال اینترنت و بارگذاری کتابخانه Word را بررسی کنید.');}
};
window.sfeExportWord=window.sfeExportWordAdvanced;
window.sfePrint=function(){if(!pages.length)return;saveCurrent();var w=window.open('','_blank');if(!w){say('مرورگر پنجرهٔ چاپ را مسدود کرد؛ اجازهٔ بازشدن پنجره را بدهید.');return;}var body=pages.map(function(p){return '<section><img src="'+p+'"></section>';}).join('');w.document.open();w.document.write('<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>چاپ سند</title><style>@page{size:A4;margin:10mm}body{margin:0}section{height:277mm;display:flex;align-items:center;justify-content:center;page-break-after:always}img{max-width:100%;max-height:100%;object-fit:contain}</style></head><body>'+body+'<script>window.onload=function(){setTimeout(function(){window.print()},300)};<\/script></body></html>');w.document.close();};
window.sfeRunOCR=async function(){if(!pages.length)return;saveCurrent();say('در حال بارگذاری موتور OCR پیشرفته…');try{await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',function(){return !!window.Tesseract;});say('تشخیص متن فارسی/انگلیسی صفحه فعلی…');var result=await Tesseract.recognize(pages[current],'fas+eng',{logger:function(m){if(m.status==='recognizing text'&&m.progress) say('OCR: '+Math.round(m.progress*100)+'٪');}});document.getElementById('sfe-ocr-text').value=(result.data&&result.data.text)||'';say('OCR صفحه فعلی تمام شد.');}catch(e){say('OCR انجام نشد: '+(e.message||e));}};
window.sfeRunOCRAllPages=async function(){
  if(!pages.length)return;saveCurrent();
  try{
    await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',function(){return !!window.Tesseract;});
    var parts=[];
    for(var i=0;i<pages.length;i++){
      say('OCR صفحه '+(i+1)+' از '+pages.length+'…');
      var result=await Tesseract.recognize(pages[i],'fas+eng',{logger:function(){}});
      parts.push('—— صفحه '+(i+1)+' ——\n'+(((result.data&&result.data.text)||'').trim()));
    }
    document.getElementById('sfe-ocr-text').value=parts.join('\n\n');
    say('OCR همه صفحات انجام شد.');
  }catch(e){say('OCR همه صفحات ناموفق: '+(e.message||e));}
};
window.sfeExtractPdfText=async function(){
  try{
    if(!pdfDoc){ say('ابتدا یک PDF بارگذاری کنید؛ برای عکس از OCR استفاده کنید.'); return; }
    say('استخراج متن لایه PDF…');
    var parts=[], n=pdfDoc.numPages||0;
    for(var p=1;p<=n;p++){
      var page=await pdfDoc.getPage(p);
      var content=await page.getTextContent();
      var txt=(content.items||[]).map(function(it){return it.str||'';}).join(' ').replace(/\s+/g,' ').trim();
      parts.push('—— صفحه '+p+' ——\n'+(txt||'(متن لایه‌ای نیست؛ OCR را امتحان کنید)'));
    }
    document.getElementById('sfe-ocr-text').value=parts.join('\n\n');
    say('استخراج متن PDF تمام شد.');
  }catch(e){say('استخراج PDF ناموفق: '+(e.message||e));}
};
function sfeProcessPixels(fn){
  if(!pages.length){say('ابتدا فایل را انتخاب کنید.');return;}
  saveCurrent();history.push(pages[current]);
  var im=new Image();
  im.onload=function(){
    var c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;
    var x=c.getContext('2d');x.drawImage(im,0,0);
    var img=x.getImageData(0,0,c.width,c.height);fn(img);x.putImageData(img,0,0);
    pages[current]=c.toDataURL('image/png');renderCurrent();say('اعمال شد.');
  };
  im.onerror=function(){say('پردازش تصویر انجام نشد.');};
  im.src=pages[current];
}
window.sfeAdjustImage=function(brightness,contrast){
  sfeProcessPixels(function(img){
    var d=img.data,b=Number(brightness)||0,c=Number(contrast)||0,f=(259*(c+255))/(255*(259-c));
    for(var i=0;i<d.length;i+=4){
      var r=f*(d[i]-128)+128+b,g=f*(d[i+1]-128)+128+b,bl=f*(d[i+2]-128)+128+b;
      d[i]=r<0?0:r>255?255:r;d[i+1]=g<0?0:g>255?255:g;d[i+2]=bl<0?0:bl>255?255:bl;
    }
  });
};
window.sfeFilterImage=function(mode){
  sfeProcessPixels(function(img){
    var d=img.data,w=img.width,h=img.height;
    if(mode==='gray'||mode==='invert'){
      for(var i=0;i<d.length;i+=4){
        if(mode==='gray'){var v=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];d[i]=d[i+1]=d[i+2]=v;}
        else{d[i]=255-d[i];d[i+1]=255-d[i+1];d[i+2]=255-d[i+2];}
      }
      return;
    }
    if(mode==='sharpen'){
      var copy=new Uint8ClampedArray(d);var k=[0,-1,0,-1,5,-1,0,-1,0];
      for(var y=1;y<h-1;y++)for(var x=1;x<w-1;x++)for(var ch=0;ch<3;ch++){
        var sum=0,ki=0;for(var ky=-1;ky<=1;ky++)for(var kx=-1;kx<=1;kx++){sum+=copy[((y+ky)*w+(x+kx))*4+ch]*k[ki++];}
        d[(y*w+x)*4+ch]=sum<0?0:sum>255?255:sum;
      }
    }
  });
};
window.sfeEnhanceScan=function(){
  sfeProcessPixels(function(img){
    var d=img.data,w=img.width,h=img.height,min=255,max=0;
    for(var i=0;i<d.length;i+=4){var v=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];if(v<min)min=v;if(v>max)max=v;}
    var range=Math.max(1,max-min);
    for(var j=0;j<d.length;j+=4){for(var c=0;c<3;c++){var nv=((d[j+c]-min)/range)*255;d[j+c]=nv<0?0:nv>255?255:nv;}}
    var copy=new Uint8ClampedArray(d);var k=[0,-1,0,-1,5,-1,0,-1,0];
    for(var y=1;y<h-1;y++)for(var x=1;x<w-1;x++)for(var ch=0;ch<3;ch++){
      var sum=0,ki=0;for(var ky=-1;ky<=1;ky++)for(var kx=-1;kx<=1;kx++){sum+=copy[((y+ky)*w+(x+kx))*4+ch]*k[ki++];}
      d[(y*w+x)*4+ch]=sum<0?0:sum>255?255:sum;
    }
  });
};
window.sfeExportWordAdvanced=function(){
  var t=(document.getElementById('sfe-ocr-text')&&document.getElementById('sfe-ocr-text').value)||'';
  if(!t.trim()){say('ابتدا OCR یا استخراج متن PDF را انجام دهید.');return;}
  var title=(sourceName||'سند')+'-متن';
  var html='<div dir="rtl" style="direction:rtl;text-align:right;font-family:Tahoma,Arial,sans-serif;line-height:1.9"><h2 style="text-align:center">'+String(title).replace(/</g,'')+'</h2><p style="white-space:pre-wrap">'+String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</p></div>';
  if(typeof window.downloadWordHtml==='function'){window.downloadWordHtml(title,html,false);say('فایل Word حرفه‌ای آماده شد.');return;}
  var blob=new Blob(['\ufeff<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"></head><body dir="rtl" style="direction:rtl;text-align:right;font-family:Tahoma">'+html+'</body></html>'],{type:'application/msword'});
  window.downloadFileBlob(blob,title+'.doc');
  say('فایل Word آماده شد.');
};
window.sfeOpenFromUrl=async function(url,name){
  try{
    if(!url){say('آدرس فایل موجود نیست');return;}
    window.openSchoolFileEditor();
    say('در حال بارگذاری فایل در ویرایشگر…');
    var res=await fetch(url);var blob=await res.blob();
    var file=new File([blob], name||'document.pdf',{type:blob.type||'application/octet-stream'});
    var dt=new DataTransfer();dt.items.add(file);input.files=dt.files;
    input.dispatchEvent(new Event('change'));
  }catch(e){say('بارگذاری در ویرایشگر ناموفق: '+(e.message||e));}
};
})();
