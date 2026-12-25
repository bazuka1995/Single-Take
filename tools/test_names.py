# Tries naming takes and favourites, with a pretend engine and storage. python3 tools/test_names.py [outdir]
import sys,os,re,json,base64,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
# F is the app's files, L what was called in order. _nano answers when _judge() is called.
MOCK="""window.F=JSON.parse(sessionStorage.F||'{}');window.L=[];window._notes=[];const say=(c,v)=>setTimeout(()=>fromApp('reply',{call:c,value:v}));
addEventListener('pagehide',()=>sessionStorage.F=JSON.stringify(F));
window.App={colours:()=>'{}',list:()=>JSON.stringify(Object.keys(F).filter(k=>k.endsWith('/take.json')).map(k=>JSON.parse(F[k])).sort((a,b)=>b.created-a.created)),ready(){window._ready=1},remove(id){L.push('remove '+id);for(const k of Object.keys(F))if(k.startsWith(id+'/'))delete F[k]},buzz(){},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,
nanoStatus(c){say(c,sessionStorage.nano||'none')},nanoWarm(){},nanoAsk(c){window._judge=()=>say(c,'BEST: 2\\nBAD: none\\nTITLE: Nano says')},pick(){},working(){},progress(){},note(t){_notes.push(t)},shareReport(){},ended(){},
save(c,id,n){window._save=()=>say(c,n)},write(id,n){F[id+'/'+n]=1;return true},inGallery(c,id,n){say(c,Object.fromEntries(n.split(',').map(x=>[x,9])))},
writeMeta(id,j){if(window._full)return false;F[id+'/take.json']=j;return true},removeFiles(id,n){n.split(',').forEach(x=>delete F[id+'/'+x])}};
window.take=(n,rest={})=>{const id='t'+n,shot=i=>({name:i+'.jpg',thumb:i+'-t.jpg',kind:'best',title:i?'Best shot':'Top pick',type:'photo',best:!i,saved:true}),t={id,created:n*864e5,taken:n*864e5,done:true,camera:true,title:'Auto '+n,items:[shot(0),shot(1),{name:'original.mp4',kind:'original',title:'Original video',type:'video',saved:true}],...rest};F[id+'/take.json']=JSON.stringify(t);return t};
window.video=n=>fromApp('video',JSON.parse(F['t'+n+'/take.json']))"""
# Makes two photos, asks for a verdict, and waits for _go(error).
ENGINE="""export * from './real.js';export const stop=()=>{},pauseMaking=()=>{},rest=async()=>{},timings=()=>'',JUDGE_PROMPT=()=>'';
export const readVerdict=()=>({best:1,bad:[],title:'Nano says'});export const grab=()=>new Promise(ok=>{window._grabbed=()=>ok({blob:new Blob(['1']),thumb:new Blob(['1'])})});
export async function makeTake(blob,o){window._made=(window._made||0)+1;const it=t=>({kind:'best',title:t,type:'photo',blob:new Blob(['1']),thumb:new Blob(['1'])});if(!window._none)for(const t of ['Top pick','Best shot'])await o.emit({...it(t),best:t==='Top pick'});
const e=await new Promise(ok=>window._go=ok);if(e)throw new Error(e);const v=o.judge?await o.judge(['x,1','x,2']):null;return {title:v?.title||'Engine says',judged:!!v,failed:[],duration:5,width:1,height:1,fps:30,quiet:''}}"""
PIXEL=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}')
def serve(r):
    u=r.request.url.split('app.local/')[1]; f=os.path.join(W,'engine.js' if u=='real.js' else u)
    if u=='engine.js': r.fulfill(body=ENGINE,content_type='text/javascript')
    elif u.startswith('takes/'): r.fulfill(body=PICTURE if u.endswith('jpg') else b'1',content_type='image/png' if u.endswith('jpg') else 'video/mp4')
    else: r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
