// Programas que corren en la gráfica del móvil.

export const VERT = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`;

// Reducción de ruido: filtro por escalas que respeta los bordes.
export const DENOISE = `#version 300 es
precision highp float;
uniform sampler2D uT; uniform int uStep; uniform bool uFirst,uLast; uniform float uSy,uSc;
out vec4 o;
vec3 fwd(vec3 c){ c=sqrt(max(c,0.)); float y=dot(c,vec3(.2627,.678,.0593)); return vec3(y,c.r-y,c.b-y); }
vec3 inv(vec3 v){ float r=v.x+v.y,b=v.x+v.z,g=(v.x-.2627*r-.0593*b)/.678; vec3 c=max(vec3(r,g,b),0.); return c*c; }
ivec2 p,m;
vec4 at(int i,int j){ vec4 s=texelFetch(uT,clamp(p+ivec2(i,j)*uStep,ivec2(0),m),0); return uFirst?vec4(fwd(s.rgb),0.):s; }
void main(){
  p=ivec2(gl_FragCoord.xy); m=textureSize(uT,0)-1;
  vec4 q=at(0,0); vec3 g=vec3(0.); float y2=0.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++)g+=at(i,j).rgb; g/=9.;
  float y=0.; vec2 sc=vec2(0.); float wc=0.;
  const float k[3]=float[3](.375,.25,.0625);
  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){
    vec3 s=at(i,j).rgb; float h=k[abs(i)]*k[abs(j)]; y+=h*s.x; y2+=h*s.x*s.x;
    // el color se alisa solo entre vecinos de tono y brillo parecidos
    vec2 dc=s.yz-mix(q.yz,g.yz,.7); float b=h*exp(-dot(dc,dc)/(uSc*uSc+1e-9)-(s.x-g.x)*(s.x-g.x)/(uSc*uSc*1.5+1e-9));
    sc+=b*s.yz; wc+=b;
  }
  // luminosidad: se separa el detalle de esta escala y se descarta lo que, en su entorno, no supera al ruido
  float d=q.x-y, a=q.a; if(uSy>0.){ float e=max(y2-y*y,0.); d*=max(0.,1.-uSy*uSy/(e+1e-12)); }
  vec3 r=vec3(y,uSc>0.&&wc>1e-4?sc/wc:q.yz); a+=d;
  o=uLast?vec4(inv(vec3(r.x+a,r.yz)),1.):vec4(r,a);
}`;

export const MAXM = 8;

export const main = (deep) => `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray;
#define MAXM ${MAXM}
${deep ? '#define DEEP\nout highp uvec4 o;' : 'out vec4 o;'}
uniform vec2 uA,uB;                 // píxel de pantalla -> posición en el encuadre
uniform mat3 uH; uniform float uK; uniform vec2 uS; uniform vec3 uCA;
uniform sampler2D uBase,uMaps,uHaze,uCurve,uMix; uniform sampler2DArray uBrush;
uniform vec4 uReg; uniform vec2 uTx; uniform float uFoot,uPx;
uniform mat3 uWB,uRGB; uniform vec3 uAir; uniform bool uRaw,uBW;
uniform float uEV0,uSat0; uniform vec3 uFilm; uniform float uXw;
uniform float uExp,uCon,uHi,uSh,uWh,uBl,uTex,uCla,uDeh,uVib,uSat;
uniform float uShp,uShpR,uShpM,uNz,uVig,uVigF,uGrain,uGrainS,uLensV; uniform vec2 uOut;
uniform vec3 uG0,uG1,uG2,uG3; uniform float uBal;
uniform int uMN,uShow; uniform bool uClip;
uniform ivec4 uMt[MAXM]; uniform vec4 uMg[MAXM],uMh[MAXM],uMr[MAXM],uMa[MAXM],uMb[MAXM],uMc[MAXM];
uniform vec2 uAsp;
const vec3 LW=vec3(.2627,.678,.0593);

