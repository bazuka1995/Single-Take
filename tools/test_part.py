# Makes a real take of only the middle of a video and looks for anything from outside it: python3 tools/test_part.py video.mp4 outdir   (needs ffmpeg, and 6 s of video)
# Outside the middle are moving stripes and a 3 kHz tone, which the engine would love to pick. A second run without a part shows they're found.
import sys,os,mimetypes,base64,subprocess,array,math
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); vid=os.path.abspath(sys.argv[1]); out=sys.argv[2]; os.makedirs(out,exist_ok=True)
A,LONG,END,SHIFT=4,6,3,.2; B=A+LONG # The part, what comes after it, and how much later the wide video starts.
def ff(*a): return subprocess.run(['ffmpeg','-v','error','-nostdin','-y',*map(str,a)],check=True,capture_output=True).stdout
def build(to,before,after,late,turn,*more):
    """Stripes, the first seconds of the video, and stripes again. `late` is when its clock begins, and `turn` how far it's to be turned."""
    size='640:480'; stripes=lambda s:f"nullsrc=s=16x64:r=30:d={s},format=yuv420p,geq=lum='if(mod(floor((Y+N*3)/8),2),235,16)':cb=128:cr=128,scale={size}:flags=neighbor,setsar=1"
    tone=lambda s:f'sine=f=3000:r=48000:d={s},volume=6,aformat=channel_layouts=stereo'
    ff('-i',vid,'-filter_complex',f'{stripes(before)}[a];{stripes(after)}[c];[0:v]trim=0:{LONG},fps=30,trim=end_frame={LONG*30},scale={size},setsar=1,format=yuv420p[b];[a][b][c]concat=n=3,setpts=N/30/TB[v];{tone(before)}[x];sine=f=300:r=48000:d={LONG},volume=.5,aformat=channel_layouts=stereo[y];{tone(after)}[z];[x][y][z]concat=n=3:v=0:a=1[s]',
       '-map','[v]','-map','[s]','-c:v','libx264',*more,'-g',48,'-crf',18,'-r',30,'-c:a','aac',out+'/flat.mp4')
    ff('-display_rotation',turn,'-itsoffset',late,'-i',out+'/flat.mp4','-c','copy',to)
# The time of the first frame in a file, shown or not.
ff.probe=lambda f: min(float(x) for x in subprocess.run(['ffprobe','-v','error','-ignore_editlist','0','-select_streams','v','-show_entries','packet=pts_time','-of','csv=p=0',f],check=True,capture_output=True,text=True).stdout.replace(',','').split())
def striped(f,turned):
    """For each frame, whether stripes show in any sixteenth of it, so one in a collage or a transition counts too."""
    raw=ff('-i',f,'-vf',('transpose=1,' if turned else '')+'scale=64:64:flags=area,format=gray','-fps_mode','passthrough','-f','rawvideo','-'); found=[]
    for n in range(0,len(raw),4096):
        def tile(x,y):
            rows=[raw[n+(y+j)*64+x:n+(y+j)*64+x+16] for j in range(16)]; flat=[sum(r)/16 for r in rows if max(r)-min(r)<24]
            return len(flat)>12 and max(flat)>165 and min(flat)<85
        found.append(any(tile(x,y) for x in range(0,64,16) for y in range(0,64,16)))
    return found
def beeps(f):
    """How many twentieths of a second are mostly the tone, and how many there are."""
    s=array.array('h',ff('-i',f,'-vn','-ac',1,'-ar',16000,'-f','s16le','-')); n=0; k=800
    for i in range(0,len(s)-k,k):
        q=s[i:i+k]; re=sum(v*math.cos(2*math.pi*3000*j/16000) for j,v in enumerate(q)); im=sum(v*math.sin(2*math.pi*3000*j/16000) for j,v in enumerate(q)); n+=2*(re*re+im*im)/k>.3*sum(v*v for v in q)+1e6
    return n,len(s)//k
bad=0
def check(name,got,want):
    global bad; ok=got==want; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else f'got {got}, wanted {want}',flush=True)
