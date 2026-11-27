// spec: docs/specs/ui/gamepad.md#on-screen-keyboard
// How the on-screen keyboard writes a text field: through its value and an `input` event, so the field's
// own handlers (ui-sdk's `onValueChange`, the menu's edit buffers) see a normal edit; `maxLength` holds; Done sends
// Enter, which the menu's fields, the password prompt and the nickname editor already handle.

/** A field the keyboard types into. */
export type PadTextField = HTMLInputElement | HTMLTextAreaElement;

/**
 * Writes a value as a user edit would.
 * @param field the field
 * @param value the new value
 */
export const writeField = (field: PadTextField, value: string) => {
  // Solid and ui-sdk read the DOM value on `input`; no framework wraps the setter, so the plain property is native.
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

/**
 * Types text at the end of a field, unless it would pass `maxLength`.
 * @param field the field
 * @param text what to type
 * @returns whether the value changed
 */
export const typeInto = (field: PadTextField, text: string): boolean => {
  const next = field.value + text;
  if (field.maxLength >= 0 && Array.from(next).length > field.maxLength)
    return false;
  writeField(field, next);
  return true;
};

/**
 * Deletes the last character of a field.
 * @param field the field
 * @returns whether the value changed
 */
export const deleteFrom = (field: PadTextField): boolean => {
  if (field.value === '') return false;
  writeField(field, Array.from(field.value).slice(0, -1).join(''));
  return true;
};

/**
 * Submits a field the way the Enter key does.
 * @param field the field
 */
export const submitField = (field: PadTextField) => {
  field.dispatchEvent(
    new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter'
    })
  );
  field.dispatchEvent(
    new KeyboardEvent('keyup', {
      bubbles: true,
      cancelable: true,
      key: 'Enter'
    })
  );
};
