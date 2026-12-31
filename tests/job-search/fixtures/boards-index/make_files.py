# Makes the tiny Parquet fixtures for the postings that the sweep takes from the daily files themselves (filejobs.mjs), and for the
# reader of their pages (jobindex.mjs). Run: python3 -I make_files.py   (needs pyarrow, which writes the page index that the real files
# have). The column names are the ones of the real files; only the rows are made up.
import os
import pyarrow as pa
import pyarrow.parquet as pq

here = os.path.dirname(os.path.abspath(__file__))
COLS = ['url', 'title', 'company', 'location', 'country_iso', 'is_remote', 'description', 'posted_at', 'is_stale']
TYPES = [pa.string()] * 5 + [pa.bool_(), pa.string(), pa.string(), pa.bool_()]
PAY = 'Salary: $150,000 - $180,000. '
TEXT = 'You own the roadmap of a payments product with a small team of engineers and designers. ' * 3

# (url, title, company, location, country_iso, is_remote, description, posted_at, is_stale)
ROWS = {
  # one posting under two spellings of the employer's name, and two postings that share one page
  'sharedlink': [
    ('https://page.example.com/jobs/1', 'Product Manager', 'Iota', 'Austin', 'US', False, TEXT, '2026-11-20T00:00:00', False),
    ('https://page.example.com/jobs/1', 'Product Manager', 'Iota UK', 'Austin', 'US', False, TEXT, '2026-11-20T00:00:00', False),
    ('https://page.example.com/openings#a', 'Product Manager', 'Kappa', 'Austin', 'US', False, TEXT, '2026-11-20T00:00:00', False),
    ('https://page.example.com/openings#b', 'Product Manager, Ads', 'Kappa', 'Austin', 'US', False, TEXT, '2026-11-20T00:00:00', False),
  ],
  # one employer's openings with one title in three cities (two rows in one of them), and one posted again at a new link
  'cities': [(f'https://acme.example.com/jobs/{n}', 'Product Manager', 'Acme Health', city, 'US', False, TEXT + city, '2026-11-20T00:00:00', False)
             for n, city in [(1, 'Austin, TX'), (2, 'Boston, MA'), (3, 'Denver, CO'), (5, 'Austin, TX')]],
  'reposted': [('https://acme.example.com/jobs/4', 'Product Manager', 'Acme Health', 'Austin, TX', 'US', False, TEXT, '2026-11-28T00:00:00', False)],
  # rows that carry another country's code: only the remote one that names the listed country is taken
  'abroad': [
    ('https://abroad.example.com/jobs/1', 'Product Manager', 'Lambda', 'Remote - US or Canada', 'US', True, TEXT, '2026-11-20T00:00:00', False),
    ('https://abroad.example.com/jobs/2', 'Product Manager', 'Mu', 'Boston, US or Canada', 'US', False, TEXT, '2026-11-20T00:00:00', False),
    ('https://abroad.example.com/jobs/3', 'Product Manager', 'Nu', 'Remote - Americas', 'US', True, TEXT, '2026-11-20T00:00:00', False),
  ],
  # `workday` holds its text in a dictionary page, `personio` in plain pages, as the real files do in one or the other way
  'workday': [
    ('https://alpha.wd1.myworkdayjobs.com/careers/job/1', 'Product Manager', 'Alpha', 'Austin, TX', 'US', False, PAY + TEXT + 'Alpha in Austin.', '2026-11-28T00:00:00', False),
    ('https://beta.wd1.myworkdayjobs.com/careers/job/2', 'Product Manager', 'Beta', 'Remote, US', 'US', True, TEXT + 'Beta, remote.', '2026-11-20T00:00:00', False),
    ('https://gamma.wd1.myworkdayjobs.com/careers/job/3', 'Product Manager', 'Gamma', 'Boston, MA', 'US', False, TEXT + 'Gamma in Boston.', '2026-11-20T00:00:00', False),
    ('https://delta.wd1.myworkdayjobs.com/careers/job/4', 'Product Manager', 'Delta', 'United States', 'US', None, 'Short text.', '2026-08-01T00:00:00', False),
    ('https://eps.wd1.myworkdayjobs.com/careers/job/5', 'Product Manager', 'Eps', 'Remote', None, True, TEXT + 'Eps, no country.', None, False),
    ('https://alpha.wd1.myworkdayjobs.com/careers/job/6', 'Backend Engineer', 'Alpha', 'Austin, TX', 'US', False, TEXT, '2026-11-28T00:00:00', False),
  ],
  'personio': [
    ('https://alpha.jobs.personio.com/job/7', 'Product Manager', 'Alpha', 'Remote - US', 'US', True, TEXT + 'Alpha again.', '2026-11-20T00:00:00', False),
    ('https://zeta.jobs.personio.com/job/8', 'Product Manager', 'Zeta', 'Austin', 'US', False, TEXT + 'Zeta.', '2026-11-20T00:00:00', False),
    ('https://old.jobs.personio.com/job/9', 'Product Manager', 'Old', 'Austin', 'US', False, TEXT, '2026-11-20T00:00:00', True),
    ('https://www.linkedin.com/jobs/view/10', 'Product Manager', 'Site', 'Austin', 'US', False, TEXT, '2026-11-20T00:00:00', False),
    ('https://eta.jobs.personio.com/job/11', 'Product Manager', 'Eta', 'Austin', 'US', False, 'A role in logistics, with no other word of note. ' * 6, '2026-11-20T00:00:00', False),
    ('https://theta.jobs.personio.com/job/12', 'Product Manager', 'Theta', 'Berlin', 'DE', False, TEXT, '2026-11-20T00:00:00', False),
  ],
}

