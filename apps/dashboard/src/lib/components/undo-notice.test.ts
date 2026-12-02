import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoAxeViolations } from '../../test-support/axe.js';
import { UndoOffer } from '../undo.svelte.js';
import UndoNotice from './undo-notice.svelte';

describe('undo notice', () => {
  it('is an empty live region until there is something to undo', async () => {
    render(UndoNotice, { props: { offer: new UndoOffer() } });

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('says what was done, with an Undo button that reverses it and goes', async () => {
    const offer = new UndoOffer();
    const undo = vi.fn(async () => null);
    render(UndoNotice, { props: { offer } });

    offer.offer('Deleted "Weekly".', undo);
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Deleted "Weekly".');
    await expectNoAxeViolations();

    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    expect(undo).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
  });

  // The card's clock and the focus the notice gives Undo are both timers. On real time a busy machine could let the card
  // go before a test had pointed at it or focused it, so these tests fake setTimeout and move the clock themselves, and
  // Svelte's tick() renders each change. vi.waitFor would move a fake clock on every check, so they do not use it.
  describe('the clock', () => {
    const time = 250;
    const shortOffer = () => new UndoOffer(time);
    const undoButton = () => screen.queryByRole('button', { name: 'Undo' });

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    async function offered() {
      const offer = shortOffer();
      render(UndoNotice, { props: { offer } });
      offer.offer('Deleted "Weekly".', async () => null);
      await tick();
      return { offer, button: undoButton()! };
    }

    // The notice gives Undo the focus a moment after the card appears.
    async function focusGiven(button: HTMLElement) {
      vi.advanceTimersByTime(50);
      await tick();
      expect(button).toHaveFocus();
    }

    async function pass(milliseconds: number) {
      vi.advanceTimersByTime(milliseconds);
      await tick();
    }

    it('runs while Undo holds the focus it was given, so the card goes for someone who does nothing', async () => {
      const { button } = await offered();
      await focusGiven(button);

      await pass(time);

      expect(undoButton()).toBeNull();
    });

    it('moves focus to the page title when the focused Undo leaves with the card', async () => {
      const title = document.createElement('h1');
      title.tabIndex = -1;
      document.body.append(title);
      try {
        const { button } = await offered();
        await focusGiven(button);

        await pass(time);
        // The title takes the focus a moment after the card goes.
        await pass(0);

        expect(title).toHaveFocus();
      } finally {
        title.remove();
      }
    });

    it('waits while the pointer is on the card, and starts again when it leaves', async () => {
      const { button } = await offered();
      const card = button.closest<HTMLElement>('[data-undo-notice]')!;

      await fireEvent.pointerEnter(card);
      await pass(time * 4);
      expect(undoButton()).toBeInTheDocument();

      await fireEvent.pointerLeave(card);
      await pass(time);
      expect(undoButton()).toBeNull();
    });

    it('waits once the person moves focus to the card themselves', async () => {
      const { button } = await offered();
      await focusGiven(button);

      button.blur();
      button.focus();
      await pass(time * 4);

      expect(undoButton()).toBeInTheDocument();
    });
  });

  it('closes on Escape', async () => {
    const offer = new UndoOffer();
    render(UndoNotice, { props: { offer } });
    offer.offer('Deleted "Weekly".', async () => null);

    await fireEvent.keyDown(await screen.findByRole('button', { name: 'Undo' }), { key: 'Escape' });

    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull());
  });

  it('says why Undo failed', async () => {
    const offer = new UndoOffer();
    render(UndoNotice, { props: { offer } });
    offer.offer('Deleted "Weekly".', async () => 'Another view now has this name.');

    await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('Another view now has this name.')).toBeInTheDocument();
  });
});
