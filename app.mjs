import {channels,original,equation,validate,revision,estimate,pixels} from './model.mjs';
import {repository,credentials,verify,csv} from './storage.mjs';

const $ = id => document.getElementById(id);
const repo = repository(localStorage);
const fmt = value => value.toFixed(2);
const localTime = value => value ? new Date(value).toLocaleString('es-MX') : 'Configuración inicial';
const model = () => repo.read().models.at(-1);
let session = null, image = null, roi = null, result = null, loadSequence = 0;
const view = $('preview'), ctx = view.getContext('2d');
const crop = document.createElement('canvas');
const cropContext = crop.getContext('2d',{willReadFrequently:true});

function notice(message='') {
  $('status').textContent = message;
  $('status').hidden = !message;
}
function handle(element,event,action) {
  element.addEventListener(event,async e=>{
    try { await action(e); } catch(error) { notice(error.message); }
  });
}
function submit(id,action) {
  handle($(id),'submit',e=>{
    e.preventDefault();
    return action(e);
  });
}
function node(tag,value) {
  const el=document.createElement(tag);
  if (value!==undefined) el.textContent=value;
  return el;
}
function numbers(container,fields) {
  for (const [id,title] of fields) {
    const label=node('label',title), input=node('input');
    Object.assign(input,{id,type:'number',step:'any'});
    label.append(input);
    container.append(label);
  }
}

numbers($('coordinates'),[['x','X'],['y','Y'],['w','Ancho'],['h','Alto']]);
numbers($('coefficients'),['Intercepto',...channels].map((s,i)=>['c'+i,s]));
numbers($('statistics'),[['residual','Varianza residual'],['df','Grados de libertad'],['t','t crítico bilateral']]);
numbers($('domain'),channels.flatMap((s,i)=>[['min'+i,s+' mínimo'],['max'+i,s+' máximo']]));
numbers($('quality'),[['dark','Umbral oscuro'],['bright','Umbral claro'],['fraction','Fracción de píxeles (0 a 1)']]);
const covIds=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>'v'+i+j));
const vars=['Int.',...channels];
const matrix=node('div');
matrix.className='matrix';
numbers(matrix,covIds.flatMap((row,i)=>row.map((id,j)=>[id,vars[i]+' × '+vars[j]])));
$('matrix').append(matrix);

