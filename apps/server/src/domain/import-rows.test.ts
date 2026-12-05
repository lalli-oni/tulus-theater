import { describe, expect, it } from 'vitest';
import { intentFromText, isRedundantTable, normalizeTitle, titleVariants, parseFlexibleDate, parseTables, resolveStatus } from './import-rows.js';

const opts = { defaultKind: 'auto' as const, defaultAddedBy: 'UNKNOWN' as const };

// Shaped like the real sheet export (headers and quirks), with made-up rows.
const FORM = `Done?,Timestamp,Title,Type,Aprox. length in min.,How many series?,How many episodes in each series (avg.)?,How long is the movie? (min.)\\,How long are the episodes? (min.),Genre,,Origin (Country/Hollywood),Additional notes,Genre
Yes!,8/8/2020 11:11:49,Princess Bride,Movie,120
,8/8/2020 12:52:00,The Big Lebowski,Movie,90,,,90,,Comedy,,Hollywood,"Great, quotable"
Watching,14/09/2024,Peaky Blinders,Series,,6
Up to date,,Severance,Series
Yes ,29/11/2025,Body of lies,Movie
,,Babylon 5
,,martial arts %top imdb,Movie
,,,Series
,,Is It Cake?,Series
`.replace('\\,', ',');

const LOG = `Name,Year,Type,Rating,Year watched,Comment
Doom at your service,,Korean Drama,5,,Alecha
The Office,,Comedy,,,Havent finish
A man on the inside,,"comedy, wholesome",,2025
Kim's Convenience,,Comedy,4.5
Is it cake,,Reality,,2024,Lalli made me watch it
`;

const MOVIES = `Name,Year,Type,Rating,Year watched,Comment
Body of lies
The Equilizer,2014,,3.7,,Good action movie
`;

const PANEL = `Shows ,Seasons,Status,Comment
Taskmaster UK,21,Ongoing,We haven't watched number 21
Bake off,16,Up to date,"Up to date, next one in september"
Never mnd the buzzcock
`;

describe('helpers', () => {
  it('normalises titles for merging', () => {
    expect(normalizeTitle('The Office')).toBe(normalizeTitle('office'));
    expect(normalizeTitle('Mr.Robot')).toBe(normalizeTitle('Mr. Robot'));
    expect(normalizeTitle('Is It Cake?')).toBe(normalizeTitle('Is it cake'));
    expect(normalizeTitle('Nói Albinói')).toBe(normalizeTitle('noi albinoi'));
    expect(normalizeTitle('Star Trek 4')).toBe(normalizeTitle('Star Trek IV'));
    expect(normalizeTitle('Godfather 2')).toBe(normalizeTitle('The Godfather Part II'));
    expect(normalizeTitle('Rocky II')).toBe(normalizeTitle('rocky 2'));
    expect(normalizeTitle('I Robot')).not.toBe(normalizeTitle('1 Robot'));
    expect(normalizeTitle('Aliens 3')).not.toBe(normalizeTitle('Aliens'));
    expect(normalizeTitle('Tom & Jerry')).toBe(normalizeTitle('Tom and Jerry'));
  });
  it('offers numeral variants to search for', () => {
    expect(titleVariants('Star Trek 4')).toEqual(['Star Trek 4', 'Star Trek IV']);
    expect(titleVariants('Rocky II')).toEqual(['Rocky II', 'Rocky 2']);
    expect(titleVariants('Dark')).toEqual(['Dark']);
  });
  it('parses the mixed date formats of the sheet', () => {
    expect(parseFlexibleDate('8/8/2020 11:09:43').date).toBe('2020-08-08');
    expect(parseFlexibleDate('9/26/2020 18:42:33').date).toBe('2020-09-26'); // month first when a time is present
    expect(parseFlexibleDate('14/09/2024').date).toBe('2024-09-14'); // day first when typed
    expect(parseFlexibleDate('29/11/2025').date).toBe('2025-11-29');
    expect(parseFlexibleDate('2025')).toEqual({ date: null, year: 2025 });
    expect(parseFlexibleDate('2025-03-01').date).toBe('2025-03-01');
    expect(parseFlexibleDate('31/02/2025')).toEqual({ date: null, year: null });
    expect(parseFlexibleDate('soon')).toEqual({ date: null, year: null });
  });
  it('maps status words', () => {
    expect(intentFromText('Yes!')).toBe('done');
    expect(intentFromText('Yes ')).toBe('done');
    expect(intentFromText('Up to date')).toBe('upToDate');
    expect(intentFromText('Ongoing')).toBe('watching');
    expect(intentFromText('Havent finish')).toBe('onHold');
    expect(intentFromText('ON_HOLD')).toBe('onHold');
    expect(intentFromText('')).toBeNull();
    expect(resolveStatus('tv', 'done')).toBe('COMPLETED');
    expect(resolveStatus('movie', 'done')).toBe('WATCHED');
    expect(resolveStatus('movie', 'watching')).toBe('WISHLIST');
    expect(resolveStatus('tv', null)).toBe('WISHLIST');
  });
  it('skips the Suggestions tab', () => {
    expect(isRedundantTable('Alexa! Lets watch - Suggestions')).toBe(true);
    expect(isRedundantTable('Alexa! Lets watch - Movies')).toBe(false);
  });
});

