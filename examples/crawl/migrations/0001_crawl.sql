-- The newsrooms being crawled. Each crawl run starts at `run_started_at`;
-- `max_pages` bounds the pages one run claims, `max_depth` how far it follows links.
CREATE TABLE newsrooms (
  url TEXT PRIMARY KEY,
  max_pages INTEGER NOT NULL,
  max_depth INTEGER NOT NULL,
  run_started_at INTEGER NOT NULL
);

-- Every URL a run has claimed for the queue: the crawl's frontier and its
-- visited set at once. A URL is claimed once per run, by the page that
-- found it first (`found_on`, '' for the newsroom page); `status` is what
-- happened when it was read.
CREATE TABLE pages (
  url TEXT PRIMARY KEY,
  newsroom TEXT NOT NULL REFERENCES newsrooms (url),
  depth INTEGER NOT NULL,
  claimed_at INTEGER NOT NULL,
  found_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'fetched', 'skipped')),
  reason TEXT,
  fetched_at INTEGER
);
CREATE INDEX pages_by_run ON pages (newsroom, claimed_at);
CREATE INDEX pages_by_parent ON pages (found_on, status);

-- The structured data: one row per release, from a feed entry or a page.
CREATE TABLE releases (
  url TEXT PRIMARY KEY,
  newsroom TEXT NOT NULL REFERENCES newsrooms (url),
  title TEXT,
  description TEXT,
  image TEXT,
  published_at INTEGER,
  schema_types TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL CHECK (source IN ('feed', 'page')),
  first_seen_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX releases_by_newsroom ON releases (newsroom, published_at DESC);
