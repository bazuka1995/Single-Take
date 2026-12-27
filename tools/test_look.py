# Tries looking through a take: a closer look with two fingers, ticking, the original's row of frames, and photos while a take is made. It draws its own pictures and video. python3 tools/test_look.py [outdir]
import sys,os,json,base64,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
MOCK="""window.F={};window.L=[];const say=(c,v)=>setTimeout(()=>fromApp('reply',{call:c,value:v}));
window.App={colours:()=>'{}',list:()=>JSON.stringify(Object.values(F)),ready(){window._ready=1},remove(id){delete F[id]},removeFiles(){},buzz(){},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,nanoStatus(c){say(c,'none')},nanoWarm(){},pick(){},
stopping(){},working(){},progress(){},note(){},ended(){},gone(c){say(c,[])},save(c,i,n){say(c,n)},write:()=>true,writeMeta(id,j){F[id]=JSON.parse(j);return true}};
window.take=(id,wide=false,rest={})=>{const file=(n,kind,title,more)=>({name:(wide?'wide-':'')+n,thumb:(wide?'wide-':'')+n+'-t.jpg',kind,title,type:n.endsWith('jpg')?'photo':'video',...more});
F[id]={id,created:+id.slice(1),taken:+id.slice(1),done:true,camera:true,title:'Take '+id,items:[file('1.jpg','best','Top pick',{best:true}),file('2.jpg','best','Best shot'),file('3.jpg','best','Best shot'),file('4.mp4','boomerang','Boomerang'),file('original.mp4','original','Original video',{saved:true})],...rest}};"""
ENGINE="""export * from './real.js';let no=null;export const stop=(on=true)=>{if(on)no?.(new Error('stopped'))};export const timings=()=>'';
export const makeTake=(b,o)=>new Promise((ok,n)=>{no=n;window._no=m=>n(new Error(m));window._item=(kind,type)=>o.emit({kind,title:kind,type,blob:new Blob(['new']),thumb:new Blob(['t'])})});"""
# Ten seconds, a different grey each half second, so that a moment can be told from its colour.
VIDEO="""async()=>{const M=await import('./lib/mediabunny.min.mjs'),c=document.createElement('canvas');c.width=320;c.height=240;const x=c.getContext('2d'),o=new M.Output({format:new M.WebMOutputFormat(),target:new M.BufferTarget()}),v=new M.CanvasSource(c,{codec:'vp8',bitrate:4e5,keyFrameInterval:1});o.addVideoTrack(v,{frameRate:10});await o.start();
for(let i=0;i<100;i++){const g=Math.floor(i/5)*12;x.fillStyle=`rgb(${g},${g},${g})`;x.fillRect(0,0,320,240);await v.add(i/10,.1)}await o.finalize();let s='';for(const b of new Uint8Array(o.target.buffer))s+=String.fromCharCode(b);return btoa(s)}"""
bad=0; video=b''
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}',flush=True)
def serve(r):
    u=r.request.url.split('app.local/')[1].split('?')[0]
    if u=='engine.js': return r.fulfill(body=ENGINE,content_type='text/javascript')
    if u.startswith('takes/'):
        if u.endswith('.mp4'): return r.fulfill(body=video,content_type='video/webm')
        w,h=(1600,900) if 'wide' in u else (1200,1600); return r.fulfill(body=f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}"><rect width="100%" height="100%" fill="#468"/><circle cx="50%" cy="50%" r="300" fill="#fc6"/></svg>',content_type='image/svg+xml')
    f=os.path.join(W,'engine.js' if u=='real.js' else u)
    r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
    c=b.new_context(viewport={'width':412,'height':892},has_touch=True,is_mobile=True,reduced_motion='reduce'); pg=c.new_page(); pg.set_default_timeout(8000); pg.on('pageerror',lambda e:check('no errors',str(e),''))
    pg.add_init_script(MOCK); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); video=base64.b64decode(pg.evaluate(VIDEO)); cdp=c.new_cdp_session(pg)
    wait=lambda ms=200: pg.wait_for_timeout(ms); js=lambda s: pg.evaluate(s); tap=lambda s: (pg.locator(s).tap(),wait()); text=lambda s: pg.locator(s).inner_text(); cell=lambda n: (pg.locator('#film .cell').nth(n).tap(),wait(500)); shot=lambda n: S and pg.screenshot(path=f'{S}/{n}.png')
    def until(s,ms=6000):
        """Waits for this, and says whether it came."""
        try: pg.wait_for_function(s,timeout=ms); return True
        except Exception: return False
    at=lambda: js("Math.round(document.querySelector('#pager').scrollLeft/document.querySelector('#pager').clientWidth)"); near=lambda: js("document.querySelector('#pager').classList.contains('near')")
    page=lambda n: f"document.querySelectorAll('.page')[{n}]"; big=lambda n=None: js(f"(()=>{{const i={page(at() if n is None else n)}.querySelector('img,video');return Math.round(i.getBoundingClientRect().width/i.offsetWidth*10)/10}})()")
    def start(s="take('a1')",n=0):
        pg.reload(); pg.wait_for_function('window._ready'); js(s); js("fromApp('open',{id:Object.keys(F)[0]})"); wait(300); n and see(n); n<3 and until(f"{page(n)}.querySelector('img')?.naturalWidth>0")
    def see(n): js(f"(()=>{{const p=document.querySelector('#pager');p.scrollTo({{left:{n}*p.clientWidth,behavior:'instant'}})}})()"); wait(400)
    def touch(kind,*pts): cdp.send('Input.dispatchTouchEvent',{'type':'touch'+kind,'touchPoints':[{'x':x,'y':y,'id':i} for i,(x,y) in enumerate(pts)]})
    def middle(): r=pg.locator('#pager').bounding_box(); return r['x']+r['width']/2,r['y']+r['height']/2
    def pinch(a,z):
        x,y=middle(); touch('Start',(x-a/2,y)); touch('Start',(x-a/2,y),(x+a/2,y))
        for i in range(1,9): d=a+(z-a)*i/8; touch('Move',(x-d/2,y),(x+d/2,y)); wait(16)
        touch('End'); wait(100)
    def drag(dx,dy=0,x=None,y=None,steps=8):
        mx,my=middle(); x=mx if x is None else x; y=my if y is None else y; touch('Start',(x,y))
        for i in range(1,steps+1): touch('Move',(x+dx*i/steps,y+dy*i/steps)); wait(20)
        touch('End'); wait(500)
    def twice(): x,y=middle(); pg.touchscreen.tap(x,y); wait(60); pg.touchscreen.tap(x,y); wait(150)

    # A closer look at a photo.
    start(); check('a photo starts as it fits',[big(),near()],[1,False]); pinch(80,240); check('two fingers make it bigger',[big(),near(),at()],[3,True,0]); shot('near')
    left=lambda: js(f"{page(0)}.querySelector('img').getBoundingClientRect().x"); was=left(); drag(-60); check('one finger moves it, and the page stays',[round(was-left()),at()],[60,0])
    drag(-900,steps=20); r=js(f"(()=>{{const i={page(0)}.querySelector('img').getBoundingClientRect(),p=document.querySelector('#pager').getBoundingClientRect();return Math.round(i.right-p.right)}})()"); check('but no further than its edge',r,0)
    pinch(80,2000//5); check('up to six times',big(),6); pinch(300,30); check('and back to how it fits, no smaller',[big(),near()],[1,False]); drag(-300); check('then a swipe goes on to the next one',at(),1)
    start(); twice(); k=big(); check('two taps make it bigger',[k>=2,near()],[True,True]); twice(); check('two more put it back',[big(),near()],[1,False])
    twice(); cell(1); check('another item starts as it fits',[at(),big(),big(0),near()],[1,1,1,False]); cell(2); drag(300); check('and swiping works',at(),1)
    start("take('a1');take('a2')"); twice(); js("fromApp('open',{id:'a2'})"); wait(400); check('so does another take',[big(),near()],[1,False]); twice(); js('goBack()'); js("fromApp('open',{id:'a2'})"); wait(400); check('and the same one, opened again',[big(),near()],[1,False])
    twice(); pg.set_viewport_size({'width':882,'height':832}); wait(300); check('unfolding puts it back',[big(),near(),at()],[1,False,0]); pg.set_viewport_size({'width':412,'height':892}); wait(200)
    start(n=3); twice(); pinch(80,240); check('a clip stays as it is',[big(),near()],[1,False])
    start(); js("(()=>{const d=HTMLImageElement.prototype.decode;HTMLImageElement.prototype.decode=function(){return this.src.endsWith('/1.jpg')?new Promise(r=>window._in=r).then(()=>d.call(this)):d.call(this)}})();goBack();fromApp('open',{id:'a1'})"); wait(400); x,y=middle(); touch('Start',(x-40,y)); touch('Start',(x-40,y),(x+40,y)); touch('Move',(x-60,y),(x+60,y)); wait(50); js('_in()'); wait(); touch('Move',(x-120,y),(x+120,y)); wait(50); touch('End'); check('the full photo may come in while two fingers are on the small one',[js(f"{page(0)}.querySelector('img').src.endsWith('/1.jpg')"),big()],[True,3])
    start("const r=createImageBitmap,say=(c,v)=>setTimeout(()=>fromApp('reply',{call:c,value:v}));window.createImageBitmap=()=>r(new ImageData(9,9));App.nanoStatus=c=>say(c,'ready');App.nanoAsk=c=>{window._says=()=>say(c,'BEST: 2\\nBAD: none\\nTITLE: A cat')};take('a1',false,{later:true});fromApp('shown',{})"); until('!!window._says'); pinch(80,240); js('_says()'); wait(900); check('Nano’s choice waits for a closer look',[big(),js('F.a1.later')],[3,True]); pinch(240,40); check('and comes after it',until('F.a1.later===false'),True)

    # Choosing: what's ticked is what's on the screen.
    ticked=lambda: js("[...document.querySelectorAll('#film .cell')].map((c,i)=>c.getAttribute('aria-pressed')==='true'?i:-1).filter(i=>i>=0)"); marked=lambda: js("[...document.querySelectorAll('.page')].map((p,i)=>p.classList.contains('ticked')?i:-1).filter(i=>i>=0)")
    start(); tap('#select'); cell(2); wait(500); check('ticking a small picture shows it, straight',[ticked(),marked(),js("document.querySelector('#pager').scrollLeft/document.querySelector('#pager').clientWidth")],[[0,2],[0,2],2]); shot('ticked'); pg.touchscreen.tap(*middle()); wait(); check('a tap on the big one unticks it',[ticked(),marked()],[[0],[0]])
    see(1); pg.touchscreen.tap(*middle()); wait(); check('and swiping there and tapping ticks it',ticked(),[0,1]); twice(); check('two quick taps tick and untick, and don’t zoom',[ticked(),near()],[[0,1],False])
    see(4); until("document.querySelectorAll('.reel canvas').length===8"); tap('#play'); check('the original’s own button doesn’t tick it',ticked(),[0,1]); pg.touchscreen.tap(*middle()); wait(); check('its picture does',ticked(),[0,1,4]); tap('#select'); check('Done leaves nothing marked',marked(),[]); 
    start(); r=pg.locator('#film .cell').nth(1).bounding_box(); x,y=r['x']+20,r['y']+20; touch('Start',(x,y)); wait(700); touch('End'); wait(500); check('holding a small picture ticks it and shows it',[ticked(),at()],[[1],1])
    start(); pg.touchscreen.tap(*middle()); wait(400); check('a tap while not choosing does nothing',[ticked(),near()],[[],False])
    start(); pinch(80,240); tap('#select'); pg.touchscreen.tap(*middle()); wait(); check('a tap on a closer look unticks it too',[ticked(),big()],[[],3]); pg.touchscreen.tap(*middle()); wait(); check('and ticks it',[ticked(),big()],[[0],3])

    spot=lambda: js(f"(()=>{{const r={page(0)}.querySelector('img').getBoundingClientRect();return [r.x+r.width*.3,r.y+r.height*.35]}})()"); same=lambda a,b: [abs(a[0]-b[0])<4,abs(a[1]-b[1])<4]
    start(); x,y=was=spot(); touch('Start',(x-30,y)); touch('Start',(x-30,y),(x+30,y)); [(touch('Move',(x-30-60*i/8,y),(x+30+60*i/8,y)),wait(16)) for i in range(1,9)]; touch('End'); wait(100); check('two fingers keep what’s between them in place',same(spot(),was),[True,True])
    start(); x,y=was=spot(); pg.touchscreen.tap(x,y); wait(60); pg.touchscreen.tap(x,y); wait(150); check('two taps go to where they were',same(spot(),was),[True,True])

    # The original: its row of frames, and where it was left.
    v="document.querySelector('.page:last-child video')"; now=lambda: round(js(v+'.currentTime'),1); still=lambda: js(v+'.paused'); reel=lambda: pg.locator('.reel').bounding_box()
    start(n=4); check('the row shows its frames',until("document.querySelectorAll('.reel canvas').length===8"),True); wait(400); dark=js("[...document.querySelectorAll('.reel canvas')].map(c=>c.getContext('2d').getImageData(c.width/2,20,1,1).data[0])"); check('in their order',dark==sorted(dark) and dark[-1]-dark[0]>120,True)
    check('it plays by itself, like the clips',still(),False); r=reel(); drag(r['width']/2-20,0,r['x']+20,r['y']+24); check('dragging along the row stops at that moment',[abs(now()-5)<=.2,still(),at()],[True,True,4]); shot('original')
    t=js(v+'.currentTime'); tap('#next'); a=js(v+'.currentTime'); tap('#prev'); check('a step on and a step back',[round(a-t,3),round(js(v+'.currentTime')-t,3)],[.033,0])
    see(0); see(4); wait(300); check('left and shown again, it stands where it was',[abs(js(v+'.currentTime')-t)<.05,still()],[True,True]); tap('#play'); wait(500); check('and plays on from there',[5<=now()<=6.5,still(),pg.locator('#play').get_attribute('aria-label')],[True,False,'Pause'])
    see(3); check('it stops while something else is shown',js(v+'?.paused??true'),True); see(4); wait(300); check('and goes on after',[now()>=5,still()],[True,False]); pg.touchscreen.tap(*(lambda r:(r['x']+r['width']/2,r['y']+r['height']/2))(pg.locator('.page:last-child video').bounding_box())); wait(); check('a tap on it stops it',still(),True)
    pg.locator('.reel input').evaluate("i=>{i.value=8;i.dispatchEvent(new Event('input'))}"); wait(300); check('the slider works for a keyboard and TalkBack',[abs(now()-8)<=.1,pg.locator('.reel input').get_attribute('aria-valuetext')],[True,'8.0 seconds'])
    js("goBack();fromApp('open',{id:'a1'})"); wait(); see(4); wait(500); check('a take opened again starts its original at the start',now()<3,True)
    start(); js("(()=>{const f=window.fetch;window.fetch=async u=>{if(String(u).endsWith('original.mp4'))await new Promise(r=>window._in=r);return f(u)}})()"); see(4); r=reel(); drag(r['width']*.7-20,0,r['x']+20,r['y']+24); js('_in()'); until(v+'?.currentTime>.3'); check('a finger on the row before the video is there does nothing',js("(v=>[Math.abs(parseFloat(document.querySelector('.reel').style.getPropertyValue('--at'))-v.currentTime*10)<3,v.paused])("+v+")"),[True,False])

    # Other frames: from a photo to where it's from in the original. The picture there is a different grey each half second, new at 6.0.
    AT="take('a1');F.a1.items[1].at=6"; more=lambda: pg.locator('#others').is_visible(); high=lambda: js("document.querySelector('#pager').clientHeight"); grey=lambda: js(f"(()=>{{const c=document.createElement('canvas'),x=c.getContext('2d');x.drawImage({v},0,0);return x.getImageData(9,9,1,1).data[0]}})()")
    start(AT); a=(more(),high()); see(1); b_=(more(),high()); see(3); check('only a photo whose moment is known offers its other frames',[a[0],b_[0],more()],[False,True,False]); check('and the picture keeps its size',a[1]==b_[1]==high(),True)
    see(1); shot('others'); tap('#others'); until(f"{v}?.currentTime>5&&!{v}.seeking"); wait(500); check('it opens the original there, standing still',[at(),round(js(v+'.currentTime'),2),still()],[4,6.0,True]); check('on that very frame, not the one before',abs(grey()-144)<=4,True); shot('others-there')
    tap('#prev'); wait(300); check('one step back is the frame before',abs(grey()-132)<=4,True); see(1); see(4); check('coming back it stands where it was left',round(js(v+'.currentTime'),1),6.0); drag(100,0,r['x']+20,r['y']+24); see(1); tap('#others'); wait(700); check('and the button goes to the photo’s moment again',round(js(v+'.currentTime'),2),6.0)
    start(AT,1); wait(500); q=pg.locator('#others').bounding_box(); two=lambda: pg.touchscreen.tap(q['x']+q['width']/2,q['y']+q['height']/2); two(); wait(250); two(); wait(900); check('a second tap right after it starts no boomerang',[js("document.querySelector('#making').hidden"),js('F.a1.items.length'),at()],[True,5,4]); check('and the buttons there work again',js("getComputedStyle(document.querySelector('#acts')).pointerEvents"),'auto')
    start(); check('a finger finds the big photo, for TalkBack',until("(r=>document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).alt)(document.querySelector('#pager').getBoundingClientRect())==='Top pick'"),True)
    pg.set_viewport_size({'width':882,'height':832}); start(AT,1); shot('others-unfolded'); check('unfolded too',more(),True); pg.set_viewport_size({'width':892,'height':412}); start(AT,1); shot('others-sideways'); check('and turned sideways',more(),True); pg.set_viewport_size({'width':412,'height':892})
    start("take('a1');F.a1.items[1].at=6;F.a1.items.pop()",1); check('not without the original',more(),False); start("take('a1');F.a1.items[1].at=0",1); check('a photo of the very first frame has them too',more(),True)

    # Unfolded, an upright take has its picture beside the rest. A wide one, and the folded screen, have it above.
    pg.set_viewport_size({'width':882,'height':832})
    for wide in (False,True):
        start(f"take('a1',{str(wide).lower()});document.querySelector('#takes').replaceChildren()"); q=js("(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),p=r('#pager'),f=r('#film'),g=r('footer');return [f.left>=p.right-1,f.top>=p.bottom-1,Math.max(p.bottom,f.bottom)<=innerHeight]})()"); 
        if wide: js("fromApp('open',{id:'a1'})")
        check(('a wide' if wide else 'an upright')+' take unfolded',q[:1] if not wide else q[1:2],[True])
    pg.set_viewport_size({'width':412,'height':892})

    # Photos can be looked at while the rest is being made.
    NEW="{id:'n9',created:9,taken:9,done:false,camera:true,title:'',seconds:9,items:[{name:'original.mp4',thumb:'o-t.jpg',kind:'original',title:'Original video',type:'video',saved:true}]}"; seen=lambda: js("[!document.querySelector('#seen').hidden,!document.querySelector('#source').hidden]"); got=lambda n: (pg.locator('#arrivals .cell').nth(n).tap(),wait(300))
    start("take('a1');take('a2')"); js('goBack()'); js(f"F.n9={NEW};fromApp('video',F.n9)"); until('!!window._item'); [(js(f"_item({k})"),until(f"document.querySelectorAll('#arrivals .cell').length==={n}")) for n,k in enumerate(("'best','photo'","'best','photo'","'boomerang','video'"),1)]; # One at a time, as the engine does: together they sometimes came in another order.
    check('while making, the video shows',seen(),[False,True])
    pg.set_viewport_size({'width':882,'height':832}); js("document.querySelector('#work').classList.add('tall')"); wait(); check('unfolded, what’s finished has all the height that’s left',js("(r=>[r.bottom,getComputedStyle(document.querySelector('#work .stage')).paddingLeft])(document.querySelector('#arrivals').getBoundingClientRect())"),[832,'12px']); js("document.querySelector('#work').classList.remove('tall')"); pg.set_viewport_size({'width':412,'height':892}); wait()
    got(0); check('a finished photo can be looked at',[seen(),js("document.querySelector('#seen').getAttribute('src')").endswith('best.jpg'),js("document.querySelector('#source').paused")],[[True,False],True,True]); shot('making'); got(1); check('and the next',[seen(),js("[...document.querySelectorAll('#arrivals .cell')].map(c=>c.getAttribute('aria-pressed'))")],[[True,False],['false','true','false']])
    js("fromApp('hidden',{});fromApp('shown',{})"); wait(); check('behind a photo the video stays still after the app was left',js("document.querySelector('#source').paused"),True); js('goBack()'); tap('#now'); check('and after going home',js("document.querySelector('#source').paused"),True)
    got(2); check('a clip has to wait',[seen(),text('#toast')],[[True,False],'You can play clips once the take is ready']); got(1); check('the same one again brings back the video',seen(),[False,True])
    js("goBack();fromApp('open',{id:'a1'})"); wait(300); see(4); wait(600); check('the row of another take’s original isn’t read meanwhile',js("document.querySelectorAll('.reel canvas').length"),0)
    js('goBack()'); tap('#now'); got(0); js("_no('nothing')"); wait(400); js(f"F.n8={{...{NEW},id:'n8'}};window._item=null;fromApp('video',F.n8)"); until('!!window._item'); check('the next take starts with its own video',[seen(),js("document.querySelectorAll('#arrivals .cell').length")],[[False,True],0])
    b.close()
print('all fine' if not bad else f'{bad} wrong'); sys.exit(1 if bad else 0)
