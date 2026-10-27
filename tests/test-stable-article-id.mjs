import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const c={TextEncoder,normalizeArticleRecord:a=>({...a})};vm.createContext(c);
vm.runInContext(html.slice(html.indexOf('function preserveArticleTakeaway('),html.indexOf('function reportArticleTakeawayWarnings(')),c);
vm.runInContext(html.slice(html.indexOf('function mapAnalysisValues('),html.indexOf('// Token assumptions')),c);
vm.runInContext(html.slice(html.indexOf('let mapArticles = []'),html.indexOf('// Article learning figures:')),c);
const record={id:37198,no:111,date:'10/27',edition:'regional',gid:'10/27_morning_111',men:'11',title:'版を修正済みの記事',place:'浜松市',lat:34.7,lng:137.7,内容:'本文',思惑:'見通し',理解:'解説',分類:'B3 外部の力を組み合わせる',分類理由:'地域の連携',article_boxes:'120,620,900,980'};
test('import, merge and repeated normalization preserve ID after edition correction',()=>{
 const imported=c.repairMapRecords([record]);assert.equal(imported[0].gid,record.gid);assert.equal(imported[0].edition,'regional');
 const merged=c.planMapMerge(imported,[{...record,gid:'10/27_regional_111',内容:'更新された本文'}]);
 assert.equal(merged.all.length,1);assert.equal(merged.targets[0].gid,record.gid);assert.equal(merged.targets[0].内容,'更新された本文');
 assert.equal(c.repairMapRecords(merged.all)[0].gid,record.gid);
});
test('new records still receive generated date/edition IDs',()=>{
 const {gid,...a}=record;assert.equal(c.repairMapRecord(a,0).gid,'10/27_regional_111');
});
test('adding evening records retains corrected regional records',()=>{
 const incoming={...record,id:999,no:1,edition:'evening',gid:'10/27_evening_1',title:'新しい夕刊記事',men:'1'};
 const merged=c.planMapMerge([record],[incoming]);assert.equal(merged.all.length,2);assert.equal(merged.all[0].gid,record.gid);assert.equal(merged.all[1].edition,'evening');assert.equal(new Set(merged.all.map(a=>a.id)).size,2);
});
