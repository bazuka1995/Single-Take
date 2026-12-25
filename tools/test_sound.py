# Listens for clicks in the made-up music, and checks that no tune is silent or too loud. python3 tools/test_sound.py
import sys,os
from playwright.sync_api import sync_playwright
W=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../app/src/main/assets/www'); bad=0
# A click is one loud sample with next to nothing for eight samples on both sides. A drum goes on.
JS="""async()=>{const {compose,TUNES}=await import('/music.js'),out=[];for(const tune of Object.keys(TUNES))for(const rate of [48000,44100]){const b=await compose(tune,24,rate);let clicks=[],top=0;
for(let c=0;c<b.numberOfChannels;c++){const d=b.getChannelData(c);for(let i=1;i<d.length-1;i++){const v=Math.abs(d[i]);top=Math.max(top,v);if(v>.2&&[1,2,3,4,5,6,7,8].every(k=>Math.abs((d[i-k]||0)-(d[i-1]||0))<v/5&&Math.abs((d[i+k]||0)-(d[i-1]||0))<v/5&&Math.abs(d[i]-(d[i-1]||0))>v*.7))clicks.push(+(i/rate).toFixed(2))}}out.push([tune,rate,clicks,top])}return out}"""
def serve(r):
    u=r.request.url.split('app.local/')[1]; r.fulfill(body='<html></html>',content_type='text/html') if u=='' else r.fulfill(path=os.path.join(W,u),content_type='text/javascript')
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox']); pg=b.new_page(); pg.route('https://app.local/**',serve); pg.goto('https://app.local/')
    for tune,rate,clicks,top in pg.evaluate(JS):
        ok=not clicks and .05<top<1.5; bad+=not ok; print('ok  ' if ok else 'FAIL',f'{tune} at {rate}: loudest {top:.2f}, clicks at {clicks or "no point"}')
    b.close()
sys.exit(bad>0)