function syncROI() {
  for (const [key,v] of Object.entries(roi)) $(key).value=v;
  $('x').max=image.width-roi.w; $('y').max=image.height-roi.h;
  $('w').max=image.width-roi.x; $('h').max=image.height-roi.y;
}
function paint() {
  const sx=view.width/image.width, sy=view.height/image.height;
  const {x,y,w,h}=roi;
  ctx.drawImage(image,0,0,view.width,view.height);
  ctx.fillStyle='#0c221e76';
  ctx.fillRect(0,0,view.width,y*sy);
  ctx.fillRect(0,(y+h)*sy,view.width,view.height);
  ctx.fillRect(0,y*sy,x*sx,h*sy);
  ctx.fillRect((x+w)*sx,y*sy,view.width,h*sy);
  ctx.lineWidth=3;
  ctx.strokeStyle='#102b29'; ctx.strokeRect(x*sx,y*sy,w*sx,h*sy);
  ctx.lineWidth=1.5;
  ctx.strokeStyle='#baffdf'; ctx.strokeRect(x*sx,y*sy,w*sx,h*sy);
}
function clearResult() {
  result=null;
  $('value').textContent='—'; $('category').textContent='Sin medición';
  $('prediction').textContent='Intervalo de predicción no disponible';
  $('marker').hidden=true; $('intervalGraph').hidden=true; $('warnings').hidden=true;
  $('count').textContent='Región sin resultado';
  $('swatch').style.backgroundColor='';
  $('swatch').setAttribute('aria-label','Color promedio sin calcular');
  channels.forEach((_,i)=>$('rgb'+i).textContent='—');
  $('save').disabled=true;
}
function process() {
  if (!image) return;
  clearResult();
  const m=model(), {x,y,w,h}=roi;
  // Sample the original pixels. The visible canvas is only a scaled preview.
  crop.width=w; crop.height=h;
  try {
    cropContext.drawImage(image,x,y,w,h,0,0,w,h);
    const stats=pixels(cropContext.getImageData(0,0,w,h).data,m.quality);
    const predicted=estimate(stats.rgb,m), warnings=[];
    if (stats.dark>=m.quality.fraction) warnings.push('Posible subexposición. Revisa la iluminación de la región.');
    if (stats.bright>=m.quality.fraction) warnings.push('Posible sobreexposición. Revisa la iluminación de la región.');
    if (predicted.outside) warnings.push('El RGB medio está fuera del dominio de calibración.');
    if (predicted.outside===null) warnings.push('Dominio de calibración no configurado.');
    if (predicted.ambiguous) warnings.push('El intervalo abarca más de una categoría de pH.');
    if (predicted.ph<0 || predicted.ph>14) warnings.push('El pH estimado queda fuera de la escala gráfica de 0 a 14.');
    result={...stats,...predicted,modelId:m.id,version:m.version,warnings};
    renderResult();
  } catch (error) {
    notice('No se pudo analizar la región. '+error.message);
  } finally {
    crop.width=1; crop.height=1;
  }
}
function renderResult() {
  const {rgb,sd,n,ph,classification,interval,warnings}=result;
  $('value').textContent=fmt(ph);
  $('category').textContent=classification+' · referencia a 25 °C';
  $('marker').style.left=Math.max(0,Math.min(ph*100/14,100))+'%';
  $('marker').hidden=false;
  if (interval) {
    const [lo,hi]=interval;
    $('prediction').textContent='Intervalo de predicción al 95 %: ['+fmt(lo)+', '+fmt(hi)+']';
    const graph=$('intervalGraph'), min=Math.min(0,lo), max=Math.max(14,hi);
    const bar=graph.querySelector('span');
    bar.style.left=(lo-min)/(max-min)*100+'%';
    bar.style.width=(hi-lo)/(max-min)*100+'%';
    graph.querySelector('p').textContent='Escala del intervalo: '+fmt(min)+' a '+fmt(max);
    graph.hidden=false;
  }
  $('swatch').style.backgroundColor='rgb('+rgb.map(Math.round).join(',')+')';
  $('swatch').setAttribute('aria-label','Color promedio RGB '+rgb.map(fmt).join(', '));
  $('count').textContent=n.toLocaleString('es-MX')+' píxeles · media ± DE (0–255)';
  channels.forEach((_,i)=>$('rgb'+i).textContent=fmt(rgb[i])+' ± '+fmt(sd[i]));
  $('warnings').replaceChildren(...warnings.map(w=>node('li',w)));
  $('warnings').hidden=!warnings.length;
  $('save').disabled=false;
}
async function openImage(input) {
  const file=input.files[0]; input.value='';
  if (!file) return;
  const sequence=++loadSequence;
  notice('Abriendo fotografía…');
  let decoded;
  try {
    decoded=await createImageBitmap(file,{imageOrientation:'from-image'});
  } catch {
    const url=URL.createObjectURL(file);
    try {
      decoded=new Image(); decoded.src=url; await decoded.decode();
    } catch {
      throw new Error('No se pudo abrir la foto. Prueba con JPEG o PNG.');
    } finally { URL.revokeObjectURL(url); }
  }
  if (sequence!==loadSequence) { decoded.close?.(); return; }
  image?.close?.(); image=decoded;
  const scale=Math.min(1,960/Math.max(image.width,image.height));
  view.width=Math.max(1,Math.round(image.width*scale));
  view.height=Math.max(1,Math.round(image.height*scale));
  roi={x:Math.floor(image.width/4),y:Math.floor(image.height/4),
    w:Math.max(1,Math.round(image.width/2)),h:Math.max(1,Math.round(image.height/2))};
  $('placeholder').hidden=true; view.hidden=false; $('roi').hidden=false;
  notice(); syncROI(); paint(); process();
}
for (const id of ['gallery','camera']) handle($(id),'change',()=>openImage($(id)));
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
$('coordinates').addEventListener('change',e=>{
  const id=e.target.id, v=e.target.valueAsNumber;
  if (Number.isFinite(v)) roi[id]=Math.round(clamp(v,['x','y'].includes(id)?0:1,Number(e.target.max)));
  notice(); syncROI(); paint(); process();
});
let anchor=null;
function pointer(e) {
  const b=view.getBoundingClientRect();
  return [clamp(Math.round((e.clientX-b.left)*image.width/b.width),0,image.width),
    clamp(Math.round((e.clientY-b.top)*image.height/b.height),0,image.height)];
}
view.addEventListener('pointerdown',e=>{
  if (!e.isPrimary || e.button!==0) return;
  view.setPointerCapture(e.pointerId);
  anchor=pointer(e);
  $('save').disabled=true;
});
function drag(e) {
  if (!anchor || !e.isPrimary) return;
  const [a,b]=anchor, [c,d]=pointer(e);
  roi={x:Math.min(a,c,image.width-1),y:Math.min(b,d,image.height-1),
    w:Math.max(1,Math.abs(a-c)),h:Math.max(1,Math.abs(b-d))};
  syncROI(); paint();
}
view.addEventListener('pointermove',drag);
for (const event of ['pointerup','pointercancel','lostpointercapture']) view.addEventListener(event,e=>{
  if (!anchor || !e.isPrimary) return;
  if (event==='pointerup') drag(e);
  anchor=null; notice(); process();
});

