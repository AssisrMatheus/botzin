// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Select` (`Select.test.tsx`).
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from './Select.tsx';

const ITEMS = [
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' }
];

export default {
  /** Closed select with a default selected value and label. */
  default: () => (
    <Select defaultValue="high" items={ITEMS}>
      <SelectLabel>Quality</SelectLabel>
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="low">
          Low
          <SelectItemIndicator />
        </SelectItem>
        <SelectItem value="medium">
          Medium
          <SelectItemIndicator />
        </SelectItem>
        <SelectItem value="high">
          High
          <SelectItemIndicator />
        </SelectItem>
      </SelectContent>
    </Select>
  ),
  /** Disabled select. */
  disabled: () => (
    <Select defaultValue="low" disabled items={ITEMS}>
      <SelectTrigger aria-label="Quality">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="low">Low</SelectItem>
      </SelectContent>
    </Select>
  ),
  /** Display surface in small size. */
  displaySmall: () => (
    <Select defaultValue="medium" items={ITEMS}>
      <SelectTrigger aria-label="Quality" size="sm" surface="display">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="medium">Medium</SelectItem>
      </SelectContent>
    </Select>
  ),
  /** Placeholder shown when no item is selected. */
  placeholder: () => (
    <Select items={ITEMS} placeholder="Choose quality">
      <SelectTrigger aria-label="Quality">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="low">Low</SelectItem>
      </SelectContent>
    </Select>
  )
};
