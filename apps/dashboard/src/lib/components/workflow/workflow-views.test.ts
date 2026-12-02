// A workflow as the builder shows it and as the read-only view reads it (design system section 7), and the validation
// result beside its title.
import type { DefinitionError, HiringWorkflow } from '@screenhire/api-client';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoAxeViolations } from '../../../test-support/axe.js';
import { apiStub } from '../../../test-support/fixtures.js';
import { inHiddenPane } from '../../../test-support/panes.js';
import WithQueryClient from '../../../test-support/with-query-client.svelte';
import { stubViewport } from '../../../test-support/viewport.js';
import type { WorkflowTab } from '#lib/workflow-tabs.js';
import { preferences } from '#lib/preferences.svelte.js';
import WorkflowHarness from '../../../test-support/workflow-harness.svelte';
import ValidationBadge from './validation-badge.svelte';

const workflow: HiringWorkflow = {
  stages: [
    { id: 'applied', name: 'Applied', kind: 'Applied' },
    { id: 'phone-screen', name: 'Phone screen', kind: 'Screening', slaDays: 3 },
    { id: 'hired', name: 'Hired', kind: 'Hired' },
    { id: 'rejected', name: 'Not progressing', kind: 'Rejected' },
  ],
  questionnaire: {
    questions: [
      {
        id: 'right_to_work',
        type: 'YesNo',
        label: 'Do you have the right to work here?',
        required: true,
        knockout: { disqualifyingAnswer: false, reason: 'The role needs the right to work.' },
      },
    ],
  },
  automations: [
    { id: 'tag-screen', name: 'Tag screened', trigger: { type: 'StageEntered', stageId: 'phone-screen' }, conditions: null, actions: [{ type: 'AddTag', tag: 'screened' }] },
    { id: 'notify', name: 'Tell the team', enabled: false, trigger: { type: 'ApplicationSubmitted' }, conditions: null, actions: [{ type: 'NotifyTeam', note: 'New' }] },
  ],
};

// The tab an automation opens on is remembered in this browser: each test starts from the default, Sentence.
beforeEach(() => {
  localStorage.removeItem('screenhire:automation-view');
  preferences.automationView = 'sentence';
});

const renderViews = (mode: 'editor' | 'summary', tab: WorkflowTab = 'pipeline', errors: DefinitionError[] = [], flow: HiringWorkflow = workflow) =>
  render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: structuredClone(flow), errors, mode, tab } } });

/** What the page would save. */
const draft = () => JSON.parse(screen.getByTestId('draft').textContent!) as HiringWorkflow;

const controls = (root: Element) => root.querySelectorAll('input, select, textarea');

// A stage's scorecard is chosen in its sheet, which its card's name opens.
async function chooseScorecard(stage: string) {
  await fireEvent.click(within(screen.getByRole('region', { name: 'Stages' })).getByRole('button', { name: stage }));
  await fireEvent.click(within(await screen.findByRole('dialog', { name: stage })).getByRole('button', { name: `Choose scorecard for ${stage}` }));
}

// The map's New automation under a stage opens its recipes; Write your own opens an automation with only its trigger, and the
// Rules tab its full form, which keeps the selects the form tests below read. Automations are added on the Automations tab alone.
async function writeOwn(stage: string): Promise<HTMLElement> {
  await fireEvent.click(screen.getByRole('tab', { name: 'Automations' }));
  await fireEvent.click(await within(screen.getByRole('tabpanel', { name: 'Automations' })).findByRole('button', { name: (name) => name.includes(`New automation at ${stage}`) }));
  const recipes = await screen.findByRole('dialog', { name: 'Add an automation' });
  await fireEvent.click(within(recipes).getByRole('button', { name: 'Write your own' }));
  return screen.findByRole('dialog', { name: `When someone moves into ${stage}` });
}

// Rules' Add action is a menu of the kinds, so what it adds was chosen.
async function addAction(sheet: HTMLElement, kind: string) {
  await fireEvent.pointerDown(within(sheet).getByRole('button', { name: 'Add action' }), { button: 0, pointerType: 'mouse' });
  await fireEvent.click(await screen.findByRole('menuitem', { name: kind }));
}

async function writeOwnAsRules(stage: string): Promise<HTMLElement> {
  const sheet = await writeOwn(stage);
  await fireEvent.click(within(sheet).getByRole('tab', { name: 'Rules' }));
  await within(sheet).findByRole('combobox', { name: 'Trigger' });
  return sheet;
}

describe('validation badge', () => {
  it('is busy while a check is on its way', () => {
    render(ValidationBadge, { props: { errors: [], checking: true } });

    const region = screen.getByRole('region', { name: 'Validation' });
    expect(region).toHaveAttribute('aria-busy', 'true');
  });

  it('says Needs fixes as a status badge, with a Fix button beside it that counts the things', () => {
    render(ValidationBadge, { props: { errors: [{ path: 'stages', message: 'A workflow needs a hired stage.' }], checking: false } });

    const region = screen.getByRole('region', { name: 'Validation' });
    expect(region).toHaveAttribute('aria-busy', 'false');
    expect(region).toHaveTextContent('Needs fixes');
    expect(region.querySelector('[data-status="verify"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Fix 1 thing' })).toBeInTheDocument();
  });

  it('counts two problems as two things', () => {
    render(ValidationBadge, {
      props: {
        errors: [
          { path: 'stages', message: 'A workflow needs a hired stage.' },
          { path: 'stages[1].name', message: 'Give the stage a name.' },
        ],
      },
    });

    expect(screen.getByRole('button', { name: 'Fix 2 things' })).toBeInTheDocument();
  });

  it('has no Fix button when the workflow cannot be edited here, or when the page shows its own notice', () => {
    const errors = [{ path: 'stages', message: 'A workflow needs a hired stage.' }];
    const readOnly = render(ValidationBadge, { props: { errors, editable: false } });

    expect(screen.getByRole('region', { name: 'Validation' })).toHaveTextContent('Needs fixes');
    expect(screen.queryByRole('button')).toBeNull();
    readOnly.unmount();

    render(ValidationBadge, { props: { errors, fix: false } });
    expect(screen.getByRole('region', { name: 'Validation' })).toHaveTextContent('Needs fixes');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows nothing at all when there is nothing to fix', () => {
    render(ValidationBadge, { props: { errors: [] } });

    const region = screen.getByRole('region', { name: 'Validation' });
    expect(region).toBeEmptyDOMElement();
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.body.textContent?.trim()).toBe('');
  });
});