async function transaction(key,fn) {
  if (navigator.locks) return navigator.locks.request(key,fn);
  return fn();
}
async function mutate(fn) {
  await transaction(repo.key,()=>{
    const state=repo.read();
    fn(state);
    repo.write(state);
  });
}
handle($('save'),'click',async ()=>{
  if (!result || $('save').disabled) return;
  const row={...result,id:crypto.randomUUID(),date:new Date().toISOString(),
    sample:$('sample').value.trim()};
  $('save').disabled=true;
  try {
    await mutate(s=>s.records.unshift(row));
    notice('Medición guardada.');
  } finally { $('save').disabled=!result; }
});
function download(name,data,type) {
  const url=URL.createObjectURL(new Blob([data],{type}));
  const link=node('a'); link.href=url; link.download=name; document.body.append(link);
  link.click(); link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}
handle($('exportCSV'),'click',()=>download('mediciones-ph.csv',csv(repo.read().records),'text/csv;charset=utf-8'));
function records() {
  const rows=repo.read().records, container=$('records');
  $('exportCSV').disabled=!rows.length;
  if (!rows.length) { container.replaceChildren(node('p','Aún no hay mediciones guardadas.')); return; }
  const wrap=node('div'), table=node('table'), head=node('thead'), h=node('tr'), body=node('tbody');
  wrap.className='scroll';
  for (const title of ['Muestra y fecha','RGB medio ± DE','pH y clase','IP 95 %','Modelo','Acciones']) h.append(node('th',title));
  head.append(h);
  for (const r of rows) {
    const tr=node('tr');
    for (const val of [(r.sample || 'Sin identificador')+' · '+localTime(r.date),
      r.rgb.map((v,i)=>fmt(v)+' ± '+fmt(r.sd[i])).join(' / '),fmt(r.ph)+' · '+r.classification,
      r.interval?.map(fmt).join(' a ') ?? 'No disponible',r.modelId+' v'+r.version]) tr.append(node('td',val));
    if (r.warnings.length) {
      const detail=node('details'), ul=node('ul');
      ul.append(...r.warnings.map(w=>node('li',w)));
      detail.append(node('summary','Avisos'),ul); tr.children[2].append(detail);
    }
    const cell=node('td'), del=node('button','Eliminar');
    handle(del,'click',async ()=>{
      if (!confirm('¿Eliminar esta medición del historial local?')) return;
      await mutate(s=>{s.records=s.records.filter(item=>item.id!==r.id);});
      records(); notice('Medición eliminada.');
    });
    cell.append(del); tr.append(cell); body.append(tr);
  }
  table.append(head,body);wrap.append(table);container.replaceChildren(wrap);
}

