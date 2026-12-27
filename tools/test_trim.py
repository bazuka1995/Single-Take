# Tries the trim screen with a real video, up to where the making starts. python3 tools/test_trim.py video.mp4 [outdir]   (a video of 6 to 60 s)
import sys,os,json,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); vid=sys.argv[1]; S=sys.argv[2] if len(sys.argv)>2 else None
if S: os.makedirs(S,exist_ok=True)
# F is each take's take.json. _busy is what the phone thinks: a video handed over counts until the page has said something about it (see working in MainActivity).
MOCK="""window.F={};window._gone=[];window._made=[];window._work='';window._handed=false;window.App={colours:()=>'{}',list:()=>JSON.stringify(Object.values(F).map(j=>JSON.parse(j)).reverse()),
writeMeta(i,j){F[i]=j;return true},write:()=>true,removeFiles(){},ready(){window._ready=1},remove(i){_gone.push(i);delete F[i]},buzz(){},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,nanoStatus(c){setTimeout(()=>fromApp('reply',{call:c,value:'none'}))},
pick(){},progress(){},note(){},ended(){},stopping(){},working(i){_work=i;if(i)_handed=false}};window._busy=()=>_handed||!!_work;
window.video=(id,{one=true,file='in',...more}={})=>{const t={id,created:1,taken:1,camera:false,done:false,title:'',seconds:SECONDS,bytes:9e6,items:[{name:file+'.mp4',kind:'original',title:'Original video',type:'video'}],...more};F[id]=JSON.stringify(t);_handed=true;fromApp('video',{...t,one})}"""
# The making itself is pretend: it notes the part and waits for _end.
FAKE="""export async function makeTake(blob,o){const n=window._made.push(o.part);await new Promise(r=>{const i=setInterval(()=>{if(window._end>=n){clearInterval(i);r()}},20)});const c=document.createElement('canvas');const b=await new Promise(r=>c.toBlob(r));
await o.emit({kind:'best',title:'Top pick',type:'photo',blob:b,thumb:b,best:true});return{title:'',judged:false,calm:false,hdr:false,duration:1,width:1,height:1,fps:30,failed:[],quiet:''}}"""
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}')
def serve(r):
    u=r.request.url.split('app.local/')[1].split('#')[0]
    if u.endswith('/in.mp4'): return r.fulfill(path=vid,content_type='video/mp4')
    if u.endswith('/broken.mp4'): return r.fulfill(body='not a video',content_type='video/mp4')
    if u.endswith('/slow.mp4'): return # Never answered.
    if u=='engine.js': return r.fulfill(body=open(os.path.join(W,u)).read().replace('export async function makeTake(','async function realTake(')+FAKE,content_type='text/javascript')
    f=os.path.join(W,u); r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    pg=b.new_page(); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html')
    D,START=pg.evaluate("(async()=>{const E=await import('./engine.js'),s=await E.open(await(await fetch('takes/a/in.mp4')).blob());return [s.duration,s.start]})()"); pg.close(); print(f'{D:.2f} s, from {START:.2f}')
    def page(w,h,look='light'):
        c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=look); pg=c.new_page(); pg.on('pageerror',lambda e:check('no errors',str(e),''))
        pg.add_init_script(MOCK.replace('SECONDS',str(int(D)))); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); return pg
    for w,h,look in ((412,892,'light'),(882,832,'dark'),(892,412,'light')):
        pg=page(w,h,look); cdp=pg.context.new_cdp_session(pg); t=f'{w}x{h}:'; wait=lambda ms=150: pg.wait_for_timeout(ms)
        def made(n=1):
            """The parts of the takes whose making has started, once there are `n`: a big video takes a while to open."""
            for _ in range(80 if n else 1):
                m=pg.evaluate('_made')
                if len(m)>=n: break
                wait(100)
            return m
        def fresh(): pg.reload(); pg.wait_for_function('window._ready')
        def video(i,more='{}'): pg.evaluate(f"video('{i}',{more})"); wait(200)
        def ready(): pg.wait_for_function("!document.querySelector('#cutUse').disabled",timeout=20000); wait()
        screen=lambda: pg.evaluate("[...document.querySelectorAll('main')].filter(m=>!m.hidden).map(m=>m.id).join()");  busy=lambda: pg.evaluate('_busy()'); toast=lambda: pg.locator('#toast').inner_text() if pg.locator('#toast.on').count() else ''
        take=lambda i: json.loads(pg.evaluate('i=>F[i]',i)); tap=lambda s: (pg.locator(s).tap(),wait()); size=lambda: pg.locator('#cutLength b').inner_text(); near=lambda a,b,by=.15: abs(a-b)<by
        def reached(to,by=.15,still=False):
            """Whether the video gets to a moment, and stops there if asked. How soon depends on the computer."""
            for _ in range(50):
                if near(at(),to,by) and (not still or pg.evaluate("document.querySelector('#cutVideo').paused")): return True
                pg.wait_for_timeout(100)
            return False
        def touch(kind,x=None,y=None): cdp.send('Input.dispatchTouchEvent',{'type':'touch'+kind,'touchPoints':[{'x':x,'y':y}] if x is not None else []})
        def drag(s,to,grab=.5):
            """Drags a handle to a share of the strip, held anywhere on it."""
            q=pg.locator(s).bounding_box(); k=pg.locator('#track').bounding_box(); edge=q['x']+(48 if s=='#cutFrom' else 0); x,y=q['x']+48*grab,q['y']+30; by=k['x']+k['width']*to-edge
            touch('Start',x,y)
            for i in range(1,9): touch('Move',x+by*i/8,y); pg.wait_for_timeout(16)
            touch('End'); wait(250)
        at=lambda: pg.evaluate("document.querySelector('#cutVideo').currentTime")

        video('a'); ready(); check(t+' one video asks which part',[screen(),made(0),busy(),size()],['trim',[],False,f'{D:.1f} s'])
        pg.wait_for_function("(c=>c&&c.getContext('2d').getImageData(20,60,1,1).data[3])(document.querySelector('#frames canvas:last-child'))"); wait(300)
        if S: pg.screenshot(path=f'{S}/{w}-all.png')
        check(t+' the handles are big enough and on the screen',pg.evaluate("[...document.querySelectorAll('#track input')].every(e=>{const r=e.getBoundingClientRect();return r.width>=48&&r.height>=48&&r.left>=0&&r.right<=innerWidth})"),True)
        check(t+' nothing overlaps or is cut off',pg.evaluate("(()=>{const r=['.stage','#cutRow','#range','#cutHint','footer'].map(s=>document.querySelector('#trim '+s).getBoundingClientRect());const side=innerWidth>innerHeight&&innerHeight<=520;return r.every((q,i)=>q.height>10&&(!i||(side&&i===1?q.left>=r[0].right-1:q.top>=r[i-1].bottom-1)))&&r.at(-1).bottom<=innerHeight+1&&r[0].bottom<=innerHeight+1&&r[0].height>(side?250:90)})()"),True)
        check(t+' the strip has pictures',pg.evaluate("[...document.querySelectorAll('#frames canvas')].map(c=>c.getContext('2d').getImageData(20,60,1,1).data[3])"),[255]*8)
        drag('#cutFrom',.3,.2); check(t+' the start moves with the finger, and shows',reached(START+.3*D),True); drag('#cutTo',.8,.9); check(t+' so does the end',[reached(START+.8*D-.05),size()],[True,f'{.5*D:.1f} s'])
        if S: pg.screenshot(path=f'{S}/{w}-part.png')
        tap('#cutPlay'); wait(300); going=pg.evaluate("!document.querySelector('#cutVideo').paused"); label=pg.locator('#cutPlay').get_attribute('aria-label'); check(t+' it plays from the start of the part',[going,label,START+.3*D-.1<at()<START+.3*D+1.2],[True,'Pause',True])
        pg.evaluate(f"document.querySelector('#cutVideo').currentTime={START+.8*D-.4}"); check(t+' and stops at its end',reached(START+.8*D,still=True),True); wait(500); check(t+' and stays there',reached(START+.8*D,still=True),True)
        drag('#cutTo',0); check(t+' never shorter than a second',size(),'1.0 s'); drag('#cutTo',.8)
        tap('#cutUse'); part=take('a').get('part') or {}; check(t+' only that part is made, on the video’s own clock',[screen(),len(made()),near(made()[0]['from'],START+.3*D),near(made()[0]['to'],START+.8*D),part==made()[0],busy()],['work',1,True,True,True,True])
        video('b'); check(t+' while one is made, the next waits whole and it says so',[screen(),'All of it is used' in toast(),take('b').get('part')],['work',True,None])
        pg.evaluate('_end=9'); n=len(made(2)); pg.wait_for_function('!_work'); check(t+' then it’s made too',[n,busy()],[2,False])

        fresh(); video('a'); ready(); tap('#cutAll'); check(t+' or all of it',[screen(),made(),'part' in take('a')],['work',[None],False])
        fresh(); video('a'); ready(); tap('#cutUse'); check(t+' both ends untouched is all of it',[made(),'part' in take('a')],[[None],False])
        fresh(); video('a','{file:"slow"}'); check(t+' it can be left out while the video opens',[screen(),pg.locator('#cutUse').is_disabled()],['trim',True]); tap('#cutAll'); check(t+' and goes on',[screen(),busy()],['work',True])

        fresh(); video('a'); ready(); check(t+' going back is handled',pg.evaluate('goBack()'),True); wait(); check(t+' the video stays, not finished, and nothing is left running',[screen(),pg.locator('.take').count(),'Not finished' in pg.locator('.take').inner_text(),made(0),busy(),pg.evaluate('_gone')],['home',1,True,[],False,[]])
        check(t+' the trim screen lets go of it',pg.evaluate("document.querySelector('#cutVideo').getAttribute('src')"),None)
        tap('.take'); wait(400)
        if S: pg.screenshot(path=f'{S}/{w}-unfinished.png')
        check(t+' a part can still be chosen',[pg.locator('#change').inner_text(),'yet' in pg.locator('#unfinished p').inner_text()],['Choose a part',True])
        tap('#change'); ready(); drag('#cutTo',.6); pg.evaluate('goBack()'); wait(); check(t+' leaving that changes nothing',[screen(),'part' in take('a'),busy()],['home',False,False])
        tap('.take'); tap('#change'); ready(); drag('#cutTo',.6); tap('#cutUse'); check(t+' and is used',[screen(),near(made()[0]['to'],START+.6*D)],['work',True])
        fresh(); part={'from':START+1,'to':START+3.5}; pg.evaluate("p=>F.a=JSON.stringify({id:'a',created:1,taken:1,camera:true,done:false,title:'',seconds:9,bytes:9,part:p,items:[{name:'in.mp4',kind:'original',title:'Original video',type:'video'}]})",part); pg.evaluate("fromApp('open',{id:'a'})"); wait(300)
        check(t+' an unfinished one says which part',[pg.locator('#change').inner_text(),'It uses' in pg.locator('#unfinished p').inner_text()],['Change the part',True])
        tap('#change'); ready(); check(t+' and opens on it',size(),'2.5 s'); pg.evaluate('goBack()'); wait(); tap('.take'); tap('#finish'); check(t+' trying again uses the same part',made(),[part])

        # The take's own video must not stay loaded, or start playing, behind the trim screen.
        behind=lambda: pg.locator('#pager video').count()
        fresh(); video('a'); ready(); pg.evaluate('goBack()'); wait(); tap('.take'); pg.wait_for_selector('#pager video'); tap('#change'); ready(); seen=behind(); tap('#cutAll'); check(t+' choosing a part lets go of the take’s own video',[seen,screen(),behind()],[0,'work',0])
        fresh(); video('a'); ready(); pg.evaluate('goBack()'); wait(); pg.evaluate("void(window.fetch=(f=>{let n=0;return async(...a)=>{const r=await f(...a);if(!n++)await new Promise(ok=>window._go=ok);return r}})(fetch))"); tap('.take'); tap('#change'); ready(); pg.evaluate('_go()'); wait(500); check(t+' also when it was still loading',[screen(),behind()],['trim',0])

        # While it's made, the video on that screen stays inside the part too.
        fresh(); video('a'); ready(); drag('#cutTo',0); tap('#cutUse'); to=made()[0]['to']; pg.wait_for_function("to=>(v=>v.paused&&v.currentTime>=to-.1)(document.querySelector('#source'))",arg=to,timeout=20000)
        for again in ("goBack();document.querySelector('#now').click()","fromApp('hidden',{});fromApp('shown',{})"): pg.evaluate(again); wait(1500); check(t+' coming back to the making doesn’t play on past the part',[screen(),pg.evaluate("document.querySelector('#source').currentTime")<to+.9],['work',True])

        # Everything that isn't one video the person chose goes on as before.
        fresh(); video('a','{one:false}'); check(t+' a recording, or several at once, goes straight on',[screen(),made()],['work',[None]])
        fresh(); pg.evaluate("fromApp('hidden',{})"); video('a'); check(t+' so does one that arrives with nobody there',[screen(),made(),busy()],['work',[None],True]); pg.evaluate("fromApp('shown',{})"); wait(); check(t+' which is said later','all of your video is used' in toast(),True)
        fresh(); video('a','{seconds:1}'); check(t+' a very short one too',[screen(),made()],['work',[None]])
        fresh(); video('a','{file:"broken"}'); wait(300); check(t+' one that can’t be shown is used whole, and it says so',[screen(),made(),'can’t be shown' in toast(),busy()],['work',[None],True,True])
        fresh(); video('a'); ready(); pg.evaluate("fromApp('hidden',{})"); wait(); check(t+' leaving the app keeps the screen, with no work running',[screen(),busy()],['trim',False]); pg.evaluate("fromApp('shown',{})"); tap('#cutAll'); check(t+' and it carries on after',screen(),'work')

        # Two that come after each other, and something else that wants the screen.
        fresh(); video('a'); ready(); video('b'); wait(300); check(t+' a second one waits for the first',[screen(),made(0),busy()],['trim',[],False]); pg.evaluate('goBack()'); wait(300); ready(); check(t+' then has its own turn',[screen(),pg.locator('#cutLength b').count()],['trim',1]); tap('#cutAll'); check(t+' ',[take('b')['why'],len(made())],['',1])
        fresh(); video('a'); ready(); video('b','{one:false}'); check(t+' a recording is made behind it',[screen(),len(made())],['trim',1]); drag('#cutTo',.5); tap('#cutUse'); check(t+' and it waits its turn',[screen(),len(made()),take('a')['part']['to']>1],['home',1,True]); pg.evaluate('_end=1'); check(t+' then only its part is made',near(made(2)[1]['to'],START+.5*D),True)
        fresh(); pg.evaluate("F.z=JSON.stringify({id:'z',created:1,done:true,title:'Z',items:[{name:'1.jpg',kind:'best',title:'x',type:'photo'}]})"); video('a'); ready(); pg.evaluate("fromApp('open',{id:'z'})"); wait(); check(t+' opening another take loses nothing',[screen(),take('a')['done'],'yet' in take('a')['why'],busy()],['take',False,True,False])

        # Nobody is there to answer, so a video that arrives then can't wait for what's on the screen.
        gone="fromApp('hidden',{})"
        fresh(); video('a'); ready(); pg.evaluate(gone); video('b'); wait(400); check(t+' one that arrives with nobody there doesn’t wait for a trim screen',[screen(),made(),busy(),take('a')['done']],['trim',[None],True,False]); pg.evaluate("_end=1"); wait(400); check(t+' and leaves nothing running',busy(),False); pg.evaluate("fromApp('shown',{})"); wait(); check(t+' which is said',['all of your video is used' in toast(),screen()],[True,'trim']); tap('#cutAll'); check(t+' ',len(made(2)),2)
        fresh(); pg.evaluate("fromApp('unsure',{file:'x'})"); wait(); pg.evaluate(gone); video('b'); wait(400); check(t+' nor for a question',[pg.locator('#ask').is_visible(),made()],[True,[None]])
        fresh(); video('a','{one:false,seconds:400}'); pg.evaluate(gone); video('b','{one:false,seconds:400}'); wait(400); check(t+' nor does a long recording',[pg.locator('#ask').is_visible(),made()],[True,[None]])

        # Long ones. The question goes by the part.
        say=lambda: pg.locator('#ask p').inner_text() if pg.locator('#ask').is_visible() else ''
        fresh(); video('a','{seconds:400}'); ready(); check(t+' a long one opens for trimming, without a question first',[screen(),say()],['trim','']); drag('#cutTo',.5); tap('#cutUse'); check(t+' a short part of it isn’t asked about',[screen(),say(),len(made())],['work','',1])
        fresh(); video('a','{seconds:400}'); ready(); tap('#cutAll'); check(t+' all of it is','about 7 minutes' in say() and 'shorter part' in say(),True)
        if S: pg.screenshot(path=f'{S}/{w}-long.png')
        pg.evaluate('goBack()'); wait(); check(t+' dismissing that goes back to trimming',[screen(),say(),made(0)],['trim','',[]]); tap('#cutAll'); tap('#ask [value=yes]'); check(t+' or it’s made anyway',[screen(),made()],['work',[None]])
        fresh(); video('a','{one:false,seconds:400}'); check(t+' a long recording is asked about, and can be trimmed',[pg.locator('#ask [value=yes]').inner_text(),busy()],['Trim it',False]); tap('#ask [value=yes]'); ready(); drag('#cutTo',.5); tap('#cutUse'); check(t+' ',[screen(),len(made())],['work',1])
        fresh(); video('a','{one:false,seconds:400}'); tap('#ask [value=no]'); check(t+' or made anyway',made(),[None])
        fresh(); video('a','{one:false,seconds:400}'); pg.evaluate('goBack()'); wait(); check(t+' or left',[screen(),made(0),busy(),take('a')['done']],['home',[],False,False])
        fresh(); video('b','{one:false}'); video('a','{seconds:400}'); check(t+' while one is made it can only wait',[pg.locator('#ask [value=yes]').inner_text(),'trim it later' in say()],['Make it anyway',True]); tap('#ask [value=no]'); check(t+' ',[made(),busy(),'part' in take('a')],[[None],True,False])
        fresh(); video('a','{bytes:9e8}'); ready(); drag('#cutTo',.5); tap('#cutUse'); check(t+' a small part of a very big one isn’t asked about',[say(),len(made())],['',1])

        # Keyboard and TalkBack: ordinary sliders.
        fresh(); video('a'); ready(); s=pg.locator('#cutFrom'); s.focus(); [pg.keyboard.press('ArrowRight') for _ in range(12)]; wait(); check(t+' the keyboard moves the start by tenths',[s.get_attribute('aria-valuetext'),near(at(),START+1.2)],['1.2 seconds',True])
        if S: pg.screenshot(path=f'{S}/{w}-keys.png')
        e=pg.locator('#cutTo'); e.focus(); pg.keyboard.press('ArrowLeft'); pg.keyboard.press('End'); wait(); check(t+' and the end can go right to the end',size(),f'{D-1.2:.1f} s'); pg.keyboard.press('Home'); wait(); check(t+' but not past the start',size(),'1.0 s')
        check(t+' they are sliders with names',[pg.get_by_role('slider',name='Start').count(),pg.get_by_role('slider',name='End').count()],[1,1])
        pg.evaluate("e=>{const i=document.querySelector('#cutTo');i.value=4;i.dispatchEvent(new Event('input'))}"); check(t+' as TalkBack sets them',size(),'2.8 s'); pg.context.close()
    b.close()
sys.exit(bad>0)