vec2 src(vec2 uv,float k){ vec3 p=uH*vec3(uv,1.); vec2 c=p.xy/p.z; c*=k*(1.+uK*dot(c,c)); return c*uS+.5; }
vec3 tx(vec2 s){ return textureLod(uBase,(s-uReg.xy)/uReg.zw,0.).rgb; }
vec3 area(vec2 s){
  if(uFoot<1.25) return tx(s);
  vec2 d=uTx*uFoot*.25;
  return .25*(tx(s+vec2(d.x*.5,d.y*1.2))+tx(s+vec2(-d.x*1.2,d.y*.5))+tx(s+vec2(-d.x*.5,-d.y*1.2))+tx(s+vec2(d.x*1.2,-d.y*.5)));
}
float sq(vec2 s){ return sqrt(max(dot(tx(s),LW),0.)); }
vec3 oe(vec3 c){ c=clamp(c,0.,1.); return mix(1.055*pow(c,vec3(1./2.4))-.055,12.92*c,vec3(lessThanEqual(c,vec3(.0031308)))); }
vec3 od(vec3 e){ return mix(pow((e+.055)/1.055,vec3(2.4)),e/12.92,vec3(lessThanEqual(e,vec3(.04045)))); }
vec3 cbr(vec3 v){ return sign(v)*pow(abs(v),vec3(1./3.)); }
vec3 lab(vec3 c){
  vec3 l=cbr(mat3(.4122214708,.2119034982,.0883024619,.5363325363,.6806995451,.2817188376,.0514459929,.1073969566,.6299787005)*c);
  return mat3(.2104542553,1.9779984951,.0259040371,.793617785,-2.428592205,.7827717662,-.0040720468,.4505937099,-.808675766)*l;
}
vec3 unlab(vec3 v){
  vec3 l=mat3(1.,1.,1.,.3963377774,-.1055613458,-.0894841775,.2158037573,-.0638541728,-1.291485548)*v; l=l*l*l;
  return mat3(4.0767416621,-1.2684380046,-.0041960863,-3.3077115913,2.6097574011,-.7034186147,.2309699292,-.3413193965,1.707614701)*l;
}
vec3 gamut(vec3 c){
  float y=clamp(dot(c,vec3(.2126,.7152,.0722)),0.,1.), mn=min(c.r,min(c.g,c.b)), mx=max(c.r,max(c.g,c.b));
  if(mn<0.) c=y+(c-y)*(y/(y-mn)); mx=max(c.r,max(c.g,c.b));
  if(mx>1.) c=y+(c-y)*((1.-y)/max(mx-y,1e-5));
  return clamp(c,0.,1.);
}
float filmf(float x){
  if(uRaw){ float y=pow(max(x,0.),uFilm.x); return min(uFilm.z*y/(y+uFilm.y),1.); }
  if(x<=.5) return max(x,0.); float s=max((uXw-.5)/.5,1.), t=(x-.5)/(uXw-.5); return min(.5+.5*(s*t/(1.+(s-1.)*t)),1.);
}
vec3 tone(vec3 c){ float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b)),a=filmf(mx),b=filmf(mn); return mx-mn>1e-6?b+(c-mn)*((a-b)/(mx-mn)):vec3(a); }
float sp(float x){ return log2(1.+exp2(clamp(x*1.5,-20.,20.)))/1.5; }
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+1.),f.x),f.y)-.5; }

float mask(int i,vec2 s,vec3 L0,float t){
  int ty=uMt[i].x; float m=1.; vec2 P=s*uAsp;
  if(ty==0) m=texture(uBrush,vec3(s,float(i))).r;
  else if(ty==1){ vec2 a=uMg[i].xy*uAsp,b=uMg[i].zw*uAsp,d=b-a; m=1.-smoothstep(0.,1.,dot(P-a,d)/max(dot(d,d),1e-7)); }
  else if(ty==2){ vec2 q=P-uMg[i].xy*uAsp; float c=cos(uMh[i].x),n=sin(uMh[i].x); q=vec2(c*q.x+n*q.y,-n*q.x+c*q.y)/max(uMg[i].zw,vec2(1e-4)); m=1.-smoothstep(1.-uMh[i].y,1.0001,length(q)); }
  else if(ty==3){ vec2 d=L0.yz-uMg[i].yz; float l=(L0.x-uMg[i].x)*.35, k=uMh[i].x; m=exp(-(dot(d,d)+l*l)/(k*k)); m=smoothstep(.08,.75,m); }
  if(uMt[i].z==1){ vec4 r=uMr[i]; m*=smoothstep(r.x-r.z,r.x+.0001,t)*(1.-smoothstep(r.y-.0001,r.y+r.z,t)); }
  if(uMt[i].y==1) m=1.-m;
  return m*uMh[i].z;
}

