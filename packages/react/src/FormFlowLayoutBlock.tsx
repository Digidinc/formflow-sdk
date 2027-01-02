'use client';

/**
 * {@link FormFlowLayoutBlock} — renders a layout block (heading, paragraph or
 * divider) as `<h1>`–`<h4>`, `<p>` or `<hr>`. Content is plain text, rendered
 * as a text node (never as HTML). Any other field renders nothing, so it is
 * safe to call for every entry of `fieldsWithLayout`. Extra props (`className`
 * and so on) go on the element; the SDK ships no CSS.
 */

import { createElement, type HTMLAttributes, type ReactNode } from 'react';
import { getLayoutContent, type FormField } from '@formflowjs/core';

export interface FormFlowLayoutBlockProps extends HTMLAttributes<HTMLElement> {
  /** A field from `fieldsWithLayout` / `stepFieldsWithLayout`. */
  field: FormField;
}

export function FormFlowLayoutBlock({ field, ...rest }: FormFlowLayoutBlockProps): ReactNode {
  const content = getLayoutContent(field);
  if (!content) return null;
  if (content.type === 'divider') return createElement('hr', rest);
  return createElement(content.type === 'heading' ? content.level : 'p', rest, content.text);
}