PICTURE=open(os.environ['PICTURE'],'rb').read() if 'PICTURE' in os.environ else PIXEL
# A copy of a take written past `put` would undo a name or star chosen meanwhile.
check('take.json is written in one place',len(re.findall(r'App\.writeMeta',open(os.path.join(W,'app.js')).read())),1)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    def page(w=412,h=892,look='light'):
        c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=look,locale='en-GB'); pg=c.new_page(); pg.on('pageerror',lambda e:check('no errors',str(e),''))
        pg.add_init_script(MOCK); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); return pg
    pg=page(); wait=lambda ms=150: pg.wait_for_timeout(ms)
    def start(js,nano='none'):
        """The app opened afresh with these takes."""
        pg.evaluate("n=>{for(const k in F)delete F[k];sessionStorage.nano=n}",nano); pg.evaluate(js); pg.reload(); pg.wait_for_function('window._ready'); wait()
    def tap(s): pg.locator(s).first.tap(); wait()
    def into(n): tap(f'.take[data-id=t{n}]')
    def rename(text,save=True): tap('#title'); pg.locator('#newName').fill(text); tap('#naming .main' if save else '#nameNo')
    meta=lambda n: json.loads(pg.evaluate("n=>F['t'+n+'/take.json']||'null'",n)); marks=lambda n: [meta(n).get(k) for k in ('name','star','title')]
    title=lambda: pg.locator('#takeTitle').inner_text(); order=lambda: pg.evaluate("[...document.querySelectorAll('.take b')].map(b=>b.textContent)"); naming=lambda: pg.locator('#naming').is_visible(); back=lambda: (pg.evaluate('goBack()'),wait())
    say=lambda: pg.locator('#ask p').inner_text(); starred=lambda: pg.locator('#star').get_attribute('aria-pressed')

    start("take(1);take(2,{title:''})"); into(1); check('the title can be tapped, and says so',pg.get_by_role('button',name='Auto 1 Rename').is_visible(),True)
    tap('#title'); check('the box has the name, all chosen, ready to type',pg.evaluate("[document.activeElement.id,newName.value,newName.selectionStart,newName.selectionEnd,newName.maxLength]"),['newName','Auto 1',0,6,60])
    pg.keyboard.type('  Lily’s   party '); pg.keyboard.press('Enter'); wait(); check('typed over it, Enter saves it tidied',[naming(),title(),marks(1)],[False,'Lily’s party',['Lily’s party',None,'Auto 1']])
    before=meta(1)
    for how in ('Escape','back','Cancel'):
        tap('#title'); pg.locator('#newName').fill('Other'); pg.keyboard.press('Escape') if how=='Escape' else back() if how=='back' else tap('#nameNo'); wait()
        check(f'{how} changes nothing',[naming(),title(),meta(1),pg.locator('#take').is_visible()],[False,'Lily’s party',before,True])
    rename('   '); check('empty means the automatic one',[title(),marks(1)],['Auto 1',[None,None,'Auto 1']])
    rename('Auto 1'); check('left as it was, it stays automatic',marks(1),[None,None,'Auto 1'])
    X='<img src=x onerror="window._bad=1"><b>hi</b>'; rename(X); check('a name is only text',[title(),marks(1)[0]],[X,X])
    tap('#bin'); check('in questions too',say().startswith(f'Delete “{X}”? '),True); tap('#ask [value=no]'); back(); check('and on the home screen',[order(),pg.evaluate('window._bad')],[[pg.evaluate("new Date(2*864e5).toLocaleDateString(undefined,{day:'numeric',month:'short'})+', '+new Date(2*864e5).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})"),X],None])
    into(1); tap('#title'); pg.locator('#newName').fill(''); pg.keyboard.type('x'*80); check('it stops at 60 letters',len(pg.locator('#newName').input_value()),60); pg.evaluate('_full=1'); tap('#naming .main')
    check('if it can’t be written, the box stays and says so',[naming(),marks(1)[0],title(),'low on space' in pg.locator('#nameHint').inner_text()],[True,X,X,True]); pg.evaluate('_full=0'); tap('#naming .main'); check('and can be tried again',[naming(),len(marks(1)[0])],[False,60])
    tap('#title'); pg.locator('#newName').fill('Half typed'); pg.evaluate('take(9);video(9)'); wait(); check('a new video doesn’t take the screen while typing',[naming(),pg.locator('#work').is_visible(),pg.locator('#newName').input_value()],[True,False,'Half typed']); tap('#naming .main'); check('and the name goes to the right take',[marks(1)[0],marks(9)[0]],['Half typed',None])
    tap('#select'); check('no renaming or star while choosing items',[title(),pg.locator('#title').is_disabled(),pg.locator('#star').is_visible()],['1 selected',True,False]); tap('#select'); check('after it the name is back',title(),'Half typed')

    for look,n in (('light',412),('dark',882)):
        pg.set_viewport_size({'width':n,'height':892 if n==412 else 832}); pg.emulate_media(color_scheme=look); start("take(1,{name:'x'.repeat(60)})"); into(1); tap('#bin'); S and pg.screenshot(path=f'{S}/{n}-{look}-delete.png')
        check(f'{n}: a long name without spaces wraps in the question',pg.evaluate("ask.scrollWidth<=ask.clientWidth"),True); tap('#ask [value=no]')
    pg.set_viewport_size({'width':412,'height':892}); pg.emulate_media(color_scheme='light')
    start("for(const n of [1,2,3,4,5])take(n)"); check('newest first',order(),['Auto 5','Auto 4','Auto 3','Auto 2','Auto 1'])
    for n in (2,4): into(n); tap('#star'); check(f'star {n}',[starred(),marks(n)[1]],['true',True]); back()
    check('favourites first, newest first in each group',order(),['Auto 4','Auto 2','Auto 5','Auto 3','Auto 1']); check('with a star each',[pg.locator('.take .fav').count(),pg.locator('.take').first.get_by_role('img',name='Favourite').count()],[2,1])
    pg.reload(); pg.wait_for_function('window._ready'); wait(); check('also when opened again',order()[:3],['Auto 4','Auto 2','Auto 5'])
    into(4); check('the star is lit in the take',starred(),'true'); tap('#star'); pg.evaluate('_full=1'); tap('#star'); check('off, and not on if that can’t be written',[starred(),marks(4)[1]],['false',False]); pg.evaluate('_full=0'); back(); check('and it goes back to its place',order(),['Auto 2','Auto 5','Auto 4','Auto 3','Auto 1'])
    into(5); tap('#star'); rename('Mine'); back()
    pg.locator('.take').nth(2).dispatch_event('pointerdown',{'isPrimary':True,'button':0}); wait(550); tap('#all'); check('Select all takes them all',pg.locator('.take[aria-pressed=true]').count(),5)
    tap('#drop'); check('deleting says how many are favourites',say(),'Delete these 5 takes? 2 are favourites. Anything you saved to your gallery stays there.'); tap('#ask [value=no]'); check('Keep keeps them, still ticked',[len(order()),pg.locator('.take[aria-pressed=true]').count()],[5,5])
    tap('#all'); pg.locator('.take').nth(0).tap(); pg.locator('.take').nth(1).tap(); tap('#drop'); check('all of them',say().startswith('Delete these 2 takes? They’re all favourites. '),True); tap('#ask [value=no]')
    pg.locator('.take').nth(0).tap(); pg.locator('.take').nth(2).tap(); tap('#drop'); check('one of them',say().startswith('Delete these 2 takes? One is a favourite. '),True); tap('#ask [value=yes]'); check('and it isn’t blocked',order(),['Mine','Auto 3','Auto 1'])
    into(5); tap('#bin'); check('the bin inside says it too',say().startswith('Delete “Mine”? It’s a favourite. '),True); tap('#ask [value=no]')
    tap('#select'); 
    for i in (1,2): pg.locator('#film .cell').nth(i).tap()
    tap('#saveAll'); check('so does deleting everything in it',say(),'Delete these 3 items? That’s everything in this favourite. Copies in your gallery stay there.'); tap('#ask [value=no]'); tap('#select'); back()
    tap('#gear'); tap('#free'); wait(300); tap('#ask [value=yes]'); wait(300); check('Free up space keeps the name and star',[marks(5),len(meta(5)['items'])],[['Mine',True,'Auto 5'],2]); tap('#optsDone')

    # Something holding an older copy of the take writes after the name and star were chosen.
    U="{items:take(1).items.map(i=>({...i,saved:false}))}"
    start(f"take(1,{U})"); into(1); tap('#save'); back(); into(1); rename('Mine'); tap('#star'); pg.evaluate('_save()'); wait(); check('a save that ends later keeps them',[marks(1),meta(1)['items'][0]['saved']],[['Mine',True,'Auto 1'],True])
    into_original="document.querySelectorAll('.page')[2].append(document.createElement('video'))"
    start("take(1)"); into(1); pg.locator('#film .cell').nth(2).tap(); wait(900); pg.evaluate(into_original); tap('#grab'); back(); into(1); rename('Mine'); tap('#star'); pg.evaluate('_grabbed()'); wait(400); check('so does a frame being kept',[marks(1),len(meta(1)['items'])],[['Mine',True,'Auto 1'],4])
    start("take(1)"); into(1); pg.locator('#film .cell').nth(2).tap(); wait(900); pg.evaluate(into_original); tap('#grab'); back(); into(1); pg.evaluate('_grabbed()'); wait(400); rename('Mine'); check('a name chosen in an older copy keeps the new frame',[marks(1)[0],len(meta(1)['items'])],['Mine',4])
    start("take(1,{later:true,title:''})",'ready'); into(1); rename('Mine'); tap('#star'); wait(300); pg.evaluate('_judge()'); wait(700); check('Nano’s late choice keeps the name, its title is only the automatic one',[title(),marks(1),meta(1)['later'],meta(1)['nano'],starred()],['Mine',['Mine',True,'Nano says'],False,True,'true'])
    rename(''); check('which is there when the name is cleared',title(),'Nano says')

    # Trying again.
    V="take(1,{done:false,camera:%s,title:'',items:[take(1).items[2]]})"
    start(V%'true','ready'); into(1); rename('Mine'); tap('#star'); tap('#finish'); wait(400); check('while it’s being made',[pg.evaluate('_made'),marks(1),meta(1)['done']],[1,['Mine',True,''],False])
    pg.evaluate("take(2);video(2);_go()"); wait(400); pg.evaluate('_judge()'); wait(700); check('made, with Nano’s title behind the name',marks(1)+[meta(1)['done']],['Mine',True,'Nano says',True]); check('nothing private is in the report',[n for n in pg.evaluate('_notes') if 'Mine' in n],[])
    pg.evaluate("_go('stopped')"); wait(500)
    start(V%'true'); into(1); rename('Mine'); tap('#finish'); wait(400); pg.reload(); pg.wait_for_function('window._ready'); wait(); check('closed while it was made: still there',[order(),marks(1)[0],meta(1)['done']],[['Mine'],'Mine',False])
    into(1); tap('#finish'); check('it asks before replacing what was made',pg.locator('#ask[open]').count(),1); tap('#ask button >> nth=1'); wait(400); pg.evaluate("_go('stopped')"); wait(500); check('stopped',[marks(1)[0],meta(1)['why']],['Mine','You stopped this one.'])
    pg.evaluate("fromApp('crashed',{id:'t1'})"); wait(); check('too much for the phone',[title(),marks(1)[0],meta(1)['light']],['Mine','Mine',True])
    for how in ("rename('Mine')","tap('#star')",'0'):
        start(V%'false'); into(1); eval(how); pg.evaluate('_none=1'); tap('#finish'); wait(400); pg.evaluate("_go('no')"); wait(500); check(f'a chosen video that fails again {"goes" if how=="0" else "stays: "+how}',meta(1) is not None,how!='0')
    start(V%'true'+";take(3)"); into(3); pg.evaluate("take(5);video(5)"); wait(300); pg.evaluate('goBack()'); wait(); into(1); tap('#star'); tap('#finish'); check('in line',marks(1)[1],True); pg.evaluate('_go()'); wait(500); pg.evaluate('_go()'); wait(500); check('and once made',marks(1),[None,True,'Engine says'])

    LONG='Lily’s seventh birthday party in the garden with everyone'
    for w,h in ((412,892),(882,832),(892,412)):
        for look in ('light','dark'):
            pg=page(w,h,look); t=f'{w}x{h} {look}:'; pg.evaluate("l=>{for(const n of [1,2,3,4,5,6,7])take(n,{name:n==3?l:undefined,star:n==3||n==5})}",LONG); pg.reload(); pg.wait_for_function('window._ready'); pg.evaluate("fromApp('insets',{top:30,bottom:20,left:0,right:0})"); wait(400)
            shot=lambda n: S and pg.screenshot(path=f'{S}/{w}-{look}-{n}.png')
            shot('home'); r=pg.evaluate("[...document.querySelectorAll('.fav')].every(s=>{const a=s.getBoundingClientRect(),b=s.parentNode.getBoundingClientRect();return a.top>=b.top&&a.right<=b.right&&a.width>20})"); check(t+' the star is on the picture',r,True)
            into(3); wait(300); shot('take'); r=pg.evaluate("[...document.querySelectorAll('#take header button')].map(b=>b.getBoundingClientRect()).map(r=>[r.left>=0&&r.right<=innerWidth,r.height>=44,r.width>=48])"); check(t+' header buttons fit and are big enough',all(map(all,r)),True)
            check(t+' they don’t overlap',pg.evaluate("(()=>{const b=[...document.querySelectorAll('#take header button')].map(b=>b.getBoundingClientRect());return b.every((r,i)=>!i||r.left>=b[i-1].right-.5)})()"),True)
            tap('#title'); keys=200 if h<500 else 330; pg.evaluate("k=>fromApp('insets',{top:30,bottom:20,left:0,right:0,keys:k})",keys); wait(); shot('naming')
            r=pg.evaluate("[...document.querySelectorAll('#naming,#naming input,#naming button,#nameHint')].map(e=>e.getBoundingClientRect()).map(r=>[r.top,r.bottom,r.left,r.right])"); check(t+' the box and its buttons are above the keyboard',all(a>=30 and z<=h-keys and l>=0 and e<=w for a,z,l,e in r),True)
            check(t+' nothing in it is cut off',pg.evaluate("naming.scrollHeight<=naming.clientHeight"),True); pg.context.close()
    b.close()
sys.exit(bad>0)