describe('read-only workflow', () => {
  it('reads the pipeline as content: stages in a flow with their chips, Ends in the footer, automations as rows', async () => {
    const { container } = renderViews('summary');

    const pane = screen.getByRole('tabpanel', { name: 'Pipeline' });
    expect(controls(pane)).toHaveLength(0);

    const stages = within(pane).getByRole('region', { name: 'Stages' });
    const line = within(stages).getByRole('list', { name: 'Stages in order' });
    expect(Array.from(line.children).map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '1 Applied 1',
      '2 Phone screen Respond within 3 days 1',
    ]);
    expect(within(line).getByRole('button', { name: '1 question at Applied' })).toBeInTheDocument();
    expect(within(line).getByRole('button', { name: '1 automation at Phone screen' })).toBeInTheDocument();
    const ends = within(stages).getByRole('region', { name: 'Ends' });
    expect(ends).toHaveTextContent('Hired');
    expect(ends).toHaveTextContent('Not progressing');
    expect(within(stages).queryByRole('link')).toBeNull();

    const automations = within(pane).getAllByRole('region', { name: 'Automations' });
    expect(automations).toHaveLength(1);
    const rows = within(automations[0]!).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('When a candidate enters Phone screen: add the tag "screened".');
    expect(rows[1]).toHaveTextContent('Off');

    expect(container.querySelectorAll(':disabled')).toHaveLength(0);
    await expectNoAxeViolations(container);
  });

  it('reads the questionnaire as content, with the candidate preview behind the switch (A8)', async () => {
    const { container } = render(WithQueryClient, {
      props: { component: WorkflowHarness, props: { workflow: structuredClone(workflow), errors: [], mode: 'summary', tab: 'forms', aiUse: { policy: 'AllowedWithDisclosure' } } },
    });

    const pane = screen.getByRole('tabpanel', { name: 'Forms' });
    expect(pane.querySelector('[data-ai-use-row]')).toHaveTextContent('AI use. Asked by ScreenHire. Policy: Allowed with disclosure.');
    expect(within(pane).queryByRole('link', { name: 'Change policy' })).toBeNull();
    const questions = within(pane).getByRole('region', { name: 'Application form' });
    expect(controls(questions)).toHaveLength(0);
    expect(questions).toHaveTextContent('Do you have the right to work here?');
    // The answer the candidate must give, not the one that fails; the team's old note never shows.
    expect(within(questions).getByText('Must-have: Yes')).toHaveAttribute('data-slot', 'badge');
    expect(within(questions).queryByText('The role needs the right to work.')).toBeNull();
    expect(within(questions).getByText('Required')).toHaveAttribute('data-slot', 'badge');
    await expectNoAxeViolations(container);

    // The candidate's form never shares the screen with the content: the switch swaps them. Nothing here can be edited, so
    // its first choice names what it shows instead of offering Edit (E3).
    expect(within(pane).getByRole('button', { name: 'Questions' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(pane).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(pane).queryByRole('group', { name: 'Screen size' })).toBeNull();
    await fireEvent.click(within(pane).getByRole('button', { name: 'Preview' }));
    expect(within(pane).queryByRole('region', { name: 'Application form' })).toBeNull();
    expect(within(pane).getByRole('group', { name: 'Screen size' })).toBeInTheDocument();
    // The preview pages as the candidate's form does: the details first, the questions after Next.
    await fireEvent.click(within(pane).getByRole('button', { name: 'Next' }));
    expect(within(pane).getByRole('group', { name: 'Do you have the right to work here?' })).toBeInTheDocument();
  });

  it('reads each other form as its own panel, saying when it is sent', () => {
    const followUp: HiringWorkflow = {
      ...workflow,
      followUpQuestionnaires: [{ id: 'availability', name: 'Availability', questions: [{ id: 'start', type: 'ShortText', label: 'When could you start?' }] }],
    };
    render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: followUp, errors: [], mode: 'summary', tab: 'forms' } } });

    const panel = screen.getByRole('region', { name: 'Availability' });
    expect(controls(panel)).toHaveLength(0);
    expect(panel).toHaveTextContent('When could you start?');
    expect(panel).toHaveTextContent('Only when sent by hand');
  });

  it('lists each problem in words in a Problems region, with nothing to fix and no controls', () => {
    const { container } = renderViews('summary', 'pipeline', [
      { path: 'stages[1].name', message: 'Give the stage a name.' },
      { path: 'stages', message: 'A workflow needs a hired stage.' },
    ]);

    const problems = screen.getByRole('region', { name: 'Problems' });
    const items = within(problems).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Give the stage a name.');
    expect(items[1]).toHaveTextContent('A workflow needs a hired stage.');
    expect(screen.queryByRole('region', { name: 'Problems to fix' })).toBeNull();
    expect(container.querySelectorAll(':disabled')).toHaveLength(0);
  });

  it('has no Problems region when the stored workflow is valid', () => {
    renderViews('summary');

    expect(screen.queryByRole('region', { name: 'Problems' })).toBeNull();
  });

  it('draws the graph with focusable nodes and no buttons that edit', () => {
    renderViews('summary', 'automations');

    const pane = screen.getByRole('tabpanel', { name: 'Automations' });
    expect(within(pane).getByRole('region', { name: 'Stages and automations' })).toBeInTheDocument();
    expect(within(pane).getByRole('group', { name: 'When: Tag screened' })).toHaveAttribute('tabindex', '0');
    expect(within(pane).queryByRole('button', { name: /^(Add|Edit|Remove) / })).toBeNull();
  });
});

