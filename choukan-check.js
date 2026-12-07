const assets = new URL('./vendor/choukan-ocr/', import.meta.url);
let engine;
function loadEngine() {
  if (!engine) engine = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('tesseract.min.js', assets);
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => { engine = null; reject(new Error('OCRエンジンを読み込めません。')); };
    document.head.append(script);
  });
  return engine;
}

const box = (coords, width, height) => coords.map((n,i) =>
  Math.round(10000*n/(i%2 ? height : width))/10000);

function groups(values) {
  const spans=[];
  for (const n of values) {
    const last=spans.at(-1);
    if (last && last[1]===n-1) last[1]=n;
    else spans.push([n,n]);
  }
  return spans;
}

// Locate printed table borders. Assign OCR words by position so columns and
// multi-line cells stay together even if the OCR engine reads down each column.
function tableRows(image, lines) {
  const {width:w,height:h,data}=image;
  const dark=(x,y)=>data[4*(y*w+x)]<244;
  const left=Math.floor(w*.08),right=Math.ceil(w*.92);
  const ys=[];
  function hasOuterRule(center,y){
    for(let x=Math.floor(center-w*.004);x<=center+w*.004;x++){
      const i=4*(y*w+x);
      if(data[i]>185 && data[i]<236 && Math.abs(data[i]-data[i+2])<3)return true;
    }
    return false;
  }
  let verticalRun=0;
  for(let y=0;y<h;y++) {
    let hits=0;
    for(let x=left;x<right;x+=4) if(dark(x,y)) hits++;
    const sides=hasOuterRule(w*.082,y) && hasOuterRule(w*.918,y);
    // A row split by a physical page break can lack a bottom horizontal rule.
    if(hits>(right-left)/4*.97 || (!sides && verticalRun>h*.012)) ys.push(y);
    verticalRun=sides?verticalRun+1:0;
  }
  const edges=groups(ys), rows=[];
  for(let i=1;i<edges.length;i++) {
    const top=edges[i-1][1]+1, bottom=edges[i][0];
    if(bottom-top<8 || bottom-top>h*.25) continue;
    const xs=[];
    for(let x=left-5;x<=right+5;x++) {
      let hits=0, samples=0;
      for(let y=top+2;y<bottom-2;y+=3){samples++;if(dark(x,y))hits++;}
      if(samples && hits/samples>.97) xs.push(x);
    }
    const borders=groups(xs).filter(([a,b])=>b-a<7).map(([a,b])=>Math.round((a+b)/2));
    if(borders.length<3 || borders.length>9 || borders[0]>w*.1 || borders.at(-1)<w*.9) continue;
    const cells=borders.slice(1).map((r,i)=>{
      const parts=[];
      for(const line of lines) {
        const words=line.words.filter(word=>{
          const {x0,x1,y0,y1}=word.bbox, x=(x0+x1)/2, y=(y0+y1)/2;
          return y>=top&&y<bottom&&x>=borders[i]&&x<r;
        });
        if(words.length) parts.push(words.map(v=>v.text).join(' '));
      }
      return parts.join('\n');
    });
    if(cells.some(Boolean)) rows.push({bounds:box([borders[0],top,borders.at(-1),bottom],w,h),cells});
  }
  return rows;
}

