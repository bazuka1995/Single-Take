# Tries the Record button: a tap, a hold, a swipe up, with two lenses and without. python3 tools/test_button.py [outdir]
import sys,os,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
MOCK="""window._opened=[];window.App={colours:()=>'{}',list:()=>JSON.stringify([...Array(12).keys()].map(i=>({id:'t'+i,created:i,taken:i,done:true,title:'Take '+i,items:[{name:'o.mp4',kind:'original',title:'Original video',type:'video',saved:true}]}))),ready(){window._ready=1},share(){},record(){_opened.push('phone')},recordBoth(){_opened.push('both')},buzz(){window._buzz=1},
hasBoth:()=>%s,length:()=>15,nanoStatus(c){setTimeout(()=>fromApp('reply',{call:c,value:'none'}))},pick(){},stopping(){},working(){},progress(){},note(){}}"""
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}')
def serve(r):
    f=os.path.join(W,r.request.url.split('app.local/')[1])
    r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    for lenses in ('true','false'):
        for w,h in ((412,892),(882,832),(892,412)):
            c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True); pg=c.new_page(); pg.on('pageerror',lambda e:check('no errors',str(e),''))
            pg.add_init_script(MOCK%lenses); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); t=f'{w}x{h}, lenses {lenses}:'
            two=lenses=='true'; r=pg.locator('#record').bounding_box(); x,y=r['x']+r['width']/2,r['y']+r['height']/2; cdp=c.new_cdp_session(pg)
            def touch(kind,at=None): cdp.send('Input.dispatchTouchEvent',{'type':'touch'+kind,'touchPoints':[{'x':x,'y':at}] if at is not None else []})
            def opened(): pg.wait_for_timeout(120); v=pg.evaluate('_opened.splice(0)'); return v
            shown=lambda: pg.locator('#phone').is_visible()
            check(t+' hint',pg.locator('#hint').is_visible(),two)
            pg.touchscreen.tap(x,y); check(t+' tap',opened(),['both' if two else 'phone'])
            if not two:
                touch('Start',y); pg.wait_for_timeout(500); check(t+' no bubble',shown(),False); touch('End'); opened(); c.close(); continue
            touch('Start',y); pg.wait_for_timeout(500); check(t+' hold shows the bubble',shown(),True)
            q=pg.locator('#phone').bounding_box(); check(t+' bubble is on the screen, clear of the button',q['x']>=0 and q['y']>=0 and q['x']+q['width']<=w and q['y']+q['height']<=r['y'],True)
            touch('Move',y-30); touch('Move',y-90); pg.wait_for_timeout(250)
            if S: pg.screenshot(path=f'{S}/{w}.png')
            check(t+' lit up',pg.locator('#phone.over').count(),1); touch('End'); check(t+' swipe up opens the phone camera, once',opened(),['phone']); check(t+' bubble gone',shown(),False); check(t+' hint gone',pg.locator('#hint').is_visible(),False)
            pg.touchscreen.tap(x,y); check(t+' a tap still works after',opened(),['both'])
            touch('Start',y)
            for d in (20,40,70,100): touch('Move',y-d)
            touch('End'); check(t+' a quick swipe works too',opened(),['phone'])
            touch('Start',y); pg.wait_for_timeout(500); touch('Move',y-90); touch('Move',y); touch('End'); check(t+' back down opens nothing',opened(),[]); check(t+' bubble stays to be tapped',shown(),True)
            pg.locator('#phone').tap(); check(t+' tapping the bubble opens only that',[opened(),pg.locator('#home').is_visible()],[['phone'],True])
            touch('Start',y); pg.wait_for_timeout(500); touch('End'); pg.wait_for_timeout(100); pg.locator('#name').tap(); check(t+' a tap elsewhere puts it away',[shown(),opened(),pg.locator('#home').is_visible()],[False,[],True])
            touch('Start',y); pg.wait_for_timeout(500); touch('End'); pg.wait_for_timeout(100); check(t+' so does going back',[pg.evaluate('goBack()'),shown()],[True,False])
            touch('Start',y); pg.wait_for_timeout(500); touch('Cancel'); pg.wait_for_timeout(120); check(t+' an interrupted hold',[shown(),opened()],[False,[]])
            pg.focus('#record'); pg.keyboard.press('Enter'); check(t+' keyboard',opened(),['both'])
            touch('Start',y); touch('Move',y-40); touch('Move',y-90); touch('End'); opened(); pg.focus('#record'); pg.keyboard.press('Enter'); check(t+' keyboard after a swipe',opened(),['both'])
            touch('Start',y); pg.wait_for_timeout(500); touch('End'); pg.wait_for_timeout(100); pg.evaluate("fromApp('open',{id:'t3'})"); check(t+' one Back after a take opened over the bubble',[pg.evaluate('goBack()'),pg.locator('#home').is_visible(),shown()],[True,True,False])
            touch('Start',y); pg.wait_for_timeout(500); touch('End'); pg.set_viewport_size({'width':w-60,'height':h-20}); pg.wait_for_timeout(200); check(t+' folding puts it away',shown(),False); pg.set_viewport_size({'width':w,'height':h})
            for i in range(6): pg.reload(); pg.wait_for_function('window._ready')
            check(t+' hint stays away once used',pg.locator('#hint').is_visible(),False); c.close()
    b.close()
sys.exit(bad>0)