describe('workflow builder', () => {
  it('lists the problems to fix as lines with no heading, and none when there are none', () => {
    renderViews('editor', 'pipeline', [{ path: 'stages[1].name', message: 'Give the stage a name.' }]);

    const problems = screen.getByRole('region', { name: 'Problems to fix' });
    // A message names its own thing, so nothing goes before it.
    expect(within(problems).getAllByRole('listitem')[0]!.textContent).toMatch(/^Give the stage a name\./);
    expect(problems).not.toHaveTextContent('Phone screen: ');
    expect(within(problems).queryByRole('heading')).toBeNull();
  });

  it('shows three problems, then the rest from a button that says how many', async () => {
    renderViews('editor', 'pipeline', [1, 2, 3, 4, 5].map((n) => ({ path: `stages[${n % 4}].name`, message: `Problem ${n}.` })));
    const problems = screen.getByRole('region', { name: 'Problems to fix' });
    expect(within(problems).getAllByRole('listitem').map((item) => item.textContent)).toEqual([1, 2, 3].map((n) => expect.stringContaining(`Problem ${n}.`)));

    const more = within(problems).getByRole('button', { name: 'and 2 more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(more);

    expect(within(problems).getAllByRole('listitem')).toHaveLength(5);
    expect(within(problems).getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('removes a blank step from its problem, with Undo, and only a blank one', async () => {
    const blank = structuredClone(workflow);
    blank.automations![0]!.actions = [{ type: 'AddTag', tag: '' }, { type: 'AssignReviewer' }];
    renderViews(
      'editor',
      'pipeline',
      [
        { path: 'automations[0].actions[0].tag', message: 'The tag in "Tag screened" has no name. Type one, or remove that step.' },
        { path: 'automations[0].actions[1]', message: 'This step is refused.' },
      ],
      blank,
    );
    const problems = screen.getByRole('region', { name: 'Problems to fix' });

    await fireEvent.click(within(problems).getByRole('button', { name: /^Remove step/ }));

    expect(draft().automations[0]!.actions).toEqual([{ type: 'AssignReviewer' }]);
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(draft().automations[0]!.actions).toEqual([{ type: 'AddTag', tag: '' }, { type: 'AssignReviewer' }]));
  });

  it('takes Fix to where the problem is: a stage in its sheet, an automation in its form, a question on Forms', async () => {
    renderViews('editor', 'automations', [
      { path: 'stages[1].name', message: 'Give the stage a name.' },
      { path: 'automations[0].name', message: 'This is blank. Fill it in or remove it.' },
      { path: 'questionnaire.questions[0].label', message: 'Write the question.' },
    ]);
    const problems = screen.getByRole('region', { name: 'Problems to fix' });

    await fireEvent.click(within(problems).getByRole('button', { name: 'Fix: The stage "Phone screen"' }));
    const stageSheet = await screen.findByRole('dialog', { name: 'Phone screen' });
    expect(within(stageSheet).getByRole('textbox', { name: 'Name' })).toHaveAttribute('aria-invalid', 'true');
    await fireEvent.click(within(stageSheet).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Phone screen' })).toBeNull());

    await fireEvent.click(within(problems).getByRole('button', { name: /^Fix: The automation / }));
    const sheet = await screen.findByRole('dialog', { name: 'Tag screened' });
    await waitFor(() => expect(sheet).toContainElement(document.activeElement as HTMLElement));
    expect(within(sheet).getByRole('textbox', { name: 'Name' })).toHaveAttribute('aria-invalid', 'true');
    await fireEvent.keyDown(sheet, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tag screened' })).toBeNull());

    await fireEvent.click(within(problems).getByRole('button', { name: 'Fix: The question "Do you have the right to work here?"' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Forms' })).toHaveAttribute('aria-selected', 'true'));
  });

  it('puts a Fix button beside the Needs fixes badge, which stays a badge, and takes the focus to the first Fix', async () => {
    renderViews('editor', 'pipeline', [{ path: 'stages[1].name', message: 'Give the stage a name.' }]);
    render(ValidationBadge, { props: { errors: [{ path: 'stages[1].name', message: 'Give the stage a name.' }] } });

    // Badges are never clickable (principle 4).
    expect(screen.queryByRole('button', { name: 'Needs fixes' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Fix 1 thing' }));

    expect(document.activeElement).toHaveAccessibleName('Fix: The stage "Phone screen"');
  });

  it('has no problems panel when the workflow is valid, and none on the Test tab, which shows its own notice', () => {
    const valid = renderViews('editor');

    expect(screen.queryByRole('region', { name: 'Problems to fix' })).toBeNull();
    valid.unmount();

    renderViews('editor', 'test', [{ path: 'stages[1].name', message: 'Give the stage a name.' }]);
    expect(screen.queryByRole('region', { name: 'Problems to fix' })).toBeNull();
  });

  it('edits stages as cards that reorder with a grip that says left and right, leaving out moves past either end (A7)', async () => {
    const { container } = renderViews('editor');

    const stages = screen.getByRole('region', { name: 'Stages' });
    const cards = () => within(stages).getAllByRole('group', { name: /^Stage / }).map((card) => card.getAttribute('aria-label'));
    expect(cards()).toEqual(['Stage 1: Applied', 'Stage 2: Phone screen']);
    expect(within(within(stages).getByRole('region', { name: 'Ends' })).getAllByRole('button').map((end) => end.textContent?.trim())).toEqual([
      'Hired',
      'Not progressing',
    ]);
    // The time limit is in the stage's sheet, not on the card, and a card is no panel inside the panel (S4).
    expect(within(stages).queryByRole('spinbutton')).toBeNull();
    expect(within(stages).getByRole('group', { name: 'Stage 2: Phone screen' })).toHaveTextContent('Respond within 3 days');
    expect(within(within(stages).getByRole('group', { name: 'Stage 2: Phone screen' })).getByRole('button', { name: '1 automation at Phone screen' })).toBeInTheDocument();
    expect(stages.querySelectorAll('[data-slot="panel"]')).toHaveLength(0);
    // The old panel of automations is gone: they are counted on their stage and listed under Automations.
    expect(screen.queryByRole('region', { name: 'Workflow automations' })).toBeNull();

    await fireEvent.click(within(stages).getByRole('button', { name: 'Reorder Applied' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent?.trim())).toEqual(['Move right', 'Move to end']);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Move right' }));
    expect(cards()).toEqual(['Stage 1: Phone screen', 'Stage 2: Applied']);

    await fireEvent.click(within(stages).getByRole('button', { name: 'Reorder Applied' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent?.trim())).toEqual(['Move left', 'Move to start']);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Move to start' }));
    // The stages that end a candidacy keep their place after the open ones.
    expect(cards()).toEqual(['Stage 1: Applied', 'Stage 2: Phone screen']);
    expect(screen.getByTestId('draft')).toHaveTextContent('"stages":[{"id":"applied"');

    await expectNoAxeViolations(container);
  });

  it('adds a library form, sends it when they enter a stage, reads its questions, replaces it and removes it with its automation', async () => {
    const formId = '01a157d4-0000-7000-8000-00000000f001';
    const referencesId = '01a157d4-0000-7000-8000-00000000f002';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        apiStub({
          'GET /v1/form-templates': () =>
            Response.json({
              forms: [
                { id: formId, name: 'Screening questionnaire', kind: 'Standard', questions: 1, latestPublishedVersion: 1, draftVersion: null, lastUpdated: { at: null, by: null }, archived: false },
                { id: referencesId, name: 'References', kind: 'Standard', questions: 2, latestPublishedVersion: 3, draftVersion: null, lastUpdated: { at: null, by: null }, archived: false },
                { id: 'clash', name: 'Right to work again', kind: 'Standard', questions: 1, latestPublishedVersion: 1, draftVersion: null, lastUpdated: { at: null, by: null }, archived: false },
              ],
              equalityMonitoringEnabled: false,
            }),
          [`GET /v1/form-templates/${formId}/versions/1`]: () =>
            Response.json({
              formTemplateId: formId,
              version: 1,
              status: 'Published',
              kind: 'Standard',
              content: { name: 'Screening questionnaire', questions: [{ id: 'q_notice', type: 'ShortText', label: 'How much notice do you give?', required: false }] },
              createdAt: '2026-11-20T09:00:00Z',
              publishedAt: '2026-11-20T09:00:00Z',
            }),
          [`GET /v1/form-templates/${referencesId}/versions/3`]: () =>
            Response.json({
              formTemplateId: referencesId,
              version: 3,
              status: 'Published',
              kind: 'Standard',
              content: {
                name: 'References',
                questions: [
                  { id: 'q_who', type: 'ShortText', label: 'Who can we ask?', required: true },
                  { id: 'q_when', type: 'ShortText', label: 'When can we ask them?', required: false },
                ],
              },
              createdAt: '2026-11-20T09:00:00Z',
              publishedAt: '2026-11-20T09:00:00Z',
            }),
          'GET /v1/form-templates/clash/versions/1': () =>
            Response.json({
              formTemplateId: 'clash',
              version: 1,
              status: 'Published',
              kind: 'Standard',
              content: { name: 'Right to work again', questions: [{ id: 'right_to_work', type: 'YesNo', label: 'Right to work?', required: false }] },
              createdAt: '2026-11-20T09:00:00Z',
              publishedAt: '2026-11-20T09:00:00Z',
            }),
        }),
      ),
    );
    const { container } = render(WithQueryClient, {
      props: {
        component: WorkflowHarness,
        props: { workflow: structuredClone(workflow), errors: [], mode: 'editor', tab: 'forms', aiUse: { policy: 'NotAllowed', href: '/verification/checks' } },
      },
    });
    const pane = screen.getByRole('tabpanel', { name: 'Forms' });
    const forms = within(pane).getByRole('group', { name: 'Forms' });
    const apply = within(forms).getByRole('button', { name: /Application form/ });
    expect(apply).toHaveAttribute('aria-pressed', 'true');
    expect(apply).toHaveTextContent('When they apply');
    expect(apply).toHaveTextContent('1 question');

    // Its panel is like every other form's, with a moment that is fixed and says so; it has no menu, so no remove or replace.
    const applyPanel = within(pane).getByRole('region', { name: 'Application form' });
    expect(applyPanel).toHaveTextContent("When it's sent");
    expect(applyPanel.querySelector('[data-apply-moment]')).toHaveTextContent('When they apply Fixed for the application form.');
    expect(controls(applyPanel)).toHaveLength(0);
    expect(within(forms).queryByRole('button', { name: /^Actions for / })).toBeNull();

    // The AI-use question is locked: ScreenHire asks it, and the policy is the organization's.
    expect(pane.querySelector('[data-ai-use-row]')).toHaveTextContent('AI use. Asked by ScreenHire. Policy: Not allowed.');
    expect(within(pane).getByRole('link', { name: 'Change policy' })).toHaveAttribute('href', '/verification/checks');

    // New form offers the library's published forms; one whose question id another form here asks cannot be added.
    await fireEvent.click(within(forms).getByRole('button', { name: 'New form' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add a form' });
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Add Screening questionnaire' })).toBeEnabled());
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Add Right to work again' })).toBeDisabled());
    expect(sheet).toHaveTextContent('Another form here already asks "Right to work?". Change one of them in the library first.');
    await fireEvent.click(within(sheet).getByRole('button', { name: 'Add Screening questionnaire' }));

    const added = await within(forms).findByRole('button', { name: /^Screening questionnaire/ });
    expect(added).toHaveAttribute('aria-pressed', 'true');
    expect(added).toHaveTextContent('By hand only');

    // Where its questions come from is beside its name, and how it is sent is one press away.
    const formPanel = within(pane).getByRole('region', { name: 'Screening questionnaire' });
    expect(formPanel).toHaveTextContent('Library form, version 1');
    expect(pane).not.toHaveTextContent('Send it from a candidate');
    await fireEvent.click(within(formPanel).getByRole('button', { name: "About when it's sent" }));
    expect(await screen.findByText("Send it from a candidate's page, on their Application tab.")).toBeInTheDocument();
    await fireEvent.keyDown(document.body, { key: 'Escape' });

    // When it is sent is the form's own choice, and it writes the automation behind it.
    await fireEvent.change(within(pane).getByRole('combobox', { name: "When it's sent" }), { target: { value: 'stage' } });
    expect(added).toHaveTextContent('Entering Phone screen');
    expect(within(pane).getByRole('combobox', { name: 'Stage' })).toHaveValue('phone-screen');
    expect(pane).not.toHaveTextContent('We add the email automation for you.');
    expect(screen.getByTestId('draft')).toHaveTextContent('"trigger":{"type":"StageEntered","stageId":"phone-screen"},"conditions":null,"actions":[{"type":"SendQuestionnaire","questionnaireId":"screening_questionnaire"}]');

    // Its questions read here and change in the library, so every template that uses it can take the change.
    const questions = within(pane).getByRole('region', { name: 'Questions' });
    expect(controls(questions)).toHaveLength(0);
    expect(questions).toHaveTextContent('How much notice do you give?');
    expect(within(questions).getByRole('link', { name: 'Edit' })).toHaveAttribute('href', `/templates/forms/${formId}`);
    expect(pane.querySelector('[data-ai-use-row]')).toBeNull();
    await expectNoAxeViolations(container);

    // Replacing it, from its card's menu, offers the library's other forms, swaps the questions and keeps when it is sent.
    async function chooseOnCard(form: string, item: string) {
      await fireEvent.pointerDown(within(forms).getByRole('button', { name: `Actions for ${form}` }), { button: 0, pointerType: 'mouse' });
      await fireEvent.click(await screen.findByRole('menuitem', { name: item }));
    }
    await fireEvent.click(apply);
    await chooseOnCard('Screening questionnaire', 'Replace with another form');
    const swap = await screen.findByRole('dialog', { name: 'Replace Screening questionnaire' });
    expect(swap).toHaveTextContent('It keeps when the form is sent: Entering Phone screen.');
    expect(within(swap).queryByRole('button', { name: 'Use Screening questionnaire' })).toBeNull();
    expect(within(swap).queryByRole('button', { name: 'Build a new form' })).toBeNull();
    await waitFor(() => expect(within(swap).getByRole('button', { name: 'Use References' })).toBeEnabled());
    await fireEvent.click(within(swap).getByRole('button', { name: 'Use References' }));
    const references = await within(forms).findByRole('button', { name: /^References/ });
    expect(references).toHaveAttribute('aria-pressed', 'true');
    expect(references).toHaveTextContent('Entering Phone screen');
    expect(within(pane).getByRole('region', { name: 'References' })).toHaveTextContent('Library form, version 3');
    expect(within(pane).getByRole('region', { name: 'Questions' })).toHaveTextContent('Who can we ask?');
    expect(screen.getByTestId('draft')).toHaveTextContent('"actions":[{"type":"SendQuestionnaire","questionnaireId":"screening_questionnaire"}]');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Removing it, from the same menu, takes the automation that emails it, and says so first. The focus goes to the card left.
    await chooseOnCard('References', 'Remove form');
    const dialog = await screen.findByRole('dialog', { name: /Remove References/ });
    expect(dialog).toHaveTextContent('This also removes Email the form when they enter Phone screen.');
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Remove form' }));
    await waitFor(() => expect(within(forms).queryByRole('button', { name: /References/ })).toBeNull());
    expect(apply).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(apply).toHaveFocus());
    vi.unstubAllGlobals();
  });

  it("edits a job's own older form, which copies no library form, in the form builder, with no File kind", async () => {
    const own: HiringWorkflow = {
      ...structuredClone(workflow),
      followUpQuestionnaires: [{ id: 'availability', name: 'Availability', questions: [{ id: 'start', type: 'ShortText', label: 'When could you start?' }] }],
    };
    render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: own, errors: [], mode: 'editor', tab: 'forms' } } });
    const pane = screen.getByRole('tabpanel', { name: 'Forms' });
    await fireEvent.click(within(within(pane).getByRole('group', { name: 'Forms' })).getByRole('button', { name: /^Availability/ }));

    const formPanel = within(pane).getByRole('region', { name: 'Form' });
    expect(within(formPanel).getByRole('textbox', { name: 'Name' })).toHaveValue('Availability');
    const questions = within(pane).getByRole('region', { name: 'Questions' });
    expect(within(questions).getByRole('button', { name: /^Edit question 1: When could you start\? / })).toBeInTheDocument();

    // A follow-up's page takes no uploads, so its answer menu has no File.
    await fireEvent.pointerDown(within(questions).getByRole('button', { name: 'Add a question' }), { button: 0, pointerType: 'mouse' });
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: 'File' })).toBeNull();
  });

  it('shows the apply form as the candidate sees it, ending in the AI-use question under the policy', async () => {
    render(WithQueryClient, {
      props: { component: WorkflowHarness, props: { workflow: structuredClone(workflow), errors: [], mode: 'editor', tab: 'forms', aiUse: { policy: 'Allowed' } } },
    });
    const pane = screen.getByRole('tabpanel', { name: 'Forms' });
    await fireEvent.click(within(pane).getByRole('button', { name: 'Preview' }));

    const shown = within(pane.querySelector<HTMLElement>('[data-preview-pane]')!);
    // The AI-use question is on the last step, the review.
    while (shown.queryByRole('button', { name: 'Next' })) await fireEvent.click(shown.getByRole('button', { name: 'Next' }));
    expect(shown.getByRole('group', { name: /Did you use AI tools for this application\? \(optional\)/ })).toBeInTheDocument();
  });

  it('says a form no automation sends goes only when sent by hand', () => {
    const unsent: HiringWorkflow = {
      ...structuredClone(workflow),
      automations: [],
      followUpQuestionnaires: [{ id: 'references', name: 'References', questions: [{ id: 'who', type: 'ShortText', label: 'Who can we ask?' }] }],
    };
    render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: unsent, errors: [], mode: 'editor', tab: 'forms' } } });
    const pane = screen.getByRole('tabpanel', { name: 'Forms' });

    expect(within(within(pane).getByRole('group', { name: 'Forms' })).getByRole('button', { name: /^References/ })).toHaveTextContent('By hand only');
  });

  it("opens a stage's form on the Forms tab with its card chosen, from the stage's questions list", async () => {
    const sent: HiringWorkflow = {
      ...structuredClone(workflow),
      followUpQuestionnaires: [{ id: 'availability', name: 'Availability', questions: [{ id: 'start', type: 'ShortText', label: 'When could you start?' }] }],
      automations: [
        ...structuredClone(workflow.automations),
        { id: 'send-availability', name: '', trigger: { type: 'StageEntered', stageId: 'phone-screen' }, conditions: null, actions: [{ type: 'SendQuestionnaire', questionnaireId: 'availability' }] },
      ],
    };
    render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: sent, errors: [], mode: 'editor', tab: 'pipeline' } } });

    const card = within(screen.getByRole('region', { name: 'Stages' })).getByRole('group', { name: 'Stage 2: Phone screen' });
    await fireEvent.click(within(card).getByRole('button', { name: '1 question at Phone screen' }));
    await fireEvent.click(within(await screen.findByRole('dialog', { name: '1 question at Phone screen' })).getByRole('link', { name: 'Availability' }));

    await waitFor(() => expect(screen.getByRole('tab', { name: 'Forms' })).toHaveAttribute('aria-selected', 'true'));
    const forms = within(screen.getByRole('tabpanel', { name: 'Forms' })).getByRole('group', { name: 'Forms' });
    expect(within(forms).getByRole('button', { name: /^Availability/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(forms).getByRole('button', { name: /^Application form/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('offers Send a form and the form trigger only with a follow-up to name', async () => {
    const followUp: HiringWorkflow = {
      ...workflow,
      followUpQuestionnaires: [{ id: 'availability', name: 'Availability', questions: [{ id: 'start', type: 'ShortText', label: 'When could you start?' }] }],
    };
    const view = render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: structuredClone(workflow), errors: [], mode: 'editor' } } });
    let sheet = await writeOwnAsRules('Phone screen');
    expect(within(sheet).queryByRole('option', { name: 'Send a form' })).toBeNull();
    view.unmount();

    render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: followUp, errors: [], mode: 'editor' } } });
    sheet = await writeOwnAsRules('Phone screen');
    await addAction(sheet, 'Send a form');
    expect((within(sheet).getByRole('combobox', { name: 'Form' }) as HTMLSelectElement).value).toBe('availability');

    const trigger = within(sheet).getByRole('combobox', { name: 'Trigger' });
    await fireEvent.change(trigger, { target: { value: 'QuestionnaireCompleted' } });
    const pickers = within(sheet).getAllByRole('combobox', { name: 'Form' });
    expect(within(pickers[0]!).getByRole('option', { name: 'Any form' })).toBeInTheDocument();
    expect((pickers[0] as HTMLSelectElement).value).toBe('availability');
  });

  // A passed time limit measures the team's delay, so the form offers only reminders for it (workflow-engine.md section 8).
  it("offers a stage's time limit as a trigger, on stages that have one, with only the reminder actions", async () => {
    renderViews('editor');
    const sheet = await writeOwnAsRules('Phone screen');
    await vi.waitFor(() => expect(sheet).toContainElement(document.activeElement as HTMLElement));
    const options = (select: HTMLElement) => within(select).getAllByRole('option').map((option) => option.textContent?.trim());
    await addAction(sheet, 'Assign a reviewer');

    expect(options(within(sheet).getByRole('combobox', { name: 'Action 1' }))).toContain('Queue for rejection review');
    await fireEvent.change(within(sheet).getByRole('combobox', { name: 'Trigger' }), { target: { value: 'SlaBreached' } });

    const stage = within(sheet).getByRole('combobox', { name: 'Stage' }) as HTMLSelectElement;
    expect(options(stage)).toEqual(['Any stage with a time limit', 'Phone screen']);
    expect(stage.value).toBe('phone-screen');
    expect(options(within(sheet).getByRole('combobox', { name: 'Action 1' }))).toEqual(['Add a tag', 'Assign a reviewer', 'Notify the team', 'Create a task']);
  });

  // F6: a message sits under the field it is about, and the action's own list keeps only what no field holds.
  it("shows an interview field's message under that field and the action's own message under the action", async () => {
    const withInterview = structuredClone(workflow);
    withInterview.automations![0]!.actions = [
      { type: 'ScheduleInterview', interviewerUserIds: [], interviewMinutes: 45, interviewWindowDays: 0, interviewTimeZone: 'Europe/London' },
    ];
    const errors: DefinitionError[] = [
      { path: 'automations[0].actions[0].interviewWindowDays', message: 'Give the candidate 1 to 60 days.' },
      { path: 'automations[0].actions[0]', message: 'Offering an interview is not allowed here.' },
    ];
    render(WithQueryClient, { props: { component: WorkflowHarness, props: { workflow: withInterview, errors, mode: 'editor', tab: 'automations' } } });
    await fireEvent.click(within(screen.getByRole('tabpanel', { name: 'Automations' })).getByRole('button', { name: (name) => name.includes('Then action 1 in Tag screened') }));
    const sheet = await screen.findByRole('dialog', { name: 'Tag screened' });
    await fireEvent.click(within(sheet).getByRole('tab', { name: 'Rules' }));

    const days = within(sheet).getByRole('spinbutton', { name: 'Days to choose' });
    const described = (control: HTMLElement) => control.getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent?.trim());
    expect(days).toHaveAttribute('aria-invalid', 'true');
    expect(described(days)).toEqual(['Give the candidate 1 to 60 days.']);
    const action = within(sheet).getByRole('combobox', { name: 'Action 1' });
    expect(described(action)).toEqual(['Offering an interview is not allowed here.']);
  });

  it('gives a review stage a scorecard from the library in a sheet, and an end stage none', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        apiStub({
          'GET /v1/scorecard-templates': () =>
            Response.json([
              { id: 'phone-screen', name: 'Phone screen', builtIn: true, questions: 2, ratingQuestions: 2, lastUpdated: { at: null, by: 'ScreenHire' } },
              { id: '01a157d4-0000-7000-8000-0000000005c1', name: 'Technical interview', builtIn: false, questions: 1, ratingQuestions: 1, lastUpdated: { at: null, by: null } },
            ]),
          'GET /v1/scorecard-templates/phone-screen': () =>
            Response.json({
              id: 'phone-screen',
              name: 'Phone screen',
              builtIn: true,
              copiedFrom: null,
              questions: [
                { id: 'role_requirements', type: 'Rating5', label: "Meets the role's requirements", required: false },
                { id: 'notes', type: 'LongText', label: 'Notes', required: false },
              ],
              lastUpdated: { at: null, by: 'ScreenHire' },
            }),
        }),
      ),
    );
    const { container } = renderViews('editor');
    const stages = screen.getByRole('region', { name: 'Stages' });

    // A stage that ends the application has no scorecard: its button opens a sheet without one (A3).
    await fireEvent.click(within(stages).getByRole('button', { name: /^Edit Hired/ }));
    const hired = await screen.findByRole('dialog', { name: 'Hired' });
    expect(within(hired).queryByRole('region', { name: 'Scorecard' })).toBeNull();
    await fireEvent.click(within(hired).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await chooseScorecard('Phone screen');
    const sheet = await screen.findByRole('dialog', { name: 'Scorecard: Phone screen' });
    const picker = within(sheet).getByRole('combobox', { name: 'Scorecard' });
    await within(sheet).findByRole('option', { name: 'Technical interview' });
    expect(sheet).toHaveTextContent('No scorecard: reviewers record no decision in Phone screen.');

    await fireEvent.change(picker, { target: { value: 'phone-screen' } });
    const questions = await within(sheet).findByRole('list', { name: 'Questions' });
    expect(within(questions).getAllByRole('listitem').map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      "Meets the role's requirements Rating, 1 to 5",
      'Notes Long text',
    ]);
    // The stage's card has a Scorecard chip that opens the sheet again.
    expect(within(within(stages).getByRole('group', { name: 'Stage 2: Phone screen' })).getByRole('button', { name: 'Scorecard' })).toBeInTheDocument();
    await expectNoAxeViolations(container);
    vi.unstubAllGlobals();
  });

  it('removes a stage from its sheet without a confirm, and puts the focus on the card left in its place', async () => {
    renderViews('editor');
    const stages = screen.getByRole('region', { name: 'Stages' });
    await fireEvent.click(within(stages).getByRole('button', { name: 'Phone screen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Phone screen' });
    // jsdom has no Web Animations, and a card leaving the list's `animate:flip` asks for its running ones (as in form-builder.test.ts).
    Element.prototype.getAnimations = () => [];
    try {
      await fireEvent.pointerDown(within(sheet).getByRole('button', { name: 'More for Phone screen' }), { button: 0, pointerType: 'mouse' });
      await fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove stage' }));
      await vi.waitFor(() => expect(within(stages).queryByRole('group', { name: /Phone screen/ })).toBeNull());
      // The card that opened the sheet left with the stage, and it was the last, so the last card left takes the focus.
      await vi.waitFor(() => expect(within(stages).getByRole('button', { name: 'Applied' })).toHaveFocus());
    } finally {
      delete (Element.prototype as Partial<Element>).getAnimations;
    }
  });

  it('puts the focus on the end left in its place when a stage that ends the candidacy is removed', async () => {
    renderViews('editor');
    const stages = screen.getByRole('region', { name: 'Stages' });
    await fireEvent.click(within(stages).getByRole('button', { name: 'Edit Hired' }));
    const sheet = await screen.findByRole('dialog', { name: 'Hired' });
    await fireEvent.pointerDown(within(sheet).getByRole('button', { name: 'More for Hired' }), { button: 0, pointerType: 'mouse' });
    await fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove stage' }));
    await vi.waitFor(() => expect(within(stages).getByRole('button', { name: 'Edit Not progressing' })).toHaveFocus());
    expect(within(stages).queryByRole('button', { name: 'Edit Hired' })).toBeNull();
  });

  it("goes to the Automations tab from the link in a stage's sheet, with the focus on that tab", async () => {
    renderViews('editor');
    await fireEvent.click(within(screen.getByRole('region', { name: 'Stages' })).getByRole('button', { name: 'Phone screen' }));
    await fireEvent.click(within(await screen.findByRole('dialog', { name: 'Phone screen' })).getByRole('link', { name: 'Edit in Automations' }));
    await vi.waitFor(() => expect(screen.getByRole('tab', { name: 'Automations' })).toHaveFocus());
    expect(screen.getByRole('tab', { name: 'Automations' })).toHaveAttribute('aria-selected', 'true');
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it("goes to the Automations tab from a card's automations chip: its one automation, or the stage's list of several", async () => {
    const { unmount } = renderViews('editor');
    const chip = (name: string) => within(screen.getByRole('region', { name: 'Stages' })).getByRole('button', { name });
    await fireEvent.click(chip('1 automation at Phone screen'));
    expect(await screen.findByRole('dialog', { name: 'Tag screened' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Automations', hidden: true })).toHaveAttribute('aria-selected', 'true');
    unmount();

    const tagged = workflow.automations[0]!;
    renderViews('editor', 'pipeline', [], { ...workflow, automations: [...workflow.automations, { ...tagged, id: 'tag-two', name: 'Tag again' }] });
    await fireEvent.click(chip('2 automations at Phone screen'));
    const lane = await screen.findByRole('dialog', { name: 'Automations: Phone screen' });
    expect(within(lane).getByRole('button', { name: /^Tag screened/ })).toBeInTheDocument();
    expect(within(lane).getByRole('button', { name: /^Tag again/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Automations', hidden: true })).toHaveAttribute('aria-selected', 'true');
  });

  it('says so, with a retry, when the scorecard library does not load', async () => {
    vi.stubGlobal('fetch', vi.fn(apiStub({ 'GET /v1/scorecard-templates': () => new Response(null, { status: 500 }) })));
    renderViews('editor');
    await chooseScorecard('Phone screen');
    const sheet = await screen.findByRole('dialog', { name: 'Scorecard: Phone screen' });

    expect(await within(sheet).findByRole('alert')).toHaveTextContent('Could not load the scorecard library');
    expect(within(sheet).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});

describe('try it in the builder', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens the stage chosen under Change something at the end of Try it, in the builder's own stage sheet", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        `${init?.method ?? 'GET'} ${String(input)}` === 'POST /v1/workflows/simulate' ? Response.json({ automations: [] }) : new Response(null, { status: 404 }),
      ),
    );
    renderViews('editor', 'test');
    const tab = screen.getByRole('tabpanel', { name: 'Try it' });

    await fireEvent.click(within(tab).getByRole('button', { name: /A good fit/ }));
    for (const next of ['Phone screen', 'Hired']) {
      await fireEvent.click(await within(tab).findByRole('button', { name: `Move Jordan to ${next}` }));
      await within(tab).findByRole('heading', { level: 3, name: next });
    }
    await fireEvent.click(within(tab).getByRole('button', { name: 'See the whole process' }));
    await fireEvent.pointerDown(await within(tab).findByRole('button', { name: 'Change something' }), { button: 0, pointerType: 'mouse' });
    await fireEvent.click(await screen.findByRole('menuitem', { name: 'Phone screen' }));

    expect(await screen.findByRole('dialog', { name: 'Phone screen' })).toBeInTheDocument();
  });
});

describe('workflow graph in the builder', () => {
  afterEach(() => vi.unstubAllGlobals());

  const graph = () => screen.getByRole('tabpanel', { name: 'Automations' });
  // A node is a button named by its own text: its heading, then its title, with the automation it belongs to spoken after the heading.
  const node = (text: string) => within(graph()).getByRole('button', { name: (name) => name.includes(text) });
  const lightOf = (element: HTMLElement) => element.closest('[data-state]')?.getAttribute('data-state');

  it('opens the recipes from New automation under a stage, and Write your own opens its sentence at the trigger', async () => {
    const { container } = renderViews('editor', 'automations');
    await expectNoAxeViolations(container);

    const control = node('New automation at Phone screen');
    expect(control).toHaveTextContent('New automation');
    await fireEvent.click(control);

    const recipes = await screen.findByRole('dialog', { name: 'Add an automation' });
    await fireEvent.click(within(recipes).getByRole('button', { name: 'Write your own' }));
    const sheet = await screen.findByRole('dialog', { name: 'When someone moves into Phone screen' });
    expect(within(sheet).getByRole('textbox', { name: 'Name' })).toHaveValue('When someone moves into Phone screen');
    await vi.waitFor(() => expect(within(sheet).getByRole('button', { name: 'Trigger: someone moves into' })).toHaveFocus());
    expect(within(sheet).getAllByRole('article')).toHaveLength(1);
    expect(within(sheet).getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(draft().automations.at(-1)).toMatchObject({ trigger: { type: 'StageEntered', stageId: 'phone-screen' }, conditions: null, actions: [] });
  });

  it("opens an action's sentence at that action when the whole node is pressed", async () => {
    renderViews('editor', 'automations');

    await fireEvent.click(node('Then action 1 in Tag screened'));

    const sheet = await screen.findByRole('dialog', { name: 'Tag screened' });
    await vi.waitFor(() => expect(within(sheet).getByRole('button', { name: 'Action 1: add the tag' })).toHaveFocus());
  });

  it("opens a stage's automations as rows when the stage is pressed", async () => {
    renderViews('editor', 'automations');

    await fireEvent.click(node('Stage Phone screen'));

    const sheet = await screen.findByRole('dialog', { name: 'Automations: Phone screen' });
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(1);
    expect(sheet).toHaveTextContent('Tag screened');
    await fireEvent.click(within(sheet).getByRole('button', { name: 'Add automation' }));
    expect(await screen.findByRole('dialog', { name: 'Add an automation' })).toBeInTheDocument();
  });

  it('adds a condition from the plus on the line: what to check is chosen first, then the sentence opens at its value', async () => {
    renderViews('editor', 'automations');

    await fireEvent.click(node('Add a condition to Tag screened'));
    expect(draft()).toEqual(workflow);
    await fireEvent.click(await screen.findByRole('option', { name: 'Do you have the right to work here?' }));

    const sheet = await screen.findByRole('dialog', { name: 'Tag screened' });
    await vi.waitFor(() => expect(within(sheet).getByRole('button', { name: /^Condition 1: value/ })).toHaveFocus());
    expect(node('If in Tag screened')).toBeInTheDocument();
    expect(within(graph()).queryByRole('button', { name: 'Add a condition to Tag screened' })).toBeNull();
  });

  it('adds a step from the plus at the end: a menu of the kinds, never a placeholder, and the sentence opens at its first blank', async () => {
    renderViews('editor', 'automations');

    await fireEvent.click(node('Add a step to Tag screened'));
    expect(await screen.findByRole('dialog', { name: 'Add a step to Tag screened' })).toBeInTheDocument();
    const kinds = (await screen.findAllByRole('option')).map((option) => option.textContent?.trim());
    expect(kinds).toContain('Ask a teammate to review');
    expect(kinds).not.toContain('Turn them down');
    expect(draft()).toEqual(workflow);

    await fireEvent.click(screen.getByRole('option', { name: 'Tell the team' }));

    expect(await screen.findByRole('dialog', { name: 'Tag screened' })).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole('textbox', { name: 'Action 2: note' })).toHaveFocus());
    expect(draft().automations[0]!.actions).toEqual([{ type: 'AddTag', tag: 'screened' }, { type: 'NotifyTeam', note: '' }]);
    expect(node('Then action 2 in Tag screened')).toBeInTheDocument();
  });

  it('leaves no blank step when the one added is closed without its text', async () => {
    renderViews('editor', 'automations');
    await fireEvent.click(node('Add a step to Tag screened'));
    await fireEvent.click(await screen.findByRole('option', { name: 'Add a tag' }));
    const sheet = await screen.findByRole('dialog', { name: 'Tag screened' });
    await screen.findByRole('textbox', { name: 'Action 2: tag name' });

    await fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(draft().automations).toEqual(workflow.automations);
  });

  it('shows a validation problem on its node, as its form control does', () => {
    renderViews('editor', 'automations', [{ path: 'automations[0].actions[0].tag', message: 'Give the tag a name.' }]);

    const pressable = node('Then action 1 in Tag screened');
    expect(pressable).toHaveTextContent('Give the tag a name.');
    expect(pressable.querySelector('[data-problem-icon]')).not.toBeNull();
  });

  it("removes what a node stands for from its menu, named for a screen reader, and Undo brings it back", async () => {
    renderViews('editor', 'automations');
    const remove = async (menu: string, item: string) => {
      await fireEvent.pointerDown(node(menu), { button: 0, pointerType: 'mouse' });
      await fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(`^${item}`) }));
    };

    await remove('More for Tag screened', 'Remove automation');
    await waitFor(() => expect(draft().automations.map((automation) => automation.id)).toEqual(['notify']));
    // The menu's button left with its node, so the notice has the focus and Undo is the next key press.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(draft()).toEqual(workflow));

    await remove('More for step 1 of Tell the team', 'Remove this step');
    await waitFor(() => expect(draft().automations.map((automation) => automation.id)).toEqual(['tag-screen']));
    expect(screen.getByText('Removed "Tell the team" with its only step.')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(draft()).toEqual(workflow));
  });

  it('keeps the menu beside the node\'s button, never inside it, and after it, so the button is what the arrow keys land on', () => {
    renderViews('editor', 'automations');

    const menu = node('More for Tag screened');
    const wrapper = menu.closest('.svelte-flow__node')!;
    expect([...wrapper.querySelectorAll('button')]).toEqual([node('When Tag screened'), menu]);
    expect(menu.parentElement!.closest('button')).toBeNull();
    // A stage is removed on the Pipeline tab, so it has none here.
    expect(node('Stage Phone screen').closest('.svelte-flow__node')!.querySelectorAll('button')).toHaveLength(1);
  });

  it.each(['Delete', 'Backspace'])('removes the focused node with %s, and only the node itself', async (key) => {
    renderViews('editor', 'automations');
    const step = node('Then action 1 in Tag screened');
    await fireEvent.focusIn(node('More for step 1 of Tag screened'));
    await fireEvent.keyDown(node('More for step 1 of Tag screened'), { key });
    expect(draft()).toEqual(workflow);

    step.focus();
    await waitFor(() => expect(step.closest('.svelte-flow__node')).toHaveClass('selected'));
    await fireEvent.keyDown(step, { key });

    await waitFor(() => expect(draft().automations.map((automation) => automation.id)).toEqual(['notify']));
    await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(draft()).toEqual(workflow));
    await waitFor(() => expect(node('Then action 1 in Tag screened')).toHaveFocus());
  });

  it('removes nothing with Delete on a stage or a plus', async () => {
    renderViews('editor', 'automations');
    for (const name of ['Stage Phone screen', 'New automation at Phone screen', 'Add a step to Tag screened']) {
      node(name).focus();
      await fireEvent.keyDown(node(name), { key: 'Delete' });
    }

    expect(draft()).toEqual(workflow);
  });

  // The dashboard sets only .dark on <html>, so a canvas left to read the system scheme would be dark inside a light app.
  it("draws the canvas in the theme the person chose, not the operating system's", async () => {
    const chosen = preferences.themeChoice;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('dark'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }));
    try {
      preferences.setThemeChoice('light');
      renderViews('editor', 'automations');
      const canvas = document.querySelector<HTMLElement>('.svelte-flow')!;
      expect(canvas).toHaveClass('light');
      expect(canvas).not.toHaveClass('dark');

      preferences.setThemeChoice('dark');
      await waitFor(() => expect(canvas).toHaveClass('dark'));
    } finally {
      preferences.setThemeChoice(chosen);
      vi.unstubAllGlobals();
    }
  });

  it('pans to a node the keyboard focuses out of view, and leaves one a press focuses where it is, so its click lands', async () => {
    renderViews('editor', 'automations');
    const viewport = document.querySelector<HTMLElement>('.svelte-flow__viewport')!;
    const step = node('Then action 1 in Tag screened');
    // jsdom lays nothing out: the node is half past the canvas's edge.
    const box = (left: number, right: number) => ({ left, right, top: 0, bottom: 40, width: right - left, height: 40, x: left, y: 0 }) as DOMRect;
    document.querySelector<HTMLElement>('.svelte-flow')!.getBoundingClientRect = () => box(0, 800);
    step.closest<HTMLElement>('.svelte-flow__node')!.getBoundingClientRect = () => box(720, 880);
    const before = viewport.style.transform;

    await fireEvent.pointerDown(step);
    step.focus();
    await fireEvent.pointerUp(step);
    await new Promise(requestAnimationFrame);
    expect(viewport.style.transform).toBe(before);

    step.blur();
    step.focus();
    await waitFor(() => expect(viewport.style.transform).not.toBe(before));
  });

  it('moves between nodes with the arrow keys, down an automation and across to the next column', async () => {
    renderViews('editor', 'automations');
    const first = node('Stage Applied');
    first.focus();

    await fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(node('Stage Phone screen')).toHaveFocus();
    await fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(node('New automation at Phone screen')).toHaveFocus();
    await fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(node('When Tag screened')).toHaveFocus();
    await fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(node('Add a condition to Tag screened')).toHaveFocus();
    await fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(first).toHaveFocus();
  });

  it("lights a node's path when it has the pointer or the focus, and quietens the rest", async () => {
    renderViews('editor', 'automations');
    const wrapper = (name: string) => node(name).closest<HTMLElement>('.svelte-flow__node')!;

    expect(lightOf(node('When Tag screened'))).toBe('rest');
    await fireEvent.pointerEnter(wrapper('When Tag screened'));
    expect(lightOf(node('Then action 1 in Tag screened'))).toBe('lit');
    expect(lightOf(node('Stage Phone screen'))).toBe('lit');
    expect(lightOf(node('When, off Tell the team'))).toBe('quiet');
    await fireEvent.pointerLeave(wrapper('When Tag screened'));
    expect(lightOf(node('When, off Tell the team'))).toBe('rest');

    node('When, off Tell the team').focus();
    await vi.waitFor(() => expect(lightOf(node('When, off Tell the team'))).toBe('lit'));
    expect(lightOf(node('When Tag screened'))).toBe('quiet');
  });

  it('uses no motion that reduced motion would not turn off', () => {
    renderViews('editor', 'automations');

    const motion = Array.from(graph().querySelectorAll('[data-node-kind] [class], [data-node-kind]'))
      .flatMap((element) => (element.getAttribute('class') ?? '').split(/\s+/))
      .filter((token) => /(^|:)(transition|duration|animate|ease)/.test(token) && token !== 'transition-none' && !token.startsWith('motion-safe:'));
    expect(motion).toEqual([]);
  });

  it('says what to do in an empty workflow, with one action that adds the first automation', async () => {
    renderViews('editor', 'automations', [], { ...workflow, automations: [] });

    expect(graph()).toHaveTextContent('No automations yet');
    expect(within(graph()).queryByRole('button', { name: /^New automation/ })).toBeNull();
    // The map's own button says it once: the panel's header has none while the map is empty (W7).
    expect(within(screen.getByRole('region', { name: 'Stages and automations' })).getAllByRole('button', { name: /^Add (an )?automation$/ })).toHaveLength(1);
    await fireEvent.click(within(graph()).getByRole('button', { name: 'Add an automation' }));

    expect(await screen.findByRole('dialog', { name: 'Add an automation' })).toBeInTheDocument();
  });

  it('gives a node that cannot be pressed the focus ring too: it is still a tab stop', () => {
    renderViews('summary', 'automations');

    const box = within(screen.getByRole('tabpanel', { name: 'Automations' })).getByRole('group', { name: 'When: Tag screened' });
    expect(box).toHaveAttribute('tabindex', '0');
    expect(box.className).toContain('focus-visible:ring-2');
  });

  it('draws no map on a phone: the tab is the list, which edits through the same sheets', async () => {
    stubViewport(390);
    renderViews('editor', 'automations');

    const panel = within(graph());
    expect(panel.queryByRole('group', { name: 'View' })).toBeNull();
    expect(panel.queryByRole('group', { name: /^When/ })).toBeNull();
    expect(graph()).not.toHaveTextContent('graph is for reading');
    const rows = panel.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Tell the team, off');
    await fireEvent.click(within(rows[1]!).getByRole('button', { name: /^Tag screened/ }));
    expect(await screen.findByRole('dialog', { name: 'Tag screened' })).toBeInTheDocument();
  });

  it('switches between the list and the map on a wider screen, the map first', async () => {
    stubViewport(1440);
    renderViews('editor', 'automations');

    const views = within(graph()).getByRole('group', { name: 'View' });
    expect(within(views).getByRole('button', { name: 'Map' })).toHaveAttribute('aria-pressed', 'true');
    expect(node('When Tag screened')).toBeInTheDocument();

    await fireEvent.click(within(views).getByRole('button', { name: 'List' }));
    expect(within(graph()).queryByRole('button', { name: (name) => name.includes('When Tag screened') })).toBeNull();
    expect(within(graph()).getAllByRole('listitem')).toHaveLength(2);

    await fireEvent.click(within(views).getByRole('button', { name: 'Map' }));
    expect(node('When Tag screened')).toBeInTheDocument();
  });

  it('reads the list without buttons where the workflow only reads', async () => {
    stubViewport(390);
    renderViews('summary', 'automations');

    expect(within(graph()).getAllByRole('listitem')).toHaveLength(2);
    expect(within(graph()).queryByRole('button')).toBeNull();
  });
});