void main(){
  vec2 uv=uA+gl_FragCoord.xy*uB;
  if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.){
  #ifdef DEEP
    o=uvec4(0u);
  #else
    o=vec4(0.);
  #endif
    return; }
  vec2 s=src(uv,1.);
  vec3 c=area(s);
  if(uCA.x!=1.) c.r=area(src(uv,uCA.x)).r;
  if(uCA.z!=1.) c.b=area(src(uv,uCA.z)).b;
  c=max(c,0.);
  float Yb=dot(c,LW), lg=log2(Yb+1e-4);
  vec4 mp=texture(uMaps,s); float coarse=mp.x*lg+mp.y, fine=mp.z*lg+mp.w;
  // enfoque
  if(uShp>0.){
    float r=max(uShpR*uPx,.7*uFoot); vec2 d=uTx*r; float q=sqrt(Yb);
    float a=sq(s+vec2(d.x,0.)),b=sq(s-vec2(d.x,0.)),e=sq(s+vec2(0.,d.y)),f=sq(s-vec2(0.,d.y));
    float bl=(q*4.+2.*(a+b+e+f)+sq(s+d)+sq(s-d)+sq(s+vec2(d.x,-d.y))+sq(s+vec2(-d.x,d.y)))/16.;
    float dt=q-bl, ed=length(vec2(a-b,e-f))/(bl+.02);
    dt*=mix(1.,smoothstep(uShpM*.12,uShpM*.35+1e-4,ed),step(.001,uShpM));
    dt*=mix(.12,1.,smoothstep(uNz*.5,uNz*2.6,abs(dt)));
    float lim=.10*bl+.01; dt=lim*tanh(dt*uShp/lim);
    float n=max(q+dt,0.)/max(q,1e-4); c*=min(n*n,4.);
  }
  // zonas: suma de ajustes locales
  float lE=0.,lC=0.,lH=0.,lS=0.,lT=0.,lI=0.,lSa=0.,lCl=0.,lD=0.,lTx=0.,show=0.;
  if(uMN>0){
    vec3 c0=uRGB*c*exp2(uEV0); vec3 L0=lab(max(c0,0.)); float t0=oe(vec3(dot(max(c0,0.),vec3(.2126,.7152,.0722)))).r;
    for(int i=0;i<uMN;i++){ float m=mask(i,s,L0,t0); if(i==uShow) show=m; if(uMt[i].w==0) continue;
      lE+=m*uMa[i].x; lC+=m*uMa[i].y; lH+=m*uMa[i].z; lS+=m*uMa[i].w; lT+=m*uMb[i].x; lI+=m*uMb[i].y; lSa+=m*uMb[i].z; lCl+=m*uMb[i].w; lD+=m*uMc[i].x; lTx+=m*uMc[i].y; }
  }
  // neblina
  float dh=clamp(uDeh+lD,-1.,1.);
  if(dh!=0.){ vec2 hz=texture(uHaze,s).rg; float k=clamp(hz.x*lg+hz.y,0.,1.);
    if(dh>0.){ float t=1.-dh*.88*k; c=max((c-uAir*(1.-t))/t,c*.08); } else { float t=1.+dh*.38; c=c*t+uAir*(1.-t); } }
  c=max(uWB*c,0.);
  c*=exp2(vec3(lT*.55+lI*.12,-lI*.3,-lT*.75+lI*.12));
  if(uLensV!=0.){ vec2 q=(s-.5)/uS; float r2=dot(q,q); c*=exp2(uLensV*r2*(.6+.4*r2)); }
  // luz
  float ev=uEV0+uExp+lE, x=coarse+ev+2.474, xp=lg+ev+2.474, g=0.;
  float H=clamp(uHi+lH,-1.5,1.5),S=clamp(uSh+lS,-1.5,1.5);
  g+=H*(H<0.?.5:.35)*min(sp(x-.3),3.5);
  g+=S*(S<0.?.45:.62)*min(sp(-(x+.6)),4.5);
  g+=uWh*.75*smoothstep(-.3,3.,mix(x,xp,.5));
  float win=exp(-(x+.5)*(x+.5)/11.);
  float cl=uCla+lCl,te=uTex+lTx;
  g+=cl*.75*(lg-coarse)*win+te*1.1*clamp(lg-fine,-1.5,1.5)*win;
  c*=exp2(ev+g);
  c=uRGB*tone(c);
  vec3 e=oe(gamut(c));
  // negros, contraste y curva
  if(uBl>0.) e+=uBl*1.5*e*pow(1.-e,vec3(7.)); else if(uBl<0.) e=max(e+uBl*.09*pow(1.-e,vec3(4.)),0.);
  float K=clamp(uCon+lC,-1.5,1.5);
  if(K!=0.){ float gk=exp2(K*.75); const float pv=.46; e=mix(1.-(1.-pv)*pow((1.-e)/(1.-pv),vec3(gk)),pv*pow(e/pv,vec3(gk)),vec3(lessThan(e,vec3(pv)))); }
  e=clamp(e,0.,1.)*(1023./1024.)+.5/1024.;
  e=vec3(texture(uCurve,vec2(e.r,.5)).r,texture(uCurve,vec2(e.g,.5)).g,texture(uCurve,vec2(e.b,.5)).b);
  // color
  vec3 v=lab(od(e)); float C=length(v.yz), hu=atan(v.z,v.y)/6.2831853;
  vec3 mx=texture(uMix,vec2(hu,.5)).rgb; float cg=smoothstep(.008,.07,C);
  v.x+=mx.z*cg*(uBW?.38:.22)*smoothstep(0.,.25,v.x);
  if(uBW) C=0.; else {
    float vb=uVib*(1.-smoothstep(0.,.24,C)); vb*=1.-.55*exp(-pow((hu-.16)/.055,2.));
    C*=uSat0*max(1.+uSat+lSa,0.)*max(1.+vb,0.)*mix(1.,mx.y,cg); hu+=mx.x*cg;
  }
  float an=hu*6.2831853; v.yz=C*vec2(cos(an),sin(an));
  float ws=1.-smoothstep(.1,.62+uBal*.25,v.x), wh=smoothstep(.45+uBal*.25,.95,v.x), wm=max(1.-ws-wh,0.);
  float lt=smoothstep(0.,.12,v.x)*(1.-smoothstep(.93,1.,v.x)*.8);
  v.yz+=(uG0.xy*ws+uG1.xy*wm+uG2.xy*wh+uG3.xy)*lt; v.x+=(uG0.z*ws+uG1.z*wm+uG2.z*wh+uG3.z)*v.x*(1.-v.x*.6);
  c=unlab(max(v,vec3(0.,-9.,-9.)));
  // viñeta y grano
  if(uVig!=0.){ vec2 q=(uv-.5)*2.; float r=length(q)/1.41421; float w=smoothstep(.75-uVigF*.65,1.05,r); c*=exp2(uVig*2.2*w); }
  c=gamut(c); e=oe(c);
  if(uGrain>0.){ vec2 q=uv*uOut/max(uOut.x,uOut.y)*uGrainS; float n=vn(q)*.9+vn(q*2.13+17.)*.6; float l=dot(e,vec3(.3,.6,.1)); e+=uGrain*.34*n*sqrt(max(l*(1.-l),0.)+.01); e=clamp(e,0.,1.); }
  #ifdef DEEP
  o=uvec4(uvec3(e*65535.+.5),65535u);
  #else
  if(uClip){ if(max(e.r,max(e.g,e.b))>.997) e=vec3(1.,.1,.1); else if(max(e.r,max(e.g,e.b))<.006) e=vec3(.1,.35,1.); }
  if(uShow>=0) e=mix(e,vec3(.92,.08,.08),show*.55);
  o=vec4(e+(h1(gl_FragCoord.xy)-.5)/255.,1.);
  #endif
}`;
