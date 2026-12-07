// Jimmy-Kugel in 3D: Klarglas mit eisblauem Inneren wie in der Web-App (Rand-Licht, Wirbel-Glühen, Glanzpunkt).
// Pegel (0..1) verformt die Oberfläche per Noise und federt zurück. Darunter ein Untertitel (Canvas-Textur).
import * as THREE from 'three';

const NOISE = `
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
 vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;
 vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
 i=mod289(i);vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
 float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
 vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
 vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
 vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
 vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
 vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;
 return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));}`;

const VS = `uniform float uZeit;uniform float uPegel;uniform float uAtem;
varying vec3 vN;varying vec3 vPos;varying vec3 vObj;
${NOISE}
float verf(vec3 p){
 float n=snoise(p*1.8+vec3(0.,uZeit*.9,uZeit*.4))*.6+snoise(p*3.7-vec3(uZeit*1.3,0.,uZeit*.7))*.4;
 return n*uPegel*.15+sin(uZeit*1.6)*.012*uAtem;}
void main(){
 vec3 p=normalize(position);
 float d=verf(p);
 vec3 pos=p*(1.+d);
 // Normale aus Nachbarpunkten (verformte Oberfläche)
 vec3 t=normalize(cross(p,abs(p.y)<.99?vec3(0.,1.,0.):vec3(1.,0.,0.)));vec3 b=cross(p,t);float e=.04;
 vec3 pa=normalize(p+t*e);vec3 pb=normalize(p+b*e);
 vec3 A=pa*(1.+verf(pa))-pos;vec3 B=pb*(1.+verf(pb))-pos;
 vec3 n=normalize(cross(A,B));if(dot(n,p)<0.)n=-n;
 vObj=p;
 vec4 w=modelMatrix*vec4(pos,1.);vPos=w.xyz;vN=normalize(mat3(modelMatrix)*n);
 gl_Position=projectionMatrix*viewMatrix*w;}`;

const FS = `uniform float uZeit;uniform float uPegel;uniform float uGluehen;uniform vec3 uLicht;
varying vec3 vN;varying vec3 vPos;varying vec3 vObj;
const vec3 ICE=vec3(.61,.86,1.);
${NOISE}
void main(){
 vec3 V=normalize(cameraPosition-vPos);vec3 N=normalize(vN);if(!gl_FrontFacing)N=-N;
 float nv=clamp(dot(N,V),0.,1.);
 float rand=pow(1.-nv,2.6);
 vec3 L=normalize(uLicht);float f=dot(N,L);
 // Wirbel innen (wie Web-App: atan/radius-Noise, zeitlich laufend)
 float sw=snoise(vObj*2.2+vec3(uZeit*.5,-uZeit*.9,uZeit*.3))*.6+snoise(vObj*4.5+uZeit*.3)*.4;
 float lv=uGluehen;
 float kern=pow(nv,2.2)*(.55+.6*sw)*lv;
 vec3 col=ICE*kern*.75+ICE*.05*lv;
 col+=rand*(.10+.55*max(f,0.))*mix(vec3(1.),ICE,.35);
 // Glanzpunkt
 vec3 H=normalize(L+V);col+=pow(max(dot(N,H),0.),90.)*.9+pow(max(dot(N,H),0.),12.)*.08;
 // Gegenlicht unten eisblau
 col+=rand*max(-f,0.)*.25*ICE;
 col+=ICE*uPegel*.35*(.4+.6*rand);
 float a=clamp(.10+rand*.75+kern*.45+uPegel*.15,0.,1.);
 gl_FragColor=vec4(col,a);}`;

export function erstelleKugel(radius = 0.085) {
  const uni = { uZeit: { value: 0 }, uPegel: { value: 0 }, uAtem: { value: 1 }, uGluehen: { value: 0.6 }, uLicht: { value: new THREE.Vector3(-0.4, 0.9, 0.5) } };
  const mat = new THREE.ShaderMaterial({ uniforms: uni, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const kugel = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 6), mat);
  kugel.scale.setScalar(radius);
  kugel.name = 'jimmy-kugel';
  kugel.renderOrder = 10;
  // Weicher Schein drumherum (Sprite)
  const sc = document.createElement('canvas'); sc.width = sc.height = 128;
  const g = sc.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(156,220,255,.35)'); gr.addColorStop(.45, 'rgba(156,220,255,.10)'); gr.addColorStop(1, 'rgba(156,220,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const schein = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  schein.scale.setScalar(radius * 5.5);
  schein.renderOrder = 9;

  const halter = new THREE.Group();
  halter.add(schein, kugel);

  // Untertitel
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
  const cx = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const titel = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.11), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  titel.position.set(0, -radius - 0.09, 0);
  titel.renderOrder = 11;
  halter.add(titel);
  let titelText = '', titelArt = '';

  function zeichneTitel() {
    cx.clearRect(0, 0, 1024, 256);
    titel.visible = !!titelText;
    if (!titelText) { tex.needsUpdate = true; return; }
    cx.font = '500 44px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    // Zeilen umbrechen (max 3), vom Ende her (neuester Text sichtbar)
    const woerter = titelText.split(/\s+/); const zeilen = []; let z = '';
    for (const w of woerter) { const t = z ? z + ' ' + w : w; if (cx.measureText(t).width > 940 && z) { zeilen.push(z); z = w; } else z = t; }
    if (z) zeilen.push(z);
    const sicht = zeilen.slice(-3);
    const h = sicht.length * 56 + 40, y0 = (256 - h) / 2;
    const breite = Math.min(1000, Math.max(...sicht.map((s) => cx.measureText(s).width)) + 64), x0 = (1024 - breite) / 2;
    cx.fillStyle = 'rgba(8,10,12,.62)'; rund(cx, x0, y0, breite, h, 34); cx.fill();
    cx.strokeStyle = 'rgba(220,243,255,.28)'; cx.lineWidth = 2; cx.stroke();
    cx.fillStyle = titelArt === 'lias' ? 'rgba(220,243,255,.78)' : '#f3f6f9';
    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    sicht.forEach((s, i) => cx.fillText(s, 512, y0 + 20 + 28 + i * 56));
    tex.needsUpdate = true;
  }
  zeichneTitel();

  // Feder für den Pegel (schnell rauf, federt zurück)
  let pegel = 0, v = 0, ziel = 0;
  const api = {
    objekt: halter, kugel, titel, uniforms: uni,
    // art: 'lias' (erkannt) | 'jimmy' | 'status'
    untertitel(text, art = 'jimmy') { const t = String(text || '').trim(); if (t === titelText && art === titelArt) return; titelText = t; titelArt = art; zeichneTitel(); },
    get untertitelText() { return titelText; },
    setzePegel(x) { ziel = Math.max(0, Math.min(1, x)); },
    setzeGluehen(x) { uni.uGluehen.value = x; },
    update(dt, zeit, kamera) {
      // Feder: k=170, d=13
      const k = 170, d = 13;
      v += (ziel - pegel) * k * dt - v * d * dt;
      pegel += v * dt;
      if (pegel < 0) { pegel = 0; v = Math.max(v, 0); }
      uni.uPegel.value = pegel; uni.uZeit.value = zeit;
      if (kamera) titel.quaternion.copy(halter.quaternion).invert().multiply(kamera.quaternion);
    },
    get pegel() { return pegel; },
  };
  return api;
}

export function rund(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
