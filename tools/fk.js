/* Scanner for the Fujii Kaze medley video: keys (falling-notes keyboard) + sheet cursor + sheet pages.
 * Needs window.FNX (core.js). Usage: FK.run({t0,t1}) -> stores result in window.FK.res ; poll FK.state */
(function(){
const FK = window.FK = {state:{}, res:null};
const KB = {y0:0.32, y1:0.775}, SH = {y1:345/1080};
function seekTo(v,t){return new Promise(r=>{let done=false;const f=()=>{if(done)return;done=true;v.removeEventListener('seeked',f);r();};v.addEventListener('seeked',f);v.currentTime=t;setTimeout(()=>{if(!done){done=true;v.removeEventListener('seeked',f);r();}},3000);});}
// sheet analysis of one frame (full-res strip)
function sheetInfo(d,W,H){
  let best=0,bx=-1; const col=new Uint16Array(W); const ys=Math.max(2,Math.round(H/80));
  for(let x=0;x<W;x++){let n=0,dk=0;for(let y=Math.round(H*0.09);y<H-3;y+=ys){const i=(y*W+x)*4;const r=d[i],g=d[i+1],b=d[i+2]; const mx=Math.max(r,g,b),mn=Math.min(r,g,b); if(mx-mn>70&&mx>120)n++; else if(r+g+b<450)dk++;} col[x]=dk; if(n>best){best=n;bx=x;}}
  if(best<8)bx=-1;
  const sig=[];const bw=W/48;for(let k=0;k<48;k++){let s=0;for(let x=Math.floor(k*bw);x<Math.floor((k+1)*bw);x++){if(bx>=0&&Math.abs(x-bx)<6)continue;s+=col[x];}sig.push(s);}
  return {cx:bx,sig};
}
function staffAndBars(d,W,H){
  const rowDark=new Float32Array(H);
  for(let y=0;y<H;y++){let n=0;for(let x=0;x<W;x++){const i=(y*W+x)*4;if(d[i]+d[i+1]+d[i+2]<600)n++;}rowDark[y]=n/W;}
  const lines=[];for(let y=1;y<H-1;y++)if(rowDark[y]>0.3&&rowDark[y]>=rowDark[y-1]&&rowDark[y]>=rowDark[y+1]&&(!lines.length||y-lines[lines.length-1]>2))lines.push(y);
  // groups of 5 near-equally spaced lines
  const groups=[];
  for(let i=0;i+4<lines.length;i++){const sp=lines[i+1]-lines[i]; if(sp<6||sp>20)continue; let ok=true; for(let k=1;k<4;k++){if(Math.abs(lines[i+k+1]-lines[i+k]-sp)>2)ok=false;} if(ok){groups.push(lines.slice(i,i+5));i+=4;}}
  if(groups.length<2)return {lines,groups,bars:[]};
  const top=groups[0][0], bot=groups[1][4];
  const bars=[];
  for(let x=0;x<W;x++){let n=0,tot=0;for(let y=top;y<=bot;y++){tot++;const i=(y*W+x)*4;const r=d[i],g=d[i+1],b=d[i+2];if(r+g+b<600&&Math.max(r,g,b)-Math.min(r,g,b)<60)n++;}
    if(n/tot>0.95)bars.push(x);}
  const m=[];for(const x of bars){if(m.length&&x-m[m.length-1][1]<=3)m[m.length-1][1]=x;else m.push([x,x]);}
  return {lines:[top,groups[0][4],groups[1][0],bot],bars:m};
}
FK.sheetNow=function(){const v=document.querySelector('video');const W=v.videoWidth,H=Math.round(v.videoHeight*SH.y1);const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d');g.drawImage(v,0,0,W,H,0,0,W,H);const d=g.getImageData(0,0,W,H).data;return Object.assign(sheetInfo(d,W,H),staffAndBars(d,W,H));};
FK.run=async function(o){
  const v=document.querySelector('video'); v.pause(); v.muted=true;
  const st=FK.state={phase:'cal',t:o.t0,done:false,err:null}; FK.res=null;
  try{
  const step=o.step||1/30;
  await seekTo(v,o.t0+0.5);
  const VW=v.videoWidth,VH=v.videoHeight;
  const ky0=o.own?Math.round((o.lay[0]-12)*VH/720):Math.round(VH*KB.y0),ky1=o.own?Math.round((o.lay[2]+4)*VH/720):Math.round(VH*KB.y1);
  const sc=Math.min(1,960/VW), w=Math.round(VW*sc), h=Math.round((ky1-ky0)*sc);
  const kc=document.createElement('canvas');kc.width=w;kc.height=h;const kg=kc.getContext('2d',{willReadFrequently:true});
  const SHH=Math.round(VH*SH.y1); const sc2=document.createElement('canvas');sc2.width=VW;sc2.height=SHH;const sg=sc2.getContext('2d',{willReadFrequently:true});
  const calT=o.calT||[...Array(9).keys()].map(i=>o.t0+(o.t1-o.t0)*(0.08+0.84*i/8));const frames=[];for(let i=0;i<calT.length;i++){await seekTo(v,calT[i]);kg.drawImage(v,0,ky0,VW,ky1-ky0,0,0,w,h);frames.push(kg.getImageData(0,0,w,h).data);}
  const cal=FNX.calibrate(frames,w,h,o);
  if(o.lay&&!o.own){const [T,WT,WB]=o.lay;const yBf=Math.round(T+0.55*(WT-2-T)),yWf=Math.round(WT+0.5*(WB-WT));cal.kbTop=Math.round((T-ky0)*sc);cal.yB=Math.round((yBf-ky0)*sc);cal.yW=Math.round((yWf-ky0)*sc);cal.keys.forEach(k=>{k.y=k.black?cal.yB:cal.yW;});}
  st.cal={N:cal.N,low:cal.low,high:cal.high,keys:cal.keys.length,kbTop:cal.kbTop,kbBot:cal.kbBot};
  // falling-bar edge window (full-res coords)
  const kbTopF=Math.round(cal.kbTop/sc)+ky0, Yimp=kbTopF-8, GAP=Math.round(30*VH/720), WH=Math.round(50*VH/720), wy0=Yimp-GAP-WH;
  const ec=document.createElement('canvas');ec.width=VW;ec.height=WH;const eg=ec.getContext('2d',{willReadFrequently:true});
  const kx=cal.keys.map(k=>Math.round(k.x/sc));
  // fall speed: match falling-bar bottom edges between frames 0.2 s apart
  const FH=230, fc=document.createElement('canvas');fc.width=VW;fc.height=FH;const fg=fc.getContext('2d',{willReadFrequently:true});
  const edgesAt=async t=>{await seekTo(v,t);await new Promise(r=>setTimeout(r,150));fg.drawImage(v,0,Yimp-GAP-FH,VW,FH,0,0,VW,FH);const d=fg.getImageData(0,0,VW,FH).data;const E=[];for(let x=0;x<VW;x+=3){let prev=null;for(let y=FH-1;y>=0;y--){const i=(y*VW+x)*4;const L=d[i]+d[i+1]+d[i+2],sa=Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2]);const q=L<240?0:(L>330||sa>60)?1:prev;if(q===null)continue;if(prev===0&&q===1)E.push(x*1000+y);prev=q;}}return E;};
  const speeds=[];
  const DT=2/30;
  for(const tt of [0.15,0.3,0.45,0.6,0.75,0.9]){const T=o.t0+(o.t1-o.t0)*tt;const a=await edgesAt(T),b=await edgesAt(T+DT);const dt=DT;const bx={};for(const e of b){(bx[Math.floor(e/1000)]=bx[Math.floor(e/1000)]||[]).push(e%1000);}const h=new Array(80).fill(0);for(const e of a){const l=bx[Math.floor(e/1000)];if(!l)continue;let best=999;for(const y2 of l){const dy=y2-e%1000;if(dy>0&&dy<best)best=dy;}if(best<78)h[best]++;}let m=2;const w3=i=>h[i-1]+h[i]+h[i+1];for(let i=2;i<78;i++)if(w3(i)>w3(m))m=i;const w=w3(m);if(w>=8){const sub=((m-1)*h[m-1]+m*h[m]+(m+1)*h[m+1])/w;speeds.push(sub/dt);}}
  speeds.sort((a,b)=>a-b); let speed=o.speed||speeds[speeds.length>>1]; if(!(speed>50))speed=225*VH/720; st.speed=speeds; st.Yimp=Yimp;
  const edges=[];
  const K=cal.keys.length; const nF=Math.ceil((o.t1-o.t0)/step)+2;
  const samples=new Uint8Array(nF*K*3),times=new Float64Array(nF); let F=0; const tmp=new Float32Array(K*3);
  const cursor=[]; const pages=[]; let lastSig=null;
  st.phase='scan';
  for(let t=o.t0;t<o.t1;t+=step){
    await seekTo(v,t); const tt=v.currentTime;
    kg.drawImage(v,0,ky0,VW,ky1-ky0,0,0,w,h); const d=kg.getImageData(0,0,w,h).data;
    FNX.sampleFrame(cal,d,0,tmp); for(let k=0;k<K*3;k++)samples[F*K*3+k]=tmp[k]; times[F++]=tt;
    eg.drawImage(v,0,wy0,VW,WH,0,0,VW,WH); const ed=eg.getImageData(0,0,VW,WH).data;
    for(let k=0;k<K;k++){const x=kx[k]; let prev=null;
      for(let y=WH-1;y>=0;y--){const i=(y*VW+x)*4;const r=ed[i],g=ed[i+1],b=ed[i+2];const L=r+g+b, sat=Math.max(r,g,b)-Math.min(r,g,b);
        const st2= L<240?0:(L>330||sat>60)?1:prev; if(st2===null)continue;
        if(prev!==null&&st2!==prev){ // y is the first row of new state going upward
          // bottom edge: dark below (prev=0), colour above (st2=1) ; top edge: colour below, dark above
          edges.push([Math.round(tt*1000),cal.keys[k].pitch,st2?'b':'t',WH-y+GAP, st2?((r>>4)+','+(g>>4)+','+(b>>4)):'']);
        }
        prev=st2;}
    }
    if(F%2===1){ // sheet every 2nd frame (15/s)
      sg.drawImage(v,0,0,VW,SHH,0,0,VW,SHH); const sd=sg.getImageData(0,0,VW,SHH).data;
      const si=sheetInfo(sd,VW,SHH);
      let diff=1e9; if(lastSig){diff=0;let tot=0;for(let k=0;k<48;k++){diff+=Math.abs(si.sig[k]-lastSig[k]);tot+=si.sig[k];} diff/= (tot+1);}
      if(diff>0.15){const sb=staffAndBars(sd,VW,SHH);pages.push({t:tt,bars:sb.bars,lines:sb.lines,diff:+diff.toFixed(3)});lastSig=si.sig;}
      cursor.push([+tt.toFixed(3),pages.length-1,si.cx]);
    }
    st.t=tt;
    if(FK.stop)break;
  }
  const notes=FNX.extractNotes(cal,samples.subarray(0,F*K*3),times.subarray(0,F),{handMode:o.handMode||'color',threshold:o.threshold||55,minFrames:2});
  if(o.wantYimp&&Math.abs(Yimp-o.wantYimp)>4)st.warn='Yimp '+Yimp;
  FK.res={speed,Yimp,edges,cal:st.cal,notes:notes.map(n=>[+n.start.toFixed(3),+n.end.toFixed(3),n.pitch,n.hand,n.color.map(Math.round)]),cursor,pages,frames:F};
  st.phase='done';
  }catch(e){st.err=String(e&&e.stack||e);}
  st.done=true;
};
})();
/* ---- batch helpers ---- */
(function(){
const FK=window.FK; window.OUT=window.OUT||{};
function CLUST(r){const sp=r.speed; const g={}; for(const e of r.edges){const key=e[1]+e[2]; (g[key]=g[key]||[]).push([e[0]/1000+e[3]/sp,e[4]]);} const out=[]; for(const key in g){const l=g[key].sort((a,b)=>a[0]-b[0]); let cl=[]; const flush=()=>{if(!cl.length)return; const ts=cl.map(x=>x[0]).sort((a,b)=>a-b); const med=ts[ts.length>>1]; let col=''; if(key.endsWith('b')){const cs=cl.map(x=>x[1].split(',').map(Number)); col=[0,1,2].map(i=>{const a=cs.map(c=>c[i]).sort((a,b)=>a-b);return a[a.length>>1];}).join(',');} out.push([Math.round(med*1000),parseInt(key),key.slice(-1),cl.length,col].join(' ')); cl=[];}; for(const x of l){ if(cl.length && x[0]-cl[cl.length-1][0]>=0.06) flush(); cl.push(x);} flush(); } return out.join(';');}
FK.PACK=function(){const r=FK.res; const pal=[],pi={}; const N=r.notes.map(n=>{const k=n[4].map(c=>Math.round(c/24)).join(','); if(!(k in pi)){pi[k]=pal.length;pal.push(k);} return [Math.round(n[0]*1000),Math.round((n[1]-n[0])*1000),n[2],pi[k]].join(' ');}); const C=[]; let last=''; for(const c of r.cursor){const k=c[1]+','+c[2]; if(k!==last){C.push([Math.round(c[0]*1000),c[1],c[2]].join(' ')); last=k;}} return JSON.stringify({speed:r.speed,speeds:FK.state.speed,Yimp:r.Yimp,pal,pages:r.pages.map(p=>({t:+p.t.toFixed(3),bars:p.bars,lines:p.lines})),N:N.join(';'),C:C.join(';'),EC:CLUST(r)});};
FK.BATCH2=async function(list){ if(FK.busy) return 'busy'; FK.busy=true; FK.stopBatch=false; FK.batch={list:list.map(x=>x[0]),i:0,done:false}; try{ for(const [name,t0,t1,lay,own] of list){ if(FK.stopBatch)break; await FK.run(own?{t0,t1,lay,own:true}:{t0,t1,calT:[20,40,60,80,100,120,140,160,180],lay}); OUT[name]=FK.state.err?('ERR '+FK.state.err):FK.PACK(); FK.batch.i++; } } finally { FK.busy=false; FK.batch.done=true; } };
FK.BATCH=async function(list){ if(FK.busy) return 'busy'; FK.busy=true; FK.batch={list:list.map(x=>x[0]),i:0,done:false}; try{ for(const [name,t0,t1] of list){ if(FK.stopBatch)break; await FK.run({t0,t1,calT:[20,40,60,80,100,120,140,160,180],wantYimp:474}); OUT[name]=FK.state.err?('ERR '+FK.state.err):FK.PACK(); FK.batch.i++; } } finally { FK.busy=false; FK.batch.done=true; } };
})();
