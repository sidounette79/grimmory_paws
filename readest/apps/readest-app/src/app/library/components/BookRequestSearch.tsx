import clsx from 'clsx';
import { useMemo, useState, FormEvent } from 'react';
import { MdCheckCircle, MdSearch } from 'react-icons/md';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { GrimmoryClient, GrimmoryBookSearchResult } from '@/services/grimmory/GrimmoryClient';

type SearchMode = 'title' | 'author';
type GrabState = 'idle' | 'grabbing' | 'queued' | 'wanted' | 'no-match' | 'error';

const resultKey = (r: GrimmoryBookSearchResult) => `${r.provider}-${r.externalId}`;

const providerLabels: Record<GrimmoryBookSearchResult['provider'], string> = {
  hardcover: 'Hardcover',
  google: 'Google Books',
  goodreads: 'Goodreads',
  openlibrary: 'Open Library',
};

// Sid's usage (18.08): she searches by book title far more often than by
// full author name — "je cherche toujours d'abord un livre qu'on me
// recommande que l'auteur complet" — so title search is the default mode,
// not author search.
const BookRequestSearch: React.FC = () => {
  const _ = useTranslation();
  const { settings } = useSettingsStore();

  const [mode, setMode] = useState<SearchMode>('title');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GrimmoryBookSearchResult[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [grabStates, setGrabStates] = useState<Record<string, GrabState>>({});

  const isConfigured = !!settings.grimmory.accessToken;
  const client = useMemo(
    () => (isConfigured ? new GrimmoryClient(settings.grimmory) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isConfigured],
  );

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!client || !query.trim()) return;
    setIsSearching(true);
    setSearchError(null);
    setResults(null);
    try {
      const found =
        mode === 'title'
          ? await client.searchBooksByTitle(query.trim())
          : await client.searchBooksByAuthor(query.trim());
      setResults(found);
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSearching(false);
    }
  };

  const handleAdd = async (result: GrimmoryBookSearchResult) => {
    if (!client) return;
    const key = resultKey(result);
    setGrabStates((prev) => ({ ...prev, [key]: 'grabbing' }));
    try {
      const outcome = await client.grabSearchResult(result.title, result.authorName);
      const nextState: GrabState = outcome.queued ? 'queued' : outcome.addedToWanted ? 'wanted' : 'no-match';
      setGrabStates((prev) => ({ ...prev, [key]: nextState }));
    } catch (e) {
      console.error('Grimmory grab failed:', e);
      setGrabStates((prev) => ({ ...prev, [key]: 'error' }));
    }
  };

  if (!isConfigured) {
    return (
      <div className='flex flex-col items-center justify-center gap-3 px-6 py-16 text-center'>
        <p className='text-base-content/70 text-sm'>
          {_('Connect Nala Biblio from Settings → Integrations to browse and download your books.')}
        </p>
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-3 px-4 py-3'>
      <div className='join'>
        <button
          type='button'
          className={clsx('btn join-item btn-sm', mode === 'title' ? 'btn-primary' : 'btn-outline')}
          onClick={() => setMode('title')}
        >
          {_('By Title')}
        </button>
        <button
          type='button'
          className={clsx('btn join-item btn-sm', mode === 'author' ? 'btn-primary' : 'btn-outline')}
          onClick={() => setMode('author')}
        >
          {_('By Author')}
        </button>
      </div>

      <form onSubmit={handleSearch} className='flex gap-2'>
        <input
          type='search'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={mode === 'title' ? _('Book title...') : _('Author name...')}
          className='input input-bordered input-sm w-full'
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
        />
        <button type='submit' disabled={isSearching || !query.trim()} className='btn btn-primary btn-sm'>
          {isSearching ? <span className='loading loading-spinner loading-xs' /> : <MdSearch size={18} />}
        </button>
      </form>

      {searchError && <p className='text-error text-sm'>{searchError}</p>}

      {results !== null && results.length === 0 && !isSearching && (
        <p className='text-base-content/70 py-6 text-center text-sm'>{_('No results found.')}</p>
      )}

      <div className='divide-base-200 divide-y'>
        {(results ?? []).map((result) => {
          const key = resultKey(result);
          const state = grabStates[key] ?? 'idle';
          return (
            <div key={key} className='flex items-center gap-3 py-2.5'>
              {result.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={result.imageUrl}
                  alt=''
                  className='h-12 w-8 shrink-0 rounded-sm object-cover'
                />
              ) : (
                <div className='bg-base-200 h-12 w-8 shrink-0 rounded-sm' />
              )}
              <div className='min-w-0 flex-1'>
                <p className='line-clamp-1 text-sm font-medium'>{result.title}</p>
                <p className='text-base-content/60 line-clamp-1 text-xs'>
                  {result.authorName || _('Unknown')} · {providerLabels[result.provider]}
                  {result.releaseDate ? ` · ${result.releaseDate.slice(0, 4)}` : ''}
                </p>
              </div>
              {result.ownedInGrimmory ? (
                <span className='text-success flex shrink-0 items-center gap-1 text-xs font-medium'>
                  <MdCheckCircle size={16} />
                  {_('Owned')}
                </span>
              ) : (
                <button
                  type='button'
                  disabled={state === 'grabbing' || state === 'queued' || state === 'wanted'}
                  onClick={() => handleAdd(result)}
                  className={clsx(
                    'btn btn-sm h-8 min-h-8 shrink-0 rounded-md border-0 px-3 text-xs',
                    state === 'error' || state === 'no-match' ? 'btn-error' : 'btn-outline',
                  )}
                >
                  {state === 'grabbing'
                    ? _('Searching...')
                    : state === 'queued'
                      ? _('Added')
                      : state === 'wanted'
                        ? _('Queued in Nala Biblio — will retry')
                        : state === 'no-match'
                          ? _('Not Found — Retry')
                          : state === 'error'
                            ? _('Retry')
                            : _('Add')}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default BookRequestSearch;
