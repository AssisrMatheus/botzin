// spec: docs/specs/ui/classic-menu.md#onboarding
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { render, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, mock, test } from 'bun:test';

import { sample } from './OnboardingScreen.cases.tsx';
import { OnboardingScreen } from './OnboardingScreen.tsx';

test('renders the heading, both experience cards, thumbnails, settings lists and select buttons', async () => {
  const view = render(() => <OnboardingScreen {...sample} />);
  expect(
    view.getByRole('heading', { level: 1, name: sample.heading })
  ).toBeInTheDocument();
  expect(
    view.getByRole('heading', { level: 2, name: 'Classic' })
  ).toBeInTheDocument();
  expect(
    view.getByRole('heading', { level: 2, name: 'Modern' })
  ).toBeInTheDocument();
  expect(
    view.getByAltText('Preview of the Classic rendering experience')
  ).toBeInTheDocument();
  expect(
    view.getByAltText('Preview of the Modern rendering experience')
  ).toBeInTheDocument();
  expect(view.getAllByRole('list')).toHaveLength(2);
  const classicButton = view.getByRole('button', { name: 'Choose Classic' });
  const modernButton = view.getByRole('button', { name: 'Choose Modern' });
  expect(classicButton).toHaveAttribute('data-onboarding-choice', 'classic');
  expect(modernButton).toHaveAttribute('data-onboarding-choice', 'modern');
  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(
      new URL('OnboardingScreen.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});

test('only the select buttons trigger onSelect; clicking a card body does nothing', async () => {
  const onSelect = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <OnboardingScreen {...sample} onSelect={onSelect} />
  ));
  await user.click(view.getByRole('heading', { level: 2, name: 'Classic' }));
  await user.click(
    view.getByAltText('Preview of the Modern rendering experience')
  );
  await user.click(view.getByText('Classic rendering preset'));
  expect(onSelect).not.toHaveBeenCalled();

  await user.click(view.getByRole('button', { name: 'Choose Classic' }));
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenLastCalledWith('classic');

  await user.click(view.getByRole('button', { name: 'Choose Modern' }));
  expect(onSelect).toHaveBeenCalledTimes(2);
  expect(onSelect).toHaveBeenLastCalledWith('modern');
});

test('both buttons are reachable by Tab and activated by Enter and Space', async () => {
  const onSelect = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <OnboardingScreen {...sample} onSelect={onSelect} />
  ));
  await user.tab();
  expect(view.getByRole('button', { name: 'Choose Classic' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenLastCalledWith('classic');

  await user.tab();
  expect(view.getByRole('button', { name: 'Choose Modern' })).toHaveFocus();
  await user.keyboard(' ');
  expect(onSelect).toHaveBeenCalledTimes(2);
  expect(onSelect).toHaveBeenLastCalledWith('modern');
});

test('busy disables both select buttons and ignores clicks', async () => {
  const onSelect = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <OnboardingScreen {...sample} busy onSelect={onSelect} />
  ));
  const classicButton = view.getByRole('button', { name: 'Choose Classic' });
  const modernButton = view.getByRole('button', { name: 'Choose Modern' });
  expect(classicButton).toBeDisabled();
  expect(modernButton).toBeDisabled();
  await user.click(classicButton);
  await user.click(modernButton);
  expect(onSelect).not.toHaveBeenCalled();
});
