// spec: docs/specs/release/offline.md#readiness
import { render } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { downloading, failed, ready } from './OfflinePanel.cases.tsx';
import { OfflinePanel } from './OfflinePanel.tsx';

test('shows the download progress as a labelled progress bar beside the state', () => {
  const view = render(() => <OfflinePanel {...downloading} />);
  expect(
    view.getByRole('region', { name: 'Offline play' })
  ).toBeInTheDocument();
  expect(view.getByRole('status')).toHaveTextContent(
    'Downloading for offline play…'
  );
  const meter = view.getByRole('progressbar', { name: 'Offline play' });
  expect(meter).toHaveAttribute('aria-valuenow', '25');
  expect(meter).toHaveAttribute('aria-valuetext', '16 of 64 MB');
  expect(view.getByRole('button', { name: 'Install app' })).toBeInTheDocument();
});

test('offers only the actions of its state and runs the one pressed', () => {
  let played = 0;
  /** Counts a press. */
  const press = () => {
    played += 1;
  };
  const view = render(() => (
    <OfflinePanel
      {...ready}
      actions={[{ id: 'solo', label: 'Play solo', onPress: press }]}
    />
  ));
  expect(view.queryByRole('progressbar')).toBeNull();
  view.getByRole('button', { name: 'Play solo' }).click();
  expect(played).toBe(1);
});

test('announces a failure as an alert', () => {
  const view = render(() => <OfflinePanel {...failed} />);
  expect(view.getByRole('alert')).toHaveTextContent(
    'Download failed: not enough storage'
  );
});

test('renders every case on both client and server', async () => {
  expect(
    await checkServerRendering(
      new URL('OfflinePanel.cases.tsx', import.meta.url)
    )
  ).toEqual(['failed', 'initial', 'ready']);
});