function describe(m) {
  const u=m.uncertainty;
  return [
    equation(m),
    'Actualización: '+localTime(m.updated),
    'Dominio: '+(m.domain ? m.domain.map((p,i)=>channels[i]+' ['+p.join(', ')+']').join(' · ') : 'Sin configurar'),
    u ? 'Varianza residual: '+u.residual+' · gl: '+u.df+' · t: '+u.t : 'Intervalo de predicción no disponible',
    ...(u ? ['Covarianza (intercepto, R, G, B):',...u.cov.map(r=>r.join('   '))] : []),
    `Exposición: oscuro ≤ ${m.quality.dark} · claro ≥ ${m.quality.bright} · fracción ≥ ${m.quality.fraction}`,
    ...(m.notes ? ['Observaciones: '+m.notes] : [])
  ].join('\n');
}
function modelInfo() {
  const m=model();
  $('modelInfo').replaceChildren(node('h2',m.id+' · versión '+m.version),node('pre',describe(m)));
}
function versions() {
  $('versions').replaceChildren(...repo.read().models.reverse().map(m=>{
    const d=node('details');
    d.append(node('summary',m.id+' v'+m.version+' · '+localTime(m.updated)),node('pre',describe(m)));
    return d;
  }));
}

let editingVersion;
const coefficientIds=Array.from({length:4},(_,i)=>'c'+i);
const domainIds=channels.map((_,i)=>['min'+i,'max'+i]);
const statisticIds=['residual','df','t'];
const qualityIds=['dark','bright','fraction'];
const setNumbers=(ids,values)=>ids.forEach((id,i)=>$(id).value=values?.[i] ?? '');
const readNumbers=ids=>ids.map(id=>$(id).valueAsNumber);
function previewEquation() {
  const coefficients=readNumbers(coefficientIds);
  $('equationPreview').textContent=coefficients.every(Number.isFinite)?equation({coefficients}):'Introduce los cuatro coeficientes para previsualizar la ecuación.';
}
function fill(m) {
  setNumbers(coefficientIds,m.coefficients);
  setNumbers(statisticIds,statisticIds.map(id=>m.uncertainty?.[id]));
  covIds.forEach((row,i)=>setNumbers(row,m.uncertainty?.cov[i]));
  domainIds.forEach((row,i)=>setNumbers(row,m.domain?.[i]));
  setNumbers(qualityIds,qualityIds.map(id=>m.quality[id]));
  $('notes').value=m.notes;
  $('newFit').checked=false;
  previewEquation();
}
function readDraft() {
  const any=ids=>ids.some(id=>$(id).value !== '' || $(id).validity.badInput);
  const uncertainty=any([...statisticIds,...covIds.flat()]) ? {
    ...Object.fromEntries(statisticIds.map(id=>[id,$(id).valueAsNumber])),
    cov:covIds.map(readNumbers)
  } : null;
  return {coefficients:readNumbers(coefficientIds),uncertainty,
    domain:any(domainIds.flat()) ? domainIds.map(readNumbers) : null,
    quality:Object.fromEntries(qualityIds.map(id=>[id,$(id).valueAsNumber])),
    notes:$('notes').value};
}
function authorize() {
  if (!session || session!==JSON.stringify(repo.credentials())) throw new Error('Abre una sesión de administración.');
}
function renderAdmin() {
  const saved=repo.credentials();
  $('authCard').hidden=!!session; $('adminContent').hidden=!session;
  if (session) {
    const m=model(); editingVersion=m.version; fill(m); versions(); return;
  }
  $('authTitle').textContent=saved ? 'Acceso de administrador':'Configurar contraseña de administrador';
  $('confirmLabel').hidden=!!saved; $('confirmPassword').required=!saved;
  $('password').autocomplete=saved?'current-password':'new-password';
  $('password').minLength=saved?0:10;
}
submit('authForm',async ()=>{
  const pass=$('password').value, saved=repo.credentials();
  const snapshot=JSON.stringify(saved);
  if (!saved && pass!==$('confirmPassword').value) throw new Error('Las contraseñas deben coincidir.');
  const data=saved ?? await credentials(pass);
  if (saved && !await verify(pass,saved)) throw new Error('Contraseña incorrecta.');
  await transaction(repo.auth,()=>{
    if (JSON.stringify(repo.credentials())!==snapshot) throw new Error('La contraseña cambió. Inténtalo de nuevo.');
    if (!saved) repo.saveCredentials(data);
    session=JSON.stringify(data);
  });
  $('authForm').reset(); renderAdmin(); notice();
});
handle($('lock'),'click',()=>{session=null;renderAdmin();notice('Sesión cerrada.');});
submit('changePassword',async ()=>{
  authorize();
  const current=session, pass=$('newPassword').value;
  if (pass!==$('repeatPassword').value) throw new Error('Las contraseñas nuevas deben coincidir.');
  if (!await verify($('oldPassword').value,JSON.parse(current))) throw new Error('La contraseña actual es incorrecta.');
  const data=await credentials(pass);
  await transaction(repo.auth,()=>{
    authorize();
    if (session!==current) throw new Error('La sesión cambió. Inténtalo de nuevo.');
    repo.saveCredentials(data); session=JSON.stringify(data);
  });
  $('changePassword').reset(); notice('Contraseña actualizada.');
});
$('coefficients').addEventListener('input',()=>{$('newFit').checked=false;previewEquation();});
async function saveModel(draft,newFit) {
  let saved;
  await mutate(state=>{
    authorize();
    const current=state.models.at(-1);
    if (current.version!==editingVersion) throw new Error('El modelo cambió en otra pestaña. Vuelve a abrir Administración.');
    saved=revision(current,draft,newFit);
    state.models.push(saved);
  });
  renderAdmin(); modelInfo();
  notice('Versión '+saved.version+' guardada.'+(saved.uncertainty?'':' Intervalo de predicción no disponible.'));
  process();
}
submit('settings',()=>saveModel(readDraft(),$('newFit').checked));
handle($('restore'),'click',async ()=>{
  authorize();
  if (confirm('¿Crear una nueva versión con la configuración original?')) await saveModel(original,false);
});
handle($('exportJSON'),'click',()=>{
  authorize();
  const m=model();
  download('modelo-'+m.id+'-v'+m.version+'.json',JSON.stringify({schema:1,model:m},null,2),'application/json');
});
handle($('importJSON'),'change',async ()=>{
  const file=$('importJSON').files[0]; $('importJSON').value='';
  if (!file) return;
  authorize();
  if (file.size>100000) throw new Error('El archivo JSON supera los 100 KB.');
  const data=JSON.parse(await file.text());
  authorize();
  if (data?.schema!==1) throw new Error('Usa un JSON con schema 1.');
  validate(data.model); fill(data.model);
  notice('Configuración cargada. Revisa la ecuación y guarda para crear una versión.');
});

