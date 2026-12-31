import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { publicLiterature, paperIdentifier } from '../lib/public-literature.ts';
import { citationCsl, citationDraft, citationIdentity, isIdentifierQuery, readingDraft, reviewLimit, type Screening } from '../lib/literature-citation.ts';

const signal = () => AbortSignal.timeout(5000);
const article = { DOI:'10.1234/Article', title:['Fixture title'], author:[{given:'A',family:'Researcher'}], published:{'date-parts':[[2021]]} };
const versioned = '<feed><entry><id>https://arxiv.org/abs/2601.12345v3</id><title>Preprint fixture</title></entry></feed>';
test('normalize identifier links, enforce requested versions and keep evidence scope visible in citations',async () => {
  assert.deepEqual(paperIdentifier('https://doi.org/10.1234%2FArticle'),{doi:'10.1234/Article'});
  assert.deepEqual(paperIdentifier('https://arxiv.org/pdf/cond-mat/0701234v2.pdf'),{arxivId:'cond-mat/0701234v2'});
  const found = await publicLiterature({query:'doi:10.1234/article'},signal(),async (url,options)=>{
    assert.equal(new URL(String(url)).hostname,'api.crossref.org');
    assert.equal(options?.redirect,'manual');
    assert.ok(!new Headers(options?.headers).has('authorization'));
    return Response.json({message:article});
  });
  assert.equal(found.kind,'paper');
  const draft = citationDraft(found.paper);
  assert.match(draft.body,/Crossref · metadata/);
  assert.equal(citationCsl(found.paper)[0].DOI,article.DOI);
  assert.deepEqual(citationCsl(found.paper)[0].issued,{'date-parts':[[2021]]});
  const read = (query:string) => publicLiterature({query},signal(),async()=>new Response(versioned));
  await assert.rejects(read('arXiv:2601.12345v2'),/No matching paper/);
  const actual = await read('https://arxiv.org/abs/2601.12345');
  assert.equal(actual.kind,'paper');
  assert.equal(citationIdentity(actual.paper),'arXiv:2601.12345v3');
});
test('do not conflate identical titles with distinct DOIs or duplicate a DOI differing only by case',async()=>{
  const result = await publicLiterature({query:'distinct title identity fixture'},signal(),async url =>
    new URL(String(url)).hostname === 'api.crossref.org'
      ? Response.json({message:{ items:[article,{...article,DOI:'10.1234/ARTICLE',abstract:'Published summary'},{...article,DOI:'10.1234/other'}] }})
      : new Response('<feed></feed>'));
  assert.equal(result.kind,'search');
  assert.equal(result.papers.length,2);
  assert.equal(result.papers[0].abstract,'Published summary');
});
test('block extra fields, credentials, local paths, private project identifiers and invalid filters before a request',async()=>{
  let contacted = false;
  for (const payload of [{query:'DFT',project:'secret'},{query:'10.1234/example',limit:3},{query:'keywords',graph:true},
    ...['https://doi.org.invalid/10.1234/test','password: value','/home/research/x','~/secret','C:\\folder\\draft','project: unpublished',
      'calc_12345','data user@example.com','arxiv:../../x','a\nb','file:///lab/input','https://other.example/','AKIA' + 'A'.repeat(16)].map(query=>({query}))]) {
    await assert.rejects(publicLiterature(payload,signal(),async()=>{contacted=true;return new Response('');}));
  }
  assert.equal(contacted,false);
});
test('public MCP has no grant, prompt or project tools, even if a local grant path is specified',()=>{
  const run = (args:string[],input:string) => spawnSync(process.execPath,['packages/phynite-lab/bin/phynite-lab.mjs','literature',...args],{
    input,encoding:'utf8',env:{NODE_ENV:'test',PATH:process.env.PATH,PHYNITE_GRANT_FILE:'/invalid/never-read'},timeout:10000});
  assert.equal(run([],JSON.stringify({query:'Do not send'})).status,1);
  const messages = ['initialize','tools/list','tools/call','tools/call'].map((method,id)=>JSON.stringify({
    jsonrpc:'2.0',method,id,params:id===3?{name:'literature_lookup',arguments:{query:'~/private'}}:{name:'runs_list',arguments:{}},
  }));
  const out = run(['--public','--stdio'],messages.join('\n'));
  assert.equal(out.status,0,out.stderr);
  assert.doesNotMatch(out.stdout+out.stderr,/~\/private|never-read/);
  const [,listing,denied,blocked] = out.stdout.trim().split('\n').map(line=>JSON.parse(line).result);
  assert.deepEqual(listing.tools.map((tool:{name:string})=>tool.name),['literature_lookup']);
  assert.equal(listing.tools[0].annotations.openWorldHint,true);
  assert.equal(denied.isError,true);assert.equal(blocked.isError,true);
});