JS='''async({part,shift})=>{const E=await import('/engine.js'),get=async f=>(await fetch(f)).blob();let n=0;const r=await E.makeTake(await get('/in.mp4'),{part,evenCalm:true,music:false,wide:shift===null?null:{shift,get:()=>get('/wide.mp4')},emit:async it=>{const b=b=>new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result.split(',')[1]);f.readAsDataURL(b)});await save(String(n++).padStart(2,'0')+'-'+it.kind+(it.type==='photo'?'.jpg':'.mp4'),await b(it.blob))}});window.b64=b=>new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result.split(',')[1]);f.readAsDataURL(b)});
// Another version of the highlights, for a take without notes, so it looks at the video again.
const v=await E.makeClip(await get('/in.mp4'),{kind:'highlight',size:'long',part,wide:shift===null?null:{shift,get:()=>get('/wide.mp4')}});await save(String(n++).padStart(2,'0')+'-highlight.mp4',await b64(v.blob));
const s=r.analysis.frames.map(f=>f.t);return {failed:r.failed,duration:r.duration,first:Math.min(...s),last:Math.max(...s)}}'''
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    for name,late,turn,part,shift in (('plain, with a wide video',0,0,True,SHIFT),('turned, with a late clock',1.5,-90,True,None),('without a part',0,0,False,None),('cut elsewhere',0,0,False,None)):
        d=out+'/'+name.split(',')[0].replace(' ','-'); os.makedirs(d,exist_ok=True); [os.remove(d+'/'+f) for f in os.listdir(d)]; src,wide=d+'/in.mov',d+'/wide.mov'
        # Without a key frame where the stripes end, or cutting there really takes them out.
        cut=name=='cut elsewhere'; build(src,A,END,late,turn,*(['-sc_threshold',0] if cut else [])); build(wide,A-SHIFT,END,0,0)
        if not turn: check('the test video has stripes only outside the middle',[i for i,s in enumerate(striped(src,False)) if s]==[*range(A*30),*range(B*30,(B+END)*30)],True)
        # Other apps may cut a video without making it again. What was cut off is then still in the file, before its start, and no player shows it.
        if cut: whole=d+'/whole.mov'; os.rename(src,whole); ff('-ss',A,'-i',whole,'-t',LONG-.2,'-c','copy',src); check('they are still in the file, unseen',[any(striped(src,False)),float(ff.probe(src))<-.5],[False,True])
        pg=b.new_page(user_agent='Mozilla/5.0 (Linux; Android 17; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36'); pg.set_default_timeout(900000); made=[]
        def h(r):
            u=r.request.url.split('app.local/')[1]; f={'in.mp4':src,'wide.mp4':wide}.get(u) or os.path.join(W,u)
            if u=='': return r.fulfill(body='<html></html>',content_type='text/html')
            r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
        def save(n,b64): open(d+'/'+n,'wb').write(base64.b64decode(b64)); made.append(n)
        pg.expose_function('save',save); pg.route('https://app.local/**',h); pg.goto('https://app.local/')
        shown=pg.evaluate('''async()=>{const v=document.createElement('video');v.src=URL.createObjectURL(await (await fetch('/in.mp4')).blob());await new Promise(r=>v.onloadedmetadata=r);return v.duration}''') if cut else 0 # Such a cut never falls exactly where it was asked for, and a few frames more may be in the file.
        r=pg.evaluate(JS,{'part':{'from':A+late,'to':B+late} if part else None,'shift':shift}); pg.close(); print(f"{name}: {len(made)} items from {r['duration']:.2f} s, looked at {r['first']:.2f} to {r['last']:.2f} s, failed {r['failed'] or 'nothing'}")
        leaks=[]; tone=[0,0]
        for n in made:
            s=striped(d+'/'+n,bool(turn)); print(f'     {n}: {sum(s)} of {len(s)} frames with stripes'); leaks+=[n]*any(s)
            if n.endswith('highlight.mp4'): more=beeps(d+'/'+n); tone=[x+y for x,y in zip(tone,more)]; print(f'     its sound: {more[0]} of {more[1]} pieces are the tone')
        kinds={n[3:].split('.')[0] for n in made} # A crop and a collage depend on what's in the video.
        check(name+': every kind is made',{'best','filter','highlight','boomerang','reverse','slow','fast',*(['wide'] if shift is not None else [])}-kinds,set())
        if part: check(name+': nothing comes from outside the part',[leaks,tone[0],r['first']>=A+late,r['last']<B+late,round(r['duration'],2)],[[],0,True,True,LONG])
        elif cut: check(name+': nothing comes from what was cut off',[leaks,tone[0],r['first']>=0,abs(r['duration']-shown)<.2],[[],0,True,True])
        else: check(name+': outside shows up, so this test would see it',bool(leaks) and tone[0]>0,True)
    b.close()
sys.exit(bad>0)