const sections=['medicion','historial','modelo','admin'];
function route() {
  const requested=location.hash.slice(1);
  const page=sections.includes(requested)?requested:sections[0];
  for (const id of sections) {
    $(id).hidden=id!==page;
    const link=document.querySelector(`a[href="#${id}"]`);
    if (id===page) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
  }
  if (page==='historial') records();
  if (page==='modelo') modelInfo();
  if (page==='admin') renderAdmin();
}
window.addEventListener('hashchange',()=>{notice();route();});
window.addEventListener('storage',e=>{
  if (e.key===null || e.key===repo.auth) {
    session=null;
    if (!$('admin').hidden) renderAdmin();
  }
  if (e.key===null || e.key===repo.key) {
    if (!$('historial').hidden) records();
    if (!$('modelo').hidden) modelInfo();
    if (result && result.version!==model().version) process();
  }
});
const connection=()=>$('connection').textContent=navigator.onLine?'En línea':'Sin conexión';
for (const event of ['online','offline']) window.addEventListener(event,connection);
connection();route();

let installPrompt;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;$('install').hidden=false;});
handle($('install'),'click',async ()=>{
  if (installPrompt) await installPrompt.prompt();
  installPrompt=null; $('install').hidden=true;
});
window.addEventListener('appinstalled',()=>$('install').hidden=true);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready)
    .then(()=>$('offline').textContent='Disponible sin conexión')
    .catch(()=>$('offline').textContent='Caché sin conexión no disponible');
}