test('balanced results keep preprint versions separate from a paper with the same DOI', async () => {
  assert.ok(isIdentifierQuery('2601.12345v3'));
  const entry = versioned.slice(6,-7).replace('</entry>', '<arxiv:doi>' + article.DOI + '</arxiv:doi></entry>');
  const result = await publicLiterature({query:'interleaved publication versions',limit:4},signal(),async url =>
    new URL(String(url)).hostname === 'api.crossref.org'
      ? Response.json({message:{items:[article,...[1,2,3].map(n => ({...article,DOI:'10.1234/paper' + n}))]}})
      : new Response('<feed>' + entry + entry.replace('v3','v2') + '</feed>'));
  assert.equal(result.kind,'search');
  const ids = ['doi:10.1234/article','arXiv:2601.12345v3','doi:10.1234/paper1','arXiv:2601.12345v2'];
  assert.deepEqual(result.papers.flatMap(citationCsl).map(row=>row.id),ids);
  assert.equal(result.papers[1].doi,article.DOI);
});
test('cache preserves case in chemical symbols',async () => {
  const inputs:string[] = [];
  for (const query of ['Co','CO','Co']) {
    await publicLiterature({query},signal(),async url=>{
      const target = new URL(String(url));
      if (target.hostname === 'api.openalex.org') return Response.json({results:[]});
      if (target.hostname === 'api.semanticscholar.org') return Response.json({data:[]});
      if (target.hostname !== 'api.crossref.org') return new Response('<feed/>');
      inputs.push(target.searchParams.get('query.bibliographic')!);
      return Response.json({message:{items:[]}});
    });
  }
  assert.deepEqual(inputs,['Co','CO']);
});
test('screening records are bounded and retain dates and decisions without copying abstracts', async () => {
  const source = await publicLiterature({query:'2601.12345v3'},signal(),async()=>new Response(versioned));
  assert.equal(source.kind,'paper');
  const rows: Screening[] = Array.from({length:reviewLimit},(_,i)=>({
    paper:{...source.paper, doi:'10.1234/'+'x'.repeat(240), url:'https://arxiv.org/abs/2601.12345v'+(i+1),
      title:'𝛂'.repeat(1000), abstract:'Entire provider text', evidence:'abstract', authors:['y'.repeat(32000)]},
    decision:i === 0 ? 'include' : 'exclude',note:'Method check '+ 'z'.repeat(245),
  }));
  const labels = { include:'Include',exclude:'Exclude',review:'To review' };
  const draft = readingDraft('Sensitivity to the cutoff',rows,labels);
  assert.ok(draft.body.length <= 16000);
  assert.ok(citationDraft(rows[0].paper).body.length < 16000);
  assert.match(draft.body,/Include[\s\S]+arXiv:2601\.12345v1[\s\S]+Method check[\s\S]+Exclude/);
  assert.ok(draft.body.includes(source.paper.retrievedAt));
  assert.doesNotMatch(draft.body,/Entire provider text|\p{Cs}/u);
  assert.throws(()=>readingDraft('',[rows[0],rows[0]],labels));
  assert.throws(()=>readingDraft('',[...rows,rows[1]],labels));
});
test('OpenAlex graph ignores self-links, duplicate identifiers and contradictory links', async () => {
  const work = (n:number) => ({id:'https://openalex.org/W'+n,title:'Work '+n});
  const result = await publicLiterature({query:article.DOI,graph:true},signal(),async url=>{
    const target = new URL(String(url));
    if(target.hostname === 'api.crossref.org') return Response.json({message:article});
    if(!target.search) return Response.json({...work(1),doi:'https://doi.org/'+article.DOI,referenced_works:[work(2).id]});
    return Response.json({results:target.searchParams.get('filter')!.startsWith('cites:') ? [
      work(1),{...work(2),referenced_works:[]},{...work(3),referenced_works:[work(1).id]},work(3),{...work(4),doi:article.DOI},
    ]:[work(3),work(2),work(2),work(1)]});
  });
  assert.equal(result.kind,'paper');
  assert.deepEqual(result.references.map(citationIdentity),[work(2).id]);
  assert.deepEqual(result.citations.map(citationIdentity),[work(3).id]);
});

