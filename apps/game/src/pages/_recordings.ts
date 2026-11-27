import { listDemos } from '../scenes/match/demo/recording.ts';

const list = document.querySelector<HTMLElement>('#recordings');
if (list !== null) {
  try {
    const names = await listDemos();
    for (const name of names) {
      const row = document.createElement('li');
      const link = document.createElement('a');
      const target = new URL(list.dataset.home ?? '../', document.baseURI);
      target.searchParams.set('demo', name);
      link.href = target.href;
      link.textContent = name;
      row.append(link);
      list.append(row);
    }
    if (names.length === 0) {
      document.querySelector('#recordings-empty')?.removeAttribute('hidden');
    }
  } catch {
    document.querySelector('#recordings-error')?.removeAttribute('hidden');
  }
}