// The report printer puts a dark navy rank badge at the left of each topic
// card. Keep the complete page as well, including layouts without badges.
async function rankedTopics(worker, image, lines, links) {
  const {width:w,height:h,data}=image;
  const navy=(x,y)=>{
    const i=4*(y*w+x);
    return data[i]<65 && data[i+2]>data[i]+10 && data[i+2]<90;
  };
  const x0=Math.floor(w*.101),x1=Math.floor(w*.14), badges=[];
  for(let y=0;y<h;y++){
    let count=0;
    for(let x=x0;x<x1;x+=2)if(navy(x,y))count++;
    if(count<=(x1-x0)*.45/2 || navy(Math.floor(w*.21),y))continue;
    const last=badges.at(-1);
    if(last && y-last[1]<h*.009)last[1]=y;
    else badges.push([y,y]);
  }
  const cards=[];
  for(const [top,base] of badges.filter(([a,b])=>(b-a)>h*.016 && (b-a)<h*.035)){
    let bottom=base+1;
    for(;bottom<h;bottom++){
      let hits=0, samples=0;
      for(let x=Math.floor(w*.09);x<w*.91;x+=8){
        samples++; if(data[4*(bottom*w+x)]<248)hits++;
      }
      if(hits>samples*.98)break;
    }
    const bands=[];
    for(let y=base+2;y<bottom;y++){
      let count=0;
      for(let x=Math.floor(w*.098);x<w*.91;x+=2){
        const i=4*(y*w+x);
        if(Math.max(data[i],data[i+1],data[i+2])<150)count++;
      }
      if(count>w*.002)bands.push(y);
    }
    const ink=groups(bands).filter(([a,b])=>b-a>=h*.003);
    if(!ink.length)continue;
    let last=ink[0];
    for(const band of ink.slice(1)){
      if(band[0]-last[1]>h*.013 || band[1]-band[0]<(ink[0][1]-ink[0][0])*.80)break;
      last=band;
    }
    function textBetween(a,b){
      return lines.flatMap(line=>{
        const words=line.words.filter(({bbox:v})=>(v.y0+v.y1)/2>=a && (v.y0+v.y1)/2<b);
        return words.length?[words.map(v=>v.text).join(' ')]:[];
      }).join('\n').trim();
    }
    const y=Math.floor((top+base)/2);
    let right=x1;
    // Include the extra digit of a two-digit badge.
    for(let x=x1;x<w*.17;x++)if(navy(x,top+Math.max(2,Math.floor((base-top)*.17))))right=x;
    const left=Math.floor(w*.098), pad=12;
    const badge=document.createElement('canvas');
    badge.width=right-left+1+pad*2;badge.height=base-top+1+pad*2;
    const ctx=badge.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,badge.width,badge.height);
    ctx.fillStyle='black';
    for(let py=top+2;py<base-1;py++)for(let px=left+3;px<right-2;px++){
      const v=data[4*(py*w+px)];
      if(v>155 && Math.abs(py-y)<(base-top)*.4)ctx.fillRect(px-left+pad,py-top+pad,1,1);
    }
    const {data:label}=await worker.recognize(badge,{tessedit_pageseg_mode:'7',tessedit_char_whitelist:'#0123456789'});
    const number=label.text.trim().match(/^#?\s*(\d{1,3})$/);
    const printed=readable(textBetween(top-1,base+2));
    const score=printed.match(/重要度\s*[:：]?\s*(\d+)\s*点/);
    cards.push({rank:number?Number(number[1]):null,importance_score:score?Number(score[1]):null,headline:textBetween(base+1,last[1]+2),
      text:textBetween(last[1]+2,bottom),links:links.filter(l=>l.bounds[1]*h>=top && l.bounds[1]*h<bottom).map(l=>l.url)});
  }
  return cards;
}