def table(rows):
  return pa.table({c: pa.array([r[i] for r in rows], TYPES[i]) for i, c in enumerate(COLS)})

# Only the files that a test reads with ZSTD have a ZSTD copy.
ONE_CODEC = ('sharedlink', 'reposted', 'abroad')
for codec in ('zstd', 'uncompressed'):
  for host, rows in ROWS.items():
    if codec == 'zstd' and host in ONE_CODEC:
      continue
    pq.write_table(table(rows), os.path.join(here, f'{host}.{codec}.parquet'), compression='none' if codec == 'uncompressed' else codec,
                   row_group_size=2, write_page_index=True, use_dictionary=True if host == 'workday' else ['company'])

# Two row groups of 30 rows with several pages each, with empty values, for the page reader: the text in a dictionary page or in plain pages.
many = [(f'https://x.test/{i}', f'Title {i}', f'Company {i // 7}', 'Here', 'US', False, None if i % 11 == 3 else f'text {i % 40} ' + 'é' * (i % 5) + ' word' * 20, None, False) for i in range(60)]
for codec in ('zstd', 'uncompressed'):
  for name, dictionary in (('dict', True), ('plain', ['company'])):
    pq.write_table(table(many), os.path.join(here, f'pages_{name}.{codec}.parquet'), compression='none' if codec == 'uncompressed' else codec,
                   row_group_size=30, write_page_index=True, use_dictionary=dictionary, data_page_size=300, write_batch_size=4)

# The salary columns, for rows whose text gives no pay. The second row group has no number at all, so its number columns are all empty.
# (company, description, salary_min, salary_max, salary_currency, salary_period, salary_summary)
PAY_ROWS = [
  ('Range', TEXT, 20.0, 22.5, 'USD', 'HOUR', '$20.00 - $22.50 Hourly'),
  ('NoPeriod', TEXT, 60000.0, 70000.0, 'USD', None, None),
  ('OneEnd', TEXT, None, 90000.0, None, 'YEAR', None),
  ('Text', PAY + TEXT, 1.0, 2.0, 'EUR', 'YEAR', 'one to two'),
  ('Summary', TEXT, None, None, None, None, '<p>$28-$30/hr DOE</p>'),
  ('SummaryPeriod', TEXT, None, None, 'USD', 'YEAR', '$100,000 and up'),
  ('Nothing', TEXT, None, None, 'USD', 'YEAR', None),
]
PAY_COLS = ['salary_min', 'salary_max', 'salary_currency', 'salary_period', 'salary_summary']
for codec in ('uncompressed',):
  t = table([(f'https://paycom.example.com/jobs/{n}', 'Product Manager', r[0], 'Austin', 'US', False, r[1], '2026-11-20T00:00:00', False) for n, r in enumerate(PAY_ROWS)])
  for i, (c, kind) in enumerate(zip(PAY_COLS, [pa.float64(), pa.float64(), pa.string(), pa.string(), pa.string()])):
    t = t.append_column(c, pa.array([r[2 + i] for r in PAY_ROWS], kind))
  pq.write_table(t, os.path.join(here, f'paycom.{codec}.parquet'), compression='none' if codec == 'uncompressed' else codec,
                 row_group_size=4, write_page_index=True, use_dictionary=['salary_currency', 'salary_period'])
