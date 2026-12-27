# Makes Highlights of a drawn video that shows its own time, and reads from the film what's shown and heard when: python3 tools/test_film.py [outdir]
# Each frame has its time in hundredths of a second as black and white squares, and the sound rises by 100 Hz a second.
import sys,os,base64,mimetypes
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); S=sys.argv[1] if len(sys.argv)>1 else None
if S: os.makedirs(S,exist_ok=True)
JS='''async()=>{const E=await import('/engine.js'),{beatOf}=await import('/music.js'),MB=await import('/lib/mediabunny.min.mjs'),VW=320,VH=192,Q=24,X0=VW/2-2*Q,Y0=VH/2-2*Q,RATE=48000;
const draw=(x,n,wide)=>{x.fillStyle='#5a5a5a';x.fillRect(0,0,VW,VH);for(let i=0;i<16;i++){x.fillStyle=(i<13?n>>i&1:i===13?wide:i===14)?'#e6e6e6':'#191919';x.fillRect(X0+i%4*Q,Y0+(i>>2)*Q,Q,Q)}};
const make=async(fps,secs,{wide=false,black=false,shift=0,times=[...Array(Math.round(secs*fps)).keys()].map(i=>i/fps)}={})=>{const c=new OffscreenCanvas(VW,VH),x=c.getContext('2d'),out=new MB.Output({format:new MB.Mp4OutputFormat({fastStart:'in-memory'}),target:new MB.BufferTarget()}),v=new MB.CanvasSource(c,{codec:await MB.getFirstEncodableVideoCodec(['avc','vp9','vp8'],{width:VW,height:VH}),bitrate:3e6,keyFrameInterval:1});
 out.addVideoTrack(v);let a=null;if(!wide){a=new MB.AudioBufferSource({codec:await MB.getFirstEncodableAudioCodec(['aac','opus'],{numberOfChannels:1,sampleRate:RATE}),bitrate:128e3});out.addAudioTrack(a)}await out.start();
 const sound=a&&(async()=>{const b=new AudioBuffer({length:secs*RATE,numberOfChannels:1,sampleRate:RATE}),d=b.getChannelData(0);for(let i=0;i<d.length;i++){const t=i/RATE;d[i]=.5*Math.sin(2*Math.PI*(400*t+50*t*t))}await a.add(b);a.close()})();
 for(const [i,t] of times.entries()){draw(x,Math.round((t+shift)*100),wide);if(black){x.fillStyle='#000';x.fillRect(0,0,VW,VH)}await v.add(t,(times[i+1]??secs)-t)}v.close();await sound;await out.finalize();return new Blob([out.target.buffer],{type:'video/mp4'})};
const shots=[];for(let k=0;k<5;k++){const c=new OffscreenCanvas(VW,VH);draw(c.getContext('2d'),8000+k,false);shots.push(await c.convertToBlob({type:'image/png'}))}
/** As a recording of a screen: at 60 a second while something changes, and nothing in between. */
const PAUSED=[[0,1.65],[4.2,5.85],[7.7,8.7]].flatMap(([a,b])=>[...Array(Math.round((b-a)*60)).keys()].map(i=>a+i/60));
const see=async blob=>{const i=new MB.Input({source:new MB.BlobSource(blob),formats:MB.ALL_FORMATS}),s=new MB.CanvasSink(await i.getPrimaryVideoTrack(),{width:VW,height:VH,fit:'fill'}),frames=[];
 for await(const g of s.canvases()){const d=g.canvas.getContext('2d').getImageData(0,0,VW,VH).data,q=[...Array(16).keys()].map(i=>{let n=0;for(let y=-4;y<4;y++)for(let x=-4;x<4;x++)n+=d[((Y0+(i>>2)*Q+Q/2+y)*VW+X0+i%4*Q+Q/2+x)*4+1];return n/64});
  const mid=(q[14]+q[15])/2,sure=q[14]-q[15]>110&&q.every(v=>Math.abs(v-mid)>45);frames.push({t:g.timestamp,n:sure?q.reduce((n,v,i)=>i<13&&v>mid?n+(1<<i):n,0):null,wide:sure&&q[13]>mid})}
 const tr=await i.getPrimaryAudioTrack();let wave=null;if(tr){wave=new Float32Array(Math.ceil(await tr.computeDuration()*RATE)+RATE);for await(const {buffer,timestamp} of new MB.AudioBufferSink(tr).buffers()){const d=buffer.getChannelData(0),o=Math.round(timestamp*RATE);for(let k=0;k<d.length;k++)if(o+k>=0&&o+k<wave.length)wave[o+k]=d[k]}}
 return {frames,wave}};
/** Which second of the video is heard at `t`, from how often the wave crosses zero. Null if it's (nearly) silent. */
const hear=(w,t)=>{const a=Math.round(t*RATE),n=RATE*.08;let first=0,last=0,k=0,e=0;for(let i=a;i<a+n;i++){e+=w[i]*w[i];if(w[i]<0&&w[i+1]>=0){const z=i+w[i]/(w[i]-w[i+1]);if(!k++)first=z;last=z}}return Math.sqrt(e/n)<.01?null:((k-1)*RATE/(last-first)-400)/100-(((first+last)/2-a)/RATE)};
const videos={v30:await make(30,10),v28:await make(28,10),v53:await make(53,10),wide:await make(28,10,{wide:true,shift:.3}),covered:await make(28,10,{wide:true,black:true}),slower:await make(30,10,{times:[...Array(90).keys()].map(i=>i/60).concat([...Array(255).keys()].map(i=>1.5+i/30))}),screen:await make(60,10,{times:PAUSED})},waves={},out=[];
const film=async(name,{video,tune='',song,size='usual',photos=3,wide=null,flat=false,secs=10})=>{let seed=5;const rnd=()=>(seed=seed*16807%2147483647)/2147483647,m=E.readMoments(JSON.stringify({v:1,start:0,end:secs,style:'bright',frames:[...Array(60).keys()].map(i=>[(i+.5)/6,flat?.5:+rnd().toFixed(4),.03])}));
 const plan=E.cutPlan(m.frames,secs,secs,beatOf(tune||'bright'),Array(photos).fill(1),size),r=await E.makeClip(videos[video],{kind:'highlight',tune,song,size,shots:shots.slice(0,photos),moments:m,wide:wide&&{shift:.3,get:async()=>videos[wide]}}),{frames,wave}=await see(r.blob);
 waves[name]=wave;let nth=0,shot=0;const parts=plan.parts.map(p=>{const end=p.at+p.n/30,here=frames.filter(f=>f.t>=p.at-1e-3&&f.t<end-1e-3),at=t=>hear(wave,t);
  return {shot:p.shot?shot++:null,a:p.a,b:p.b,at:p.at,end,here,sound:p.shot?[p.at+.15,p.at+.4,end-.25].map(t=>[t-p.at,at(t)]):[.15,.6,p.b-p.a-.25].map(t=>[t,at(p.at+t)])}});
 out.push({name,total:plan.total,last:frames.at(-1).t,parts,file:await new Promise(ok=>{const f=new FileReader();f.onload=()=>ok(f.result);f.readAsDataURL(r.blob)})})};
await film('ordinary',{video:'v30'});await film('with music',{video:'v30',tune:'lively'});await film('28 a second, two lenses',{video:'v28',wide:'wide'});await film('53 a second',{video:'v53'});await film('60, then 30 a second',{video:'slower'});await film('a screen that stands still',{video:'screen'});await film('covered wide lens',{video:'v28',wide:'covered'});await film('one long shot',{video:'v30',photos:0,flat:true,size:'long'});
// How far apart the sound of two films is, which only differ in their music.
await film('with music again',{video:'v30',tune:'lively'});await film('with music, another song',{video:'v30',tune:'lively',song:2});
const apart=n=>{const a=waves['with music'],b=waves[n];return Math.sqrt(a.reduce((s,v,i)=>s+(v-(b[i]||0))**2,0)/a.length)};return {out,PAUSED,apart:[apart('with music again'),apart('with music, another song')]}}'''
bad=0
def check(name,ok,more=''):
    global bad; bad+=not ok; print('ok  ' if ok else 'FAIL',name,'' if ok else more)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(user_agent='Mozilla/5.0 (Linux; Android 17; Pixel) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36'); pg.set_default_timeout(900000)
    def h(r):
        u=r.request.url.split('app.local/')[1].split('?')[0]
        if u=='': return r.fulfill(body='<html></html>',content_type='text/html')
        f=os.path.join(W,u)
        r.fulfill(path=f,content_type='text/javascript' if f.endswith('js') else mimetypes.guess_type(f)[0] or 'application/octet-stream') if os.path.exists(f) else r.fulfill(status=404)
    pg.route('https://app.local/**',h); pg.goto('https://app.local/')
    got=pg.evaluate(JS); PAUSED=got['PAUSED']
    for c in got['out']:
        N=c['name']; paused='screen' in N; two='two lenses' in N; dark='covered' in N; step=1/28 if '28' in N or dark else 2/53 if '53' in N else 1/30
        if S: open(f"{S}/{N.replace(',','').replace(' ','-')}.mp4",'wb').write(base64.b64decode(c['file'].split(',')[1]))
        moments=[q for q in c['parts'] if q['shot'] is None]; photos=[q for q in c['parts'] if q['shot'] is not None]; off=[]; still=[]; wide=[]; blank=0
        for k,q in enumerate(moments):
            first=q is c['parts'][0]; go=not first and c['parts'][c['parts'].index(q)-1]; joined=go and go['shot'] is None and q['a']-go['b']<.05
            clear=[f for f in q['here'] if first or joined or f['t']-q['at']>.28]; blank+=sum(f['n'] is None for f in clear); clear=[f for f in clear if f['n'] is not None]
            due=[q['a']+f['t']-q['at'] for f in clear]; off+=[abs(f['n']/100-(max(t for t in PAUSED if t<=d+.001) if paused else d)) for f,d in zip(clear,due)]
            # While the video itself stands still, so may the picture, but the film goes on.
            seen=q['here'] if paused else clear; still+=[f['t'] for e,f in zip(seen,seen[1:]) if not paused and f['n']<=e['n'] or f['t']-e['t']>1.5*step+.002]; wide.append([f['wide'] for f in clear])
        check(f'{N}: every moment can be read',blank==0 and all(len(w)>20 for w in wide),blank); check(f'{N}: and shows what it should, when it should',max(off)<step+.011,f'{max(off):.3f} s off'); check(f'{N}: the picture never stops',not still,still[:9])
        if two: check(f'{N}: the first moment is wide, and the third half',[sum(w)/len(w) for w in wide][:2]==[1,0] and .1<sum(wide[2])/len(wide[2])<.9 and wide[2]==sorted(wide[2],reverse=True) and not any(wide[3]),[sum(w)/len(w) for w in wide])
        else: check(f'{N}: all through the normal lens',not any(map(any,wide)))
        check(f'{N}: the photos are there, in order',all(all(f['n']==8000+q['shot'] for f in q['here'] if f['t']-q['at']>.28) for q in photos)); check(f'{N}: as long as planned',abs(c['last']+1/30-c['total'])<.04,(c['last'],c['total']))
        if 'music' in N: check(f'{N}: there is sound all along',all(s[1] is not None for q in c['parts'] for s in q['sound'])); continue
        gap=[abs(s[1]-(q['a']+s[0])) if s[1] is not None else 9 for q in moments for s in q['sound']]; check(f'{N}: the sound goes with the picture',max(gap)<.03,[round(g,3) for g in gap])
        # Under a photo goes what came right after the moment before it, as far as the video has it.
        under=[(c['parts'][i-1]['b']+s[0],s[1]) for i,q in enumerate(c['parts']) if q['shot'] is not None for s in q['sound']]; under=[u for u in under if u[0]<9.8]
        if photos: check(f'{N}: and goes on under the photos',len(under)>3 and all(s is not None and abs(s-t)<.03 for t,s in under),under)
    check('another song is really in the film',got['apart'][0]<.005 and got['apart'][1]>.03,got['apart'])
    b.close()
sys.exit(1 if bad else 0)