describe('parseTables', () => {
  const result = parseTables(
    [{ name: 'Form Responses 1', text: FORM }, { name: 'Series Log', text: LOG }, { name: 'Movies', text: MOVIES }, { name: 'Panel shows', text: PANEL }],
    opts,
  );
  const find = (t: string) => result.rows.find((r) => r.title.toLowerCase().startsWith(t.toLowerCase()))!;

  it('detects each tab layout', () => {
    expect(result.layouts.map((l) => l.layout.split(' (')[0])).toEqual(['Suggestion form', 'Watch log', 'Watch log', 'Panel shows']);
  });
  it('drops junk and empty titles but keeps odd ones for matching to reject', () => {
    expect(result.ignored).toBe(1); // the row with no title
    expect(find('martial arts')).toBeDefined();
  });
  it('maps form statuses and dates, keeping notes with commas', () => {
    expect(find('Princess').intent).toBe('done');
    expect(find('Princess').kind).toBe('movie');
    expect(find('Princess').dateAdded).toBe('2020-08-08');
    expect(find('The Big Lebowski').notes).toEqual(['Great, quotable']);
    expect(find('Peaky').intent).toBe('watching');
    expect(find('Peaky').dateAdded).toBe('2024-09-14');
    expect(find('Severance').intent).toBe('upToDate');
  });
  it('leaves untyped rows untyped', () => {
    expect(find('Babylon').kind).toBeNull();
  });
  it('merges a title across tabs: movie from two tabs, best status wins, notes joined', () => {
    const body = result.rows.filter((r) => normalizeTitle(r.title) === normalizeTitle('Body of lies'));
    expect(body).toHaveLength(1);
    expect(body[0]!.kind).toBe('movie');
    expect(body[0]!.intent).toBe('done');
    expect(body[0]!.sources).toEqual(['Form Responses 1', 'Movies']);
  });
  it('merges "Is It Cake?" from the form, the log and notes', () => {
    const cake = result.rows.filter((r) => normalizeTitle(r.title) === normalizeTitle('Is it cake'));
    expect(cake).toHaveLength(1);
    expect(cake[0]!.kind).toBe('tv');
    expect(cake[0]!.notes).toEqual(['Lalli made me watch it', 'Watched in 2024']);
  });
  it('reads the watch log: owner names, on-hold hints, ratings, year watched', () => {
    expect(find('Doom').addedBy).toBe('ALECHA');
    expect(find('Doom').rating).toBe(5);
    expect(find('Doom').intent).toBe('done');
    expect(find('Doom').kind).toBe('tv'); // from the "Series Log" tab name
    expect(find('The Office').intent).toBe('onHold');
    expect(find('A man').notes).toEqual(['Watched in 2025']);
    expect(find('Kim').rating).toBe(4.5);
    expect(find('The Equilizer').year).toBe(2014);
    expect(find('The Equilizer').kind).toBe('movie');
  });
  it('reads panel shows as series, with a hint of how far we got', () => {
    expect(find('Taskmaster').kind).toBe('tv');
    expect(find('Taskmaster').intent).toBe('watching');
    expect(find('Taskmaster').watchedThrough).toBe(20);
    expect(find('Bake off').intent).toBe('upToDate');
    expect(find('Bake off').notes).toEqual(['Up to date, next one in september']);
    expect(find('Never mnd').intent).toBeNull();
  });
  it('applies the default added-by to rows that do not name an owner', () => {
    const r = parseTables([{ name: 'x', text: 'Title,Type\nDark,Series' }], { ...opts, defaultAddedBy: 'LALLI' });
    expect(r.rows[0]!.addedBy).toBe('LALLI');
  });
  it('lets the caller force a kind', () => {
    const r = parseTables([{ name: 'x', text: 'Title\nDark' }], { ...opts, defaultKind: 'tv' });
    expect(r.rows[0]!.kind).toBe('tv');
  });
  it('keeps a series and a movie of the same name apart', () => {
    const r = parseTables([{ name: 'x', text: 'Title,Type\nDune,Series\nDune,Movie' }], opts);
    expect(r.rows.map((x) => x.kind).sort()).toEqual(['movie', 'tv']);
  });
});
