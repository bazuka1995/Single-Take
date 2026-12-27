# Listens to every song: clicks, how loud and bright against the first of its mood, wrong notes, and whether they really differ. python3 tools/test_sound.py
import sys,os
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); bad=0
# A click is one loud sample with next to nothing for eight samples on both sides. A drum goes on.
# `bright` is how fast the wave moves for its loudness. `heard` is how strongly each of the 12 notes sounds in every half beat of the first 16, less the average.
JS="""async([tune,song])=>{const {compose,beatOf}=await import('/music.js'),out=[];for(const rate of [48000,44100]){const b=await compose(tune,24,rate,song);let clicks=[],top=0,sum=0,moved=0,late=0;
for(let c=0;c<b.numberOfChannels;c++){const d=b.getChannelData(c);for(let i=1;i<d.length-1;i++){const v=Math.abs(d[i]);top=Math.max(top,v);sum+=v*v;moved+=(d[i]-d[i-1])**2;if(i>d.length-rate/50)late=Math.max(late,v);if(v>.2&&[1,2,3,4,5,6,7,8].every(k=>Math.abs((d[i-k]||0)-(d[i-1]||0))<v/5&&Math.abs((d[i+k]||0)-(d[i-1]||0))<v/5&&Math.abs(d[i]-(d[i-1]||0))>v*.7))clicks.push(+(i/rate).toFixed(2))}}
const heard=[],d=b.getChannelData(0),half=beatOf(tune)/2,n=Math.round(rate*.16);if(rate===48000)for(let k=0;k<32;k++){const at=Math.round((k*half+.02)*rate),row=Array(12).fill(0);for(let key=48;key<84;key++){const w=2*Math.PI*440*2**((key-69)/12)/rate;let x=0,y=0;for(let i=0;i<n;i++){const v=d[at+i]*(1-Math.cos(2*Math.PI*i/n));x+=v*Math.cos(w*i);y+=v*Math.sin(w*i)}row[key%12]+=Math.hypot(x,y)}const mean=row.reduce((a,b)=>a+b)/12;heard.push(...row.map(v=>v-mean))}
out.push({rate,clicks,top,late,db:10*Math.log10(sum/2/b.length),bright:Math.sqrt(moved/sum)*rate/2/Math.PI,heard})}return out}"""
NOTES="""async()=>{const {score,songsOf,TUNES}=await import('/music.js'),out={};for(const t of Object.keys(TUNES)){out[t]=[null];for(let k=1;k<songsOf(t);k++)out[t].push(score(t,k,48))}return out}"""
# Chrome adds the notes up in any order, so the same song twice differs by a ten-millionth.
ODD="""async()=>{const {compose}=await import('/music.js'),[a,...rest]=await Promise.all([0,undefined,null,99,-1,1.5,'x'].map(s=>compose('bright',3,48000,s))),d=a.getChannelData(1);return rest.every(b=>b.getChannelData(1).every((v,i)=>Math.abs(v-d[i])<1e-5))}"""
def serve(r):
    u=r.request.url.split('app.local/')[1]; r.fulfill(body='<html></html>',content_type='text/html') if u=='' else r.fulfill(path=os.path.join(W,u),content_type='text/javascript')
def check(name,ok,more=''):
    global bad; bad+=not ok; print('ok  ' if ok else 'FAIL',name,more,flush=True)
def alike(a,b):
    """How alike two songs sound, from what's heard when, in whichever key makes them most alike. The same one gives 1."""
    size=lambda v: sum(x*x for x in v)**.5
    return max(sum(a[i]*b[i-i%12+(i+up)%12] for i in range(len(a))) for up in range(12))/size(a)/size(b)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox']); pg=b.new_page(); pg.set_default_timeout(300000); pg.route('https://app.local/**',serve); pg.goto('https://app.local/')
    for tune,songs in pg.evaluate(NOTES).items():
        check(f'{tune} has five songs',len(songs)==5); heard=[]; first=None
        for n,notes in enumerate(songs):
            for r in pg.evaluate(JS,[tune,n]):
                if n==0: first=first or r
                check(f"{tune} {n} at {r['rate']}: loudest {r['top']:.2f}, clicks at {r['clicks'] or 'no point'}",not r['clicks'] and .05<r['top']<max(1.05*first['top'],.55) and r['late']<.03*r['top'])
                if r['heard']: heard.append(r['heard']); check(f'{tune} {n}: as loud and as bright as the first',abs(r['db']-first['db'])<1.5 and .6<r['bright']/first['bright']<1.6,f"{r['db']-first['db']:+.1f} dB, {r['bright']/first['bright']:.2f} times")
            if not notes: continue
            # The first part is the tune. In a waltz only the first of three beats is strong.
            lead=[x for x in notes if x['sound']==notes[0]['sound']]; bar=3 if (tune,n)==('calm',1) else 4; strong=3 if bar==3 else 2; off=lambda x: x['keys'][0]%12 not in x['chord']; bass=[x for x in notes if x['sound'] in ('bass','tuba','pump')]; reach=[f([x['keys'][0] for x in lead]) for f in (min,max)]
            wrong=[('off the chord on a strong beat',x['at']) for x in lead if x['at']%strong==0 and off(x)]+[('off the chord for long',x['at']) for x in lead if x['long']>.76 and off(x)]+[('neighbours in a chord',x['at']) for x in notes if any(b-a<2 for a,b in zip(x['keys'],x['keys'][1:]))]+[('a bar without its root',x['at']) for x in bass if x['at']%bar==0 and x['keys'][0]%12!=x['chord'][0]]
            check(f'{tune} {n}: the notes fit the chords, and the tune is neither low nor shrill',not wrong and 64<=reach[0] and reach[1]<=84 and len(bass)>8,wrong or f'{reach[0]} to {reach[1]}')
        # What makes a song: how its tune goes, in any key, its chords, its drums, and what plays it.
        told=lambda s: [[(x['at'],x['keys'][0]-s[0]['keys'][0]) for x in s if x['sound']==s[0]['sound'] and x['at']<8],[[(c-s[0]['chord'][0])%12 for c in next(x['chord'] for x in s if x['at']>=at)] for at in range(0,16,2)],[(x['sound'],x['at']) for x in s if not x['keys'] and x['at']<4],s[0]['sound']]
        both=[(i,j) for i in range(5) for j in range(i)]; same=[(i,j) for i,j in both if j and any(x==y for x,y in zip(told(songs[i]),told(songs[j])))]; check(f'{tune}: no two share a tune, chords, drums or lead',not same,same or '')
        near=max((alike(heard[i],heard[j]),i,j) for i,j in both); check(f'{tune}: nor do any two sound alike',near[0]<.6,f'at most {near[0]:.2f}, songs {near[2]} and {near[1]}')
    check('a song that doesn’t exist is the first one',pg.evaluate(ODD)); b.close()
print('all fine' if not bad else f'{bad} failed'); sys.exit(bad>0)