export async function extractReport(pdf, filename, active, status) {
  const date=filename.match(/(\d{4}-\d{2}-\d{2})/)?.[1] || null;
  const result={format:'choukan-check/v1',source_file:filename,date_from_filename:date,
    page_count:pdf.numPages,pages:[]};
  let worker;
  let editorialSection=false;
  try {
    for(let n=1;n<=pdf.numPages;n++){
      if(!active())throw Error('別のPDFが選ばれました。');
      status('朝刊チェック '+n+' / '+pdf.numPages+' ページを抽出中…');
      const page=await pdf.getPage(n);
      const unit=page.getViewport({scale:1}), viewport=page.getViewport({scale:Math.min(3,2400/Math.max(unit.width,unit.height))});
      const w=Math.ceil(viewport.width),h=Math.ceil(viewport.height);
      const links=(await page.getAnnotations()).filter(a=>a.rect && /^https?:\/\//i.test(a.url||'')).map(a=>{
        const [x1,y1,x2,y2]=viewport.convertToViewportRectangle(a.rect);
        return {url:a.url,bounds:box([Math.min(x1,x2),Math.min(y1,y2),Math.max(x1,x2),Math.max(y1,y2)],w,h)};
      });
      const text=await page.getTextContent();
      const record={page:n,method:'pdf_text',blocks:[],table_rows:[],ranked_topics:[],links};
      if(text.items.reduce((n,v)=>n+(v.str?.trim().length||0),0)>60){
        let line='';
        for(const item of text.items){if(!item.str && !item.hasEOL)continue;line+=item.str||'';if(item.hasEOL){if(line.trim())record.blocks.push({text:line.trim()});line='';}}
        if(line.trim())record.blocks.push({text:line.trim()});
      }
      if(!worker){
        const lib=await loadEngine();
        worker=await lib.createWorker('jpn+eng',1,{workerPath:new URL('worker.min.js',assets).href,
          corePath:new URL('tesseract-core-lstm.wasm.js',assets).href,langPath:assets.href,workerBlobURL:false});
      }
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      try {
        await page.render({canvasContext:ctx,viewport}).promise;
        const {data}=await worker.recognize(canvas);
        const hasNativeText=record.blocks.length>0;
        record.method=hasNativeText?'pdf_text+layout_ocr':'ocr';
        for(const block of hasNativeText?[]:(data.blocks || [])){
          if(block.text.trim())record.blocks.push({text:block.text.trim(),confidence:Math.round(block.confidence),
            bounds:box([block.bbox.x0,block.bbox.y0,block.bbox.x1,block.bbox.y1],w,h)});
        }
        const image=ctx.getImageData(0,0,w,h);
        const pageText=readable(data.text);
        if (/各紙社説/.test(pageText)) editorialSection=true;
        if (/収集ステータス/.test(pageText)) editorialSection=false;
        if (editorialSection) record.editorials=await readEditorials(worker,canvas,image,links);
        record.table_rows=tableRows(image,data.lines || []);
        record.ranked_topics=await rankedTopics(worker,image,data.lines || [],links);
      } finally {canvas.width=canvas.height=0;}
      if(!record.blocks.length)record.warning='文字を取得できませんでした。原本で確認してください。';
      result.pages.push(record);
      page.cleanup();
    }
    return asBriefing(result);
  } finally {if(worker)await worker.terminate();}
}

function readable(value='') {
  return value.replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。「」・]) +(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。「」・])/gu,'')
    .replace(/(?<=[\d]) +(?=[点年月日時分件])/g,'').trim();
}

async function readEditorials(worker, canvas, image, links){
  const {width:w,height:h,data}=image;
  const publishers={'asahi.com':'朝日新聞','mainichi.jp':'毎日新聞','sankei.com':'産経新聞','tokyo-np.co.jp':'東京新聞','nikkei.com':'日本経済新聞','yomiuri.co.jp':'読売新聞'};
  const items=[];
  for(const link of links){
    const column=link.bounds[0]<.5 ? 0 : 1;
    const left=Math.floor(w*(column ? .520 : .096)),right=Math.floor(w*(column ? .91 : .484));
    const end=Math.floor(link.bounds[1]*h);
    let top=end-1;
    for(;top>0;top--){
      let dark=0,samples=0;
      for(let x=left;x<right;x+=5){
        const i=4*(top*w+x);samples++;
        if(data[i]>=160 && data[i]<249 && Math.abs(data[i]-data[i+2])<5)dark++;
      }
      if(dark>samples*.96)break;
    }
    const rows=[];
    for(let y=top+1;y<end;y++){
      let ink=0;
      // Ignore the stance badge at the right edge of the newspaper-name line.
      for(let x=left;x<right-w*.10;x+=2){
        const i=4*(y*w+x);
        if(Math.max(data[i],data[i+1],data[i+2])<155)ink++;
      }
      if(ink>1)rows.push(y);
    }
    const bands=groups(rows).filter(([a,b])=>b-a>h*.003);
    if(bands.length<3)continue;
    const titleStart=bands[1][0];
    let last=bands[1];
    for(const band of bands.slice(2)){
      if(band[0]-last[1]>h*.0085 || band[1]-band[0]<(bands[1][1]-titleStart)*.84)break;
      last=band;
    }
    const crop=(y,bottom)=>({left,top:y,width:right-left,height:Math.max(1,bottom-y)});
    async function read(region){
      const {data:r}=await worker.recognize(canvas,{rectangle:region,tessedit_pageseg_mode:'6'});
      return readable(r.text).replace(/\n/g,'');
    }
    const host=new URL(link.url).hostname.replace(/^www\./,'');
    const paper=publishers[host] || await read({...crop(bands[0][0]-2,bands[0][1]+3),width:Math.floor(w*.19)});
    const title=await read(crop(titleStart-2,last[1]+3));
    const summary=await read(crop(last[1]+4,end-1));
    if(title)items.push({paper,title,summary,source_url:link.url});
  }
  return items;
}

