import { Arithmetic, put, get as readVar, checksum } from "./arithmetic.js";
import { MAX_SHARE_BYTES as MAX, checkShareSize, transformLimited } from "./share-limits.js";
import { DICTIONARIES, TOKEN_OFFSET, ESCAPE_TOKEN } from "./context-dictionaries.js";
const PREDICTED=32;
const MAX_PREDICTED_BYTES=262144;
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
    codecs.set(engine,{dict,root,maxToken:Math.max(...dict.map(word=>word?.length??0))});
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
function predict(a,n,dec=false,limit=Infinity){
  if(!dec&&limit<=0)return null;
  const ac=new Arithmetic(dec?a:null),out=dec?new Uint8Array(n):a;
  const head=new Int32Array(256),link=new Int32Array(n);
  const hits=new Uint16Array(17*4),misses=new Uint16Array(17*4);
  const guesses=new Uint8Array(4),orders=new Uint8Array(4);
  const weights=new Uint32Array(512);
  weights.fill(1,256);
  weights.fill(2,256+32,256+127);
  weights.fill(4,256+48,256+58);
  weights.fill(6,256+97,256+123);
  weights[256+32]=12;
  weights[256+10]=6;
  for(let k=255;k>0;k--)weights[k]=weights[k*2]+weights[k*2+1];
  const excluded=new Uint32Array(256);
  const adjust=(b,sign)=>{
    const leaf=256+b,change=excluded[b]*sign;
    for(let node=leaf;node;node>>=1)weights[node]+=change;
  };
  for(let i=0;i<n;i++){
    if(!dec&&(i&255)===0&&ac.a.length>=limit)return null;
    let size=0;
    if(i){
      const last=out[i-1];
      let pos=link[i]=head[last];
      head[last]=i;
      for(let tries=0;pos&&tries<32;tries++,pos=link[pos]){
        let len=1;
        while(len<16&&len<pos&&out[i-len-1]===out[pos-len-1])len++;
        const guess=out[pos];
        let k=0;
        while(k<size&&guesses[k]!==guess)k++;
        if(k<size&&orders[k]>=len)continue;
        if(k===size){
          if(size<4)size++;
          else if(len<=orders[3])continue;
          else k=3;
        }
        while(k&&orders[k-1]<len){
          orders[k]=orders[k-1];
          guesses[k]=guesses[k-1];
          k--;
        }
        orders[k]=len;
        guesses[k]=guess;
        if(len===16)break;
      }
    }
    let matched=false;
    for(let k=0;k<size;k++){
      const order=orders[k]+17*k,guess=guesses[k];
      if(hits[order]+misses[order]>=1024){hits[order]>>=1;misses[order]>>=1}
      const h=hits[order],m=misses[order];
      const prior=orders[k]===1?8:1;
      const p=Math.round(4096*(m+prior)/(h+m+prior+1));
      if(ac.bit(p,+(out[i]===guess))){
        hits[order]++;
        if(dec)out[i]=guess;
        matched=true;
        break;
      }
      misses[order]++;
    }
    if(matched)continue;
    for(let k=0;k<size;k++){
      const b=guesses[k];
      excluded[b]=weights[256+b];
      adjust(b,-1);
    }
    let node=1;
    for(let j=7;j>=0;j--){
      const left=node*2;
      const p=Math.max(1,Math.min(4095,Math.round(4096*weights[left]/weights[node])));
      const bit=!weights[left]?1:!weights[left+1]?0:ac.bit(p,out[i]>>j&1);
      weights[node]+=6;
      node=left+bit;
    }
    weights[node]+=6;
    for(let k=0;k<size;k++)adjust(guesses[k],1);
    if(dec)out[i]=node-256;
  }
  if(dec&&Math.ceil((ac.pos-30)/8)!==a.length)throw Error('Longitud aritmética inválida');
  return dec?out:ac.finish();
}
export async function encodeText(a,engine,kind=5,ceiling=Infinity,query=null){
  if(a.length>MAX)throw Error('Texto demasiado largo');
  const {root}=getCodec(engine),t=tokenize(a,root);
  let best=null,bestLength=Math.min(ceiling,MAX+1);
  const ranks=[0,1,2,3,9,4,5,6,7,8];
  const header=(mode,count)=>{
    const h=[kind,mode];
    put(h,mode>=PREDICTED?count:a.length);
    if(mode===3)put(h,t.length);
    if(mode===7||mode===8)put(h,count);
    return h;
  };
  const earlier=mode=>best&&(ranks[mode]??mode)<(ranks[best.h[1]]??best.h[1]);
  const limit=(mode,count)=>bestLength-header(mode,count).length-4+(earlier(mode)?1:0);
  const add=(mode,b,count)=>{
    if(!b)return;
    const h=header(mode,count),length=h.length+b.length+4;
    if(length<bestLength||length===bestLength&&earlier(mode)){
      bestLength=length;
      best={h,b};
    }
  };
  add(0,a);
  add(1,t);
  if(typeof CompressionStream==='function'&&limit(4)>0){
    try{add(4,await transformLimited(t,new CompressionStream('deflate-raw')))}catch{}
  }
  if(a.length<=MAX_PREDICTED_BYTES){
    const l=lzPack(t),r=lzPack(a);
    add(5,l);
    add(6,r);
    add(7,statistical(l,l.length,false,limit(7,l.length)),l.length);
    add(8,statistical(r,r.length,false,limit(8,r.length)),r.length);
    add(2,statistical(a,a.length,false,limit(2)));
    add(3,statistical(t,t.length,false,limit(3)));
    if(a.length>=512){
      let printable=0;
      for(const b of a)if(b>=32&&b<=126)printable++;
      if(printable>=a.length*.95)add(9,asciiRange(a,a.length,false,limit(9)));
    }
    const prefix=query===null?0:a.length-utf8.encode(query).length;
    if(prefix>=0&&prefix<32){
      const mode=PREDICTED+prefix;
      const tokens=prefix?tokenize(a.subarray(prefix),root):t;
      const packed=predict(tokens,tokens.length,false,limit(mode,tokens.length)-prefix);
      if(packed){
        const body=new Uint8Array(prefix+packed.length);
        body.set(a.subarray(0,prefix));
        body.set(packed,prefix);
        add(mode,body,tokens.length);
      }
    }
  }
  if(!best)return null;
  const result=new Uint8Array(bestLength);
  result.set(best.h);
  result.set(best.b,best.h.length);
  new DataView(result.buffer).setUint32(result.length-4,checksum(a));
  return result;
}
export async function decodeText(data,engine,kind=5){
  checkShareSize(data.length);
  if(data.length<7||data[0]!==kind||![5,6].includes(kind))throw Error('Formato de texto inválido');
  const p={i:2},mode=data[1],size=get(data,p);
  const {dict,maxToken}=getCodec(engine);
  const predicted=mode>=PREDICTED&&mode<PREDICTED+32;
  if(mode>9&&!predicted)throw Error('Método de texto inválido');
  let count=size;
  if(mode===3||mode===7||mode===8){
    count=get(data,p);
    if(count>(mode===3?size*2:size*4+32))throw Error('Longitud inválida');
  }
  let a=data.subarray(p.i,-4);
  if(predicted){
    const prefix=mode-PREDICTED;
    if(prefix>=a.length||count>2*(MAX_PREDICTED_BYTES-prefix))throw Error('Bloque de texto inválido');
    const tokens=predict(a.subarray(prefix),count,true);
    const tail=untokenize(tokens,Math.min(MAX_PREDICTED_BYTES-prefix,count*maxToken),dict);
    const result=new Uint8Array(prefix+tail.length);
    result.set(a.subarray(0,prefix));
    result.set(tail,prefix);
    a=result;
  }else{
    if(size>MAX||mode!==0&&mode!==1&&mode!==4&&size>MAX_PREDICTED_BYTES)throw Error('Texto demasiado largo');
    if(mode===2||mode===3||mode===7||mode===8)a=statistical(a,count,true);
    else if(mode===4)a=await transformLimited(a,new DecompressionStream('deflate-raw'),size*2);
    else if(mode===9)a=asciiRange(a,size,true);
    if(mode>=5&&mode<=8)a=lzUnpack(a,mode===6?size:size*2);
    if(mode===1||mode===3||mode===4||mode===5||mode===7)a=untokenize(a,size,dict);
    if(a.length!==size)throw Error('Longitud inválida');
  }
  if(checksum(a)!==new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(data.length-4))throw Error('Integridad de texto inválida');
  return a;
}
