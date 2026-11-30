export class Arithmetic{
constructor(a=null,limit=Infinity){this.a=a||[];this.dec=a!==null;this.limit=limit;this.lo=0;this.hi=4294967295;this.pending=0;this.byte=0;this.n=0;this.pos=0;this.code=0;if(this.dec)for(let i=0;i<32;i++)this.code=this.code*2+this.read()}
read(){const b=(this.a[this.pos>>3]||0)>>(7-(this.pos&7))&1;this.pos++;return b}
write(b){this.byte=this.byte*2+b;if(++this.n===8){this.a.push(this.byte);this.byte=0;this.n=0}}
emit(b){this.write(b);while(this.pending){this.write(1-b);this.pending--}}
bit(p,b=0){const split=this.lo+Math.floor((this.hi-this.lo+1)*p/4096);if(this.dec)b=+(this.code>=split);if(b)this.lo=split;else this.hi=split-1;while(true){let d;if(this.hi<2147483648){d=0;if(!this.dec)this.emit(0)}else if(this.lo>=2147483648){d=2147483648;if(!this.dec)this.emit(1)}else if(this.lo>=1073741824&&this.hi<3221225472){d=1073741824;if(!this.dec)this.pending++}else break;this.lo=(this.lo-d)*2;this.hi=(this.hi-d)*2+1;if(this.dec)this.code=(this.code-d)*2+this.read()}return b}
finish(){this.pending++;this.emit(+(this.lo>=1073741824));if(this.n)this.a.push(this.byte*2**(8-this.n));return Uint8Array.from(this.a)}
}
export const put=(a,x)=>{while(x>=128){a.push(x%128+128);x=Math.floor(x/128)}a.push(x)};
export const get=(a,p,max=8)=>{let x=0,m=1;for(let i=0;i<max;i++){const b=a[p.i++];if(b===undefined)throw Error('Datos incompletos');x+=(b&127)*m;if(!Number.isSafeInteger(x))throw Error('Entero no válido');if(b<128)return x;m*=128}throw Error('Longitud inválida')};
export const checksum=bytes=>{let h=2166136261;for(const b of bytes)h=Math.imul(h^b,16777619)>>>0;return h};
