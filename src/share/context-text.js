import { Arithmetic, put, get as readVar, checksum } from "./arithmetic.js";
import { MAX_SHARE_BYTES as MAX, checkShareSize, transformLimited } from "./share-limits.js";
import { DICTIONARIES, TOKEN_OFFSET, ESCAPE_TOKEN } from "./context-dictionaries.js";
const utf8=new TextEncoder();
const codecs=new Map();
function getCodec(engine){
  if(!Object.hasOwn(DICTIONARIES,engine))throw Error('Diccionario POD-Context desconocido');
  if(!codecs.has(engine)){
    const dict=DICTIONARIES[engine].map(x=>x===null?null:utf8.encode(x)),root=new Map();
    for(let i=0;i<dict.length;i++){
      if(!dict[i])continue;
      let m=root;
      for(const b of dict[i]){if(!m.has(b))m.set(b,new Map());m=m.get(b)}
      m.token=i+TOKEN_OFFSET;
    }
    codecs.set(engine,{dict,root});
  }
  return codecs.get(engine);
}
function tokenize(a,root){const out=new Uint8Array(a.length*2);let n=0;for(let i=0;i<a.length;){let m=root,best=0,end=i;for(let j=i;j<a.length;j++){m=m.get(a[j]);if(!m)break;if(m.token!==undefined){best=m.token;end=j+1}}if(best){out[n++]=best;i=end}else{const b=a[i++];if(b>=TOKEN_OFFSET)out[n++]=ESCAPE_TOKEN;out[n++]=b}}return out.subarray(0,n)}
function untokenize(a,max,dict){const out=new Uint8Array(max);let n=0;for(let i=0;i<a.length;i++){const b=a[i];if(b===ESCAPE_TOKEN){if(++i>=a.length)throw Error('Escape incompleto');if(a[i]<TOKEN_OFFSET)throw Error('Escape inválido');if(n>=max)throw Error('Texto demasiado largo');out[n++]=a[i]}else if(b>=TOKEN_OFFSET){const w=dict[b-TOKEN_OFFSET];if(!w)throw Error('Token inválido');if(w.length>max-n)throw Error('Texto demasiado largo');out.set(w,n);n+=w.length}else{if(n>=max)throw Error('Texto demasiado largo');out[n++]=b}}return out.subarray(0,n)}
const get=(a,p)=>readVar(a,p,5);
function statistical(a,n,dec=false,limit=Infinity){if(!dec&&limit<=0)return null;const ac=new Arithmetic(dec?a:null),out=dec?new Uint8Array(n):null,base=new Uint16Array(512),one=new Uint16Array(256*512),two=new Uint16Array(65536*8);let prev=0,pp=0;for(let i=0;i<n;i++){if(!dec&&(i&255)===0&&ac.a.length>=limit)return null;let node=1;for(let j=7;j>=0;j--){const k=node*2,l=(prev*256+node)*2,h=((Math.imul(pp*256+prev,257)^node*131)&262143)*2;let p=(base[k]+2)/(base[k]+base[k+1]+4);p=(one[l]+p*12)/(one[l]+one[l+1]+12);p=(two[h]+p*16)/(two[h]+two[h+1]+16);const b=ac.bit(Math.max(1,Math.min(4095,Math.round(p*4096))),dec?0:a[i]>>j&1);base[k+b]++;if(base[k]+base[k+1]>=128){base[k]>>=1;base[k+1]>>=1}one[l+b]++;if(one[l]+one[l+1]>=128){one[l]>>=1;one[l+1]>>=1}two[h+b]++;if(two[h]+two[h+1]>=128){two[h]>>=1;two[h+1]>>=1}node=node*2+b}const b=node-256;if(dec)out[i]=b;pp=prev;prev=b}return dec?out:ac.finish()}
function lzPack(a){const out=[],head=new Int32Array(65536).fill(-1),prev=new Int32Array(a.length).fill(-1);const key=i=>((a[i]*251+a[i+1])*251+a[i+2])&65535;const add=i=>{if(i+2>=a.length)return;const h=key(i);prev[i]=head[h];head[h]=i};let start=0,i=0;const literal=end=>{if(end>start){put(out,(end-start)*2);for(let j=start;j<end;j++)out.push(a[j])}};while(i<a.length){let length=0,distance=0;if(i+2<a.length){let p=head[key(i)],tries=0;while(p>=0&&i-p<=65536&&tries++<64){if(a[p+length]===a[i+length]&&a[p]===a[i]&&a[p+1]===a[i+1]&&a[p+2]===a[i+2]){let n=3;while(i+n<a.length&&n<65535&&a[p+n]===a[i+n])n++;if(n>length){length=n;distance=i-p;if(n===Math.min(a.length-i,65535))break}}p=prev[p]}}if(length>=5){literal(i);put(out,(length-3)*2+1);put(out,distance);for(let j=0;j<length;j++)add(i+j);i+=length;start=i}else{add(i);i++}}literal(a.length);return Uint8Array.from(out)}
function lzUnpack(a,max){const p={i:0},out=new Uint8Array(max);let i=0;while(p.i<a.length){const tag=get(a,p),n=Math.floor(tag/2)+(tag%2?3:0);if(!n||n>max-i)throw Error('Longitud LZ inválida');if(tag%2){const d=get(a,p);if(!d||d>i)throw Error('Repetición inválida');for(let j=0;j<n;j++,i++)out[i]=out[i-d]}else{if(n>a.length-p.i)throw Error('Literal inválido');out.set(a.subarray(p.i,p.i+n),i);i+=n;p.i+=n}}return out.subarray(0,i)}
function asciiRange(a,n,dec=false,limit=Infinity){if(!dec&&limit<=0)return null;const ac=new Arithmetic(dec?a:null),out=dec?new Uint8Array(n):null;for(let i=0;i<n;i++){if(!dec&&(i&255)===0&&ac.a.length>=limit)return null;let x=dec?0:a[i],v=x>=32&&x<=126?x-32:95,l=0,h=95;while(l<h){const mid=l+Math.floor((h-l)/2),p=Math.max(1,Math.min(4095,Math.round((mid-l+1)/(h-l+1)*4096)));if(ac.bit(p,+(v>mid)))l=mid+1;else h=mid}if(l===95){let y=0;for(let j=7;j>=0;j--)y=y*2+ac.bit(2048,x>>j&1);x=y}else x=l+32;if(dec)out[i]=x}return dec?out:ac.finish()}
export async function encodeText(a,engine,kind=5,ceiling=Infinity){if(a.length>MAX)throw Error('Texto demasiado largo');const {root}=getCodec(engine),t=tokenize(a,root);let best=null,bestLength=Math.min(ceiling,MAX+1);const ranks=[0,1,2,3,9,4,5,6,7,8];
const header=(mode,count)=>{const h=[kind,mode];put(h,a.length);if(mode===3)put(h,t.length);if(mode===7||mode===8)put(h,count);return h};
const earlier=mode=>best&&ranks[mode]<ranks[best.h[1]];
const limit=(mode,count)=>bestLength-header(mode,count).length-4+(earlier(mode)?1:0);
const add=(mode,b,count)=>{if(!b)return;const h=header(mode,count),length=h.length+b.length+4;if(length<bestLength||length===bestLength&&earlier(mode)){bestLength=length;best={h,b}}};
add(0,a);add(1,t);
if(typeof CompressionStream==='function'&&limit(4)>0){try{add(4,await transformLimited(t,new CompressionStream('deflate-raw')))}catch{}}
if(a.length<=262144){const l=lzPack(t),r=lzPack(a);add(5,l);add(6,r);add(7,statistical(l,l.length,false,limit(7,l.length)),l.length);add(8,statistical(r,r.length,false,limit(8,r.length)),r.length);add(2,statistical(a,a.length,false,limit(2)));add(3,statistical(t,t.length,false,limit(3)))}
if(a.length>=512&&a.length<=262144){let printable=0;for(const b of a)if(b>=32&&b<=126)printable++;if(printable>=a.length*.95)add(9,asciiRange(a,a.length,false,limit(9)))}
if(!best)return null;const result=new Uint8Array(bestLength);result.set(best.h);result.set(best.b,best.h.length);new DataView(result.buffer).setUint32(result.length-4,checksum(a));return result}
export async function decodeText(data,engine,kind=5){const {dict}=getCodec(engine);checkShareSize(data.length);if(data.length<7||data[0]!==kind||![5,6].includes(kind))throw Error('Formato de texto inválido');const p={i:2},n=get(data,p),mode=data[1];if(n>MAX)throw Error('Texto demasiado largo');if(mode>9)throw Error('Método de texto inválido');if(mode!==0&&mode!==1&&mode!==4&&n>262144)throw Error('Texto demasiado largo');let count=n;if(mode===3||mode===7||mode===8){count=get(data,p);if(count>(mode===3?n*2:n*4+32))throw Error('Longitud inválida')}let a=data.subarray(p.i,-4);if(mode===2||mode===3||mode===7||mode===8)a=statistical(a,count,true);else if(mode===4)a=await transformLimited(a,new DecompressionStream('deflate-raw'),n*2);else if(mode===9)a=asciiRange(a,n,true);if(mode>=5&&mode<=8)a=lzUnpack(a,mode===6?n:n*2);if(mode===1||mode===3||mode===4||mode===5||mode===7)a=untokenize(a,n,dict);if(a.length!==n||checksum(a)!==new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(data.length-4))throw Error('Integridad de texto inválida');return a}
