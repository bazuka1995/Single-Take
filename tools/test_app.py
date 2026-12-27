# Tries what could lose a recording, and what only shows when two things happen at once, with a pretend phone and engine. python3 tools/test_app.py [outdir]
import sys,os,json,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
# F is the app's files, L what was called in order. Videos only pretend to play.
MOCK="""window.F={};window.L=[];const say=(c,v)=>setTimeout(()=>fromApp('reply',{call:c,value:v}));
const real=window.fetch;window.fetch=async u=>{if(!String(u).startsWith('takes/'))return real(u);const f=F[String(u).slice(6)];if(window._slow)await new Promise(r=>setTimeout(r,_slow));return f===undefined?new Response('',{status:404}):new Response(f)};
const M=HTMLMediaElement.prototype;M.play=function(){this._on=true;return Promise.resolve()};M.pause=function(){this._on=false};Object.defineProperty(M,'paused',{get(){return !this._on}});
window.blobs=0;const make=URL.createObjectURL,drop=URL.revokeObjectURL;URL.createObjectURL=b=>{blobs++;return make.call(URL,b)};URL.revokeObjectURL=u=>{blobs--;drop.call(URL,u)};
window.App={colours:()=>'{}',list:()=>JSON.stringify(Object.keys(F).filter(k=>k.endsWith('/take.json')).map(k=>JSON.parse(F[k]))),ready(){window._ready=1},remove(id){L.push('remove '+id);for(const k of Object.keys(F))if(k.startsWith(id+'/'))delete F[k]},
buzz(){},record(){},recordBoth(){},hasBoth:()=>true,length:()=>15,setLength(n){L.push('length '+n)},shareReport(){L.push('report')},recording(f,use){L.push('recording '+f+' '+use)},pick(){},
nanoStatus(c){say(c,window._nano||'none')},nanoWarm(){},nanoAsk(c){L.push('nano');say(c,'BEST: 2\\nBAD: none\\nTITLE: A cat')},stopping(){L.push('stopping')},working(id){L.push('working '+id)},progress(p,t){window._p=[p,t]},note(){},ended(...a){window._ended=a},
share(id,n){L.push('share '+n)},edit(c,id,n){L.push('edit '+n);if(window._edit!=='wait')say(c,window._edit??'there')},save(c,id,n){L.push('save '+n);window._save=(got=n)=>say(c,got)},write(id,n,b,a){if(window._full||!F[id+'/take.json'])return false;F[id+'/'+n]=(a?F[id+'/'+n]:'')+atob(b);return true},
writeMeta(id,j){if(window._full||!F[id+'/take.json'])return false;F[id+'/take.json']=j;return true},removeFiles(id,n){n.split(',').forEach(x=>delete F[id+'/'+x])},inGallery(c){say(c,{})},
gone(c,id,n){L.push('gone '+n);const v=window._cant?null:n.split(',').filter(x=>(window._gone||[]).includes(x));window._hold?window._look=()=>say(c,v):say(c,v)}};
window.take=(id,{kinds=['best','best','original'],saved=[],...rest}={})=>{const items=kinds.map((kind,n)=>{const v=['original','highlight','slow'].includes(kind),name=kind==='original'?'original.mp4':`0${n+1}-${kind}.${v?'mp4':'jpg'}`;F[id+'/'+name]='x';F[id+'/'+name+'-t.jpg']='x';
return {name,thumb:name+'-t.jpg',kind,title:kind+' '+(n+1),type:v?'video':'photo',...(n===0&&kind==='best'&&{best:true}),...(saved.includes(kind)&&{saved:true})}});F[id+'/take.json']=JSON.stringify({id,created:1,taken:1,done:true,camera:true,title:'Take '+id,items,...rest})};"""
ENGINE="""export * from './real.js';let no=null;export const stop=(on=true)=>{if(on)no?.(new Error('stopped'))};export const timings=()=>'';export const grab=()=>new Promise(ok=>{window._kept=()=>ok({blob:new Blob(['frame']),thumb:new Blob(['small'])})});
export const makeTake=(b,o)=>new Promise((ok,n)=>{no=n;window._o=o;window._no=m=>n(new Error(m));window._item=(kind='best',more={})=>o.emit({kind,title:kind,type:'photo',...more,blob:new Blob(['new']),thumb:new Blob(['t'])});window._done=()=>ok({title:'Made',judged:false,calm:false,hdr:false,failed:[],moments:'{}',duration:9,width:9,height:9,fps:30,quiet:''})});
export const makeClip=(b,o)=>new Promise((ok,n)=>{no=n;window._clip=()=>ok({blob:new Blob(['clip']),thumb:new Blob(['t']),seconds:1})});"""
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}',flush=True)
def serve(r):
    u=r.request.url.split('app.local/')[1]
    if u=='engine.js': return r.fulfill(body=ENGINE,content_type='text/javascript')
    f=os.path.join(W,'engine.js' if u=='real.js' else u)
    r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    c=b.new_context(viewport={'width':412,'height':892},has_touch=True,is_mobile=True,reduced_motion='reduce'); pg=c.new_page(); pg.set_default_timeout(8000); pg.on('pageerror',lambda e:check('no errors',str(e),''))
    pg.add_init_script(MOCK); pg.route('https://app.local/**',serve); pg.goto('https://app.local/index.html'); pg.wait_for_function('window._ready')
    wait=lambda ms=200: pg.wait_for_timeout(ms); js=lambda s: pg.evaluate(s); seen=lambda s: pg.locator(s).is_visible(); text=lambda s: pg.locator(s).inner_text(); tap=lambda s: (pg.locator(s).tap(),wait())
    meta=lambda i='a': json.loads(pg.evaluate("i=>F[i+'/take.json']||'{}'",i)); kinds=lambda i='a': [x['kind'] for x in meta(i).get('items',[])]
    files=lambda i='a': sorted(pg.evaluate("i=>Object.keys(F).filter(k=>k.startsWith(i+'/')&&!k.endsWith('.json')&&!k.endsWith('-t.jpg')).map(k=>k.split('/')[1])",i)); screen=lambda: js("[...document.querySelectorAll('main')].filter(m=>!m.hidden).map(m=>m.id).join()")
    see=lambda n: (pg.evaluate("n=>{const p=document.querySelector('#pager');p.scrollTo({left:n*p.clientWidth,behavior:'instant'})}",n),wait(300)); said=lambda: text('#ask p'); yes=lambda: tap('#ask button >> nth=1'); no=lambda: tap('#ask button >> nth=0'); arrive=lambda s: (js(f"{s};fromApp('video',JSON.parse(F['new/take.json']))"),wait(400))
    def start(s="take('a')",at=None):
        """A fresh page with these takes, and the first one open at an item if asked."""
        js("localStorage.clear()"); pg.reload(); pg.wait_for_function('window._ready'); js(s); js("fromApp('shown',{})") # Draws nothing by itself.
        if at is not None: js("fromApp('open',{id:JSON.parse(App.list())[0].id})"); wait(300); see(at)
        else: js("fromApp('open',{id:JSON.parse(App.list())[0]?.id})"); js('goBack()'); wait()

    # Recordings that weren't confirmed.
    start(); js("fromApp('unsure',{file:'r1.mp4'})"); wait(); yes(); check('Use it uses the recording',js("L.filter(x=>x.startsWith('recording'))"),['recording r1.mp4 true'])
    start(); js("fromApp('unsure',{file:'r1.mp4'})"); wait(); no(); check('Delete it deletes it',js("L.filter(x=>x.startsWith('recording'))"),['recording r1.mp4 false'])
    start(); js("fromApp('unsure',{file:'r1.mp4'})"); wait(); js('goBack()'); wait(); check('going back does neither',js("L.filter(x=>x.startsWith('recording'))"),[])
    start(); js("fromApp('unsure',{file:'r1.mp4'});fromApp('hidden',{});fromApp('unsure',{file:'r1.mp4'});fromApp('shown',{})"); wait(); yes(); wait(400); check('offered again by a new screen, it’s still asked once',[js("L.filter(x=>x.startsWith('recording'))"),seen('#ask')],[['recording r1.mp4 true'],False])

    # A take that fails.
    NEW="take('new',{kinds:['original'],done:false,camera:%s})"
    start(''); arrive(NEW%'true'); js("_no('nothing')"); wait(400); check('a recording stays when nothing could be made',[kinds('new'),files('new'),meta('new').get('why')],[['original'],['original.mp4'],'Nothing could be made from that video.'])
    start(''); arrive(NEW%'false'); js("_no('nothing')"); wait(400); check('a video from the gallery doesn’t',[meta('new'),files('new')],[{},[]])
    start(''); arrive(NEW%'true'); js("_item()"); wait(); tap('#stop'); yes(); wait(400); check('what’s finished stays after stopping',[kinds('new'),meta('new').get('done')],[['best','original'],False])

    # Trying again.
    OLD="take('a',{kinds:['best','highlight','kept','original'],done:false,camera:%s,why:'You stopped this one.'})"
    start(OLD%'false',0); check('a stopped one can be tried again',text('#finish'),'Try again'); tap('#finish'); check('it says what goes, and what stays',['are replaced' in said(),'Anything you kept' in said()],[True,True]); no(); check('not without a yes',[files(),screen()],[['01-best.jpg','02-highlight.mp4','03-kept.jpg','original.mp4'],'take'])
    tap('#finish'); yes(); wait(300); check('what was kept is still there while it’s made',[kinds(),files()],[['kept','original'],['03-kept.jpg','original.mp4']]); js("_item()"); wait(); js("_item('filter')"); wait(); js("_done()"); wait(400)
    check('and afterwards, in its place',[kinds(),'03-kept.jpg' in files(),meta().get('done')],[['best','filter','kept','original'],True,True])
    start(OLD%'false',0); tap('#finish'); yes(); wait(300); js("goBack()"); js("_no('stopped')"); wait(400); check('stopping that keeps the take, with what was kept',[kinds(),'03-kept.jpg' in files(),meta().get('done')],[['kept','original'],True,False])
    start(OLD%'false',0); tap('#finish'); yes(); wait(300); js("_no('nothing')"); wait(400); check('and so does failing',[kinds(),meta().get('why')],[['kept','original'],'Nothing could be made from that video.'])
    start("take('a',{kinds:['original'],done:false,why:'You haven’t made this one yet.'})",0); check('one that was never tried says Make it',text('#finish'),'Make it')

    for end in ("_no('stopped')","_no('nothing')"):
        start("take('a',{kinds:['original'],done:false,camera:false})",0); tap('#finish'); wait(300); js(end); wait(400); check('one that was on the home screen stays, however a second try ends: '+end,kinds(),['original'])
    start(OLD%'true',0); tap('#change'); check('choosing another part asks the same',['are replaced' in said(),screen()],[True,'take']); no(); check('and does nothing without a yes',[screen(),len(files())],['take',4])

    # Deleting.
    start(at=0); tap('#bin'); check('deleting a recording that’s nowhere else says so','gone for good' in said(),True)
    start("take('a',{saved:['original']})",0); tap('#bin'); check('but not when the gallery has it','gone for good' in said(),False)
    start("take('a',{done:false})",0); tap('#select'); [pg.locator('#film .cell').nth(n).tap() for n in (1,2)]; wait(); tap('#saveAll');
    if pg.locator('#ask[open]').count(): yes()
    check('an unfinished take can’t lose the video it’s made from','original.mp4' in files(),True)

    # What the settings do.
    start(''); tap('#gear')
    rows=pg.locator('#opts input[type=checkbox]'); count=rows.count(); check('the settings have their switches',count>8,True)
    for n in range(count): rows.nth(n).dispatch_event('click')
    wait(); js('goBack()'); arrive(NEW%'true'); o=js("({skip:_o.skip.length,music:_o.music,calm:_o.evenCalm,light:_o.light})"); check('every switch reaches the engine',o,{'skip':count,'music':False,'calm':True,'light':False})
    start("take('a',{kinds:['original'],done:false,light:true,why:'x'})",0); tap('#finish'); wait(300); check('a take that was too much is made lighter',js('_o.light'),True)
    start(''); tap('#gear'); n=len(js('L')); pg.locator('#opts button',has_text='60').first.tap(); wait(); check('so does the length',js(f"L.slice({n})"),['length 60']); pg.locator('#report').dispatch_event('click'); check('the report can be shared',js("L.at(-1)"),'report')

    # Sharing, editing and saving.
    start(at=1); tap('#share'); tap('#edit'); check('one item is shared and edited',js("L.filter(x=>/^(share|edit)/.test(x))"),['share 02-best.jpg','edit 02-best.jpg'])
    # Editing goes by the copy in the gallery, so Android makes one if there's none.
    done=lambda: js("JSON.parse(F['a/take.json']).items.filter(i=>i.saved).map(i=>i.name)")
    start(at=1); tap('#edit'); wait(); check('editing what’s in the gallery says nothing more',[done(),seen('#toast')],[[],False])
    js("_edit='saved'"); tap('#edit'); wait(); check('if it had to be saved first, it says so and knows',[done(),text('#toast'),text('#save')],[['02-best.jpg'],'Saved to your gallery first, so it can be edited','Saved'])
    start(at=1); js("_edit=''"); tap('#edit'); wait(); check('if that fails, it says why nothing opens',[done(),'only what’s there can be edited' in text('#toast')],[[],True])
    js("_edit='wait'"); tap('#edit'); tap('#save'); wait(); check('nothing else is saved meanwhile',[js("L.filter(x=>/^save/.test(x))"),text('#toast')],[[],'Still saving to your gallery'])
    # A chosen or shared video is in the gallery already, so it asks before saving another copy of it.
    edits=lambda: js("L.filter(x=>x.startsWith('edit'))")
    start("take('a',{camera:false})",at=2); tap('#edit'); check('editing a video from the gallery asks first',[edits(),'another copy' in said()],[[],True]); no(); check('and does nothing if not',edits(),[])
    tap('#edit'); yes(); check('or goes ahead',edits(),['edit original.mp4'])
    start(at=2); tap('#edit'); check('a recording is just edited',edits(),['edit original.mp4'])
    # Stop in the notification does what the page's own does, without a question, and goes on with the next.
    start(''); arrive(NEW%'true'); js("_item()"); wait(); js("fromApp('halt',{})"); wait(400); check('Stop in the notification keeps what’s finished',[kinds('new'),meta('new').get('done'),seen('#ask')],[['best','original'],False,False])
    start(''); arrive(NEW%'true'); js("fromApp('halt',{})"); js("L.push('nothing to stop')"); wait(400); js("fromApp('halt',{})"); check('and with nothing being made it does nothing',js("L.at(-1)")!='stopping',True)
    start(''); arrive(NEW%'true'); js("_item()"); wait(); tap('#stop'); yes(); wait(400); check('the page’s own Stop tells Android, which steps in if the page hangs',js("L.filter(x=>x=='stopping').length"),1)
    start(at=1)
    tap('#select'); pg.locator('#film .cell').nth(0).tap(); wait(); tap('#share'); check('or the chosen ones, and Select begins with the one on screen',sorted(js("L.at(-1)").split(' ')[1].split(',')),['01-best.jpg','02-best.jpg'])
    start(at=0); tap('#saveAll'); js("_save('01-best.jpg')"); wait(); check('only what was saved is marked',[bool(i.get('saved')) for i in meta().get('items',[])],[True,False,False]); check('and it says so','Saved 1 of' in text('#toast'),True)

    start("take('a',{saved:['best','original']})",0); check('the button says when all of it is saved',text('#saveAll'),'All saved'); see(2); tap('#slowHere'); see(0); js('_clip()'); wait(600); check('but not once there’s a new clip',text('#saveAll'),'Save all')
    start("take('a',{camera:false})",2); check('a video from the gallery isn’t called saved while a tap would save it',text('#save'),'Save')

    # Saving again what has gone from the gallery since.
    ALL="take('a',{kinds:['best','crop','highlight','original'],saved:['best','crop','highlight','original'],wide:{name:'wide.mp4',saved:true}})"; saves=lambda: js("L.filter(x=>x.startsWith('save')).map(x=>x.slice(5))"); asks=lambda: seen('#ask')
    B='You’ve saved these before, but '; start(ALL+";_gone=['01-best.jpg','03-highlight.mp4']",0); tap('#saveAll'); check('All saved notices what has gone from the gallery',[asks(),said(),saves()],[True,B+'2 of them are no longer in your phone’s gallery. Save them again?',[]])
    if S: pg.screenshot(path=f'{S}/saveagain.png')
    yes(); check('and saves only those again',saves(),['01-best.jpg,03-highlight.mp4']); js('_save()'); wait(); check('and says so',text('#toast'),'Saved 2 items to your gallery')
    for how,do in ('Not now',no),('going back',lambda: (js('goBack()'),wait())): start(ALL+";_gone=['01-best.jpg']",0); tap('#saveAll'); check(f'{how}: it asks about one',said(),B+'one of them is no longer in your phone’s gallery. Save it again?'); do(); check(f'{how} saves nothing',[saves(),asks(),text('#saveAll')],[[],False,'All saved'])
    start(ALL+";_gone=['wide.mp4']",0); tap('#saveAll'); check('the wide-angle video isn’t on the screen, so it’s named',said(),B+'the wide-angle video is no longer in your phone’s gallery. Save it again?'); yes(); check('and saved',saves(),['wide.mp4'])
    start(ALL+";_gone=['01-best.jpg','02-crop.jpg','03-highlight.mp4','original.mp4','wide.mp4']",0); tap('#saveAll'); check('with all of them gone it says that',said(),B+'they’re no longer in your phone’s gallery. Save them again?'); yes(); check('and saves everything, recordings too',saves(),['01-best.jpg,02-crop.jpg,03-highlight.mp4,original.mp4,wide.mp4'])
    start(ALL,0); tap('#saveAll'); check('with all of them there it says so',said(),'You’ve saved these before, and they’re still in your phone’s gallery. Save a second copy of the photos and clips?'); yes(); check('a second copy leaves out the big recordings',saves(),['01-best.jpg,02-crop.jpg,03-highlight.mp4'])
    start(ALL+';_cant=1',0); tap('#saveAll'); check('if the gallery can’t be asked, it doesn’t pretend to know',said(),'You’ve saved these before. Save them again?'); yes(); check('and saves all of them',saves(),['01-best.jpg,02-crop.jpg,03-highlight.mp4,original.mp4,wide.mp4'])
    SOME="take('a',{saved:['original']})"; start(SOME,0); tap('#saveAll'); check('what’s new is saved at once',[saves(),asks()],[['01-best.jpg,02-best.jpg'],False]); js('_save()'); wait(); check('and nothing is asked if the rest is still there',[asks(),text('#toast')],[False,'Saved 2 items to your gallery'])
    start(SOME+";_gone=['original.mp4']",0); tap('#saveAll'); js('_save()'); wait(); check('but it is if some of that has gone',said(),'What you saved before is no longer in your phone’s gallery. Save that again too?'); yes(); check('and then that’s saved too',saves(),['01-best.jpg,02-best.jpg','original.mp4'])
    start(SOME+";_gone=['original.mp4']",0); tap('#saveAll'); js("_save('01-best.jpg')"); wait(); check('a phone that’s full isn’t asked for more',[asks(),'Saved 1 of' in text('#toast')],[False,True])
    start("take('a',{camera:false,saved:['best']})",0); tap('#saveAll'); check('a video from the gallery itself isn’t looked for',js("L.filter(x=>x.startsWith('gone'))"),['gone 01-best.jpg,02-best.jpg']); no()
    start(ALL+";_gone=['02-crop.jpg']",1); tap('#save'); check('one that has gone is saved again without a question',[saves(),asks()],[['02-crop.jpg'],False])
    start(ALL,3); tap('#save'); check('one that’s still there is asked about',said(),'You’ve saved this before, and it’s still in your phone’s gallery. Save a second copy?'); yes(); check('and copied if wanted, a recording too',saves(),['original.mp4'])
    start(ALL+";_gone=['02-crop.jpg'];const t=JSON.parse(F['a/take.json']);delete t.items[2].saved;F['a/take.json']=JSON.stringify(t)",0); tap('#select'); [(pg.locator('#film .cell').nth(k).tap(),wait(60)) for k in (1,2)]; tap('#save'); check('of the chosen ones, the new and the gone are saved',[saves(),asks()],[['02-crop.jpg,03-highlight.mp4'],False])
    start(ALL+";_gone=['01-best.jpg'];_hold=1",0); tap('#saveAll'); js('window._one=_look;_look=null'); tap('#saveAll'); check('tapping twice looks once',js('!_look'),True); js('goBack()'); js('_one()'); wait(); check('a take left meanwhile asks nothing',[asks(),screen()],[False,'home'])
    start(ALL+";take('b',{saved:['best','original']});_gone=['01-best.jpg']",0); tap('#saveAll'); js("fromApp('open',{id:'b'})"); wait(); 
    if asks(): yes()
    check('and never saves from another take',saves(),[])

    # What's told to someone who has left the app, with its picture. Android refuses a call with a word too few.
    start(''); arrive(NEW%'true'); js("_item('best',{at:2.5})"); wait(); js("_item('best',{best:true,at:4})"); wait(); js("_item('filter')"); wait(); js("_done()"); wait(400); top=[i for i in meta('new')['items'] if i.get('best')][0]
    check('a finished take is told with its top pick',js('_ended'),['new','Your take is ready',top['thumb']]); check('photos remember their moment in the video',[i.get('at') for i in meta('new')['items']],[2.5,4,None,None])
    start(''); arrive(NEW%'true'); js("_no('nothing')"); wait(400); check('one that failed has no picture',js('_ended'),['new','Nothing could be made from that video.',''])
    start(at=2); js("document.querySelector('.page:last-child video').currentTime=1"); tap('#grab'); js('_kept()'); wait(400); check('so does a frame that’s kept',type([i for i in meta()['items'] if i['kind']=='kept'][0].get('at')) in (int,float),True)

    # Each film gets the next song of its mood, also if the notes about that are missing or broken.
    FILM="_item('highlight',{type:'video',tune:'%s',song:_o.song('%s')})"
    def film(mood='bright',end="_done()",take=NEW%'true'):
        arrive(take); js(FILM%(mood,mood)); wait(); js(end); wait(400); return next((i.get('song') for i in meta('new').get('items',[]) if i.get('tune')),None)
    start(''); check('take after take has another song, until they’ve all been',[film() for _ in range(6)],[1,2,3,4,0,1]); check('each mood takes its own turns',[film('calm'),film(),film('calm'),film()],[1,2,2,3])
    js('goBack()'); pg.reload(); pg.wait_for_function('window._ready'); js("fromApp('shown',{})"); check('and they go on when the app is opened again',film(),4)
    start(''); arrive(NEW%'true'); js("_o.song('bright')"); js("_no('nothing')"); wait(400); check('a film that wasn’t made uses up no song',film(),1)
    arrive(NEW%'true'); js("_full=1;"+FILM%('bright','bright')+".catch(()=>0)"); wait(); js("_full=0;_no('nothing')"); wait(400); check('nor one there was no room for',film(),2)
    start(''); arrive(NEW%'true'); js(FILM%('bright','bright')); wait(); js("_no('stopped')"); wait(400); js("fromApp('open',{id:'new'})"); wait(300); one=[i.get('song') for i in meta('new')['items']]; tap('#finish'); yes(); wait(300); js(FILM%('bright','bright')); wait(); js('_done()'); wait(400); check('trying a take again gives another one',[one,[i.get('song') for i in meta('new')['items']]],[[1,None],[2,None]])
    for odd in ('','null','[1]','"x"','{bad','{"bright":"x"}','{"bright":-3}','{"bright":2.5}','{"bright":1e9}'):
        start(''); js(f"localStorage.songs={json.dumps(odd)}"); pg.reload(); pg.wait_for_function('window._ready'); js("fromApp('shown',{})"); got=[film(),film()]; check(f'kept as {odd or "nothing"}, the songs still change',all(g in range(5) for g in got) and got[0]!=got[1] and json.loads(js('localStorage.songs')).get('bright')==got[1],True)

    # Favourites have a row of their own.
    js("localStorage.clear()"); pg.reload(); pg.wait_for_function('window._ready'); js("for(let i=1;i<=6;i++)take('f'+i,{star:true,created:i*1e10,taken:i*1e10});for(let i=1;i<=4;i++)take('n'+i,{created:i,taken:i});0"); js("fromApp('open',{id:'f1'});goBack()"); wait()
    row=lambda: js("[document.querySelectorAll('.favs').length,document.querySelectorAll('.favs .take').length,document.querySelectorAll('#takes>.take').length,document.querySelector('#takes').firstElementChild.className,Math.round(document.querySelector('.favs')?.scrollLeft)]"); check('favourites are in one row at the top',row(),[1,6,4,'day',0]); js("document.querySelector('.favs').scrollLeft=200"); js("fromApp('open',{id:'n1'});goBack()"); wait(); check('which stays where it was',row()[4],200)

    # What a question before deleting says about the gallery, which is asked first.
    MIX="take('a',{kinds:['best','crop','highlight','original'],saved:['crop','original']})"; q=lambda s,do: (start(s,0),do(),said())[2]; bin_=lambda: tap('#bin'); T='Delete “Take a”? '
    check('nothing of it is saved',q("take('a',{saved:['original']})",bin_),T+'None of the 2 photos and clips are saved to your gallery.'); check('some of it isn’t',q(MIX,bin_),T+'2 of the 3 photos and clips aren’t saved to your gallery.'); check('all of it is',q(ALL,bin_),T+'The copies in your gallery stay there.')
    check('all of it was, but one has gone from the gallery',q(ALL+";_gone=['02-crop.jpg']",bin_),T+'1 of the 3 photos and clips isn’t saved to your gallery.')
    check('the recording’s copy has gone, so this is the last one',['The recording isn’t in your gallery' in q(ALL+";_gone=['original.mp4']",bin_),'gone for good' in said()],[True,True]); no(); check('and Keep keeps it',len(files()),4)
    check('the same for the wide-angle video',q(ALL+";_gone=['wide.mp4']",bin_),T+'The wide-angle video isn’t in your gallery, so it will be gone for good. The copies in your gallery stay there.')
    check('without its original it says what isn’t saved',q("take('a',{kinds:['best','crop','highlight']})",bin_),T+'None of the 3 photos and clips are saved to your gallery.')
    check('if the gallery can’t tell, what the app knows counts',q(ALL+';_cant=1',bin_),T+'The copies in your gallery stay there.')
    start(ALL+";_gone=['02-crop.jpg']",1); tap('#select'); tap('#saveAll'); check('the same for one photo',said(),'Delete this photo? It isn’t saved to your gallery.'); no(); see(3); tap('#film .cell >> nth=1'); tap('#film .cell >> nth=3'); tap('#saveAll'); check('and for the original',said(),'Delete the original video? The copy in your gallery stays there. This take can’t make more after that.')
    start(ALL+';_hold=1',0); tap('#bin'); check('it waits for the gallery',asks(),False); js('goBack()'); js('_look()'); wait(); check('and asks nothing once you’ve left',[asks(),screen()],[False,'home']); start(ALL+';_hold=1',0); tap('#bin'); wait(3200); check('but never for longer than three seconds',[asks(),said()],[True,T+'The copies in your gallery stay there.'])
    # Something else may be ticked or asked by the time the gallery answers.
    late=lambda: (js('_look()'),wait())[1]; ticks=lambda *n: [(pg.locator('#film .cell').nth(k).tap(),wait(60)) for k in n]
    start(ALL+';_hold=1',0); tap('#select'); tap('#saveAll'); ticks(1,0); late(); check('nor about a photo that isn’t ticked any more',asks(),False); tap('#saveAll'); js('window._one=_look;0'); tap('#saveAll'); js('_one()'); wait(); check('but it does about the one that is',said(),'Delete this photo? The copy in your gallery stays there.'); yes(); check('and only that goes',files(),['01-best.jpg','03-highlight.mp4','original.mp4']); tap('#select'); late(); check('a second tap on Delete asks nothing later on',asks(),False)
    start(ALL+';_hold=1',0); tap('#select'); tap('#saveAll'); tap('#select'); late(); check('nor after Done',asks(),False)
    start(ALL+';_hold=1',0); tap('#bin'); js("fromApp('unsure',{file:'r1.mp4'})"); wait(); late(); check('another question isn’t replaced',said().startswith('There’s a recording'),True); yes(); check('so its button does what it says',[files('a')!=[],js("L.filter(x=>x.startsWith('recording'))")],[True,['recording r1.mp4 true']])
    start(ALL,0); tap('#saveAll'); no(); tap('#saveAll'); check('All saved can be tapped again after Not now',asks(),True)
    two=lambda: (start(ALL+";take('b');_hold=1"),js("document.querySelector('.take').dispatchEvent(new PointerEvent('pointerdown',{isPrimary:true,button:0,bubbles:true}))"),wait(600),js("document.querySelector('.take').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))"),pg.locator('.take').nth(1).tap(),wait(),tap('#drop'))
    two(); pg.locator('.take').nth(1).tap(); wait(3300); check('nor about takes that aren’t ticked any more',[text('#name'),asks()],['1 selected',False]); two(); tap('#untick'); wait(3300); check('nor after Cancel',[text('#name'),asks()],['Single Take',False])

    # Opened again before something slow is done.
    start(at=2); tap('#grab'); js('goBack()'); js("fromApp('open',{id:'a'})"); wait(); js('_kept()'); wait(400); check('a frame kept meanwhile is in the list and on the screen',[kinds(),pg.locator('#film .cell').count()],[['best','best','kept','original'],4])
    tap('#saveAll'); js('_save()'); wait(); check('and still there after saving',[kinds(),all(i.get('saved') for i in meta().get('items',[]))],[['best','best','kept','original'],True])
    start(at=2); tap('#saveAll'); js('goBack()'); js("fromApp('open',{id:'a'})"); wait(); js('_save()'); wait(); see(0); check('what was saved meanwhile is known',[text('#saveAll'),all(i.get('saved') for i in meta().get('items',[]))],['All saved',True])
    start(at=2); before=files(); tap('#grab'); js("_full=1;_kept()"); wait(400); tap('#share'); check('a frame that couldn’t be kept leaves nothing behind',[files(),js("L.at(-1)"),pg.locator('#film .cell').count(),text('#toast')],[before,'share original.mp4',3,'Your phone is out of space. Try “Free up space” in the settings.'])

    # Leaving the app and coming back.
    video="document.querySelector('.page:last-child video')"; start(at=2); js(video+".pause()"); js("fromApp('hidden',{});fromApp('shown',{})"); check('a paused original stays paused',js(video+".paused"),True)
    js(video+".play()"); js("fromApp('hidden',{})"); check('one that was playing stops',js(video+".paused"),True); js("fromApp('shown',{})"); check('and goes on',js(video+".paused"),False)
    tap('#slowHere'); js("fromApp('hidden',{});_clip()"); wait(600); js("fromApp('shown',{})"); check('a clip that arrived meanwhile plays',js("document.querySelectorAll('.page')[2].querySelector('video').paused"),False)
    js("fromApp('open',{id:'a'})"); wait(); check('and its notification leaves it on the screen',text('#label'),'Your slow motion')

    # Something arriving while someone is busy.
    start(at=0); tap('#select'); pg.locator('#film .cell').nth(1).tap(); arrive(NEW%'true'); check('a video that arrives doesn’t end choosing',[screen(),text('#takeTitle')],['take','2 selected'])
    start(at=0); tap('#bin'); arrive(NEW%'true'); check('nor go behind a question',[screen(),pg.locator('#ask[open]').count()],['take',1])
    start(at=2); arrive(NEW%'true'); check('otherwise making takes over, and lets the old take go',[screen(),pg.locator('#pager video').count(),js('blobs')],['work',0,1]); check('one step back leaves it',[js('goBack()'),wait(),screen()],[True,None,'home'])
    arrive((NEW%'true').replace("'new'","'n2'")+";fromApp('video',JSON.parse(F['n2/take.json']))"); js("_o.progress(.5,'Making a collage')"); check('the card says how many wait',text('#nowText').startswith('Making a collage · ') and text('#nowText').endswith(' more waiting'),True)
    start(at=2); tap('#slowHere'); js('goBack()'); wait(); js("App.remove('a')"); tap('#now'); check('the card of a deleted take opens nothing',screen(),'home')
    start(at=0); js('_slow=400'); cells=pg.locator('#film .cell'); [(cells.nth(n).tap(),wait(120)) for n in (2,0,2,0,2)]; wait(900); js('_slow=0;goBack()'); wait(600); check('going back and forth leaves no copies of the video behind',js('blobs'),0)
    start("window._nano='ready';const r=createImageBitmap;window.createImageBitmap=()=>r(new ImageData(9,9));take('a',{later:true});window._full=1"); wait(900); check('Nano is asked once, also on a full phone',js("L.filter(x=>x==='nano').length"),1)
    start(''); tap('#gear'); js("fromApp('problem',{text:'Your phone is out of space.'})"); wait(400); check('a message shows above the settings',js("(()=>{const r=document.querySelector('#toast').getBoundingClientRect();return document.querySelector('#toast').matches(':popover-open')&&r.height>20&&r.bottom<=innerHeight})()"),True)
    if S: pg.screenshot(path=f'{S}/message.png')
    start(); tap('#gear'); js("fromApp('open',{id:'a'})"); wait(); check('a take opened from a notification isn’t hidden behind the settings',[screen(),seen('#opts')],['take',False])
    b.close()
print('all fine' if not bad else f'{bad} failed'); sys.exit(bad>0)
