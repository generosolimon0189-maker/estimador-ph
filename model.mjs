export const channels = ['R', 'G', 'B'];
export const original = {
  id: 'ph-rgb', version: 1, updated: '2026-12-09T06:00:00.000Z', notes: 'Ecuación inicial proporcionada.',
  coefficients: [4.94796, -0.03366, 0.09816, -0.02615],
  uncertainty: null, domain: null,
  quality: { dark: 20, bright: 235, fraction: 0.3 }
};

export function equation(m) {
  return 'pH = ' + m.coefficients[0] + m.coefficients.slice(1).map((b,i) =>
    ` ${b < 0 ? '−' : '+'} ${Math.abs(b)} × ${channels[i]}`).join('');
}

const list = (a,n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
const inside = (x,lo,hi) => Number.isFinite(x) && x >= lo && x <= hi;
const require = (test,message) => { if (!test) throw new Error(message); };

// Regularized incomplete beta via continued fraction, for checking t from R.
function betaFraction(a,b,x) {
  const safe = v => Math.abs(v) < 1e-30 ? 1e-30 : v;
  let c = 1, d = 1 / safe(1 - (a+b)*x/(a+1)), h = d;
  for (let j=1;j<=400;j++) {
    for (const q of [j*(b-j)*x/((a+2*j-1)*(a+2*j)),
      -(a+j)*(a+b+j)*x/((a+2*j)*(a+2*j+1))]) {
      d = 1 / safe(1+q*d); c = safe(1+q/c);
      h *= d*c;
    }
    if (Math.abs(d*c-1) < 1e-13) return h;
  }
  return NaN;
}
function tail(t,df) {
  const a = df/2, b = 0.5;
  const y = t*t/(df+t*t), x = 1-y;
  // log Γ(a+½)/Γ(a), shifted to a stable asymptotic region.
  let z = a, ratio = 0;
  while (z < 16) { ratio += Math.log(z/(z+0.5)); z++; }
  ratio += 0.5*Math.log(z)-1/(8*z)+1/(192*z**3)-1/(640*z**5);
  const front = Math.exp(ratio-0.5*Math.log(Math.PI)+a*Math.log1p(-y)+b*Math.log(y));
  return 0.5*(x < (a+1)/(a+b+2) ? front*betaFraction(a,b,x)/a :
    1-front*betaFraction(b,a,y)/b);
}

export function validate(m) {
  require(list(m?.coefficients,4) && m.coefficients.every(v => Math.abs(v) <= Number.MAX_VALUE/1024), 'Introduce cuatro coeficientes numéricos válidos.');
  require(typeof m.notes === 'string' && m.notes.length <= 2000, 'Las observaciones admiten hasta 2000 caracteres.');
  require(m.domain === null || (Array.isArray(m.domain) && m.domain.length === 3 &&
    m.domain.every(p => list(p,2) && inside(p[0],0,p[1]) && p[1]<=255)), 'Dominio inválido. Usa tres pares [mínimo, máximo] entre 0 y 255.');
  const q = m.quality;
  require(q && inside(q.dark,0,255) && inside(q.bright,0,255) && q.dark < q.bright &&
    inside(q.fraction,Number.EPSILON,1), 'Umbrales de exposición inválidos.');
  const u = m.uncertainty;
  if (u === null) return m;
  require(u && inside(u.residual,0,Number.MAX_VALUE/1e6) &&
    Number.isSafeInteger(u.df) && u.df > 0 && inside(u.t,1.95,13) &&
    Math.abs(tail(u.t,u.df)-0.025) < 5e-6, 'Revisa la varianza, los grados de libertad y qt(0.975, gl). Usa el valor t con al menos cinco decimales.');
  const v = u.cov;
  require(Array.isArray(v) && v.length===4 && v.every(row=>list(row,4)), 'La matriz debe ser de 4 × 4.');
  const norm = Math.max(...v.flat().map(Math.abs));
  require(norm <= Number.MAX_VALUE/1e6 && (u.residual !== 0 || norm === 0),
    'La matriz y la varianza residual son incompatibles.');
  // LDLᵀ on the normalized symmetric matrix, accepting numerical zero pivots.
  if (norm) {
    const l = Array.from({length:4},()=>Array(4).fill(0)), d = [];
    for (let i=0;i<4;i++) {
      for (let j=0;j<=i;j++) {
        require(Math.abs(v[i][j]/norm-v[j][i]/norm)<1e-12, 'La matriz debe ser simétrica.');
        let s = (v[i][j]/norm+v[j][i]/norm)/2;
        for (let k=0;k<j;k++) s -= l[i][k]*d[k]*l[j][k];
        if (i===j) {
          require(s>=-1e-12, 'La matriz debe ser semidefinida positiva.');
          d[i]=Math.max(0,s);
        } else if (d[j] > 0) l[i][j]=s/d[j];
        else require(Math.abs(s)<1e-12, 'La matriz debe ser semidefinida positiva.');
      }
    }
  }
  return m;
}

export function revision(current, draft, newFit, now = new Date().toISOString()) {
  const changed = draft.coefficients.some((b,i)=>b!==current.coefficients[i]);
  const previous = current.uncertainty;
  const proposed = draft.uncertainty;
  const sameUncertainty = previous && proposed && previous.df===proposed.df &&
    previous.t===proposed.t && previous.residual===proposed.residual &&
    JSON.stringify(previous.cov)===JSON.stringify(proposed.cov);
  const uncertainty = changed && (!newFit || sameUncertainty) ? null : proposed;
  // Store a canonical configuration, discarding unrelated import fields.
  return validate({
    id: current.id, version: current.version+1, updated: now, notes: draft.notes,
    coefficients: [...draft.coefficients], domain: draft.domain?.map(row=>[...row]) ?? null,
    quality: { dark:draft.quality.dark, bright:draft.quality.bright, fraction:draft.quality.fraction },
    uncertainty: uncertainty === null ? null : {
      cov: uncertainty.cov.map(row=>[...row]), residual: uncertainty.residual, df: uncertainty.df, t: uncertainty.t
    }
  });
}

const classify = p => p < 7 ? 'Ácido' : p > 7 ? 'Alcalino' : 'Neutro';
export function estimate(rgb,m) {
  const x = [1,...rgb];
  const ph = m.coefficients.reduce((s,b,i)=>s+b*x[i],0);
  const u = m.uncertainty;
  let interval = null;
  if (u) {
    const variance = u.cov.reduce((sum,row,i)=>
      sum + row.reduce((s,v,j)=>s+x[i]*v*x[j],0),0);
    const radius = u.t * Math.sqrt(u.residual+Math.max(0,variance));
    interval = [ph-radius,ph+radius];
  }
  return { ph, classification: classify(ph), interval,
    ambiguous: !!interval && classify(interval[0]) !== classify(interval[1]),
    outside: m.domain ? rgb.some((v,i)=>!inside(v,...m.domain[i])) : null };
}

// Welford's method gives the population standard deviation over ROI pixels.
export function pixels(data,quality) {
  const rgb = [0,0,0], m2 = [0,0,0];
  let n=0, dark=0, bright=0;
  for (let p=0;p<data.length;p+=4) {
    if (data[p+3]===0) continue;
    n++;
    for (let c=0;c<3;c++) {
      const delta=data[p+c]-rgb[c];
      rgb[c]+=delta/n;
      m2[c]+=delta*(data[p+c]-rgb[c]);
    }
    const y=0.2126*data[p]+0.7152*data[p+1]+0.0722*data[p+2];
    if (y <= quality.dark) dark++;
    if (y >= quality.bright) bright++;
  }
  require(n>0,'La región no contiene píxeles visibles.');
  return { rgb, sd:m2.map(v=>Math.sqrt(Math.max(0,v/n))), n, dark:dark/n, bright:bright/n };
}