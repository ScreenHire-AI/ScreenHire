import type { HiringReport } from '@screenhire/api-client';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { goto } from '$app/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadCsv } from '#lib/csv.js';
import { formatDate } from '#lib/dates.js';
import { previousInstants, rangeInstants } from '#lib/report-range.js';
import { expectNoAxeViolations } from '../../../test-support/axe.js';
import { apiStub, jobs, user } from '../../../test-support/fixtures.js';
import { stubViewport } from '../../../test-support/viewport.js';
import WithQueryClient from '../../../test-support/with-query-client.svelte';
import WithTooltips from '../../../test-support/with-tooltips.svelte';
import Page from './+page.svelte';

const location = vi.hoisted(() => ({ url: new URL('http://dashboard.test/reports') }));
vi.mock('$app/state', () => ({
  page: {
    data: { user },
    get url() {
      return location.url;
    },
  },
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => {}) }));
vi.mock('#lib/csv.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('#lib/csv.js')>()), downloadCsv: vi.fn() }));

const report: HiringReport = {
  from: '2026-10-01T00:00:00Z',
  to: '2026-10-31T00:00:00Z',
  headline: { applications: 8, reachedInterview: 3, offers: 1, hires: 3, medianDaysToHire: 21.4 },
  previous: { applications: 5, reachedInterview: 4, offers: 1, hires: 3, medianDaysToHire: 24 },
  weekly: [
    { weekStart: '2026-10-05', applications: 3, hires: 0 },
    { weekStart: '2026-10-12', applications: 5, hires: 2 },
  ],
  funnel: [
    { kind: 'Applied', applications: 8, movedOn: 5 },
    { kind: 'Screening', applications: 5, movedOn: 3 },
    { kind: 'Interview', applications: 3, movedOn: 1 },
    { kind: 'Hired', applications: 1, movedOn: null },
  ],
  timeToHire: {
    stages: [
      { kind: 'Applied', medianDays: 2, hires: 3 },
      { kind: 'Interview', medianDays: 9.5, hires: 3 },
    ],
    jobs: [
      { jobId: jobs[0]!.id, jobTitle: jobs[0]!.title, hires: 2, medianDays: 14 },
      { jobId: jobs[1]!.id, jobTitle: jobs[1]!.title, hires: 1, medianDays: 30 },
    ],
  },
  sources: [
    { key: 'careers', name: 'Careers page', applications: 6, hires: 1 },
    { key: 'website', name: 'Your website', applications: 2, hires: 0 },
  ],
  openJobs: [{ jobId: jobs[0]!.id, title: jobs[0]!.title, openedAt: '2026-10-19T12:00:00Z', applications: 6, inInterview: 2, daysOpen: 12, hires: 1 }],
  // Hours before the test runs, so each always reads as time ago.
  lastApplicationAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
  lastInterviewAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
  lastOfferAt: null,
  lastHireAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
};

const nothing: HiringReport = {
  ...report,
  headline: { applications: 0, reachedInterview: 0, offers: 0, hires: 0, medianDaysToHire: null },
  previous: null,
  weekly: [],
  funnel: [],
  timeToHire: { stages: [], jobs: [] },
  sources: [],
  openJobs: [],
};

/** Answers the report with `body` and the jobs list, and records each report request's address. */
function renderPage(body: HiringReport = report, jobList: readonly unknown[] = jobs) {
  const asked: URL[] = [];
  const others = apiStub({ 'GET /v1/jobs': () => Response.json(jobList) });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/v1/reports/hiring')) {
        asked.push(new URL(String(input), 'http://dashboard.test'));
        return Response.json(body);
      }
      return others(input, init);
    }),
  );
  // Under a tooltip provider, as the root layout has, so a cell's hint can open.
  render(WithQueryClient, { props: { component: WithTooltips, props: { component: Page } } });
  return asked;
}

