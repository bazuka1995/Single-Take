# Only takes pictures of every screen, to look at: it checks nothing. With a stand-in for the Android side: python3 tools/test_ui.py video.mp4 outdir [light|dark]
import sys,os,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); vid=sys.argv[1]; S=sys.argv[2]; os.makedirs(S,exist_ok=True)
files={}
mock='''window.App={_r(c,v){setTimeout(()=>fromApp('reply',{call:c,value:v}),50)},colours:()=>'{}',list(){return syncList()},ready(){fromApp('insets',{top:36,bottom:20,left:0,right:0});window._ready=1},record(){window._opened='phone'},pick(){},recordBoth(){window._opened='both'},buzz(){},hasBoth(){return !!window._lenses},length(){return window._length||15},setLength(n){window._length=n},edit(i,n){window._edited=n},note(t){(window._notes=window._notes||[]).push(t)},shareReport(){window._report=1},stopping(){},working(id){window._working=id},progress(p,t){window._progress=[p,t]},ended(id,t){window._ended=[id,t]},recording(f,u){window._recording=[f,u]},writeMeta(id,j){if(window._full)return false;F[id+'/take.json']=j;return true},removeFiles(id,n){n.split(',').forEach(x=>delete F[id+'/'+x])},
remove(id){for(const k of Object.keys(F))if(k.startsWith(id))delete F[k]},share(i,n){window._shared=n},save(c,i,n,t){window._saved=n;this._r(c,n)},gone(c){this._r(c,[])},nanoStatus(c){this._r(c,window._nano||'download')},nanoDownload(c){window._nano='ready';this._r(c,true)},
nanoWarm(){},nanoAsk(c,p,q){window._asked=p.split('|').length;this._r(c,'BEST: 2\\nBAD: none\\nTITLE: Man walking off')},write(id,n,b,a){if(window._full)return false;F[id+'/'+n]=(a?F[id+'/'+n]:'')+atob(b);put(id+'/'+n,b,a);return true}};
const F={};window.F=F;window.video=(id,camera,more)=>{const t={id,created:+id.slice(1),taken:+id.slice(1),camera,done:false,title:'',items:[{name:'original.mp4',kind:'original',title:'Original video',type:'video',saved:camera}],...more};F[id+'/take.json']=JSON.stringify(t);return t};
function syncList(){return JSON.stringify(Object.keys(F).filter(k=>k.endsWith('take.json')).map(k=>JSON.parse(F[k])).sort((a,b)=>b.created-a.created))}'''
import base64
def put(k,b,a): files[k]=(files.get(k,b'') if a else b'')+base64.b64decode(b)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(viewport={'width':412,'height':892},device_scale_factor=1.5,color_scheme=sys.argv[3] if len(sys.argv)>3 else 'light')
    pg.on('console',lambda m:print('  >',m.text[:300])); pg.on('pageerror',lambda e:print('ERR',e)); pg.expose_function('put',put); pg.add_init_script(mock)
    def h(r):
        u=r.request.url.split('app.local/')[1]
        if u.startswith('takes/'):
            k=u[6:]
            if k.endswith('original.mp4'): return r.fulfill(path=vid,content_type='video/mp4')
            return r.fulfill(body=files[k],content_type='image/jpeg' if k.endswith('jpg') else 'video/mp4') if k in files else r.fulfill(status=404)
        f=os.path.join(W,u)
        if not os.path.exists(f): return r.fulfill(status=404)
        r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else (mimetypes.guess_type(f)[0] or 'application/octet-stream'))
    pg.route('https://app.local/**',h); pg.set_default_timeout(400000); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); pg.wait_for_timeout(500)
    pg.screenshot(path=S+'/1.png'); pg.click('#nanoGet'); pg.wait_for_timeout(400)
    pg.evaluate("fromApp('video',video('t1766520000000',true))"); pg.wait_for_function("document.querySelectorAll('#arrivals .cell').length>4||!document.querySelector('#take').hidden"); pg.screenshot(path=S+'/2.png')
    pg.wait_for_selector('#take:not([hidden])'); pg.wait_for_timeout(1500); pg.screenshot(path=S+'/3.png'); print('asked',pg.evaluate('_asked'))
    n=pg.locator('#film .cell').count(); print('items',n)
    for i in range(n): pg.locator('#film .cell').nth(i).click(); pg.wait_for_timeout(500)
    pg.locator('#film .cell').nth(n-2).click(); pg.wait_for_timeout(1500); print(pg.inner_text('#label'), pg.evaluate("(()=>{const v=document.querySelectorAll('#pager .page')[%d].querySelector('video');return [v.videoWidth,v.paused,v.currentTime]})()"%(n-2)))
    pg.locator('#film .cell').nth(n-1).click(); pg.wait_for_timeout(1500); pg.evaluate("document.querySelectorAll('#pager .page')[%d].querySelector('video').currentTime=3.2"%(n-1)); pg.wait_for_timeout(400); pg.screenshot(path=S+'/keep.png')
    pg.click('#grab'); pg.wait_for_function("document.querySelectorAll('#film .cell').length>%d"%n); pg.wait_for_timeout(900); pg.screenshot(path=S+'/kept.png'); print('kept', pg.inner_text('#label'))
    pg.click('#saveAll'); pg.wait_for_timeout(500); pg.screenshot(path=S+'/4.png'); print(pg.inner_text('#toast')); pg.click('#share'); print(pg.evaluate('_shared'))
    print('back',pg.evaluate('goBack()')); pg.wait_for_timeout(4000); pg.screenshot(path=S+'/5.png')
    pg.locator('.take').first.click(); pg.click('#bin'); pg.wait_for_timeout(300); pg.screenshot(path=S+'/6.png'); pg.click('#ask .main'); pg.wait_for_timeout(300); print('left',pg.locator('.take').count(), pg.evaluate('goBack()'))
    b.close()
