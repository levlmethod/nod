import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../lib/api';
import { Button, Notice } from '../components/ui';

type Entry = {
  id: string;
  text: string;
  source: string;
  scope: string;
  kind: 'note' | 'preference' | 'skill';
  approved: boolean;
};

export function TeamMemory() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preference, setPreference] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [source, setSource] = useState<{ id: string; text: string } | null>(null);
  async function load() {
    const result = await api<{ entries: Entry[] }>('/api/team-memory');
    setEntries(result.entries);
  }
  useEffect(() => {
    void load().catch((cause) => setError(errorMessage(cause)));
  }, []);
  async function change(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      await load();
      setEditing(null);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function add(event: FormEvent) {
    event.preventDefault();
    if (await change('/api/team-memory/preferences', 'POST', { text: preference }))
      setPreference('');
  }
  async function showSource(entry: Entry) {
    try {
      const result = await api<{ text: string }>(
        `/api/team-memory/sources/${entry.source.slice(5)}`,
      );
      setSource({ id: entry.id, text: result.text });
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  return (
    <section className="team-memory" aria-label="Team memory" data-analytics-private>
      <h2>Team memory</h2>
      <p>
        Client notes stay with their client. Shared skills become available to all teams only after
        you approve them. Remove client-specific details before sharing a skill.
      </p>
      {error && <Notice>{error}</Notice>}
      <form className="team-memory-form" onSubmit={(event) => void add(event)}>
        <label htmlFor="team-memory-preference">Shared preference</label>
        <input
          className="input"
          id="team-memory-preference"
          value={preference}
          maxLength={4000}
          onChange={(event) => setPreference(event.target.value)}
        />
        <Button type="submit" disabled={busy || !preference.trim()}>
          Add preference
        </Button>
      </form>
      <label htmlFor="team-memory-search">Search team memory</label>
      <input
        className="input"
        id="team-memory-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {entries.filter((entry) =>
        `${entry.scope} ${entry.kind} ${entry.text}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ).length === 0 ? (
        <p>{entries.length ? 'No matching team memories.' : 'No team memories yet.'}</p>
      ) : (
        <ul>
          {entries
            .filter((entry) =>
              `${entry.scope} ${entry.kind} ${entry.text}`
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
            )
            .map((entry) => (
              <li key={entry.id}>
                <p>
                  <strong>
                    {entry.scope} · {entry.kind}
                    {entry.kind === 'skill' && !entry.approved ? ' · needs review' : ''}
                  </strong>
                </p>
                <p>Source: {entry.source}</p>
                {entry.source.startsWith('turn:') && (
                  <Button disabled={busy} onClick={() => void showSource(entry)}>
                    View originating task
                  </Button>
                )}
                {source?.id === entry.id && <p>{source.text}</p>}
                {editing === entry.id ? (
                  <div>
                    <label htmlFor={`team-memory-${entry.id}`}>Memory text</label>
                    <textarea
                      className="input"
                      id={`team-memory-${entry.id}`}
                      value={text}
                      maxLength={4000}
                      onChange={(event) => setText(event.target.value)}
                    />
                    <Button
                      disabled={busy || !text.trim()}
                      onClick={() =>
                        void change(`/api/team-memory/${entry.scope}/${entry.id}`, 'PATCH', {
                          text,
                        })
                      }
                    >
                      Save
                    </Button>
                    {entry.kind === 'skill' && !entry.approved && (
                      <Button
                        disabled={busy || !text.trim()}
                        onClick={() =>
                          void change(`/api/team-memory/skills/${entry.id}/approve`, 'POST', {
                            text,
                          })
                        }
                      >
                        Approve for all teams
                      </Button>
                    )}
                    <Button disabled={busy} onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div>
                    <p>{entry.text}</p>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        setEditing(entry.id);
                        setText(entry.text);
                      }}
                    >
                      Edit or review
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void change(`/api/team-memory/${entry.scope}/${entry.id}`, 'DELETE')
                      }
                    >
                      Forget
                    </Button>
                  </div>
                )}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