beforeEach(() => {
  location.url = new URL('http://dashboard.test/reports');
  vi.mocked(goto).mockClear();
  vi.mocked(downloadCsv).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reports page', () => {
  it('shows five headline numbers, each with its change from the previous period in words and never a status colour', async () => {
    renderPage();

    const stats = await screen.findByRole('group', { name: 'Headline numbers' });
    const cards = ['Applications', 'Reached interview', 'Offers', 'Hires', 'Median time to hire'].map((title) => {
      const card = within(stats).getByText(title).closest('[data-slot="report-stat"]') as HTMLElement;
      expect(card, title).not.toBeNull();
      return card;
    });
    expect(cards.map((card) => card.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Applications 8 3 3 more than the previous period Last application 3 hours ago',
      'Reached interview 3 1 1 fewer than the previous period Last reached interview 5 hours ago',
      'Offers 1 No change No offers yet',
      'Hires 3 No change Last hire 2 days ago',
      'Median time to hire 21 days 3 days 3 days faster than the previous period Last hire 2 days ago',
    ]);
    // The change is muted text with an arrow: a report states how far a number moved, it does not judge it.
    expect(stats.querySelectorAll('[class*="text-status-"]')).toHaveLength(0);
    expect(stats.querySelectorAll('[data-report-change] svg')).toHaveLength(3);
    // The pill shows the short form ("3", "3 days", unit kept) and a screen reader hears only the full sentence, never
    // the bare amount.
    const pills = [...stats.querySelectorAll<HTMLElement>('[data-report-change]')].filter((pill) => pill.querySelector('.sr-only'));
    expect(pills.map((pill) => [pill.querySelector('[aria-hidden="true"]:not(svg)')?.textContent, pill.querySelector('.sr-only')?.textContent])).toEqual([
      ['3', '3 more than the previous period'],
      ['1', '1 fewer than the previous period'],
      ['3 days', '3 days faster than the previous period'],
    ]);
  });

  it('ends every headline card with when it last moved, as time ago with the exact time on hover (T7)', async () => {
    renderPage();

    const stats = await screen.findByRole('group', { name: 'Headline numbers' });
    const cards = [...stats.querySelectorAll<HTMLElement>('[data-slot="report-stat"]')];
    // The same rows in every card: each has its one muted line under the value.
    expect(cards.every((card) => card.querySelectorAll('p.text-caption').length === 1)).toBe(true);
    const card = within(stats).getByText('Applications').closest('[data-slot="report-stat"]') as HTMLElement;
    expect(card.querySelector('time')).toHaveAttribute('datetime', report.lastApplicationAt!);
    const hires = within(stats).getByText('Hires').closest('[data-slot="report-stat"]') as HTMLElement;
    expect(hires.querySelector('time')).toHaveAttribute('datetime', report.lastHireAt!);
  });

  it('says nothing has happened yet in place of a time before the first', async () => {
    renderPage({ ...report, lastApplicationAt: null, lastInterviewAt: null, lastOfferAt: null, lastHireAt: null });

    const stats = await screen.findByRole('group', { name: 'Headline numbers' });
    for (const line of ['No applications yet', 'No interviews yet', 'No offers yet']) expect(within(stats).getByText(line)).toBeInTheDocument();
    expect(within(stats).getAllByText('No hires yet')).toHaveLength(2);
    expect(stats.querySelector('time')).toBeNull();
  });

  it('packs each headline number into two rows: the title, then the value with its change on the same line', async () => {
    renderPage();

    const stats = await screen.findByRole('group', { name: 'Headline numbers' });
    for (const card of stats.querySelectorAll('[data-slot="report-stat"]')) {
      const value = card.querySelector('.text-metric')!;
      const change = card.querySelector('[data-report-change]');
      // The change pill sits beside the value, never in a row of its own, and no tile carries an icon chip.
      if (change) expect(change.parentElement).toBe(value.parentElement);
      expect(card.querySelector('.bg-secondary:not([data-report-change])')).toBeNull();
    }
  });

  it('shows the funnel with each stage linked to its candidates and the biggest drop marked', async () => {
    const asked = renderPage();

    const funnel = await screen.findByRole('region', { name: 'Hiring funnel' });
    const rows = within(within(funnel).getByRole('list', { name: 'Hiring funnel' })).getAllByRole('img');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Applied: 8 applications, 100% of applicants, 63% moved on',
      'Screening: 5 applications, 63% of applicants, 60% moved on',
      'Interview: 3 applications, 38% of applicants, 33% moved on, the biggest drop',
      'Hired: 1 application, 13% of applicants',
    ]);
    const link = within(funnel).getByRole('link', { name: 'Interview' });
    const href = new URL(link.getAttribute('href')!, 'http://dashboard.test');
    expect(href.pathname).toBe('/candidates');
    expect(href.searchParams.get('reached')).toBe('Interview');
    expect(href.searchParams.get('from')).toBe(asked[0]!.searchParams.get('from'));
    expect(href.searchParams.get('to')).toBe(asked[0]!.searchParams.get('to'));
    // No sentence under the title (W9), and no callout under the funnel.
    expect(within(funnel).queryByText(/biggest drop/)).toBeNull();
  });

  it('shows applications and hires by week, reading the latest week out', async () => {
    renderPage();

    const weekly = await screen.findByRole('region', { name: 'Applications and hires by week' });
    expect(within(weekly).getByRole('list', { name: 'Legend' })).toHaveTextContent(/Applications\s*Hires/);
    const chart = within(weekly).getByRole('group', { name: 'Applications and hires by week' });
    expect(weekly.querySelector('[data-week-readout]')).toHaveTextContent(/Week of (Oct 12, 2026|12 Oct 2026): 5 applications, 2 hires/);

    chart.focus();
    await fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(weekly.querySelector('[data-week-readout]')).toHaveTextContent(/Week of (Oct 5, 2026|5 Oct 2026): 3 applications, 0 hires/);
  });

  it('shows time to hire by stage and by job, and the overall median only in the headline', async () => {
    renderPage();

    const hires = await screen.findByRole('region', { name: 'Time to hire' });
    expect(within(hires).getAllByRole('img').map((row) => row.getAttribute('aria-label'))).toEqual([
      'Applied: 2 days, 3 hires',
      'Interview: 10 days, 3 hires',
      // The longest median leads.
      `${jobs[1]!.title}: 30 days, 1 hire`,
      `${jobs[0]!.title}: 14 days, 2 hires`,
    ]);
    expect(hires).not.toHaveTextContent('Median across');
    expect(screen.getAllByText('21 days')).toHaveLength(1);
  });

  it('shows the sources with their hire rate, and the open jobs as a table', async () => {
    renderPage();

    const sources = await screen.findByRole('region', { name: 'Sources' });
    expect(within(sources).getAllByRole('img').map((row) => row.getAttribute('aria-label'))).toEqual([
      'Careers page: 6 applications, 1 hire, 17% hire rate',
      'Your website: 2 applications, 0 hires, 0% hire rate',
    ]);

    const open = screen.getByRole('region', { name: 'Open jobs' });
    const table = within(open).getByRole('table');
    expect(within(open).queryByRole('button', { name: 'Chart' })).toBeNull();
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent?.trim())).toEqual(['Job', 'Applications', 'In interview', 'Days open', 'Hires']);
    const cells = within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent?.trim()));
    // Days open says how long; the date it opened is that cell's tooltip, not a column of its own (W6, W7).
    expect(cells).toEqual([[jobs[0]!.title, '6', '2', '12', '1']]);
    // Numbers line up on their right edge, under right-aligned headers, and the name stays on the left.
    for (const header of within(table).getAllByRole('columnheader').slice(1)) expect(header).toHaveClass('text-right');
    for (const cell of within(table).getAllByRole('row')[1]!.querySelectorAll('td:not(:first-child)')) expect(cell).toHaveClass('text-right');
    const daysOpen = within(table).getByText('12');
    expect(daysOpen).toHaveAttribute('tabindex', '0');
    await fireEvent.focus(daysOpen);
    expect(document.getElementById(daysOpen.getAttribute('aria-describedby')!)).toHaveTextContent(`Opened ${formatDate('2026-10-19T12:00:00Z')}`);
    expect(within(table).getByRole('link', { name: jobs[0]!.title })).toHaveAttribute('href', `/jobs/${jobs[0]!.id}`);
    await expectNoAxeViolations();
  });

  it('shows the open jobs as list items on a phone, each number under its label, with a Sort chip, so none is hidden off the edge', async () => {
    stubViewport(390);
    renderPage();

    const open = await screen.findByRole('region', { name: 'Open jobs' });
    expect(within(open).queryByRole('table')).toBeNull();
    const item = within(within(open).getByRole('list', { name: 'Open jobs' })).getAllByRole('listitem')[0]!;
    expect(within(item).getByRole('link', { name: jobs[0]!.title })).toHaveAttribute('href', `/jobs/${jobs[0]!.id}`);
    // Every number the table has, in its own words, and not the date a job opened.
    expect([...item.querySelectorAll('dt')].map((term) => term.textContent)).toEqual(['Applications', 'In interview', 'Days open', 'Hires']);
    expect([...item.querySelectorAll('dd')].map((value) => value.textContent?.trim())).toEqual(['6', '2', '12', '1']);
    expect(within(open).getByRole('button', { name: 'Sort' })).toBeInTheDocument();
  });

  it('asks for the last 30 days and the previous 30, in the person\'s zone, for every job', async () => {
    const asked = renderPage();
    await screen.findByRole('region', { name: 'Hiring funnel' });

    const { from, to } = rangeInstants({ kind: 'preset', days: 30 }, new Date());
    const previous = previousInstants({ kind: 'preset', days: 30 }, new Date());
    expect(asked[0]!.searchParams.get('from')).toBe(from);
    expect(asked[0]!.searchParams.get('to')).toBe(to);
    expect(asked[0]!.searchParams.get('previousFrom')).toBe(previous.from);
    expect(asked[0]!.searchParams.get('previousTo')).toBe(previous.to);
    expect(asked[0]!.searchParams.get('timeZone')).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(asked[0]!.searchParams.getAll('jobId')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Dates: Last 30 days' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Compare periods' })).toBeChecked();
  });

  it('compares off: asks for no previous period and shows no change', async () => {
    location.url = new URL('http://dashboard.test/reports?compare=off');
    const asked = renderPage({ ...report, previous: null });
    const stats = await screen.findByRole('group', { name: 'Headline numbers' });

    expect(asked[0]!.searchParams.has('previousFrom')).toBe(false);
    expect(asked[0]!.searchParams.has('previousTo')).toBe(false);
    expect(stats.querySelectorAll('[data-report-change]')).toHaveLength(0);
    expect(screen.getByRole('switch', { name: 'Compare periods' })).not.toBeChecked();

    location.url = new URL('http://dashboard.test/reports');
  });

  it('writes the compare switch into the address, leaving it out when on', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Hiring funnel' });

    await fireEvent.click(screen.getByRole('switch', { name: 'Compare periods' }));

    expect(goto).toHaveBeenCalledWith(new URL('http://dashboard.test/reports?compare=off'), { replace: true, reset: false });
  });

  it('exports every panel\'s table as one CSV file', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Hiring funnel' });

    await fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(downloadCsv).toHaveBeenCalledOnce();
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0]!;
    expect(filename).toMatch(/^screenhire-reports-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
    const titles = csv.split('\r\n').filter((line, index, lines) => line && (index === 0 || lines[index - 1] === ''));
    expect(titles).toEqual(['Headline numbers', 'Applications and hires by week', 'Hiring funnel', 'Time to hire', 'Sources', 'Open jobs']);
    expect(csv).toContain('Measure,These dates,Previous dates\r\nApplications,8,5\r\n');
    expect(csv).toContain('Stage,Applications,Of applicants,Moved on\r\nApplied,8,1,0.625\r\n');
    // The date a job opened is not a column of the table, but the export keeps it.
    expect(csv).toContain('Job,Opened,Applications,In interview,Days open,Hires\r\n');
    expect(csv).toContain('Source,Applications,Hires,Hire rate\r\nCareers page,6,1,0.167\r\nYour website,2,0,0\r\n');
    expect(csv).not.toMatch(/verif/i);
  });

  it('moves the window on when the day changes under an open page', async () => {
    // Only the clock is fake: testing-library's waits run on real timeouts.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date(2026, 9, 30, 23, 59, 30) });
    try {
      const asked = renderPage();
      await waitFor(() => expect(asked).toHaveLength(1));
      expect(asked[0]!.searchParams.get('to')).toBe(new Date(2026, 9, 31).toISOString());

      vi.advanceTimersByTime(60_000);

      await waitFor(() => expect(asked.at(-1)!.searchParams.get('to')).toBe(new Date(2026, 10, 1).toISOString()));
      // Today is now 31 October, so the last 30 days start on 2 October.
      expect(asked.at(-1)!.searchParams.get('from')).toBe(new Date(2026, 9, 2).toISOString());
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows each chart as a table on request', async () => {
    renderPage();
    const funnel = await screen.findByRole('region', { name: 'Hiring funnel' });

    await fireEvent.click(within(funnel).getByRole('button', { name: 'Table' }));

    const table = within(funnel).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent?.trim())).toEqual(['Stage', 'Applications', 'Of applicants', 'Moved on']);
    // A funnel's table keeps the pipeline's order until someone sorts it.
    const cells = within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent?.trim()));
    expect(cells).toEqual([
      ['Applied', '8', '100%', '63%'],
      ['Screening', '5', '63%', '60%'],
      ['Interview', '3', '38%', '33%'],
      ['Hired', '1', '13%', 'No later stage'],
    ]);
    expect(within(funnel).getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    await expectNoAxeViolations();

    // Stage sorts by the pipeline's order, not the alphabet: the second click puts Hired first.
    await fireEvent.click(within(table).getByRole('button', { name: 'Stage' }));
    await fireEvent.click(within(table).getByRole('button', { name: 'Stage' }));
    const stages = within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0]!.textContent?.trim());
    expect(stages).toEqual(['Hired', 'Interview', 'Screening', 'Applied']);
  });

  it('says why a panel is empty when the others have numbers, offering a longer range once', async () => {
    renderPage({ ...report, timeToHire: { stages: [], jobs: [] } });

    const hires = await screen.findByRole('region', { name: 'Time to hire' });
    expect(hires).toHaveTextContent('No hires in these dates');
    expect(within(hires).getByRole('button', { name: 'Show the last 365 days' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Hiring funnel' })).toHaveTextContent('63% moved on');
  });

  it('asks for the jobs and range in the address, and writes a new range into it', async () => {
    location.url = new URL(`http://dashboard.test/reports?range=90&job=${jobs[0]!.id}&job=${jobs[1]!.id}`);
    const asked = renderPage();
    await screen.findByRole('region', { name: 'Hiring funnel' });

    expect(asked[0]!.searchParams.getAll('jobId')).toEqual([jobs[0]!.id, jobs[1]!.id]);
    expect(asked[0]!.searchParams.get('from')).toBe(rangeInstants({ kind: 'preset', days: 90 }, new Date()).from);

    await fireEvent.click(screen.getByRole('button', { name: 'Dates: Last 90 days' }));
    await fireEvent.click(await screen.findByRole('radio', { name: 'Last 365 days' }));

    expect(goto).toHaveBeenCalledWith(new URL(`http://dashboard.test/reports?job=${jobs[0]!.id}&job=${jobs[1]!.id}&range=365`), { replace: true, reset: false });
  });

  it('refuses a custom range that ends before it starts, saying why', async () => {
    renderPage();
    await screen.findByRole('region', { name: 'Hiring funnel' });
    await fireEvent.click(screen.getByRole('button', { name: 'Dates: Last 30 days' }));

    expect(await screen.findByRole('dialog', { name: 'Dates' })).toBeInTheDocument();
    await fireEvent.input(await screen.findByLabelText('From'), { target: { value: '2026-10-20' } });
    await fireEvent.input(screen.getByLabelText('To'), { target: { value: '2026-10-01' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The range has to end on or after its first day.');
    expect(goto).not.toHaveBeenCalled();

    await fireEvent.input(screen.getByLabelText('To'), { target: { value: '2026-10-25' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(goto).toHaveBeenCalledWith(new URL('http://dashboard.test/reports?from=2026-10-20&to=2026-10-25'), { replace: true, reset: false }));
  });

  it('says once that there is nothing in the dates, and offers a longer range', async () => {
    renderPage(nothing);

    const title = await screen.findByText('Nothing in these dates');
    expect(title).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Hiring funnel' })).toBeNull();
    // The empty state is one panel, with no empty header strip over it (S3).
    expect(screen.getByRole('region', { name: 'Reports' }).querySelector('header')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Show the last 365 days' })).toHaveLength(1);
    // Nothing to export from an empty report, so the button is not offered (A3).
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: 'Show the last 365 days' }));
    expect(goto).toHaveBeenCalledWith(new URL('http://dashboard.test/reports?range=365'), { replace: true, reset: false });
    await expectNoAxeViolations();
  });

  it('offers no export when the report could not load, and no empty header over the error', async () => {
    const others = apiStub({ 'GET /v1/jobs': () => Response.json(jobs) });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).startsWith('/v1/reports/hiring') ? Response.json({ title: 'Server error', status: 500 }, { status: 500 }) : others(input, init),
      ),
    );
    render(WithQueryClient, { props: { component: Page, props: {} } });

    expect(await screen.findByText(/Could not load the reports/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Reports' }).querySelector('header')).toBeNull();
  });

  it('says what fills Reports, and links to Jobs, for an organization with no jobs yet', async () => {
    renderPage(nothing, []);

    expect(await screen.findByText('No jobs yet')).toBeInTheDocument();
    expect(screen.getByText('Reports fill in once a job has applications.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to jobs' })).toHaveAttribute('href', '/jobs');
    expect(screen.queryByRole('button', { name: 'Show the last 365 days' })).toBeNull();
    await expectNoAxeViolations();
  });
});
