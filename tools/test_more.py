# Tries making more clips for a finished take, with a pretend engine that ends when told to. python3 tools/test_more.py [outdir]
import sys,os,json,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
# F is the app's files, L what was called in order.
MOCK="""window.F={};window.L=[];window.ends=[];const say=(c,v)=>setTimeout(()=>fromApp('reply',{call:c,value:v}));
const real=window.fetch;window.fetch=async u=>{if(!String(u).startsWith('takes/'))return real(u);const f=F[String(u).slice(6)];return f===undefined?new Response('',{status:404}):window._slow&&/original/.test(u)?new Promise(()=>{}):new Response(f)};
window.App={colours:()=>'{}',list:()=>JSON.stringify(Object.keys(F).filter(k=>k.endsWith('/take.json')).map(k=>JSON.parse(F[k]))),ready(){window._ready=1},remove(id){L.push('remove '+id);for(const k of Object.keys(F))if(k.startsWith(id+'/'))delete F[k]},buzz(){},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,
nanoStatus(c){say(c,'none')},nanoWarm(){},pick(){},stopping(){},working(id){L.push('working '+id)},progress(p,t){window._p=[p,t]},note(t){window._note=t},shareReport(){},ended(id,t,p){L.push('ended '+id);window._ended=[id,t,p]},
save(c,id,n){window._save=()=>say(c,n)},write(id,n,b,a){if(window._full||!F[id+'/take.json'])return false;F[id+'/'+n]=(a?F[id+'/'+n]:'')+atob(b);return true},
writeMeta(id,j){if(window._fullList||!F[id+'/take.json'])return false;L.push('list '+id);F[id+'/take.json']=j;return true},removeFiles(id,n){n.split(',').forEach(x=>delete F[id+'/'+x])},
gone(c){say(c,[])},inGallery(c,id,n){const r={};for(const x of n.split(','))if(F[id+'/'+x])r[x]=3e8;say(c,r)}};
window.take=(id,{highlight={tune:'bright'},moments=20,...rest}={})=>{const file=(kind,n,title,more)=>{F[id+'/'+n]='x';F[id+'/'+n+'-t.jpg']='x';return {name:n,thumb:n+'-t.jpg',kind,title,type:n.endsWith('jpg')?'photo':'video',...more}};
const t={id,created:1,taken:1,done:true,camera:true,title:'Take '+id,items:[file('best','1.jpg','Top pick',{best:true,at:7}),file('best','2.jpg','Best shot',{at:2}),file('best','3.jpg','Best shot'),file('highlight','4.mp4','Highlights',highlight),file('original','original.mp4','Original video',{saved:true})],...rest};
if(moments){const n=Math.min(90,moments*6);F[id+'/moments.json']=JSON.stringify({v:1,start:0,end:moments,style:'bright',frames:[...Array(n).keys()].map(i=>[(i+.5)*moments/n,(i*7%11)/11,.03,.4,.4,.2,.2])})}F[id+'/take.json']=JSON.stringify(t)};"""
ENGINE="""export * from './real.js';let no=null;export const makeTake=()=>new Promise((ok,n)=>{window._take=n});export const stop=(on=true)=>{if(on)no?.(new Error('stopped'))};
export const makeClip=(b,o)=>new Promise((ok,n)=>{no=n;window._o={...o,moments:!!o.moments,wide:!!o.wide,shots:o.shots.length};window._tell=o.progress;window._remember=o.remember;window._ok=(r={})=>ok({blob:new Blob(['clip']),thumb:new Blob(['thumb']),size:o.size,...r});window._no=m=>n(new Error(m))});"""
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}')
def serve(r):
    u=r.request.url.split('app.local/')[1]
    if u=='engine.js': return r.fulfill(body=ENGINE,content_type='text/javascript')
    f=os.path.join(W,'engine.js' if u=='real.js' else u)
    r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    def page(w=412,h=892,look='light'):
        c=b.new_context(viewport={'width':w,'height':h},has_touch=True,is_mobile=True,color_scheme=look,reduced_motion='reduce'); pg=c.new_page(); pg.set_default_timeout(8000); pg.on('pageerror',lambda e:check('no errors',str(e),''))
        pg.add_init_script(MOCK); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready'); return pg
    pg=page(); wait=lambda ms=200: pg.wait_for_timeout(ms); js=lambda s: pg.evaluate(s); seen=lambda s: pg.locator(s).is_visible(); text=lambda s: pg.locator(s).inner_text(); tap=lambda s: (pg.locator(s).tap(),wait())
    meta=lambda i: json.loads(pg.evaluate("i=>F[i+'/take.json']||'null'",i)); kinds=lambda i: [x['kind'] for x in meta(i)['items']]; files=lambda i: pg.evaluate("i=>Object.keys(F).filter(k=>k.startsWith(i+'/')).length",i)
    see=lambda n: (pg.evaluate("n=>{const p=document.querySelector('#pager');p.scrollTo({left:n*p.clientWidth,behavior:'instant'})}",n),wait(300))
    def start(s="take('a')",at=4):
        """A fresh page with these takes, and the first one open at an item."""
        pg.evaluate("sessionStorage.clear()"); pg.reload(); pg.wait_for_function('window._ready'); js(s); js("fromApp('open',{id:JSON.parse(App.list())[0].id})"); wait(300); see(at)
    def stand(t): js("t=>0"); pg.evaluate("t=>{const v=document.querySelectorAll('.page')[document.querySelectorAll('.page').length-1].querySelector('video');v.pause();v.currentTime=t}",t)
    BASE=['best','best','best','highlight','original']; WITH=['best','best','best','highlight','kept','original']

    # A moment that's chosen.
    start(at=0); check('a photo offers neither',[seen('#keep'),seen('#clips'),seen('#again')],[False,False,False]); see(3); check('the highlights offer another version',[seen('#clips'),seen('#again')],[False,True])
    see(4); check('the original offers clips beside keeping a frame',[seen('#grab'),seen('#slowHere'),seen('#boomHere'),seen('#again')],[True,True,True,False])
    stand(3.2); tap('#slowHere'); check('slow motion starts where the video is',js("[_o.kind,_o.at,_o.light]"),['slow',3.2,False])
    check('it says so, with a way to stop, and Android knows',[text('#makingText'),seen('#halt'),seen('#clips'),js("L.at(-1)")],['Making your slow motion',True,False,'working a'])
    js("_tell(.4)"); check('the bar moves',js("[document.querySelector('#making i').style.width,_p]"),['40%',[40,'Making your slow motion']])
    js("_ok()"); wait(700); check('it lands beside the original, like a frame',[kinds('a'),meta('a')['items'][4]['title'],meta('a')['items'][4]['type'],text('#label')],[WITH,'Your slow motion','video','Your slow motion'])
    check('and all is let go, once everything is written and told',[js("L.slice(-3)"),seen('#making'),text('#toast'),js('_note').startswith('extra slow made in')],[['list a','ended a','working '],False,'Your slow motion is ready',True])
    see(5); stand(1); tap('#boomHere'); js("_ok()"); wait(700); check('then a boomerang',[js('_o.kind'),kinds('a').count('kept'),text('#label')],['boomerang',2,'Your boomerang'])

    # Failing and stopping.
    start(); n=files('a'); stand(1); tap('#slowHere'); js("_no('nope')"); wait(); check('a failure leaves the take alone and says so',[kinds('a'),files('a'),text('#toast'),seen('#clips'),js('L.at(-1)')],[BASE,n,'That clip couldn’t be made.',True,'working '])
    tap('#slowHere'); tap('#halt'); wait(); check('so does stopping',[kinds('a'),files('a'),seen('#making'),seen('#clips')],[BASE,n,False,True])
    tap('#slowHere'); js("_fullList=1;_ok()"); wait(); check('without room for the list, no files are left behind',[kinds('a'),files('a'),text('#toast')],[BASE,n,'Your phone is out of space. Try “Free up space” in the settings.'])
    js("_fullList=0"); tap('#slowHere'); js("_full=1;_ok()"); wait(); check('nor without room for the clip',[kinds('a'),files('a'),text('#toast')],[BASE,n,'Your phone is out of space. Try “Free up space” in the settings.']); js("_full=0")
    tap('#slowHere'); js("_ok()"); wait(600); check('and the next one works',kinds('a'),WITH)

    # Leaving it, and what may happen to the take meanwhile.
    start("take('a');take('b')"); stand(1); tap('#slowHere'); js('goBack()'); wait(); check('at home there’s a sign of it',[seen('#now'),text('#nowText'),pg.locator('.take').count()],[True,'Making your slow motion',2])
    if S: pg.screenshot(path=f'{S}/home.png')
    tap('#now'); check('which opens the take where it was asked from',[seen('#making'),text('#label')],[True,'Original video']); js('goBack()')
    js("(()=>{const t=JSON.parse(F['a/take.json']);t.title='New name';t.items.splice(1,1);F['a/take.json']=JSON.stringify(t)})()"); js('_ok()'); wait(400)
    check('it’s added to the take as it is by then',[meta('a')['title'],kinds('a'),seen('#now'),js('_ended.slice(0,2)')],['New name',['best','best','highlight','kept','original'],False,['a','Your slow motion is ready']]); check('and the notification shows it',js('_ended[2]'),meta('a')['items'][3]['thumb'])
    look=lambda i: (js(f"fromApp('open',{{id:'{i}'}})"),wait(500),text('#label'))[2]; check('another take opens as always, the one with the new clip opens on that',[look('b'),look('a')],['Top pick','Your slow motion']); js('goBack()'); check('but only the first time',look('a'),'Top pick')
    start("take('a');take('b')"); stand(1); tap('#slowHere'); js('goBack()'); pg.locator('#gear').tap(); tap('#free'); check('freeing up space leaves its take alone',text('#ask p').startswith('Free up 300 MB from one take?'),True)
    start("take('a');take('b')"); stand(1); tap('#slowHere'); tap('#bin'); tap('#ask [value=yes]'); check('deleting the take ends it',[meta('a'),files('a'),seen('#now'),js('L.at(-1)'),pg.locator('.take').count()],[None,0,False,'working ',1])
    start(); stand(1); tap('#slowHere'); js("App.remove('a')"); js('_ok()'); wait(400); check('a take that has gone isn’t brought back',[meta('a'),files('a')],[None,0])
    start(); stand(1); tap('#slowHere'); tap('#select'); tap('#saveAll'); check('the original stays while it’s needed',[seen('#ask'),text('#toast')],[False,'The original is needed for the clip being made'])
    js("goBack()"); see(0); tap('#select'); js("_ok()"); wait(400); check('ticked items stay ticked, and nothing moves',[text('#takeTitle'),pg.locator('#film [aria-pressed=true]').count(),pg.locator('#film [aria-pressed]').count(),kinds('a'),text('#label')],['1 selected',1,6,WITH,'Top pick'])
    tap('#saveAll'); tap('#ask [value=yes]'); check('and deleting them keeps the new one',kinds('a'),WITH[1:])
    start(); stand(1); tap('#slowHere'); see(0); tap('#save'); js('_ok()'); wait(400); check('it waits for saving, which writes the list too',kinds('a'),BASE); js('_save()'); wait(600); check('and then both are there',[kinds('a'),meta('a')['items'][0].get('saved')],[WITH,True])
    start(); stand(1); tap('#slowHere'); see(0); js('_ok()'); wait(500); check('someone who looks elsewhere isn’t moved',[text('#label'),pg.locator('#film .cell').count()],['Top pick',6]); pg.locator('#film .cell').nth(4).tap(); wait(900); check('and each picture still opens its own item',text('#label'),'Your slow motion')
    start(); stand(1); tap('#slowHere'); js("(()=>{const t=JSON.parse(F['a/take.json']);window._t=t})()"); pg.locator('#bin').tap(); wait(); js('_ok()'); wait(400); tap('#ask [value=no]'); check('nor someone who is being asked something',[text('#label'),kinds('a')],['Original video',WITH])
    start(); see(4); tap('#select'); [pg.locator('#film .cell').nth(i).tap() for i in range(4)]; js("goBack()"); see(4); stand(1); tap('#slowHere'); tap('#select'); [pg.locator('#film .cell').nth(i).tap() for i in range(4)]; tap('#saveAll'); q=text('#ask p'); js('_ok()'); wait(400); tap('#ask [value=yes]'); check('everything is ticked and deleted, then a clip comes: that stays',[q.startswith('Delete these 5'),kinds('a')],[True,['kept']])

    # Only one thing at a time.
    V="fromApp('video',{id:%r,created:2,taken:2,seconds:9,bytes:9,title:'',items:[{name:'original.mp4',kind:'original',type:'video'}]})"
    def film(i): js(f"F['{i}/take.json']='{{}}';F['{i}/original.mp4']='x'"); js(f"F['{i}/take.json']=JSON.stringify({{id:'{i}',created:2,done:false,items:[]}})"); js(V%i); wait()
    start("take('a')"); film('n'); js("fromApp('open',{id:'a'})"); wait(300); see(4); stand(2); js('_o=null'); tap('#slowHere'); check('beside a take being made it waits its turn',[js('_o'),text('#makingText'),js("_take!==undefined")],[None,'Making your slow motion, after the take being made',True])
    js("_take(new Error('stopped'))"); wait(300); check('then it starts, and Android isn’t told there’s nothing left',[js('_o.kind'),js("L.filter(x=>x.startsWith('working'))")],['slow',['working n','working a']])
    film('m'); check('a video that comes in waits for the clip',[js("L.filter(x=>x.startsWith('working')).length"),text('#toast')],[2,'Next in line, after this one']); js('_ok()'); wait(600); check('and then goes ahead',js("L.filter(x=>x.startsWith('working'))"),['working n','working a','working m'])
    see(5); stand(2); js('_o=null'); tap('#slowHere'); tap('#halt'); js("_take(new Error('stopped'))"); wait(300); check('one that’s waiting can be stopped as well',[js('_o'),js('L.at(-1)')],[None,'working '])
    ask=lambda: (film('n'),js("fromApp('open',{id:'a'})"),wait(300),see(4),stand(2),js('_o=null'),tap('#slowHere'),js('goBack()'),tap('#now'),tap('#stop'))
    start("take('a')"); ask(); q=text('#ask p'); js("_take(new Error('stopped'))"); wait(300); tap('#ask [value=yes]'); check('an old question about stopping a take doesn’t end the clip that came after',[q.startswith('Stop making this take?'),js('_o.kind')],[True,'slow']); js('_ok()'); wait(400); check('which is still added',kinds('a'),WITH)
    state=lambda: [text('#step'),pg.locator('#stop').is_enabled()]
    start("take('a')"); ask(); film('m'); js("_take(new Error('stopped'))"); wait(300); tap('#ask [value=yes]'); check('nor the next take in line',state(),['Opening your video',True])
    tap('#stop'); tap('#ask [value=yes]'); check('asked about that one, it does stop',state(),['Stopping',False])
    start("take('a');take('b')"); stand(1); tap('#slowHere'); js("fromApp('open',{id:'b'})"); wait(300); see(4); js('_o=null'); tap('#boomHere'); check('a second one is turned down',[js('_o'),text('#toast')],[None,'Another clip is being made. Try again when it’s done.'])
    see(0); pg.locator('#film .cell').nth(4).tap(); wait(500); js('_ok()'); wait(500); check('and one for another take is only announced',[text('#toast'),kinds('a'),kinds('b'),text('#takeTitle')],['Your slow motion is ready',WITH,BASE,'Take b'])
    start(); stand(1); js("fromApp('filming',{on:true})"); js('_o=null'); tap('#slowHere'); check('it waits while the camera is open',[js('_o'),seen('#making')],[None,True]); js("fromApp('filming',{on:false})"); wait(); check('and then goes on',js('_o.kind'),'slow')
    start(); stand(1); tap('#slowHere'); js(f"F['q/take.json']=JSON.stringify({{id:'q',created:2,done:false,items:[]}})"); js((V%'q').replace('seconds:9','seconds:999')); wait(); tap('#ask [value=no]'); check('a very long video that’s turned down doesn’t end the clip’s work',[js("L.filter(x=>x.startsWith('working ')).slice(-2)"),meta('q')['why'],js('_o.kind')],[['working q','working a'],'You haven’t made this one yet.','slow'])
    start(); js("fromApp('crashed',{id:'a'})"); wait(); check('if the page ran out of memory, the take is whole and the next clip smaller',[meta('a')['done'],meta('a')['light'],kinds('a'),seen('#unfinished'),text('#toast').startswith('That clip was too much')],[True,True,BASE,False,True])

    # Without the original, or before a take is done.
    start("take('a');(()=>{const t=JSON.parse(F['a/take.json']);t.items.pop();F['a/take.json']=JSON.stringify(t)})()",at=3); check('without the original there’s nothing to press',[seen('#again'),seen('#clips'),seen('#keep')],[False,False,False])
    start("take('a',{done:false})"); check('nor in a take that isn’t finished',[seen('#clips'),seen('#grab')],[False,True])
    start(); stand(1); js("delete F['a/original.mp4']"); tap('#slowHere'); check('a video file that’s missing is a failure like any other',[text('#toast'),kinds('a')],['That clip couldn’t be made.',BASE])

    # Another version of the highlights.
    on=lambda s: pg.locator(f'{s} [aria-checked=true]').inner_text().split('\n')[0]; pick=lambda s,n: (pg.locator(f'{s} button').nth(n).tap(),wait(50))
    start(at=3); tap('#again'); check('it suggests other music, at the same length',[seen('#version'),on('#tunes'),on('#sizes'),text('#versionNote'),pg.locator('#versionGo').is_enabled()],[True,'Playful','Usual','This one has bright music.',True])
    secs=[int(x.split('\n')[1][:-2]) for x in pg.locator('#sizes button').all_inner_texts()]; check('the lengths really differ',secs[0]*1.2<secs[1]<secs[2]/1.2,True); print('    ',secs,'s')
    pick('#tunes',2); check('the same mood again gets another song',[pg.locator('#versionGo').is_enabled(),text('#versionNote')],[True,'Same mood, a different song.'])
    pick('#sizes',2); tap('#versionGo'); check('it makes what was chosen, from the best shots',js("[_o.kind,_o.tune,_o.size,_o.shots,_o.moments,_o.had]"),['highlight','bright','long',3,True,{'tune':'bright','size':'usual'}]); check('with the times of the photos that have one',js('[..._o.when].map(t=>t??null)'),[7,2,None]); check('and shows it',[text('#makingText'),seen('#again')],['Making new highlights',False])
    js('_ok()'); wait(600); v=meta('a')['items'][4]; check('the new one comes after the first, which stays',[kinds('a'),v['title'],v['tune'],v['size'],text('#label')],[BASE[:4]+['highlight','original'],'Long highlights, bright music','bright','long','Long highlights, bright music'])
    tap('#again'); check('a version of that one starts from it',[on('#sizes'),text('#versionNote')],['Long','This one has bright music and is long.']); pick('#tunes',4); tap('#versionGo'); js('_ok()'); wait(600); check('no music',[js('_o.tune'),text('#label')],['','Long highlights, no music'])
    tap('#again'); js('goBack()'); wait()
    start(at=3); tap('#again'); tap('#versionGo'); js('_ok()'); wait(600); tap('#again'); check('it never suggests one that’s there already',[text('#label'),on('#tunes')],['Highlights, playful music','Calm'])
    pick('#tunes',2); check('someone who picks one is told, and may still make it, as the photos may have changed',[text('#versionNote'),pg.locator('#versionGo').is_enabled()],['You already have one like this. It gets a different song.',True]); pick('#sizes',2); check('at another length it’s new',text('#versionNote'),'This one has playful music.')
    js('goBack()'); start("take('a');(()=>{const t=JSON.parse(F['a/take.json']),h=t.items[3];t.items.splice(4,0,...['calm','playful','lively'].map(tune=>({...h,tune})));F['a/take.json']=JSON.stringify(t)})()",at=3); tap('#again'); check('with all of them there, it suggests as it always did',[on('#tunes'),text('#versionNote')],['Playful','You already have one like this. It gets a different song.']); js('goBack()'); start(at=3)
    # Another song each time. The first film here is from before there were more, so it has song 0.
    new=lambda n=2: (tap('#again'),pick('#tunes',n),tap('#versionGo'),js('_ok()'),wait(600),max((v for v in meta('a')['items'] if v['name'].startswith('version')),key=lambda v:v['name']))[-1]
    anew=lambda s="take('a')": (js("localStorage.removeItem('songs')"),start(s,at=3))
    anew(); got=[new() for _ in range(4)]; check('the same mood four times gives the four other songs, each with its own name',[[v['song'] for v in got],[v['title'] for v in got],[v['tune'] for v in got]],[[1,2,3,4],['Highlights, bright music']+[f'Highlights, bright music {n}' for n in (2,3,4)],['bright']*4]); check('and the engine and the report are told which',[js('_o.song'),js('_note').startswith('extra highlight bright 4 usual made in')],[4,True])
    tap('#again'); pick('#tunes',2); check('with all five there, it’s refused',[pg.locator('#versionGo').is_enabled(),text('#versionNote')],[False,'You already have every song of this mood at this length. Change something to make another.']); pick('#sizes',2); check('but not at another length',[pg.locator('#versionGo').is_enabled(),text('#versionNote')],[True,'This one has bright music.']); js('goBack()')
    js('goBack()'); js("(()=>{const t=JSON.parse(F['a/take.json']);t.items=t.items.filter(i=>i.song!==3);F['a/take.json']=JSON.stringify(t)})()"); js("fromApp('open',{id:'a'})"); wait(300); see(3); check('and once one is deleted, it’s that one again, under a free name',[(v:=new())['song'],v['title']],[3,'Highlights, bright music 3'])
    anew(); check('no music twice at the same length is still refused',[(new(4)['title'],'song' in meta('a')['items'][4]),(tap('#again'),pick('#tunes',4),pg.locator('#versionGo').is_enabled(),text('#versionNote'))[2:]],[('Highlights, no music',False),(False,'That’s what this one has. Change something to make another.')]); js('goBack()')
    # The turn goes on from take to take, but only once a film is there.
    anew(); a=new(3)['song']; start("take('b')",at=3); tap('#again'); pick('#tunes',3); tap('#versionGo'); js("_no('nope')"); wait(); tap('#again'); pick('#tunes',3); tap('#versionGo'); check('another take gets the next song, also after one that failed',[a,js('_o.song')],[1,2]); js('_ok()'); wait(600)
    js("localStorage.songs='{\"calm\":2}'"); start("take('a',{highlight:{tune:'calm',song:3}})",at=3); check('and passes over one the take has',new(0)['song'],4)
    five="take('a',{highlight:{tune:'bright'}});(()=>{const t=JSON.parse(F['a/take.json']),h=t.items[3];t.items.splice(3,1,...[0,1,2,3,4].map(song=>({...h,song})),{...h,song:1,size:'long'});F['a/take.json']=JSON.stringify(t)})()"
    for last,want in ((2,3),(0,2)):
        js(f"localStorage.songs='{{\"bright\":{last}}}'"); start(five,at=8); tap('#again'); pick('#tunes',2); pick('#sizes',2); ok=pg.locator('#versionGo').is_enabled(); tap('#versionGo'); check(f'all five at one length don’t stop another long one, with a song the long one lacks, after {last}',[ok,js('_o.size'),js('_o.song')],[True,'long',want]); js('_ok()'); wait(600)
    js("localStorage.songs='{\"bright\":4}'"); start("take('a',{highlight:{}})",at=3); check('a film too old to say its mood counts as the first song',new()['song'],1)
    # At 15 s only Playful has a longer version, so from that one any other tune means the usual length, and the first film has that.
    start("take('a',{moments:15});(()=>{const t=JSON.parse(F['a/take.json']);t.items[3]={...t.items[3],tune:'playful',size:'long'};t.items.splice(3,0,{...t.items[3],tune:'bright',size:'usual'});F['a/take.json']=JSON.stringify(t)})()"); tap('#again'); check('nor one that’s there at the length it would get',[on('#tunes'),on('#sizes'),text('#versionNote')],['Calm','Usual','This one has playful music and is long. Your video is too short for a longer one.']); js('goBack()'); start(at=3)
    tap('#again'); js('goBack()'); wait(); check('going back puts the question away',[seen('#version'),seen('#take')],[False,True])
    tap('#again'); js("F['q/take.json']=JSON.stringify({id:'q',created:2,done:false,items:[]})"); js((V%'q').replace('seconds:9','seconds:9,one:true')); wait(400); check('nor does it stay over the trim screen when a video arrives, or two could be worked on at once',[seen('#version'),seen('#take')],[False,False])
    start("take('a',{moments:5})",at=3); tap('#again'); check('a video that’s too short says so',[pg.locator('#sizes button').nth(2).is_enabled(),text('#versionNote')],[False,'This one has bright music. Your video is too short for a longer one.'])
    start("take('a',{moments:0,highlight:{}})",at=3); tap('#again'); check('a take from before this says it takes longer',[text('#versionNote'),on('#tunes')],['The app didn’t keep its notes on this video, so it looks at it again first. That takes longer.','Playful'])
    tap('#versionGo'); js("_remember('later')"); wait(); js("_ok({size:'usual',note:'Your video is too short for a longer version, so it’s the usual length'})"); wait(500); check('and keeps the notes for next time',[js("F['a/moments.json']"),text('#toast'),text('#label')],['later','Your new highlights are ready. Your video is too short for a longer version, so it’s the usual length.','Highlights, playful music'])
    start("take('a',{part:{from:2,to:8}})",at=3); tap('#again'); tap('#versionGo'); check('of a take of only a part, it uses that part',js('_o.part'),{'from':2,'to':8}); js("_no('nope')"); wait()
    see(4); stand(1); tap('#slowHere'); check('but a moment can be anywhere in the video',js('_o.part'),None)
    pg.evaluate("localStorage.off='[\"music\",\"wide\"]'"); start("take('a',{light:true,wide:{name:'wide.mp4',saved:true}});F['a/wide.mp4']='x'",at=3); tap('#again'); check('with music off in the settings, none is suggested',on('#tunes'),'None'); tap('#versionGo'); check('the other settings count too',js("[_o.light,_o.wide]"),[True,False]); js("localStorage.clear()")
    start("take('a',{wide:{name:'wide.mp4',saved:true}});F['a/wide.mp4']='x'",at=3); tap('#again'); tap('#versionGo'); check('the wide video is used',js('_o.wide'),True)

    for w,h in ((412,892),(882,832),(892,412)):
        for look in ('light','dark'):
            pg=page(w,h,look); t=f'{w}x{h} {look}:'; js("take('a')"); js("fromApp('open',{id:'a'})"); wait(300)
            big=lambda ss: pg.evaluate("ss=>ss.flatMap(s=>[...document.querySelectorAll(s)]).every(e=>{const r=e.getBoundingClientRect();return r.height>=48&&r.width>=48&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&e.scrollWidth<=e.clientWidth+1})",ss)
            snap=lambda n: S and pg.screenshot(path=f'{S}/{w}-{look}-{n}.png')
            see(4); check(t+' every button for the original fits',big(['#prev','#next','#grab','#clips button','#film .cell:last-child' if h>500 else '#prev']),True); check(t+' the video keeps most of the room',pg.locator('#pager').bounding_box()['height']>=(h*.5 if h>500 else 110),True); snap('original')
            stand(1); tap('#slowHere'); js('_tell(.4)'); check(t+' so does Stop',big(['#halt','#grab']),True); snap('making'); js("_no('nope')"); wait(); see(3); snap('highlights'); check(t+' Make another version',big(['#again']),True)
            tap('#again'); r=pg.locator('#version').bounding_box(); check(t+' the choice fits',[r['y']>=0,r['y']+r['height']<=h,pg.evaluate("(()=>{const d=document.querySelector('#version');return d.scrollWidth<=d.clientWidth})()")],[True,True,True]); snap('version')
            pg.locator('#versionGo').scroll_into_view_if_needed(); check(t+' and its buttons are big enough',big(['#versionGo','#versionNo']+(['.chips button'] if h>500 else [])),True); pg.context.close()
    b.close()
sys.exit(bad>0)
