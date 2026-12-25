# Makes clips of chosen moments of a real video, and finds each of their frames in it again: python3 tools/test_moment.py video.mp4 [outdir]
# Something has to move all through the video, or its frames can't be told apart. With an outdir it also makes other versions of the highlights, which takes minutes.
import sys,os,base64,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); vid=sys.argv[1]; S=sys.argv[2] if len(sys.argv)>2 else None
if S: os.makedirs(S,exist_ok=True)
JS='''async()=>{const E=await import('/engine.js'),MB=await import('/lib/mediabunny.min.mjs'),blob=await(await fetch('/in.mp4')).blob(),N=48,out=[];
const small=async b=>{const i=new MB.Input({source:new MB.BlobSource(b),formats:MB.ALL_FORMATS}),v=await i.getPrimaryVideoTrack(),s=new MB.CanvasSink(v,{width:N,height:N,fit:'fill'}),all=[];
 for await(const g of s.canvases()){const d=g.canvas.getContext('2d').getImageData(0,0,N,N).data,l=new Float32Array(N*N);let m=0;for(let k=0;k<l.length;k++)m+=l[k]=d[k*4]+d[k*4+1]+d[k*4+2];m/=l.length;for(let k=0;k<l.length;k++)l[k]-=m;all.push({t:g.timestamp,l})}return all};
const film=await small(blob),end=film.at(-1).t,where=f=>{let b=null,e=1e12;for(const o of film){let s=0;for(let k=0;k<f.l.length;k+=2)s+=(f.l[k]-o.l[k])**2;if(s<e){e=s;b=o.t}}return b};
const shown=async r=>(await small(r.blob)).map(f=>[f.t,where(f)]),read=b=>new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result);f.readAsDataURL(b)});
for(const at of [0.1,end*.3,end*.5,end*.71,end])for(const kind of ['slow','boomerang']){let last=0,falls=0;const r=await E.makeClip(blob,{kind,at,progress:p=>{if(p<last)falls++;last=p}});out.push({kind,at,end,frames:await shown(r),last,falls,file:await read(r.blob)})}
let why='';const going=E.makeClip(blob,{kind:'slow',at:2,progress:p=>{if(p>.3)E.stop()}}).catch(e=>{why=e.message});await going;E.stop(false);out.push({stopped:why});return out}'''
MORE='''async()=>{const E=await import('/engine.js'),blob=await(await fetch('/in.mp4')).blob(),read=b=>new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result);f.readAsDataURL(b)}),shot=(await E.grab(blob,1)).blob,shots=[shot,(await E.grab(blob,3)).blob,(await E.grab(blob,4)).blob],out=[];let text='';
for(const [tune,size] of [['bright','usual'],['playful','short'],['calm','long'],['','usual']]){const t0=performance.now(),had=!!text,r=await E.makeClip(blob,{kind:'highlight',tune,size,had:{tune:'lively',size:'usual'},shots,moments:E.readMoments(text),remember:async t=>{text=t}});
out.push({tune,size,got:r.size,note:r.note,secs:(performance.now()-t0)/1000,had,kept:text.length,lengths:E.lengths(E.readMoments(text),tune,3)[r.size],file:await read(r.blob)})}
return out}'''
bad=0
def check(name,ok,more=''):
    global bad; bad+=not ok; print('ok  ' if ok else 'FAIL',name,more)
def save(n,u):
    if S: open(f'{S}/{n}.mp4','wb').write(base64.b64decode(u.split(',')[1]))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(user_agent='Mozilla/5.0 (Linux; Android 17; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36'); pg.on('console',lambda m:print('  >',m.text[:200])); pg.set_default_timeout(900000)
    def h(r):
        u=r.request.url.split('app.local/')[1].split('?')[0]
        if u=='': return r.fulfill(body='<html></html>',content_type='text/html')
        f=vid if u=='in.mp4' else os.path.join(W,u)
        if not os.path.exists(f): return r.fulfill(status=404)
        r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream')
    pg.route('https://app.local/**',h); pg.goto('https://app.local/')
    got=pg.evaluate(JS); check('it can be stopped',got[-1]['stopped']=='stopped')
    for i,c in enumerate(got[:-1]):
        f,at,end=c['frames'],c['at'],c['end']; name=f"{c['kind']} at {at:.2f} of {end:.2f}:"; near=lambda n: sorted(x[1] for x in f[max(0,n-2):n+3])[2] if 2<=n<len(f)-2 else f[n][1]
        save(f"{i}-{c['kind']}",c['file']); check(name+' the progress goes up to the end',c['last']>.98 and not c['falls'])
        if c['kind']=='slow':
            a=min(max(at-.6,0),end+.03-1.2); start=max(0,a-.9); rate=len(f)/(f[-1][0]+f[1][0]); mid=(a-start)+1.2 # The moment the slow part is half way.
            want=a+.6; seen=near(round(mid*rate)); check(name+' it is in the middle of the slow part',abs(seen-want)<.1,f'{seen:.2f}, wanted {want:.2f}')
            x,y=near(round((mid-.8)*rate)),near(round((mid+.8)*rate)); check(name+' which goes at half speed',abs((y-x)/1.6-.5)<.08,f'{(y-x)/1.6:.2f}')
            check(name+' and begins a moment before',abs(f[0][1]-start)<.1,f'{f[0][1]:.2f}, wanted {start:.2f}')
        else:
            a=min(max(at-1,0),end+.03-2); check(name+' it goes from one second before to one after, and back',abs(f[0][1]-a)<.1 and abs(near(15)-a-1)<.12 and abs(f[29][1]-a-2)<.15 and abs(near(44)-a-1)<.15 and abs(f[-1][1]-a)<.1,' '.join(f'{f[n][1]:.2f}' for n in (0,15,29,44,-1)))
    if S:
        v=pg.evaluate(MORE)
        for i,c in enumerate(v): save(f"version-{i}-{c['tune'] or 'none'}-{c['size']}",c['file']); print('    ',{k:x for k,x in c.items() if k!='file'})
        check('only the first looked at the video again',[c['had'] for c in v]==[False,True,True,True] and max(c['secs'] for c in v[1:])<v[0]['secs'])
    b.close()
sys.exit(bad>0)
