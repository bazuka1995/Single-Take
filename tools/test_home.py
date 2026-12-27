# Tries ticking takes on the home screen by holding one, and deleting them. python3 tools/test_home.py [outdir]
import sys,os,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
MOCK="""window._gone=[];window._buzz=0;window.App={gone(c){setTimeout(()=>fromApp('reply',{call:c,value:window._gone2||[]}))},removeFiles(){},colours:()=>'{}',list:()=>JSON.stringify([...Array(30).keys()].map(i=>({id:'t'+i,created:i,taken:i,done:i!=2,camera:i==1,title:'Take '+i,items:[{name:'o.mp4',kind:'original',title:'Original video',type:'video',saved:i!=1}]})).filter(t=>!_gone.includes(t.id))),
ready(){window._ready=1},remove(id){_gone.push(id)},buzz(){_buzz++},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,nanoStatus(c){setTimeout(()=>fromApp('reply',{call:c,value:'none'}))},pick(){},stopping(){},working(){},progress(){},note(){},writeMeta:()=>true}"""
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}')
def serve(r):
    if '/takes/n1/' in r.request.url: return # Never answered, so this one goes on being made.
    f=os.path.join(W,r.request.url.split('app.local/')[1])
    r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    for w,h in ((412,892),(882,832)):
        c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True); pg=c.new_page(); pg.on('pageerror',lambda e:check('no errors',str(e),''))
        pg.add_init_script(MOCK); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); cdp=c.new_cdp_session(pg); t=f'{w}x{h}:'
        def touch(kind,x=None,y=None): cdp.send('Input.dispatchTouchEvent',{'type':'touch'+kind,'touchPoints':[{'x':x,'y':y}] if x is not None else []})
        def middle(n): q=pg.locator('.take',has_text=f'Take {n}').first.bounding_box(); return q['x']+q['width']/2,q['y']+q['height']/2
        def press(n): touch('Start',*middle(n)); pg.wait_for_timeout(600); touch('End'); pg.wait_for_timeout(150)
        asked=lambda: pg.locator('#ask').is_visible(); home=lambda: pg.locator('#home').is_visible(); gone=lambda: pg.evaluate('_gone'); say=lambda: pg.locator('#ask p').inner_text()
        ticked=lambda: pg.evaluate("[...document.querySelectorAll('.take[aria-pressed=true]')].map(b=>b.dataset.id)"); name=lambda: pg.locator('#name').inner_text(); shown=lambda i: pg.locator(i).is_visible()
        def tap(s): pg.locator(s).tap(); pg.wait_for_timeout(120)
        def tapon(n): pg.touchscreen.tap(*middle(n)); pg.wait_for_timeout(120)
        choosing=lambda: [shown('#all'),shown('#untick'),shown('#drop'),shown('#gear'),shown('#record'),shown('#pick'),shown('#hint')]
        ON,OFF=[True]*3+[False]*4,[False]*3+[True]*4
        press(0); check(t+' holding ticks it, and opens nothing',[ticked(),name(),choosing(),asked(),home(),pg.evaluate('_buzz')],[['t0'],'1 selected',ON,False,True,1])
        tapon(1); tapon(3); check(t+' taps add more',[ticked(),name()],[['t0','t1','t3'],'3 selected'])
        if S: pg.screenshot(path=f'{S}/{w}.png')
        check(t+' pictures in a row line up',pg.evaluate("(()=>{const r=[...document.querySelectorAll('.stack')].slice(0,innerWidth>800?5:2).map(e=>Math.round(e.getBoundingClientRect().top));return new Set(r).size})()"),1)
        tapon(1); check(t+' and take away',ticked(),['t0','t3']); press(2); check(t+' so does holding another',ticked(),['t0','t2','t3']); press(2)
        pg.evaluate("fromApp('shown',{})"); tap('#drop'); check(t+' Delete asks first',[say().startswith('Delete these 2 takes?'),'in your gallery stay' in say(),gone()],[True,True,[]])
        if S: pg.screenshot(path=f'{S}/{w}-ask.png')
        tap('#ask [value=no]'); check(t+' Keep keeps them, still ticked',[gone(),ticked()],[[],['t0','t3']])
        tap('#drop'); pg.evaluate('goBack()'); pg.wait_for_timeout(100); check(t+' so does going back',[asked(),gone(),ticked()],[False,[],['t0','t3']])
        pg.evaluate('goBack()'); check(t+' going back again stops choosing',[ticked(),name(),choosing(),home()],[[],'Single Take',OFF,True])
        press(0); tapon(3); tap('#drop'); tap('#ask [value=yes]'); check(t+' Delete deletes only those',[gone(),home(),choosing(),pg.locator('.take').count()],[['t0','t3'],True,OFF,28])
        press(1); tap('#drop'); check(t+' one take is named, with a warning if its recording is nowhere else',['“Take 1”' in say(),'gone for good' in say()],[True,True]); tap('#ask [value=no]')
        tapon(2); tap('#drop'); check(t+' several too',['these 2 takes' in say(),'One has a recording' in say()],[True,True]); tap('#ask [value=no]')
        tapon(1); tapon(2); check(t+' with none ticked there is nothing to delete',[name(),pg.locator('#drop').is_disabled(),shown('#all')],['0 selected',True,True])
        tap('#all'); check(t+' Select all',[len(ticked()),pg.locator('#all').inner_text()],[28,'Select none']); tap('#all'); check(t+' Select none',[len(ticked()),pg.locator('#all').inner_text()],[0,'Select all'])
        tap('#untick'); check(t+' Cancel',[ticked(),choosing()],[[],OFF])
        x,y=middle(4); touch('Start',x,y)
        for d in range(20,220,20): touch('Move',x,y-d); pg.wait_for_timeout(16)
        pg.wait_for_timeout(600); touch('End'); pg.wait_for_timeout(100); check(t+' scrolling ticks nothing',[ticked(),home()],[[],True])
        pg.evaluate("document.querySelector('#takes').scrollTop=0"); pg.wait_for_timeout(300)
        x,y=middle(4); cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y,'id':1}]}); cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y,'id':1},{'x':x+20,'y':y,'id':2}]}); touch('End'); pg.wait_for_timeout(600); check(t+' two quick fingers tick nothing',ticked(),[])
        if not home(): pg.evaluate('goBack()')
        touch('Start',*middle(4)); pg.evaluate("fromApp('open',{id:'t9'});goBack()"); touch('End'); pg.wait_for_timeout(600); check(t+' nor does a quick tap as the screen is drawn again',ticked(),[])
        if not home(): pg.evaluate('goBack()')
        press(4); pg.evaluate("fromApp('open',{id:'t9'})"); pg.evaluate('goBack()'); check(t+' another take opening stops choosing',[home(),choosing()],[True,OFF])
        press(4); tapon(4); tap('#untick'); pg.locator('.take').nth(1).focus(); pg.keyboard.press('Enter'); pg.wait_for_timeout(100); check(t+' the keyboard still opens a take',home(),False); pg.evaluate('goBack()')
        tapon(4); check(t+' so does a tap',home(),False)
        tap('#bin'); check(t+' the bin inside asks by name','“Take 4”' in say(),True); before=gone(); tap('#ask [value=yes]'); check(t+' and deletes',[gone(),home()],[before+['t4'],True])
        press(5); tap('#all'); tap('#drop'); check(t+' the warning counts recordings','One has a recording' in say(),True); tap('#ask [value=yes]'); check(t+' everything can go',[pg.locator('.take').count(),shown('#empty'),choosing()],[0,True,OFF])
        # A video that arrives while choosing is made behind it, and one in line can't be opened from an old notification.
        pg.reload(); pg.wait_for_function('window._ready'); press(3); tapon(4)
        def video(i): pg.evaluate("id=>fromApp('video',{id,created:1,taken:1,seconds:9,bytes:9,title:'',items:[{name:'o.mp4',kind:'original',type:'video'}]})",i); pg.wait_for_timeout(150)
        video('n1'); check(t+' a new video does not take the ticks away',[shown('#now'),ticked(),home()],[True,['t3','t4'],True])
        video('t4'); check(t+' a ticked take that is made again is no longer ticked',ticked(),['t3'])
        pg.evaluate("fromApp('open',{id:'t4'})"); check(t+' a take in line does not open',home(),True)
        toast=lambda: pg.locator('#toast.on').inner_text(); check(t+' it says so',toast(),'Next in line, after this one')
        pg.evaluate("fromApp('say',{text:'Your phone got too hot'})"); tap('#untick'); video('n2'); check(t+' still home',home(),True)
        check(t+' a message still showing is not replaced',toast(),'Your phone got too hot'); c.close()
    b.close()
sys.exit(bad>0)
