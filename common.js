// Funzioni condivise: hash, QR, PDF
const APP_VER='1.10';  // aumenta a ogni aggiornamento: si vede in fondo alla pagina di accesso e nel titolo dell'admin
document.addEventListener('DOMContentLoaded',()=>document.querySelectorAll('.appver').forEach(e=>e.textContent=APP_VER));
const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
async function getFile(u, opt){
  if(location.protocol==='file:') throw new Error('La pagina è aperta dal computer (file://). Usa il link pubblicato su GitHub Pages (https://…github.io/…).');
  let r; try{ r=await fetch(u,opt); }catch(e){ throw new Error('Impossibile caricare «'+u+'». Controlla la connessione e che il file sia nel repository.'); }
  if(!r.ok) throw new Error('File mancante sul sito: «'+u+'» (errore '+r.status+'). Caricalo nel repository GitHub, nella stessa posizione dello zip.');
  return r;
}
async function sha256hex(s){
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function keyOf(salt, local){ return sha256hex(salt + ':' + local.trim().toLowerCase()); }

function parseEmail(v, domains){
  v = (v||'').trim().toLowerCase();
  const m = v.match(/^([a-z0-9._'+-]+)(?:@([a-z0-9.-]+))?$/);
  if(!m) return null;
  if(m[2] && !domains.includes(m[2])) return {bad:true};
  return {local:m[1]};
}

const matMsgs=m=>(m.msgs&&m.msgs.length?m.msgs:[{l:'Messaggio',t:m.msg||'{link}'}]);

// Pubblicazione. m.pub = {state:'draft'|'live'|'off', from:ISO|null, until:ISO|null}
//  draft = bozza (nascosto) · live = pubblicato (rispetta from/until) · off = ritirato (nascosto)
// Senza m.pub il materiale è considerato pubblicato (compatibile con i materiali esistenti).
// Ritorna lo stato EFFETTIVO a un dato istante t (ms): draft | off | sched | live | exp
function pubState(m,t){
  const p=m.pub; if(!p) return 'live';
  if(p.state==='draft'||p.state==='off') return p.state;
  const f=p.from?Date.parse(p.from):NaN, u=p.until?Date.parse(p.until):NaN;
  if(!isNaN(f)&&t<f) return 'sched';
  if(!isNaN(u)&&t>=u) return 'exp';
  return 'live';
}
const PUB_LABEL={draft:'Bozza',live:'Online',sched:'Programmato',exp:'Scaduto',off:'Ritirato'};
const isPrint=m=>m.kind==='print';
const DEF_LABEL={l1:'INQUADRA IL QR CODE E VAI AL MIO SITO',addr:true,color:'#FFFFFF',size:5.8};
async function makePdf(m, url, site){
  const Q=m.qr, bytes = await (await getFile(m.pdf)).arrayBuffer();
  const L = Q.label===true ? DEF_LABEL : (Q.label && typeof Q.label==='object' ? Q.label : null);
  const { PDFDocument, rgb } = PDFLib;
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(Q.page||0), H = page.getHeight();
  for(const cv of (Q.covers||[])){ const pg=doc.getPage(cv.page||0); pg.drawRectangle({ x:cv.x, y:pg.getHeight()-cv.top-cv.h, width:cv.w, height:cv.h, color:rgb(...hex(cv.color)) }); }
  page.drawRectangle({ x:Q.boxX, y:H-Q.boxTop-Q.boxSize, width:Q.boxSize, height:Q.boxSize, color:rgb(...hex(Q.boxColor)) });
  const qr = qrcode(0,'M'); qr.addData(url); qr.make();
  const n = qr.getModuleCount(), s = Q.modSize/n;
  for(let r=0;r<n;r++) for(let c=0;c<n;c++) if(qr.isDark(r,c))
    page.drawRectangle({ x:Q.modX+c*s-0.02, y:H-Q.modTop-(r+1)*s-0.02, width:s+0.04, height:s+0.04, color:rgb(...hex(Q.dark)) });
  const cxm = Q.boxX+Q.boxSize/2+((L&&+L.dx)||0), yb = H-Q.boxTop-Q.boxSize;
  let tw=0, ty=yb;
  if(L && (L.l1 || L.addr)){
    doc.registerFontkit(fontkit);
    const ld = async f=>doc.embedFont(await (await getFile('fonts/'+f)).arrayBuffer());
    const font = await ld('Widiba-Medium.ttf'), font2 = await ld('Widiba-Regular.ttf');
    const col=rgb(...hex(L.color||'#FFFFFF')), sz=+L.size||5.8, cs=sz*0.17;
    let y=yb-(L.gap!=null&&L.gap!==''?+L.gap:13);
    if(L.l1){
      tw = font.widthOfTextAtSize(L.l1,sz)+cs*(L.l1.length-1);
      let cx=cxm-tw/2;
      for(const ch of L.l1){ page.drawText(ch,{x:cx,y,size:sz,font,color:col}); cx+=font.widthOfTextAtSize(ch,sz)+cs; }
      y-=(+L.lead||10.5);
    }
    if(L.addr){
      const addr = site.replace(/^https?:\/\//,'').replace(/\/+$/,''), sz2=sz*1.2, w2=font2.widthOfTextAtSize(addr,sz2);
      page.drawText(addr,{x:cxm-w2/2,y,size:sz2,font:font2,color:col}); tw=Math.max(tw,w2); ty=y-3;
    } else ty=y+(+L.lead||10.5)-3;
  }
  const ctx=doc.context;
  const link=ctx.obj({Type:'Annot',Subtype:'Link',Rect:[Math.min(Q.boxX-4,cxm-tw/2-4),ty,Math.max(Q.boxX+Q.boxSize+4,cxm+tw/2+4),H-Q.boxTop],Border:[0,0,0],
    A:{Type:'Action',S:'URI',URI:PDFLib.PDFString.of(url)}});
  page.node.set(PDFLib.PDFName.of('Annots'), ctx.obj([ctx.register(link)]));
  return await doc.save();
}

async function pdfToCanvases(bytes, scale, maxPages){
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({data:bytes.slice()}).promise;
  const out=[];
  const last = maxPages ? Math.min(maxPages, pdf.numPages) : pdf.numPages;   // per la stampa serve solo la prima pagina (anteprima)
  for(let i=1;i<=last;i++){
    const p = await pdf.getPage(i), vp = p.getViewport({scale});
    const c = document.createElement('canvas'); c.width=Math.round(vp.width); c.height=Math.round(vp.height);
    await p.render({canvasContext:c.getContext('2d'), viewport:vp}).promise;
    out.push(c);
  }
  try{ pdf.destroy(); }catch(e){}
  return out;
}
const toBlob = (c,t='image/png')=>new Promise(r=>c.toBlob(r,t,0.92));
