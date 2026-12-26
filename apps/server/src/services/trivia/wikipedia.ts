const API = 'https://en.wikipedia.org/w/api.php';
const SPARQL = 'https://query.wikidata.org/sparql';
// Wikimedia asks automated clients to identify themselves.
const HEADERS = { 'user-agent': 'TulusTheater/0.1 (personal movie tracker)', accept: 'application/json' };

export interface Article {
  title: string;
  url: string;
  revisionId: number | null;
  /** Plain text, trimmed of references and other tail sections. */
  text: string;
}

type Fetch = typeof fetch;

async function getJson(fetchImpl: Fetch, url: string): Promise<unknown> {
  const res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Wikipedia responded with ${res.status}`);
  return res.json();
}

/** Wikidata links TMDB movie ids (P4947) to English Wikipedia articles, so most movies resolve exactly. */
export async function findTitleViaWikidata(tmdbId: number, fetchImpl: Fetch = fetch): Promise<string | null> {
  const query = `SELECT ?a WHERE { ?i wdt:P4947 "${Number(tmdbId)}". ?a schema:about ?i; schema:isPartOf <https://en.wikipedia.org/>. } LIMIT 1`;
  const json = (await getJson(fetchImpl, `${SPARQL}?format=json&query=${encodeURIComponent(query)}`)) as {
    results?: { bindings?: Array<{ a?: { value?: string } }> };
  };
  const url = json.results?.bindings?.[0]?.a?.value;
  if (!url) return null;
  return decodeURIComponent(url.replace(/^https:\/\/en\.wikipedia\.org\/wiki\//, '')).replace(/_/g, ' ');
}

/** Fallback when Wikidata has no TMDB id: search, and only accept a result whose title starts with the movie's title. */
export async function findTitleViaSearch(title: string, year: number | null, fetchImpl: Fetch = fetch): Promise<string | null> {
  const q = `${title} ${year ?? ''} film`.trim();
  const json = (await getJson(fetchImpl, `${API}?action=query&list=search&srlimit=5&format=json&formatversion=2&srsearch=${encodeURIComponent(q)}`)) as {
    query?: { search?: Array<{ title: string }> };
  };
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const want = norm(title);
  const hit = json.query?.search?.find((r) => norm(r.title).startsWith(want));
  return hit?.title ?? null;
}

const TAIL_SECTIONS = /\n==+ *(References|Notes|External links|Further reading|See also|Bibliography|Footnotes) *==+\s*\n/i;

/** Cut sections that are only lists of links. */
export function trimArticle(text: string): string {
  const m = TAIL_SECTIONS.exec(text);
  return (m ? text.slice(0, m.index) : text).trim();
}

export async function fetchArticle(pageTitle: string, fetchImpl: Fetch = fetch): Promise<Article | null> {
  const url =
    `${API}?action=query&format=json&formatversion=2&redirects=1&prop=extracts%7Crevisions&explaintext=1&exsectionformat=wiki&rvprop=ids` +
    `&titles=${encodeURIComponent(pageTitle)}`;
  const json = (await getJson(fetchImpl, url)) as {
    query?: { pages?: Array<{ title: string; missing?: boolean; extract?: string; revisions?: Array<{ revid: number }> }> };
  };
  const page = json.query?.pages?.[0];
  if (!page || page.missing || !page.extract) return null;
  return {
    title: page.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
    revisionId: page.revisions?.[0]?.revid ?? null,
    text: trimArticle(page.extract),
  };
}

export async function findArticle(
  movie: { tmdbId: number; title: string; year: number | null },
  fetchImpl: Fetch = fetch,
): Promise<Article | null> {
  let pageTitle: string | null = null;
  try {
    pageTitle = await findTitleViaWikidata(movie.tmdbId, fetchImpl);
  } catch {
    // Wikidata being down should not block the search fallback.
  }
  pageTitle ??= await findTitleViaSearch(movie.title, movie.year, fetchImpl);
  return pageTitle ? fetchArticle(pageTitle, fetchImpl) : null;
}