test('federation retains distinct preprints, surfaces conflicting years, bounds source access and rate limits', async()=>{
  const requests:string[]=[];
  const result=await publicLiterature({query:'four providers molybdenum',yearFrom:2010,yearTo:2026},signal(),async(url,options)=>{
    const target=new URL(String(url));
    assert.equal(target.protocol,'https:');
    assert.equal(options?.redirect,'manual');
    assert.deepEqual([...new Headers(options?.headers).keys()],['accept','user-agent']);
    requests.push(target.hostname);
    switch(target.hostname){
      case 'api.openalex.org': return Response.json({results:[{
        id:'https://openalex.org/W1234',title:article.title[0],doi:'https://doi.org/10.1234/article',
        publication_year:2022, abstract_inverted_index:{second:[1],first:[0]},
      }]});
      case 'api.crossref.org': return Response.json({message:{items:[article]}});
      case 'export.arxiv.org': return new Response(versioned.replace('</entry>','<published>2026-01-04</published></entry>'));
      case 'api.semanticscholar.org': return Response.json({data:[
        {title:'Independent',externalIds:{DOI:'10.8765/work'},authors:[{name:'One'}],year:2024,abstract:'Other source.'},
        {title:'Old',externalIds:{DOI:'10.8765/old'},year:2001}]});
      default: throw Error('Unexpected source');
    }
  });
  assert.equal(result.kind,'search');
  assert.equal(new Set(requests).size,4);
  assert.deepEqual(result.providers.map(p=>p.status),Array(4).fill('ok'));
  assert.deepEqual(result.papers.map(citationIdentity),['doi:10.1234/article','arXiv:2601.12345v3','doi:10.8765/work']);
  assert.deepEqual(result.papers[0].conflicts,['year']);
  assert.deepEqual(result.papers[0].sources,['Crossref','OpenAlex']);
  assert.equal(result.papers[0].abstract,'first second');
  const partial=await publicLiterature({query:'partial citation sources'},signal(),async url=>
    new URL(String(url)).hostname==='api.semanticscholar.org'?new Response('',{status:429}):
      Response.json({message:{items:[article]}}));
  assert.equal(partial.kind,'search');
  assert.deepEqual(partial.providers.map(p=>p.status),['ok','unavailable','unavailable','rate-limited']);
  assert.equal(partial.papers.length,1);
});

test('BibTeX preserves arXiv version and renders provider text as data', async()=>{
  const {citationBibtex}=await import('../lib/literature-citation.ts');
  const result=await publicLiterature({query:'2601.12345v3'},signal(),async()=>new Response(versioned));
  assert.equal(result.kind,'paper');
  const out=citationBibtex([{...result.paper,title:'Fe_2O_3}\\input{data}% & Co',authors:['A and B']}]);
  assert.ok(out.includes('eprint = {2601.12345v3}'));
  assert.ok(out.includes('Fe\\_2O\\_3\\}\\textbackslash{}input\\{data\\}\\% \\& Co'));
  assert.ok(!out.includes('\\input{'));
});
