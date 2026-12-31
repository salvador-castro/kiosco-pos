import { createCn } from 'cn/config'

/**
 * Class merge with the panel's four custom font sizes registered as a `font-size` group.
 *
 * Without this, the base `cn` does not know `text-note` / `text-body` / `text-title` /
 * `text-display` are font sizes, so it treats them as generic text utilities and drops them
 * whenever they share a `cn()` call with a `text-{color}` class (e.g. a table header's
 * `text-note text-muted-foreground` collapsed to just the colour, rendering at body size).
 * Registering them keeps the size and the colour, and still lets one size override another.
 */
export const cn = createCn({
  extend: {
    classGroups: {
      'font-size': [{ text: ['display', 'title', 'body', 'note'] }],
    },
  },
})
