import { Arithmetic, put, get, checksum } from "./arithmetic.js";
import { checkShareSize, createShareWriter } from "./share-limits.js";
const POW=Array.from({length:54},(_,i)=>2**i);
const width=x=>x<=4294967295?32-Math.clz32(x):64-Math.clz32(Math.floor(x/4294967296));
const coarse=k=>k<1?0:k<3?1:k<6?2:k<10?3:k<16?4:k<24?5:6;
const mix=(p,t,j,w)=>{const a=t[j],z=a>>>8,c=a&255;return (c+p*w)/(c+z+w)};
const update=(t,j,b)=>{const a=t[j]+(b?256:1),z=a>>>8,c=a&255;t[j]=c+z>=64?((c+1)>>1)|(((z+1)>>1)<<8):a};
const probability=p=>Math.max(1,Math.min(4095,Math.round(p*4096)));
const MIXED=15;
const MIN_MIXED_GAPS=500;
const stretch=Float64Array.from({length:4096},(_,i)=>i?Math.round(256*Math.log(i/(4096-i)))/256:0);
const squash=Uint16Array.from({length:4097},(_,i)=>probability(1/(1+Math.exp((2048-i)/256))));
function gapMixer(ac,base,one,two,avgT,runT){
  const totals=new Uint32Array(1024),history=new Uint16Array(512*64);
  const x=new Float64Array(8),w=new Float64Array(512*x.length);
  const logit=p=>stretch[probability(p)];
  return (node,truth,p,a,c,d,r,past)=>{
    const j=node*2,k=node*64+past,off=node*x.length;
    const slow=(totals[j]+.5)/(totals[j]+totals[j+1]+1);
    const q=mix(slow,base,node,8),s=logit(p);
    x[0]=1;
    x[1]=logit(slow)-s;
    x[2]=logit(q)-s;
    x[3]=logit(mix(q,one,a,4))-s;
    x[4]=logit(mix(q,two,c,4))-s;
    x[5]=logit(mix(q,avgT,d,4))-s;
    x[6]=logit(mix(q,runT,r,4))-s;
    x[7]=logit(mix(q,history,k,4))-s;
    let score=s;
    for(let i=0;i<x.length;i++)score+=w[off+i]*x[i];
    const pred=squash[Math.max(0,Math.min(4096,2048+Math.round(score*256)))];
    const b=ac.bit(pred,truth),error=(1-b-pred/4096)/80;
    for(let i=0;i<x.length;i++)w[off+i]+=error*x[i];
    totals[j+b]++;
    update(history,k,b);
    return b;
  };
}
function contextGaps(ac,values,n,learn=false){
const dec=ac.dec,out=dec?new Array(n):[],base=new Uint16Array(512),one=new Uint16Array(512*54),two=new Uint16Array(512*54*7),avgT=new Uint16Array(512*7),runT=new Uint16Array(512*64),tail=new Uint16Array(54*54),tail2=new Uint16Array(54*54*7),weights=new Float64Array(512).fill(.5);
const predict=learn?gapMixer(ac,base,one,two,avgT,runT):null;
let prev=0,pp=0,ema=0,hist=0;
for(let i=0;i<n;i++){
if(!dec&&(i&255)===0&&ac.a.length>=ac.limit)return null;
const x=dec?0:values[i],k=width(x),ctx=coarse(prev),ctx2=coarse(pp),avg=coarse(Math.round(ema));
let l=0,h=53,node=1;
while(l<h){
const mid=l===0?0:l===1&&h>3?3:l===4&&h>7?7:Math.floor((l+h)/2),a=prev*512+node,c=(prev*7+ctx2)*512+node,d=avg*512+node,r=node*64+ctx*8+ctx2;
const p0=mix(.5,base,node,4),p1=mix(mix(mix(mix(p0,one,a,32),two,c,32),avgT,d,32),runT,r,32),w=weights[node];
const estimate=w*p1+(1-w)*p0;
const b=predict?predict(node,+(k>mid),estimate,a,c,d,r,(hist>>6)&63):ac.bit(probability(estimate),+(k>mid)),a0=b?1-p0:p0,a1=b?1-p1:p1;
weights[node]=Math.min(.995,Math.max(.005,(w*a1/(w*a1+(1-w)*a0))*.999+.0005));
update(base,node,b);update(one,a,b);update(two,c,b);update(avgT,d,b);update(runT,r,b);
if(b)l=mid+1;else h=mid;node=node*2+b;
}
let y=l?POW[l-1]:0;
for(let j=l-2;j>=0;j--){
const bit=Math.floor(x/POW[j])%2,q=l*54+Math.max(0,j-1),r=q*7+ctx;
let b;if(l>=9)b=ac.bit(2048,bit);else{b=ac.bit(probability(mix(mix(.5,tail,q,32),tail2,r,32)),bit);update(tail,q,b);update(tail2,r,b)}y+=b*POW[j];
}
hist=(hist<<3)|coarse(l);if(dec)out[i]=y;pp=prev;prev=l;ema=ema*.9+l*.1;
}
return out;
}
class Bits{
constructor(bytes=null){this.a=bytes||[];this.dec=bytes!==null;this.i=0;this.byte=0;this.n=0}
bit(b=0){if(this.dec){if(this.i>=this.a.length*8)throw Error('Bits incompletos');return this.a[Math.floor(this.i/8)]>>(7-this.i++%8)&1}this.byte=this.byte*2+b;if(++this.n===8){this.a.push(this.byte);this.byte=0;this.n=0}return b}
fixed(k,x=0){let y=0;if(this.dec){if(this.i+k>this.a.length*8)throw Error('Bits incompletos');while(k){const offset=this.i&7,n=Math.min(k,8-offset);y=y*POW[n]+(this.a[this.i>>3]>>(8-offset-n)&(POW[n]-1));this.i+=n;k-=n}return y}while(k){const n=Math.min(k,8-this.n);k-=n;this.byte=this.byte*POW[n]+Math.floor(x/POW[k])%POW[n];this.n+=n;if(this.n===8){this.a.push(this.byte);this.byte=0;this.n=0}}return x}
finish(){if(this.n)this.a.push(this.byte*2**(8-this.n));return Uint8Array.from(this.a)}
}
const arr=a=>Uint8Array.from(a);
const varints=v=>{const a=[];for(const x of v)put(a,x);return arr(a)};
function runs(v){const a=[];for(let i=0;i<v.length;){let j=i+1;while(j<v.length&&v[j]===v[i])j++;put(a,v[i]);put(a,j-i);i=j}return arr(a)}
function frame(v,limit=Infinity){let min=Infinity,max=0;for(const x of v){min=Math.min(min,x);max=Math.max(max,x)}const k=width(max-min),a=[];put(a,min);a.push(k);if(a.length+Math.ceil(v.length*k/8)>=limit)return null;const bits=new Bits();for(const x of v)bits.fixed(k,x-min);return arr(a.concat([...bits.finish()]))}
function rice(v,limit=Infinity){let best=(limit-1)*8,k=-1;for(let j=0;j<=53;j++){let cost=v.length*(j+1);if(cost>=best)break;for(const x of v){cost+=Math.floor(x/POW[j]);if(cost>=best)break}if(cost<best){best=cost;k=j}}if(k<0||best>v.length*54||1+Math.ceil(best/8)>=limit)return null;const bits=new Bits();for(const x of v){let q=Math.floor(x/POW[k]);while(q>=8){bits.fixed(8);q-=8}bits.fixed(q+1,1);bits.fixed(k,x%POW[k])}return arr([k,...bits.finish()])}
function truncated(bits,range,x=0){if(range===1)return 0;const k=width(range-1),cut=POW[k]-range;if(bits.dec){const v=bits.fixed(k-1);return v<cut?v:v*2+bits.bit()-cut}if(x<cut)bits.fixed(k-1,x);else bits.fixed(k,x+cut);return x}
function interpolative(v){const sums=new Float64Array(v.length+1);for(let i=0;i<v.length;i++)sums[i+1]=sums[i]+v[i]+1;const a=[];put(a,sums.at(-1));const bits=new Bits();const rec=(l,r)=>{if(r-l<2)return;const m=Math.floor((l+r)/2),lo=sums[l]+m-l,hi=sums[r]-(r-m);truncated(bits,hi-lo+1,sums[m]-lo);rec(l,m);rec(m,r)};rec(0,v.length);return arr(a.concat([...bits.finish()]))}
function periodic(v){const pi=new Uint32Array(v.length);for(let i=1,j=0;i<v.length;i++){while(j&&v[i]!==v[j])j=pi[j-1];if(v[i]===v[j])j++;pi[i]=j}const period=v.length-pi.at(-1);if(period>=v.length/2)return null;const a=[];put(a,period);const pattern=v.slice(0,period),plain=varints(pattern),rle=runs(pattern);a.push(rle.length<plain.length?1:0);for(const x of rle.length<plain.length?rle:plain)a.push(x);return arr(a)}
function rangeValues(ac,v,n,min,max){const out=[];for(let i=0;i<n;i++){if(!ac.dec&&(i&255)===0&&ac.a.length>=ac.limit)return null;let l=min,h=max;const x=ac.dec?0:v[i];while(l<h){const mid=l+Math.floor((h-l)/2),p=Math.max(1,Math.min(4095,Math.round((mid-l+1)/(h-l+1)*4096))),b=ac.bit(p,+(x>mid));if(b)l=mid+1;else h=mid}if(ac.dec)out.push(l)}return out}
function uniformRange(v,limit=Infinity){let min=Infinity,max=0;for(const x of v){min=Math.min(min,x);max=Math.max(max,x)}const a=[];put(a,min);put(a,max-min);const ac=new Arithmetic(null,limit-a.length);if(rangeValues(ac,v,v.length,min,max)===null)return null;return arr(a.concat([...ac.finish()]))}
function encodeMode(v,mode,limit=Infinity){if(mode===0)return varints(v);if(mode===1)return runs(v);if(mode===2)return frame(v,limit);if(mode===3)return rice(v,limit);if(mode===5)return interpolative(v);if(mode===6)return uniformRange(v,limit);if(mode===7)return periodic(v);if(mode===4||mode===MIXED){
  const ac=new Arithmetic(null,limit);
  if(contextGaps(ac,v,v.length,mode===MIXED)===null)return null;
  return ac.finish();
}
throw Error('Método de IDs desconocido')}
function decodeMode(data,n,mode){const p={i:0},out=[];if(mode===0){for(let i=0;i<n;i++)out.push(get(data,p));if(p.i!==data.length)throw Error('Varint no válido');return out}if(mode===1){while(out.length<n){const v=get(data,p),count=get(data,p);if(!count||count>n-out.length)throw Error('Racha no válida');for(let i=0;i<count;i++)out.push(v)}if(p.i!==data.length)throw Error('Racha no válida');return out}if(mode===2){const min=get(data,p),k=data[p.i++];if(k===undefined||k>53||data.length-p.i!==Math.ceil(n*k/8))throw Error('Bloque no válido');const bits=new Bits(data.subarray(p.i));for(let i=0;i<n;i++)out.push(min+bits.fixed(k));return out}if(mode===3){const k=data[0];if(k===undefined||k>53)throw Error('Rice no válido');const bits=new Bits(data.subarray(1));for(let i=0;i<n;i++){let q=0;while(!bits.bit())q++;out.push(q*POW[k]+bits.fixed(k))}return out}if(mode===5){const last=get(data,p);if(last<n)throw Error('Intervalo no válido');const sums=new Float64Array(n+1);sums[0]=0;sums[n]=last;const bits=new Bits(data.subarray(p.i));const rec=(l,r)=>{if(r-l<2)return;const m=Math.floor((l+r)/2),lo=sums[l]+m-l,hi=sums[r]-(r-m);if(hi<lo)throw Error('Intervalo no válido');sums[m]=lo+truncated(bits,hi-lo+1);rec(l,m);rec(m,r)};rec(0,n);for(let i=1;i<=n;i++)out.push(sums[i]-sums[i-1]-1);return out}if(mode===6){const min=get(data,p),range=get(data,p);if(!Number.isSafeInteger(min+range))throw Error('Rango no válido');return rangeValues(new Arithmetic(data.subarray(p.i)),null,n,min,min+range)}if(mode===7){const period=get(data,p);if(!period||period>n)throw Error('Periodo no válido');const sub=data[p.i++];if(sub!==0&&sub!==1)throw Error('Periodo no válido');const v=decodeMode(data.subarray(p.i),period,sub);for(let i=0;i<n;i++)out.push(v[i%period]);return out}if(mode===4)return contextGaps(new Arithmetic(data),null,n);
if(mode===MIXED){
  if(n<MIN_MIXED_GAPS||!data.length)throw Error('Bloque de IDs inválido');
  const ac=new Arithmetic(data),gaps=contextGaps(ac,null,n,true);
  if(Math.ceil((ac.pos-30)/8)!==data.length)throw Error('Longitud aritmética inválida');
  return gaps;
}
throw Error('Método de IDs desconocido')}
function chooseGaps(v){
  let mode=0,best=varints(v);
  for(const m of [7,1,2,3,5,6,4,MIXED]){
    if(best.length<=1)break;
    if(m===4&&(best.length<8||v.length<16))continue;
    if(m===MIXED&&(v.length<MIN_MIXED_GAPS||mode!==4))continue;
    const candidate=encodeMode(v,m,best.length);
    if(candidate&&candidate.length<best.length){
      mode=m;
      best=candidate;
    }
  }
  return {mode,best};
}
function transcode(data,dec=false){if(!(data instanceof Uint8Array))throw Error('Datos no válidos');checkShareSize(data.length);const a=createShareWriter(),p={i:0};let total=0;const literal=()=>{const len=get(data,p);if(len>data.length-p.i)throw Error('Texto incompleto');put(a,len);a.append(data.subarray(p.i,p.i+len));p.i+=len};literal();const groups=get(data,p);if(!groups||groups>10000)throw Error('Cantidad de listas no válida');put(a,groups);for(let g=0;g<groups;g++){literal();const n=get(data,p);total+=n;if(n<1||total>500000)throw Error('Cantidad de IDs no válida');put(a,n);const first=get(data,p);if(first<1)throw Error('ID no válido');put(a,first);if(dec){const mode=data[p.i++],len=get(data,p);if(len>data.length-p.i)throw Error('Bloque incompleto');const v=decodeMode(data.subarray(p.i,p.i+len),n-1,mode);p.i+=len;let last=first;for(const x of v){last+=x+1;if(!Number.isSafeInteger(x)||x<0||!Number.isSafeInteger(last))throw Error('ID no válido');put(a,x+1)}}else{const v=[];let last=first;for(let i=1;i<n;i++){const x=get(data,p);last+=x;if(x<1||!Number.isSafeInteger(last))throw Error('ID no válido');v.push(x-1)}const {mode,best}=chooseGaps(v);a.push(mode);put(a,best.length);a.append(best);}}literal();if(p.i!==data.length)throw Error('Datos adicionales');return a.finish()}
export function encodeContextIds(packed){const payload=transcode(packed);checkShareSize(payload.length+5);const result=new Uint8Array(payload.length+5);result[0]=4;result.set(payload,1);new DataView(result.buffer).setUint32(result.length-4,checksum(packed));return result}
export function decodeContextIds(data){checkShareSize(data.length);if(data.length<6||data[0]!==4)throw Error('Formato de IDs POD-Context no válido');const packed=transcode(data.subarray(1,-4),true);if(checksum(packed)!==new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(data.length-4))throw Error('Integridad POD-Context no válida');return packed}
