# Tries Free up space in the settings with a pretend gallery. python3 tools/test_space.py [outdir]
import sys,os,json,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
# F is the app's files, G the gallery's sizes, L what was called in order.
MOCK="""window.F={};window.G={};window.L=[];window._asks=0;const say=(c,v,ms=0)=>setTimeout(()=>fromApp('reply',{call:c,value:v}),ms);
window.App={colours:()=>'{}',list:()=>JSON.stringify(Object.keys(F).filter(k=>k.endsWith('/take.json')).map(k=>JSON.parse(F[k]))),ready(){window._ready=1},remove(){L.push('remove')},buzz(){},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,
nanoStatus(c){say(c,'none')},pick(){},stopping(){},working(){},progress(){},note(t){window._note=t},shareReport(){},ended(){},
save(c,id,n){window._save=()=>say(c,n)},write:()=>true,
writeMeta(id,j){if(window._full===id)return false;L.push('list '+id);F[id+'/take.json']=j;return true},removeFiles(id,n){L.push('files '+id);n.split(',').forEach(x=>delete F[id+'/'+x])},
gone(c){say(c,[])},inGallery(c,id,n){_asks++;const r={};for(const x of n.split(','))if(G[id+'/'+x])r[x]=F[id+'/'+x];say(c,r,window._wait||0)}};
window.take=(id,{wide,more=1,gallery='original.mp4',...rest}={})=>{const items=[...Array(more).keys()].map(i=>({name:i+'.jpg',thumb:i+'-t.jpg',kind:'best',title:'Best shot',type:'photo'}));
const t={id,created:1,taken:1,done:true,camera:true,title:'Take '+id,items:[...items,{name:'original.mp4',thumb:'original-t.jpg',kind:'original',title:'Original video',type:'video',saved:true}],...rest};
F[id+'/original.mp4']=300e6;F[id+'/original-t.jpg']=1;for(const i of items){F[id+'/'+i.name]=1;F[id+'/'+i.thumb]=1}if(wide){t.wide={name:'wide.mp4',saved:true,shift:.1};F[id+'/wide.mp4']=200e6}
for(const n of gallery.split(' ').filter(Boolean))G[id+'/'+n]=F[id+'/'+n];F[id+'/take.json']=JSON.stringify(t)};"""
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}')
def serve(r):
    if '/takes/slow/' in r.request.url: return # Never answered.
    f=os.path.join(W,r.request.url.split('app.local/')[1])
    r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    def page(w=412,h=892,look='light'):
        c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=look); pg=c.new_page(); pg.on('pageerror',lambda e:check('no errors',str(e),''))
        pg.add_init_script(MOCK); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); return pg
    pg=page(); wait=lambda ms=150: pg.wait_for_timeout(ms)
    def start(js,tap=True):
        """A fresh page with these takes, and the button tapped."""
        pg.evaluate("document.querySelectorAll('dialog[open]').forEach(d=>d.close())"); pg.reload(); pg.wait_for_function('window._ready'); pg.evaluate(js); pg.evaluate("(()=>{const t=JSON.parse(App.list())[0];if(t){fromApp('open',{id:t.id});goBack()}})()") # Draws the home screen again.
        pg.locator('#gear').tap(); wait()
        if tap: pg.locator('#free').tap(); wait()
    def answer(v): pg.locator(f'#ask [value={v}]').tap(); wait(300)
    asked=lambda: pg.locator('#ask').is_visible(); said=lambda: pg.locator('#freed').inner_text(); q=lambda: pg.locator('#ask p').inner_text(); log=lambda: pg.evaluate('L')
    files=lambda i: pg.evaluate("i=>Object.keys(F).filter(k=>k.startsWith(i+'/')).map(k=>k.slice(i.length+1)).sort()",i); meta=lambda i: json.loads(pg.evaluate("i=>F[i+'/take.json']",i))
    LEFT=['0-t.jpg','0.jpg','take.json']; WHOLE=sorted(LEFT+['original-t.jpg','original.mp4']); BOTH=sorted(WHOLE+['wide.mp4'])

    start("take('a',{wide:true,gallery:'original.mp4 wide.mp4'});take('b')")
    check('it asks, with the size and what is lost',[asked(),q()],[True,'Free up 800 MB from 2 takes? Photos and clips stay, but those takes can no longer show the original video or make more from it. The videos in your gallery will be the only copies.'])
    check('nothing is gone yet',[files('a'),files('b'),log()],[BOTH,WHOLE,[]])
    answer('no'); check('Not now keeps everything',[asked(),files('a'),files('b'),log(),said()],[False,BOTH,WHOLE,[],''])
    pg.locator('#free').tap(); wait(); pg.evaluate('goBack()'); wait(); check('so does going back, which stays in the settings',[asked(),pg.locator('#opts').is_visible(),files('a'),log()],[False,True,BOTH,[]])
    pg.locator('#free').tap(); wait(); answer('yes')
    check('Free up removes only the videos, the list written first',[files('a'),files('b'),log()],[LEFT,LEFT,['list a','files a','list b','files b']])
    check('it says so inside the settings',[said(),pg.locator('#freed').is_visible(),'freed 800 MB from 2 of 2' in pg.evaluate('_note')],['Freed 800 MB from 2 takes.',True,True])
    freed=meta('a'); pg.locator('#free').tap(); wait(); check('a second time there is nothing',[asked(),said()],[False,'Nothing to free up. No take here has its original video any more.'])
    pg.locator('#optsDone').tap(); wait(); check('the home screen counts again',pg.locator('.take small').first.inner_text().startswith('1 item '),True)
    pg.locator('.take').first.tap(); wait(); check('the take opens without its original',[pg.locator('#film .cell').count(),pg.locator('#keep').is_visible(),pg.locator('#label').inner_text()],[1,False,'Best shot'])
    pg.locator('#saveAll').tap(); wait(); check('Save all has only the photo',pg.evaluate("(()=>{_save();return !!_save})()"),True); wait(); check('and marks it saved',[i.get('saved') for i in meta('a')['items']],[True])

    # The same take with its original deleted by hand has to end up the same.
    start("take('a',{wide:true,gallery:'original.mp4 wide.mp4'})",tap=False); pg.locator('#optsDone').tap(); pg.locator('.take').first.tap(); wait(); pg.locator('#film .cell').nth(1).tap(); wait(900); pg.locator('#select').tap(); pg.locator('#saveAll').tap(); wait(); answer('yes')
    check('it ends up as if the original was deleted by hand',[meta('a'),files('a')],[freed,LEFT])

    start("take('a');take('b')"); pg.evaluate("delete G['b/original.mp4']"); answer('yes')
    check('a copy that goes from the gallery while it asks is noticed',[files('a'),files('b'),said()],[LEFT,WHOLE,'Freed 300 MB from one take. Some videos stayed, as they’re no longer in your gallery or are in use.'])
    start("take('a')"); pg.evaluate("G={}"); answer('yes'); check('so is the only one',[files('a'),log(),said().startswith('Nothing was removed.')],[WHOLE,[],True])
    start("take('a');take('b');take('c')"); pg.evaluate("_full='b'"); answer('yes')
    check('if a list can’t be written, its files stay and it stops',[files('a'),files('b'),files('c'),len(meta('b')['items']),said()],[LEFT,WHOLE,WHOLE,2,'Freed 300 MB from one take. Your phone may be too low on space to go on.'])

    start("take('a',{wide:true,gallery:'wide.mp4'})"); check('only the wide video can go: nothing is said about the original',[q().startswith('Free up 200 MB from one take?'),'Only wide-angle videos go' in q(),'can no longer' in q()],[True,True,False])
    answer('yes'); check('and only that goes',[files('a'),'wide' in meta('a'),len(meta('a')['items'])],[WHOLE,False,2])
    start("take('a',{wide:true,gallery:'wide.mp4'});take('b')"); check('beside one that loses its original, it says that it’s a take','stay, but one of the takes can no longer' in q(),True); answer('no')
    start("take('a',{wide:true})"); check('an original stays with a wide video that isn’t in the gallery',[asked(),files('a'),'Single Take folder' in said()],[False,BOTH,True])
    start("take('a',{wide:true,gallery:'original.mp4 wide.mp4'})"); pg.evaluate("delete G['a/wide.mp4']"); answer('yes'); check('even if that goes while it asks',files('a'),BOTH)
    start("take('a',{wide:true,gallery:'original.mp4 wide.mp4'});take('b')"); pg.evaluate("delete G['a/original.mp4']"); answer('yes'); check('if the original’s copy goes, only the wide one is freed, and it says so',[files('a'),files('b'),said().startswith('Freed 500 MB from 2 takes. Some videos stayed')],[WHOLE,LEFT,True])

    start("take('a',{gallery:''})"); check('marked as saved is not enough',[asked(),said()],[False,'Nothing to free up. Some recordings here aren’t in the gallery’s Single Take folder, so these may be the only copies.'])
    start("take('a',{camera:false,gallery:''})"); check('a chosen video stays',[asked(),said()],[False,'Nothing to free up. The app can’t check the gallery for videos you chose or shared, so it keeps its copies.'])
    start("take('a',{camera:false})"); check('unless it was saved from here',[asked(),'one take' in q()],[True,True]); answer('no')
    start("take('a',{more:0})"); check('a take with only its video keeps it',[asked(),said()],[False,'Nothing to free up. A take with only its video left keeps it.'])
    start("take('a',{done:false})"); check('so does one that isn’t finished',[asked(),pg.evaluate('_asks'),said()],[False,0,'Nothing to free up. Takes that aren’t finished, or are in use, keep their videos.'])
    start(''); check('no takes at all',said(),'Nothing to free up. There are no takes yet.')

    # In use: being made, waiting in line, being saved, or open.
    V="fromApp('video',{id:%s,created:1,taken:1,seconds:9,bytes:9,title:'',items:[{name:'original.mp4',kind:'original',type:'video'}]})"
    start("take('a')",tap=False); pg.locator('#optsDone').tap(); pg.evaluate('id=>'+V%'id','slow'); pg.evaluate('id=>'+V%'id','a'); wait(); pg.evaluate('goBack()')
    pg.evaluate("take('slow');take('a')"); wait()
    pg.locator('#gear').tap(); pg.locator('#free').tap(); wait(); check('one being made or in line is left alone',[asked(),pg.evaluate('_asks')],[False,0])
    start("take('a')",tap=False); pg.locator('#optsDone').tap(); pg.locator('.take').first.tap(); wait(); pg.locator('#save').tap(); wait(); pg.evaluate('goBack()'); pg.locator('#gear').tap(); pg.locator('#free').tap(); wait(); check('so is one being saved',[asked(),pg.evaluate('_asks')],[False,0])
    pg.evaluate('_save()'); wait(); pg.locator('#free').tap(); wait(); check('until it’s done',asked(),True); answer('no')
    start("take('slow')",tap=False); pg.locator('#optsDone').tap(); pg.locator('.take').first.tap(); wait(); pg.locator('#film .cell').nth(1).tap(); wait(900); pg.evaluate("document.querySelectorAll('.page')[1].append(document.createElement('video'))"); pg.locator('#grab').tap(); pg.evaluate('goBack()'); pg.locator('#gear').tap(); pg.locator('#free').tap(); wait(); check('so is one a frame is being kept from',[asked(),pg.evaluate('_asks')],[False,0])
    start("take('a');take('b')"); pg.evaluate("fromApp('open',{id:'a'})"); wait(); answer('yes'); check('so is one opened from a notification while it asks',[files('a'),files('b')],[WHOLE,LEFT])
    start("take('a');take('b')"); pg.evaluate('_wait=700'); answer('yes'); pg.locator('#optsDone').tap(); wait(700)
    pg.locator('.take[data-id=a]').tap(); wait(); check('one opened while others are still going is up to date',[files('b'),pg.locator('#film .cell').count()],[WHOLE,1])
    pg.locator('#save').tap(); wait(); pg.evaluate('_save()'); wait(900); check('and saving from it doesn’t list the original again',[files('a'),len(meta('a')['items']),files('b')],[LEFT,1,LEFT])
    start("take('a')",tap=False); pg.locator('#optsDone').tap(); pg.locator('.take').first.tap(); wait(); pg.locator('#save').tap(); wait(); pg.evaluate("window._first=_save;_save=null;goBack()"); pg.locator('.take').first.tap(); wait(); pg.locator('#save').tap(); wait()
    check('a take being saved isn’t saved a second time',[pg.evaluate('!_save'),pg.locator('#toast').inner_text()],[True,'Still saving to your gallery']); pg.evaluate('_first()'); wait(); check('until the first is done',[i.get('saved') for i in meta('a')['items']],[True,True])
    start("take('a');_wait=600"); pg.locator('#free').tap(); pg.evaluate('goBack()'); wait(900); check('settings closed while it looks: nothing is asked',[asked(),files('a')],[False,WHOLE])

    for w,h in ((412,892),(882,832),(892,412)):
        for look in ('light','dark'):
            pg=page(w,h,look); t=f'{w}x{h} {look}:'; pg.evaluate("take('a',{camera:false,gallery:''});take('b',{gallery:''});take('c',{more:0});take('d',{done:false})"); pg.locator('#gear').tap(); wait()
            d=pg.evaluate("(()=>{const d=document.querySelector('#opts'),r=d.getBoundingClientRect();return [r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,d.scrollWidth<=d.clientWidth,d.scrollHeight>d.clientHeight]})()"); check(t+' settings fit and scroll',d,[True,True,True])
            seen=lambda s: pg.evaluate("s=>{const r=document.querySelector(s).getBoundingClientRect(),d=document.querySelector('#opts').getBoundingClientRect();return r.height>0&&r.top>=d.top-1&&r.bottom<=d.bottom+1}",s)
            pg.locator('#free').tap(); wait(); check(t+' the longest answer is in view',[seen('#freed'),said().count('.')>=5],[True,True])
            if S: pg.screenshot(path=f'{S}/{w}-{look}.png')
            pg.locator('#optsDone').scroll_into_view_if_needed(); check(t+' Done can be reached',seen('#optsDone'),True)
            pg.evaluate("take('e',{wide:true,gallery:'original.mp4 wide.mp4'})"); pg.locator('#free').tap(); wait(); r=pg.locator('#ask').bounding_box(); check(t+' the question fits',[asked(),r['y']>=0 and r['y']+r['height']<=h],[True,True])
            if S: pg.screenshot(path=f'{S}/{w}-{look}-ask.png')
            pg.context.close()
    b.close()
sys.exit(bad>0)
