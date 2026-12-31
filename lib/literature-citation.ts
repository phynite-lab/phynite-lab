import type { AiPaper } from './ai-literature.ts';

export const doiPattern = /^10\.\d{4,9}\/[^\s<>?#\\\x00-\x1f]{1,240}$/;
export const arxivPattern = /^(?:\d{4}\.\d{4,5}|[a-z-]{1,32}(?:\.[A-Z]{2})?\/\d{7})(?:v\d{1,3})?$/;

export function isIdentifierQuery(text: string) {
  return arxivPattern.test(text) || doiPattern.test(text) || /^(?:https?:|doi:|arxiv:)/i.test(text);
}

export function citationIdentity(paper:AiPaper) {
  if (paper.source === 'arXiv') return 'arXiv:' + paper.url.split('/abs/')[1];
  return paper.doi ? 'doi:' + paper.doi.toLowerCase() : paper.url;
}

// Labbook counts UTF-16 units. Avoid splitting supplementary characters.
function label(text:string, maximum:number) {
  if (text.length <= maximum) return text;
  return text.slice(0,maximum - 1).replace(/[\ud800-\udbff]$/,'') + '…';
}

export function citationDraft(paper:AiPaper) {
  const authors = label(paper.authors.slice(0,5).join(', '),1000) + (paper.authors.length > 5 ? ' et al.' : '');
  const identifier = citationIdentity(paper);
  const body = [
    [authors, paper.year && '(' + paper.year + ')', label(paper.title,1000)].filter(Boolean).join(' '),
    identifier,
    ...(paper.source === 'arXiv' && paper.doi ? ['doi:' + paper.doi] : []),
    paper.source + ' · ' + paper.evidence + ' · ' + paper.retrievedAt,
    paper.url,
  ];
  return {title:label(paper.title,150), body:body.join('\n') + '\n\n'};
}

export function citationCsl(paper:AiPaper) {
  // Keep names as supplied. Guessing a family name would change the citation.
  return [{
    id:citationIdentity(paper), type:paper.source === 'arXiv' ? 'manuscript' : 'article',
    title:paper.title, author:paper.authors.map(literal => ({literal})),
    ...(paper.year && {issued:{'date-parts':[[paper.year]]}}),
    ...(paper.doi && {DOI:paper.doi}), URL:paper.url, source:paper.source,
    accessed:{'date-parts':[paper.retrievedAt.slice(0,10).split('-').map(Number)]},
  }];
}

export const reviewLimit = 12;
export type Screening = { paper:AiPaper; decision:'review'|'include'|'exclude'; note:string };

export function readingDraft(title:string, rows:Screening[], labels:Record<Screening['decision'],string>) {
  // A lab note records the user's screening decisions. No provider abstract,
  // quoted excerpt, search query or private project context is copied into it.
  if (!rows.length || rows.length > reviewLimit || new Set(rows.map(row => citationIdentity(row.paper))).size !== rows.length) {
    throw new Error('Use a reading list of 1–12 distinct sources.');
  }
  const entries = rows.map(({paper,decision,note}, index) => [
    [String(index + 1) + '.',labels[decision],paper.year,label(paper.title,320)].filter(Boolean).join(' · '),
    citationIdentity(paper),
    ...(paper.source === 'arXiv' && paper.doi ? ['doi:' + paper.doi] : []),
    [paper.source,paper.evidence,paper.retrievedAt].join(' · '),
    note.trim(),
  ].filter(Boolean).join('\n'));
  return { title, body:entries.join('\n\n'), list:true };
}

// Treat titles and names as text, including braces or TeX commands in metadata.
function bibText(text:string) {
  const special:Record<string,string> = {'\\':'\\textbackslash{}','^':'\\textasciicircum{}','~':'\\textasciitilde{}'};
  return text.replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/[\\{}$%&#_^~]/g,c=>special[c] ?? '\\'+c);
}

export function citationBibtex(papers:AiPaper[]) {
  return papers.map((paper,index)=>{
    const preprint = paper.source==='arXiv';
    const fields:Record<string,string> = {
      title:'{'+bibText(paper.title)+'}',
      ...(paper.authors.length && {author:paper.authors.map(name=>'{'+bibText(name)+'}').join(' and ')}),
      ...(paper.year && {year:String(paper.year)}),
      ...(paper.doi && {doi:bibText(paper.doi)}),
      ...(preprint && {archivePrefix:'arXiv',eprint:bibText(citationIdentity(paper).slice(6))}),
      url:bibText(paper.url), urldate:paper.retrievedAt.slice(0,10),
    };
    return '@'+(preprint?'misc':'article')+'{phynite'+(index+1)+',\n'+
      Object.entries(fields).map(([key,value])=>'  '+key+' = {'+value+'}').join(',\n')+'\n}';
  }).join('\n\n')+'\n';
}
