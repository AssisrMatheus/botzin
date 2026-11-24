// spec: docs/specs/ui/testing.md#server-rendering
import { MenuLayer } from './MenuLayer.tsx';

/** A nested button after its source coordinates have been accumulated. */
export const roomButton = {
  height: 22,
  id: 'create',
  left: 574,
  top: 446,
  width: 95
};

export default {
  /** A room-list control rendered on the server. */
  room: () => (
    <MenuLayer
      controls={[roomButton]}
      renderControl={(control) => <button type="button">{control.id}</button>}
    />
  )
};
