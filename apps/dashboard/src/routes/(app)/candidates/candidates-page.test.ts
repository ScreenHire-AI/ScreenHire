import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApplicationSummary, SavedViewSummary } from '@screenhire/api-client';
import { goto } from '$app/navigation';
import { apiStub, applications, jobs, savedView, user, userAs, viewList } from '../../../test-support/fixtures.js';
import { nothingHappensFor } from '../../../test-support/quiet.js';
import WithQueryClient from '../../../test-support/with-query-client.svelte';
import Page from './+page.svelte';

// Signed out at /candidates unless a test changes it.
const appPage = vi.hoisted(() => ({ url: new URL('http://dashboard.test/candidates'), data: {} as Record<string, unknown>, state: {} as { erased?: string } }));
// The Add candidate sheet's form reads `navigating` (superforms).
vi.mock('$app/state', () => ({ page: appPage, navigating: { to: null } }));
vi.mock('$app/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('$app/navigation')>()), goto: vi.fn(async () => {}) }));

afterEach(() => {
  appPage.url = new URL('http://dashboard.test/candidates');
  appPage.data = {};
  appPage.state = {};
  vi.unstubAllGlobals();
});

const closedJob = { ...jobs[1]!, id: '01a157d4-0000-7000-8000-0000000000c1', title: 'Support Engineer', slug: 'support-engineer', status: 'Closed' as const };

const render_ = (rows: ApplicationSummary[] = applications, reachedIds: string[] = []) => {
  const stub = apiStub({
    'GET /v1/applications': () => Response.json(rows),
    'GET /v1/talent-pool': () => Response.json({ people: [] }),
    'GET /v1/jobs': () => Response.json([...jobs, closedJob]),
    'GET /v1/email-templates': () => Response.json({ sendingEnabled: true, templates: [], variables: [] }),
    'GET /v1/views': () => Response.json(viewList()),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      // A report's funnel link asks which applications reached the stage; the address carries the dates and jobs too.
      String(input).startsWith('/v1/reports/hiring/funnel/Interview/applications') ? Response.json(reachedIds) : stub(input, init),
    ),
  );
  return render(WithQueryClient, { props: { component: Page, props: {} } });
};

describe('candidates page', () => {
  it('counts each list on its tab under the title, as every list page does, and puts no count beside the title', async () => {
    render_();

    const heading = await screen.findByRole('heading', { level: 1, name: 'Candidates' });
    const band = heading.closest<HTMLElement>('[data-slot="header-band"]')!;
    const list = within(band).getByRole('tablist', { name: 'Candidate lists' });
    await waitFor(() => expect(within(list).getByRole('tab', { name: `Current ${applications.length}` })).toBeInTheDocument());
    expect(within(list).getByRole('tab', { name: 'Saved 0' })).toBeInTheDocument();
    expect(within(list).getByRole('tab', { name: `All ${applications.length}` })).toBeInTheDocument();
    expect([...heading.parentElement!.querySelectorAll('[data-slot="badge"]')].every((badge) => list.contains(badge))).toBe(true);
    // The panel is named after the list and says no count: the tab and the filters already give it (W7).
    const panel = screen.getByRole('region', { name: 'Current candidates' });
    expect(within(panel.querySelector('header')!).queryByText(`${applications.length}`, { selector: '[data-slot="badge"]' })).toBeNull();
  });

  it('draws no search, filters or Save view over an empty list (design system section 7)', async () => {
    render_([]);

    expect(await screen.findByText('No candidates yet')).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Current candidates' });
    expect(panel).toBeInTheDocument();
    expect(screen.queryByLabelText('Search candidates')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save view' })).toBeNull();
    expect(panel.querySelector('[data-filters]')).toBeNull();
  });

  it('keeps the search and filters when a search hides every candidate', async () => {
    render_();
    await screen.findByText(applications[0]!.candidateName);

    await fireEvent.input(screen.getByLabelText('Search candidates'), { target: { value: 'nobody by this name' } });

    expect(await screen.findByText('No candidates match this view.')).toBeInTheDocument();
    expect(screen.getByLabelText('Search candidates')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Current candidates' }).querySelector('[data-filters]')).not.toBeNull();
  });

  it('leaves saved people, ended applications and closed jobs out of Current and shows them under All', async () => {
    const saved = { ...applications[0]!, id: 'saved-1', candidateName: 'Grace Adeyemi', keptInMindAt: '2026-10-21T09:00:00Z' };
    const hired = { ...applications[1]!, id: 'hired-1', candidateName: 'Ruth Mwangi', stage: { ...applications[1]!.stage, kind: 'Hired' as const, name: 'Hired' } };
    const closed = { ...applications[2]!, id: 'closed-1', candidateName: 'Noor Haddad', jobId: closedJob.id, jobTitle: closedJob.title };
    render_([...applications, saved, hired, closed]);
    await screen.findByRole('link', { name: 'Casey Morgan' });

    const list = screen.getByRole('tablist', { name: 'Candidate lists' });
    await waitFor(() => expect(within(list).getByRole('tab', { name: `Current ${applications.length}` })).toBeInTheDocument());
    for (const name of ['Grace Adeyemi', 'Ruth Mwangi', 'Noor Haddad']) expect(screen.queryByRole('link', { name })).toBeNull();
    expect(within(list).getByRole('tab', { name: `All ${applications.length + 3}` })).toBeInTheDocument();
  });

  it('shows every application under All', async () => {
    appPage.url = new URL('http://dashboard.test/candidates?list=all');
    const saved = { ...applications[0]!, id: 'saved-1', candidateName: 'Grace Adeyemi', keptInMindAt: '2026-10-21T09:00:00Z' };
    render_([...applications, saved]);

    expect(await screen.findByRole('link', { name: 'Grace Adeyemi' })).toBeInTheDocument();
    expect(within(screen.getByRole('tablist', { name: 'Candidate lists' })).getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('region', { name: 'All candidates' })).toBeInTheDocument();
  });

  it('holds the search in the table panel header and the filters in a row under it, and the search narrows the rows and the count', async () => {
    render_();
    const panel = await screen.findByRole('region', { name: 'Current candidates' });
    const header = panel.querySelector('header')!;
    await screen.findByRole('link', { name: 'Casey Morgan' });

    expect(within(header).getByRole('searchbox', { name: 'Search candidates' })).toBeInTheDocument();
    const filters = panel.querySelector<HTMLElement>('[data-filters]')!;
    expect(within(filters).getAllByRole('button').map((button) => button.textContent?.trim())).toEqual(['Job: All', 'Stage: All', 'Verification: All', 'Tag: All', 'Save view']);

    await fireEvent.input(within(header).getByRole('searchbox', { name: 'Search candidates' }), { target: { value: 'jordan' } });

    expect(screen.getAllByRole('link', { name: /^(Casey Morgan|Jordan Lee|Sam Taylor)$/ }).map((link) => link.textContent)).toEqual(['Jordan Lee']);
    expect(within(screen.getByRole('region', { name: 'Current candidates' }).querySelector('header')!).queryByText('1', { selector: '[data-slot="badge"]' })).toBeNull();
  });

  it('filters by a tag the listed applications carry, from the filter row', async () => {
    render_();
    const panel = await screen.findByRole('region', { name: 'Current candidates' });
    await screen.findByRole('link', { name: 'Casey Morgan' });

    const trigger = within(panel.querySelector<HTMLElement>('[data-filters]')!).getByRole('button', { name: /^Tag: All/ });
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitemradio').map((item) => item.textContent?.trim())).toEqual(['Any tag', 'Referral']);
    await fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Referral' }));

    await waitFor(() =>
      expect(screen.getAllByRole('link', { name: /^(Casey Morgan|Jordan Lee|Sam Taylor)$/ }).map((link) => link.textContent)).toEqual(['Jordan Lee']),
    );
    expect(within(panel.querySelector<HTMLElement>('[data-filters]')!).getByRole('button', { name: /^Tag: Referral/ })).toBeInTheDocument();
  });

  it('filters by several jobs and several stages at once, each choice a pill with its own remove button', async () => {
    const other = '01a157d4-0000-7000-8000-0000000009aa';
    const rows: ApplicationSummary[] = [
      ...applications,
      { ...applications[0]!, id: '01a157d4-0000-7000-8000-0000000001aa', candidateName: 'Riley Shaw', jobId: other, jobTitle: 'Support Engineer' },
      {
        ...applications[0]!,
        id: '01a157d4-0000-7000-8000-0000000001ab',
        candidateName: 'Avery Stone',
        jobId: '01a157d4-0000-7000-8000-0000000009ab',
        jobTitle: 'Product Designer',
      },
    ];
    render_(rows);
    const panel = await screen.findByRole('region', { name: 'Current candidates' });
    const filters = panel.querySelector<HTMLElement>('[data-filters]')!;
    await screen.findByRole('link', { name: 'Casey Morgan' });
    const names = () => screen.getAllByRole('link', { name: /^(Casey Morgan|Jordan Lee|Sam Taylor|Riley Shaw|Avery Stone)$/ }).map((link) => link.textContent).toSorted();

    await fireEvent.pointerDown(within(filters).getByRole('button', { name: 'Job: All' }), { button: 0, pointerType: 'mouse' });
    const jobs = await screen.findByRole('menu');
    expect(within(jobs).getAllByRole('menuitemcheckbox').map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Product Designer 1',
      'Senior .NET Engineer 3',
      'Support Engineer 1',
    ]);
    await fireEvent.click(within(jobs).getByRole('menuitemcheckbox', { name: /Senior \.NET Engineer/ }));
    await fireEvent.click(within(jobs).getByRole('menuitemcheckbox', { name: /Support Engineer/ }));
    await waitFor(() => expect(names()).toEqual(['Casey Morgan', 'Jordan Lee', 'Riley Shaw', 'Sam Taylor']));
    expect(within(filters).getByRole('button', { name: 'Job: 2 chosen' })).toBeInTheDocument();
    await fireEvent.keyDown(jobs, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    // Stages are matched by name across the picked jobs.
    await fireEvent.pointerDown(within(filters).getByRole('button', { name: 'Stage: All' }), { button: 0, pointerType: 'mouse' });
    const stageMenu = await screen.findByRole('menu');
    await fireEvent.click(within(stageMenu).getByRole('menuitemcheckbox', { name: new RegExp(applications[0]!.stage.name) }));
    await waitFor(() => expect(names()).toEqual(['Casey Morgan', 'Riley Shaw', 'Sam Taylor']));
    await fireEvent.keyDown(stageMenu, { key: 'Escape' });

    await fireEvent.click(within(filters).getByRole('button', { name: 'Remove Job Support Engineer' }));
    await waitFor(() => expect(names()).toEqual(['Casey Morgan', 'Sam Taylor']));
  });

  it('counts the ticked rows in a pill in the panel header, as the table has no footer (K1, W3)', async () => {
    render_();
    await screen.findByRole('link', { name: 'Casey Morgan' });
    expect(document.querySelector('[data-selected-count]')).toBeNull();

    await fireEvent.click(screen.getByRole('checkbox', { name: `Select ${applications[0]!.candidateName}` }));

    // The count sits in the count badge after its label (T4).
    const selected = document.querySelector<HTMLElement>('[data-selected-count]')!;
    expect(selected).toHaveTextContent('Selected 1');
    expect(selected.querySelector('[data-slot="badge"]')).toHaveClass('min-w-7');
    expect(screen.getByRole('region', { name: 'Current candidates' }).querySelector('header')).toContainElement(selected);
  });

  it('makes Add candidate the primary action for a role that adds candidates, and opens its sheet with a job picker', async () => {
    appPage.data = { user };
    render_();

    const band = document.querySelector<HTMLElement>('[data-slot=header-band]')!;
    await fireEvent.click(await within(band).findByRole('button', { name: 'Add candidate' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add candidate' });
    expect(within(sheet).getByLabelText('Job')).toBeInTheDocument();
  });

  it('says who was erased when an erase returns here, and nothing otherwise', async () => {
    appPage.data = { user };
    appPage.state = { erased: 'Casey Morgan' };
    render_();

    await screen.findByRole('heading', { level: 1, name: 'Candidates' });
    expect(document.querySelector('[data-erased]')).toHaveTextContent('Erased Casey Morgan.');
  });

  it('has no Add candidate for a role that cannot add candidates (A3)', async () => {
    appPage.data = { user: userAs('Viewer') };
    render_();

    await screen.findByRole('heading', { level: 1, name: 'Candidates' });
    expect(screen.queryByRole('button', { name: 'Add candidate' })).not.toBeInTheDocument();
  });

  it('offers Email for the ticked rows, and none in a view that verification picked (ADR-0004)', async () => {
    appPage.data = { user };
    const flagged = applications.map((application) => ({
      ...application,
      verification: {
        authenticity: 'ReviewSuggested' as const,
        authenticityReasons: ['RESUME_TEMPLATE_MATCH'],
        authenticityDismissed: false,
        aiAssistance: 'NotIndicated' as const,
        aiAssistanceReasons: [],
        aiAssistanceDismissed: false,
      },
    }));
    const { unmount } = render_(flagged);
    await fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${applications[0]!.candidateName}` }));
    const header = screen.getByRole('region', { name: 'Current candidates' }).querySelector('header')!;
    expect(await within(header).findByRole('button', { name: 'Email 1 selected' })).toBeInTheDocument();
    unmount();

    appPage.url = new URL('http://dashboard.test/candidates?view=needs-review');
    render_(flagged);
    await fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${applications[0]!.candidateName}` }));
    await waitFor(() => expect(document.querySelector('[data-selected-count]')).toHaveTextContent('Selected 1'));
    await nothingHappensFor(50, 'an Email button for rows a verification view picked');
    expect(screen.queryByRole('button', { name: /^Email/ })).toBeNull();
  });

  it("shows the view's level in the filter row on To review and To verify, and leaves the view when another level is chosen", async () => {
    appPage.data = { user };
    const level = (authenticity: 'ReviewSuggested' | 'VerificationRecommended') => ({
      authenticity,
      authenticityReasons: ['RESUME_TEMPLATE_MATCH'],
      authenticityDismissed: false,
      aiAssistance: 'NotIndicated' as const,
      aiAssistanceReasons: [],
      aiAssistanceDismissed: false,
    });
    const [casey, jordan] = applications;
    const rows = [
      { ...casey!, verification: level('ReviewSuggested') },
      { ...jordan!, verification: level('VerificationRecommended') },
    ];

    appPage.url = new URL('http://dashboard.test/candidates?view=needs-review');
    const { unmount } = render_(rows);
    // To review holds Review only, and its filter says so rather than "All".
    expect(await screen.findByRole('link', { name: casey!.candidateName })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: jordan!.candidateName })).toBeNull();
    expect(screen.getByRole('button', { name: /^Verification: Review$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save view' })).toBeDisabled();
    unmount();

    appPage.url = new URL('http://dashboard.test/candidates?view=verification-recommended');
    render_(rows);
    expect(await screen.findByRole('link', { name: jordan!.candidateName })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: casey!.candidateName })).toBeNull();
    expect(screen.getByRole('button', { name: /^Verification: Verify$/ })).toBeInTheDocument();

    vi.mocked(goto).mockClear();
    await fireEvent.pointerDown(screen.getByRole('button', { name: /^Verification: Verify$/ }));
    await fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Any state' }));
    await waitFor(() => expect(goto).toHaveBeenCalled());
    const [url] = vi.mocked(goto).mock.calls.at(-1)!;
    expect(new URL(String(url)).searchParams.has('view')).toBe(false);
  });

  it('shows only the applications a report row counted, from its link, and clears that with the chip', async () => {
    const [casey, jordan] = applications;
    const from = '2026-10-01T00:00:00.000Z';
    const to = '2026-10-31T00:00:00.000Z';
    appPage.url = new URL(`http://dashboard.test/candidates?reached=Interview&from=${from}&to=${to}`);
    render_(applications, [jordan!.id]);

    expect(await screen.findByRole('link', { name: jordan!.candidateName })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: casey!.candidateName })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Current candidates' }).querySelector('header')!).queryByText('1', { selector: '[data-slot="badge"]' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: /^Clear filter: Reached Interview, / }));
    const [url] = vi.mocked(goto).mock.calls.at(-1)!;
    expect((url as URL).search).toBe('');
  });

  it('shows every application a report row counted, hired ones too, though they are not current', async () => {
    const hired = { ...applications[1]!, id: 'hired-1', candidateName: 'Ruth Mwangi', stage: { ...applications[1]!.stage, kind: 'Hired' as const, name: 'Hired' } };
    appPage.url = new URL('http://dashboard.test/candidates?reached=Interview&from=2026-10-01T00:00:00.000Z&to=2026-10-31T00:00:00.000Z');
    render_([...applications, hired], [applications[1]!.id, hired.id]);

    expect(await screen.findByRole('link', { name: 'Ruth Mwangi' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: applications[1]!.candidateName })).toBeInTheDocument();
  });

  it('starts with the jobs the link names', async () => {
    const [casey, jordan] = applications;
    appPage.url = new URL(`http://dashboard.test/candidates?job=${casey!.jobId}`);
    render_();

    await screen.findByRole('link', { name: casey!.candidateName });
    const others = applications.filter((application) => application.jobId !== casey!.jobId);
    for (const other of others) expect(screen.queryByRole('link', { name: other.candidateName })).toBeNull();
    expect(jordan).toBeDefined();
  });
});

// Views people save (docs/architecture/saved-views.md): the Save view button, the dialog, and opening a saved view.
describe('candidates page views', () => {
  const view = savedView({ filters: { ...savedView().filters, tag: 'Referral', sortColumn: 'candidate', sortDescending: false } });
  const names = () => screen.getAllByRole('link', { name: /^(Casey Morgan|Jordan Lee|Sam Taylor)$/ }).map((link) => link.textContent);
  const stubViews = (saved: SavedViewSummary[], extra: Parameters<typeof apiStub>[0] = {}) => {
    const fetchStub = vi.fn(
      apiStub({
        'GET /v1/applications': () => Response.json(applications),
        'GET /v1/email-templates': () => Response.json({ sendingEnabled: true, templates: [], variables: [] }),
        'GET /v1/views': () => Response.json(viewList(saved)),
        ...extra,
      }),
    );
    vi.stubGlobal('fetch', fetchStub);
    return fetchStub;
  };
  const filterRow = (panel: HTMLElement) => within(panel.querySelector<HTMLElement>('[data-filters]')!);
  const pickTag = async (panel: HTMLElement) => {
    await fireEvent.pointerDown(filterRow(panel).getByRole('button', { name: /^Tag: / }), { button: 0, pointerType: 'mouse' });
    await fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitemradio', { name: 'Referral' }));
  };

  it('keeps Save view at the end of the filter row, working only once the filters differ from the view it is on', async () => {
    stubViews([]);
    render(WithQueryClient, { props: { component: Page, props: {} } });
    const panel = await screen.findByRole('region', { name: 'Current candidates' });
    await screen.findByRole('link', { name: 'Casey Morgan' });
    expect(filterRow(panel).getByRole('button', { name: 'Save view' })).toBeDisabled();

    await pickTag(panel);

    const buttons = filterRow(panel).getAllByRole('button');
    expect(buttons.at(-1)).toHaveAccessibleName('Save view');
    expect(buttons.at(-1)).toHaveAttribute('aria-haspopup', 'dialog');
  });

  describe('what a saved view keeps of the verification guardrails (ADR-0004)', () => {
    const flagged = applications.map((application) => ({
      ...application,
      verification: {
        authenticity: 'ReviewSuggested' as const,
        authenticityReasons: ['RESUME_TEMPLATE_MATCH'],
        authenticityDismissed: false,
        aiAssistance: 'NotIndicated' as const,
        aiAssistanceReasons: [],
        aiAssistanceDismissed: false,
      },
    }));
    const open = async (filters: Partial<SavedViewSummary['filters']>) => {
      const opened = savedView({ filters: { ...savedView().filters, ...filters } });
      appPage.data = { user };
      appPage.url = new URL(`http://dashboard.test/candidates?view=${opened.id}`);
      stubViews([opened], { 'GET /v1/applications': () => Response.json(flagged) });
      render(WithQueryClient, { props: { component: Page, props: {} } });
      await screen.findByRole('heading', { level: 1, name: opened.name });
      await fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${applications[0]!.candidateName}` }));
      await waitFor(() => expect(document.querySelector('[data-selected-count]')).toHaveTextContent('Selected 1'));
    };

    it('offers Email in a view verification did not pick', async () => {
      await open({ sortColumn: 'candidate', sortDescending: false });

      expect(await screen.findByRole('button', { name: 'Email 1 selected' })).toBeInTheDocument();
    });

    it('keeps Email for a view saved with an AI assistance level: AI never filters, so the old filter is dropped', async () => {
      await open({ aiAssistance: 'SomeIndicators', sortColumn: 'candidate', sortDescending: false });

      expect(await screen.findByRole('button', { name: 'Email 1 selected' })).toBeInTheDocument();
    });

    it.each([
      ['an authenticity level', { authenticity: 'ReviewSuggested' }],
      ['a built-in verification view', { baseView: 'needs-review' }],
    ])('offers no Email in a view that holds %s', async (_, filters) => {
      await open(filters);
      await nothingHappensFor(50, 'an Email button in a view that holds a verification level');

      expect(screen.queryByRole('button', { name: /^Email/ })).toBeNull();
    });
  });

  it('saves the filters and sort under a name, not shared unless the switch is on, and opens the new view', async () => {
    const created = savedView({ id: '01a157d4-0000-7000-8000-0000000003bb', name: 'Warm referrals', shared: true });
    const fetchStub = stubViews([], { 'POST /v1/views': () => Response.json(created, { status: 201 }) });
    render(WithQueryClient, { props: { component: Page, props: {} } });
    const panel = await screen.findByRole('region', { name: 'Current candidates' });
    await screen.findByRole('link', { name: 'Casey Morgan' });
    await pickTag(panel);

    await fireEvent.click(filterRow(panel).getByRole('button', { name: 'Save view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save view' });
    expect(within(dialog).getByRole('switch', { name: 'Share with the team' })).not.toBeChecked();
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }));
    expect(await within(dialog).findByText('Name the view.')).toBeInTheDocument();

    await fireEvent.input(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: ' Warm referrals ' } });
    await fireEvent.click(within(dialog).getByRole('switch', { name: 'Share with the team' }));
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save view' })).toBeNull());
    const post = fetchStub.mock.calls.find(([url, init]) => String(url) === '/v1/views' && init?.method === 'POST')!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({
      name: 'Warm referrals',
      scope: 'Candidates',
      jobId: null,
      shared: true,
      filters: {
        baseView: null,
        jobIds: [],
        stages: [],
        authenticity: null,
        aiAssistance: null,
        tag: 'Referral',
        sortColumn: 'applied',
        sortDescending: true,
      },
    });
    expect(goto).toHaveBeenCalledWith(`/candidates?view=${created.id}`);
  });

  it('says why a name is refused, in the dialog', async () => {
    stubViews([], {
      'POST /v1/views': () => Response.json({ errors: { name: ['You already have a view with this name here.'] } }, { status: 400 }),
    });
    render(WithQueryClient, { props: { component: Page, props: {} } });
    const panel = await screen.findByRole('region', { name: 'Current candidates' });
    await screen.findByRole('link', { name: 'Casey Morgan' });
    await pickTag(panel);

    await fireEvent.click(filterRow(panel).getByRole('button', { name: 'Save view' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save view' });
    await fireEvent.input(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'Weekly' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }));

    expect(await within(dialog).findByText('You already have a view with this name here.')).toBeInTheDocument();
  });

  it('opens a saved view with its filters and sort on the page, and enables Save view only when they change', async () => {
    appPage.url = new URL(`http://dashboard.test/candidates?view=${view.id}`);
    stubViews([view]);
    render(WithQueryClient, { props: { component: Page, props: {} } });

    expect(await screen.findByRole('heading', { level: 1, name: 'Referrals in screening' })).toBeInTheDocument();
    await waitFor(() => expect(names()).toEqual(['Jordan Lee']));
    const panel = screen.getByRole('region', { name: 'Current candidates' });
    expect(filterRow(panel).getByRole('button', { name: /^Tag: Referral/ })).toBeInTheDocument();
    expect(within(panel).getByRole('columnheader', { name: /Candidate/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(filterRow(panel).getByRole('button', { name: 'Save view' })).toBeDisabled();
    expect(document.title).toBe('Referrals in screening · ScreenHire');

    await fireEvent.pointerDown(filterRow(panel).getByRole('button', { name: /^Tag: Referral/ }), { button: 0, pointerType: 'mouse' });
    await fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitemradio', { name: 'Any tag' }));

    await waitFor(() => expect(filterRow(panel).getByRole('button', { name: 'Save view' })).toBeEnabled());
  });

  it('shows every candidate and says so when the view in the address is gone', async () => {
    appPage.url = new URL('http://dashboard.test/candidates?view=01a157d4-0000-7000-8000-0000000003ff');
    stubViews([]);
    render(WithQueryClient, { props: { component: Page, props: {} } });

    expect(await screen.findByText('That view is no longer there, so this shows every candidate.')).toBeInTheDocument();
    await waitFor(() => expect(names()).toHaveLength(applications.length));
    expect(screen.getByRole('heading', { level: 1, name: 'Candidates' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save view' })).toBeDisabled();
  });
});

// Saved candidates are the Saved choice on this page (docs/architecture/talent-pool.md), kept in the address.
describe('candidates page, Current and Saved', () => {
  const choice = (name: 'Current' | 'Saved' | 'All') => within(screen.getByRole('tablist', { name: 'Candidate lists' })).getByRole('tab', { name: new RegExp(`^${name}`) });

  it('shows the lists as tabs under the title with Current selected, and a tab goes to its list address', async () => {
    render_();
    await screen.findByRole('link', { name: 'Casey Morgan' });

    expect(screen.getByRole('heading', { level: 1, name: 'Candidates' }).closest('[data-slot="header-band"]')).toContainElement(screen.getByRole('tablist', { name: 'Candidate lists' }));
    expect(choice('Current')).toHaveAttribute('aria-selected', 'true');
    expect(choice('Saved')).toHaveAttribute('aria-selected', 'false');
    // A tab starts the other list clean: nothing of this list's view or filters is carried over.
    await fireEvent.mouseDown(choice('Saved'));
    await fireEvent.click(choice('Saved'));
    await waitFor(() => expect(goto).toHaveBeenCalledWith('/candidates?list=saved'));
  });

  it('shows the saved people under the same header when the address says so, and links back to Current from there', async () => {
    appPage.url = new URL('http://dashboard.test/candidates?list=saved');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        apiStub({
          'GET /v1/talent-pool': () => Response.json({ people: [] }),
          'GET /v1/applications': () => Response.json(applications),
          'GET /v1/jobs': () => Response.json(jobs),
          'GET /v1/email-templates': () => Response.json({ sendingEnabled: true, templates: [], variables: [] }),
        }),
      ),
    );
    render(WithQueryClient, { props: { component: Page, props: {} } });

    expect(await screen.findByText(/Nobody saved yet/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Candidates' })).toBeInTheDocument();
    expect(choice('Saved')).toHaveAttribute('aria-selected', 'true');
    expect(choice('Current')).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('region', { name: 'Saved candidates' })).toBeInTheDocument();
    await fireEvent.mouseDown(choice('Current'));
    await fireEvent.click(choice('Current'));
    await waitFor(() => expect(goto).toHaveBeenCalledWith('/candidates'));
  });
});
