import { arxivPattern, doiPattern, lookupAiPaper, searchAiPapers, type AiPaperSearchOptions } from './ai-literature.ts';
import { AiError } from './ai-provider.ts';

function invalid(): never {
  throw new AiError(400, 'LITERATURE_QUERY', 'Enter public keywords, a DOI or an arXiv ID. Leave out paths, private identifiers and credentials.');
}

// Accept resolver links as identifiers, never as fetch destinations.
export function paperIdentifier(input:string) {
  const raw = input.trim();
  const doi = raw.replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').replace(/^(10\.\d{4,9})%2f/i,'$1/');
  if (doiPattern.test(doi)) return { doi };
  const arxivId = raw.replace(/^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/)/i,'').replace(/\.pdf$/i,'');
  if (arxivPattern.test(arxivId)) return { arxivId };
  if (/^(?:doi:|arxiv:|10\.\d+\/)|https?:/i.test(raw)) invalid();
  return null;
}

export async function publicLiterature(input:unknown, signal:AbortSignal, fetcher:typeof fetch = fetch) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).some(key => !['query','graph','excerpts','limit','sort','yearFrom','yearTo'].includes(key))) invalid();
  const {query,graph,excerpts,...options} = input as {query:string; graph?:boolean; excerpts?:boolean} & AiPaperSearchOptions;
  if (typeof query !== 'string' || query.length > 300 || !query.trim() || /[\p{Cc}\p{Cs}]/u.test(query) ||
      [graph,excerpts].some(v => v !== undefined && typeof v !== 'boolean') ||
      Object.values(options).some(v => v === null) ||
      /(?:^|\s)(?:[.~]?\.?\/|[a-z]:\\|ssh:|file:|[^\s@]+@[^\s@]+)|\b(?:proj|calc|run|sim|job|prj|md|ws)_[\w-]+|\b(?:PRIVATE KEY|gh[pousr]_[a-z0-9]+|AKIA[A-Z0-9]{16})\b/i.test(query)) invalid();
  const identifier = paperIdentifier(query);
  signal.throwIfAborted();
  if (identifier) {
    if (Object.keys(options).length) invalid();
    return {kind:'paper' as const, ...await lookupAiPaper({...identifier,includeCitations:graph,
      includeReferences:graph,includeOaSections:excerpts},signal,fetcher)};
  }
  if (graph || excerpts || query.includes('://')) invalid();
  return {kind:'search' as const, ...await searchAiPapers(query.trim(),signal,fetcher,options,true)};
}
export type LiteratureResult = Awaited<ReturnType<typeof publicLiterature>>;
