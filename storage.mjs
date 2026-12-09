import {original} from './model.mjs';

export function repository(storage, prefix = 'estimador-ph') {
  const key = prefix+':data', auth = prefix+':auth';
  return {
    key, auth,
    read: () => JSON.parse(storage.getItem(key)) ?? {models:[JSON.parse(JSON.stringify(original))], records:[]},
    write: state => storage.setItem(key, JSON.stringify(state)),
    credentials: () => JSON.parse(storage.getItem(auth)),
    saveCredentials: data => storage.setItem(auth, JSON.stringify(data))
  };
}

async function digest(password,salt) {
  const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
  const hash = await crypto.subtle.deriveBits({
    name:'PBKDF2',hash:'SHA-256',salt:new Uint8Array(salt),iterations:600000
  },key,256);
  return [...new Uint8Array(hash)];
}

export async function credentials(password) {
  if (password.length < 10) throw new Error('Usa al menos 10 caracteres.');
  const salt = [...crypto.getRandomValues(new Uint8Array(16))];
  return {salt, hash:await digest(password,salt)};
}
export async function verify(password, saved) {
  if (!saved) return false;
  const hash = await digest(password,saved.salt);
  return hash.reduce((diff,v,i)=>diff | (v ^ saved.hash[i]),0) === 0;
}

export function csv(records) {
  const header = 'muestra,fecha_iso,R,G,B,DE_R,DE_G,DE_B,pixeles,pH_estimado,clasificacion,IP95_inferior,IP95_superior,model_id,version,avisos';
  const cell = v => {
    let s = String(v ?? '');
    if (typeof v === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s)) s = "'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  return '\uFEFF'+[header,...records.map(r=>[
    r.sample,r.date,...r.rgb,...r.sd,r.n,r.ph,r.classification,
    r.interval?.[0],r.interval?.[1],r.modelId,r.version,r.warnings.join(' | ')
  ].map(cell).join(','))].join('\r\n')+'\r\n';
}