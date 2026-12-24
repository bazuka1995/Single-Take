# Tries deleting a take by holding it on the home screen. python3 tools/test_home.py [outdir]
import sys,os,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
MOCK="""window._gone=[];window._buzz=0;window.App={colours:()=>'{}',list:()=>JSON.stringify([...Array(30).keys()].map(i=>({id:'t'+i,created:i,taken:i,done:i!=2,camera:i==1,title:'Take '+i,items:[{name:'o.mp4',kind:'original',title:'Original video',type:'video',saved:i!=1}]})).filter(t=>!_gone.includes(t.id))),
ready(){window._ready=1},remove(id){_gone.push(id)},buzz(){_buzz++},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,nanoStatus(c){setTimeout(()=>fromApp('reply',{call:c,value:'none'}))},pick(){},working(){},progress(){},note(){},writeMeta:()=>true}"""
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}')
def serve(r):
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
        asked=lambda: pg.locator('#ask').is_visible(); home=lambda: pg.locator('#home').is_visible(); gone=lambda: pg.evaluate('_gone')
        press(0); check(t+' holding asks, and opens nothing',[asked(),home(),gone(),pg.evaluate('_buzz')],[True,True,[],1])
        if S: pg.screenshot(path=f'{S}/{w}.png')
        pg.locator('#ask [value=no]').tap(); pg.wait_for_timeout(100); check(t+' Keep keeps it',[asked(),gone()],[False,[]])
        press(0); pg.evaluate('goBack()'); pg.wait_for_timeout(100); check(t+' so does going back',[asked(),home(),gone()],[False,True,[]])
        press(0); pg.locator('#ask [value=yes]').tap(); pg.wait_for_timeout(100); check(t+' Delete deletes only that one',[gone(),home(),pg.locator('.take').count(),pg.locator('.take b',has_text='Take 0').count()],[['t0'],True,29,0])
        pg.evaluate("fromApp('open',{id:'t9'})"); pg.evaluate('goBack()')
        # A question that opens under the finger: letting go must not answer it.
        press(3); q=pg.locator('#ask [value=yes]').bounding_box(); pg.locator('#ask [value=no]').tap(); pg.wait_for_timeout(100); before=gone()
        # Scrolled if need be, so that a take lies under the button's middle or one of its ends.
        spot=pg.evaluate('''q=>{ for (let s=0;s<200;s+=10) { document.querySelector('#takes').scrollTop=s; for (const k of [.5,.2,.8]) { const x=q.x+q.width*k,y=q.y+q.height/2; if (document.elementFromPoint(x,y).closest('.take')) return [x,y] } } }''',q); under=bool(spot); x,y=spot or (1,1); pg.wait_for_timeout(200)
        for wait in (455,480,520,600,900):
            touch('Start',x,y); pg.wait_for_timeout(wait); touch('End'); pg.wait_for_timeout(120)
            if asked(): pg.locator('#ask [value=no]').tap(); pg.wait_for_timeout(100)
            elif not home(): pg.evaluate('goBack()')
        check(t+' letting go on top of Delete deletes nothing',[under,gone()],[True,before])
        pg.evaluate("document.querySelector('#takes').scrollTop=0"); pg.wait_for_timeout(200)
        x,y=middle(3); cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y,'id':1}]}); cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y,'id':1},{'x':x+20,'y':y,'id':2}]}); touch('End'); pg.wait_for_timeout(600); check(t+' two quick fingers ask nothing',asked(),False)
        if not home(): pg.evaluate('goBack()')
        touch('Start',*middle(3)); pg.evaluate("fromApp('open',{id:'t9'});goBack()"); touch('End'); pg.wait_for_timeout(600); check(t+' redrawn under a quick tap, it asks nothing',asked(),False)
        if not home(): pg.evaluate('goBack()')
        press(3); check(t+' the question names the take','“Take 3”' in pg.locator('#ask p').inner_text(),True); pg.locator('#ask [value=no]').tap(); pg.wait_for_timeout(100)
        press(1); check(t+' warns about a recording that is nowhere else','gone for good' in pg.locator('#ask p').inner_text(),True); pg.locator('#ask [value=no]').tap(); pg.wait_for_timeout(100)
        press(2); pg.locator('#ask [value=yes]').tap(); pg.wait_for_timeout(100); check(t+' an unfinished take too',gone(),['t0','t2'])
        x,y=middle(3); touch('Start',x,y)
        for d in range(20,220,20): touch('Move',x,y-d); pg.wait_for_timeout(16)
        pg.wait_for_timeout(600); touch('End'); pg.wait_for_timeout(100); check(t+' scrolling does not ask',[asked(),home()],[False,True])
        pg.evaluate("document.querySelector('#takes').scrollTop=0"); pg.wait_for_timeout(300)
        press(3); pg.locator('#ask [value=no]').tap(); pg.wait_for_timeout(100); pg.locator('.take').nth(1).focus(); pg.keyboard.press('Enter'); pg.wait_for_timeout(100); check(t+' the keyboard still opens it after that',home(),False)
        pg.evaluate('goBack()'); pg.wait_for_timeout(100); pg.touchscreen.tap(*middle(3)); pg.wait_for_timeout(150); check(t+' a tap still opens a take',home(),False)
        pg.locator('#bin').tap(); pg.wait_for_timeout(100); check(t+' the bin inside still asks',asked(),True); pg.locator('#ask [value=yes]').tap(); pg.wait_for_timeout(100); check(t+' and deletes',[gone(),home()],[['t0','t2','t3'],True]); c.close()
    b.close()
sys.exit(bad>0)
