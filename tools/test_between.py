# Checks the frames made for slow motion (between.js) on drawn pictures: python3 tools/test_between.py [outdir]
import sys,os
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
JS='''async()=>{const {between}=await import('/between.js'),w=640,h=368,out=[];let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
const pic=(a,b)=>{const c=document.createElement('canvas');c.width=a;c.height=b;return [c,c.getContext('2d',{willReadFrequently:true})]};
const wall=s=>{seed=s;const [c,x]=pic(1000,700);x.fillStyle='#789';x.fillRect(0,0,1000,700);for(let i=0;i<900;i++){x.fillStyle=`hsl(${rnd()*360} 45% ${20+rnd()*60}%)`;x.fillRect(rnd()*1000,rnd()*700,8+rnd()*50,8+rnd()*50)}return c},A=wall(7),B=wall(99);
// One moment, t from 0 to 1: the camera moves, turns and zooms, a ball crosses, the light changes, and there's noise.
const scene=({pan=[0,0],turn=0,zoom=0,ball=0,light=0,noise=0,dim=1})=>t=>{const [c,x]=pic(w,h);x.filter=`brightness(${dim*(1+light*t)})`;x.save();x.translate(w/2,h/2);x.rotate(turn*(t-.5));x.scale(1+zoom*t,1+zoom*t);x.drawImage(A,-500+pan[0]*(t-.5),-350+pan[1]*(t-.5));x.restore();
 if(ball){x.fillStyle='#fff';x.beginPath();x.arc(250+ball*t,180,42,0,7);x.fill();x.fillStyle='#c22';x.beginPath();x.arc(240+ball*t,170,15,0,7);x.fill()}
 if(noise){const d=x.getImageData(0,0,w,h);for(let i=0;i<d.data.length;i++)if(i%4<3)d.data[i]+=(rnd()-.5)*noise;x.putImageData(d,0,0)}return c};
const data=c=>c.getContext('2d').getImageData(0,0,w,h).data,db=(p,q)=>{let e=0;for(let i=0;i<p.length;i++)e+=(p[i]-q[i])**2;return 10*Math.log10(65025/(e/(w*h*3)))};
const m=between(w,h);if(!m)return [['WebGL2 with float pictures works here',false,'']];let id=0;
const make=(a,b,t)=>{const c=m.make(a,id++,b,id++,t);if(!c)return null;const [o,x]=pic(w,h);x.drawImage(c,0,0);return o};
for(const [name,what,by,t=.5] of [['camera sideways',{pan:[44,6]},9],['camera sideways, a quarter of the way',{pan:[44,6]},5,.25],['camera turning and zooming',{turn:.06,zoom:.05},6],['a ball crossing',{ball:26},4],['light changing',{pan:[30,0],light:.12},6],['dim and noisy',{pan:[30,0],dim:.35,noise:14},3]]){
 const at=scene(what),a=at(0),b=at(1),c=make(a,b,t);if(!c){out.push([name,false,'nothing was made']);continue}
 const [k,x]=pic(w,h);x.drawImage(a,0,0);x.globalAlpha=t;x.drawImage(b,0,0);const v=data(at(t)),near=Math.max(db(data(a),v),db(data(b),v)),blend=db(data(k),v),ours=db(data(c),v);
 out.push([name,ours>Math.max(near,blend)+by,`${ours.toFixed(1)} dB, a real frame ${near.toFixed(1)}, a blend ${blend.toFixed(1)}`,c.toDataURL('image/png')]);}
{const a=scene({})(0),c=make(a,a,.5),v=c&&db(data(c),data(a));out.push(['nothing moving stays as it is',v>42,`${v&&v.toFixed(1)} dB`])}
{const [c,x]=pic(w,h);x.drawImage(B,-100,-100);out.push(['two different scenes give nothing',make(scene({})(0),c,.5)===null,''])}
m.close();let left=0;for(let i=0;i<24;i++){const n=between(64,64);if(n){left++;n.close()}}out.push(['can be opened and closed many times',left===24,`${left} of 24`]);
const real=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...r){return k==='webgl2'?null:real.call(this,k,...r)};out.push(['no WebGL2 gives nothing',between(64,64)===null,'']);return out}'''
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(); pg.on('pageerror',lambda e:print(e))
    pg.route('https://app.local/**',lambda r:r.fulfill(path=os.path.join(W,'between.js'),content_type='text/javascript') if r.request.url.endswith('.js') else r.fulfill(body='<html></html>',content_type='text/html'))
    pg.goto('https://app.local/'); got=pg.evaluate(JS); b.close()
for i,(name,ok,note,*pic) in enumerate(got):
    print('ok  ' if ok else 'FAIL',name,note)
    if S and pic: import base64; open(f'{S}/{i}.png','wb').write(base64.b64decode(pic[0].split(',')[1]))
sys.exit(not all(g[1] for g in got))