function asBriefing(report) {
  const pages=report.pages, contents=p=>p.blocks.map(b=>readable(b.text)).join('\n');
  const intro=contents(pages[0]);
  const date=[report.date_from_filename,intro.match(/\d{4}-\d{2}-\d{2}/)?.[0]].find(value=>{
    const stamp=Date.parse(value+'T00:00:00Z');
    return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10)===value;
  });
  if(!date)return report;
  const time=intro.match(/収集時刻\s*[:：]\s*(\d\d:\d\d)/)?.[1] || null;
  const count=intro.match(/ソース数\s*[:：]\s*(\d+)/)?.[1];
  const confidence=intro.match(/信頼度\s*[:：]\s*(0(?:\.\d+)?|1(?:\.0+)?)(?![.\d])/)?.[1];
  const daily=intro.match(/原文で確認してください[^\n]*\n([\s\S]*?)\n[^\n]*国内各紙/)?.[1] || '';
  const domestic=[],overseas=[],topics=[],unreported=[],editorials=[];
  let fronts=true;
  for(const page of pages){
    for(const row of page.table_rows){
      const cells=row.cells.map(c=>readable(c).trim());
      if(fronts && cells.length===2 && cells[1] && !/紙名/.test(cells[0])){
        const name=cells[0].split(/版日付|\d{4}[/-]|未更新/)[0].trim().replace(/\s*\n\s*/g,' ');
        if(!name || /当日版ではない|分析対象外/.test(name))continue;
        if(/^(?:日本経済|朝日|毎日|産経|日経|読売|東京)新聞$/.test(name)){
          domestic.push({paper:name,headline:cells[1],source_page:page.page});
        }else{
          const title=cells[1].split('\n'), orig=title.findIndex((t,i)=>i>0 && /^[A-Za-z"“‘']/.test(t) && !/[ぁ-んァ-ン一-龯]/.test(t));
          overseas.push({paper:name,excluded:/分析対象外|当日版ではない/.test(cells[0]),edition_date:cells[0].match(/\d{4}\/\d{2}\/\d{2}/)?.[0]||null,
            headline_ja:(orig<0?title:title.slice(0,orig)).join(' '),headline_orig:orig<0?null:title.slice(orig).join(' '),source_page:page.page});
        }
      }
      if(cells.length===5 && /未報道/.test(cells[3]) && cells[0]){
        unreported.push({title:cells[0],summary:cells[4],overseas_media:[cells[1]],needs_verification:true,source_page:page.page});
      }
    }
    if(page.ranked_topics.length || /重要記事ランキング/.test(contents(page)))fronts=false;
    for(const card of page.ranked_topics){
      if(!card.headline)continue;
      topics.push({rank:card.rank,importance_score:card.importance_score,title:readable(card.headline),summary:readable(card.text),source_urls:card.links,
        source_page:page.page,needs_verification:true});
    }
    for(const e of page.editorials||[])editorials.push({theme:e.title,paper_count:1,editorials:[{...e,source_page:page.page}]});
  }
  return {schema_version:'briefing-v1',date,meta:{collected_at:time,source_count:count?Number(count):null,
    confidence:confidence?Number(confidence):null,daily_summary:daily,verification_alerts:[],
    import_note:'原PDFはAI自動生成資料です。OCRの人名・数値・見出しは原本で確認してください。'},
    front_pages:{domestic,overseas},layer_a_top_topics:topics,
    layer_b_gaps_and_blindspots:{east_west_gaps:[],unreported_in_japan:unreported},layer_c_editorial_matrix:editorials,
    manga_queue:[],...report};
}
