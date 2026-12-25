# Runs the engine on a video in desktop Chrome: python3 tools/test_engine.py video.mp4 outdir [wide.mp4 [shift]] (EVEN_CALM=1 makes everything anyway)
# Says it's Android, as the library that reads video then works differently: it copies each frame.
import sys,os,mimetypes,time,base64,json
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www')
vid=sys.argv[1]; out=sys.argv[2]; os.makedirs(out,exist_ok=True); wide=sys.argv[3] if len(sys.argv)>3 else None; shift=float(sys.argv[4]) if len(sys.argv)>4 else 0
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(user_agent='Mozilla/5.0 (Linux; Android 17; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36'); pg.on('console',lambda m:print('  >',m.text[:300]))
    def h(r):
        u=r.request.url.split('app.local/')[1].split('?')[0]
        if u=='': return r.fulfill(body='<html></html>',content_type='text/html')
        f=vid if u=='in.mp4' else wide if u=='wide.mp4' and wide else os.path.join(W,u)
        if not os.path.exists(f): return r.fulfill(status=404)
        t='text/javascript' if f.endswith('js') else (mimetypes.guess_type(f)[0] or 'application/octet-stream')
        r.fulfill(path=f,content_type=t)
    pg.route('https://app.local/**',h); pg.goto('https://app.local/'); pg.set_default_timeout(900000)
    n=[0]
    def save(name,b64): open(f'{out}/{name}','wb').write(base64.b64decode(b64.split(',')[1]))
    pg.expose_function('save',save)
    r=pg.evaluate('''async([wide,shift,evenCalm])=>{const E=await import('/engine.js');const blob=await(await fetch('/in.mp4')).blob();let n=0,last='',t0=performance.now();const times=[];
     const r=await E.makeTake(blob,{evenCalm,wide:wide&&{shift,get:async()=>(await fetch('/wide.mp4')).blob()},progress:(p,l)=>{if(l!==last){times.push(l+' @'+((performance.now()-t0)/1000).toFixed(1));last=l}},judge:async a=>{console.log('judge got',a.length);return E.readVerdict('BEST: 2\\nBAD: none\\nTITLE: Test take',a.length)},emit:async it=>{const u=await new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result);f.readAsDataURL(it.blob)});await save(String(n++).padStart(2,'0')+'-'+it.kind+(it.type==='photo'?'.jpg':'.mp4'),u)}});
     return {times,quiet:r.quiet+', calm '+r.calm,failed:r.failed,title:r.title,d:r.duration,frames:r.analysis.frames.filter((_,i)=>i%6==0).map(f=>({t:+f.t.toFixed(1),score:+f.score.toFixed(2),sharp:+f.sharp.toFixed(2),faces:f.faces.map(x=>[+x.eyes.toFixed(2),+x.smile.toFixed(2),+x.facing.toFixed(2),+x.w.toFixed(2)]),obj:f.objects.map(o=>o.label+o.score)}))}}''',[bool(wide),shift,bool(os.environ.get('EVEN_CALM'))])
    print('\n'.join(r['times'])); print('failed',r['failed'],r['title']); print(r['quiet'])
    for f in r['frames']: print(json.dumps(f))
    b.close()
