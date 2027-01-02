/**
 * `<FormFlowLayoutBlock :field="f" />` — renders a layout block (heading,
 * paragraph or divider) as `<h1>`–`<h4>`, `<p>` or `<hr>`. Content is plain
 * text, rendered as a text node (never as HTML). Any other field renders
 * nothing, so it is safe to use for every entry of `fieldsWithLayout`.
 * Attributes such as `class` fall through to the element; the SDK ships no CSS.
 */

import { defineComponent, h, type PropType } from 'vue';
import { getLayoutContent, type FormField } from '@formflowjs/core';

export const FormFlowLayoutBlock = defineComponent({
  name: 'FormFlowLayoutBlock',
  props: {
    /** A field from `fieldsWithLayout` / `stepFieldsWithLayout`. */
    field: { type: Object as PropType<FormField>, required: true },
  },
  setup(props) {
    return () => {
      const content = getLayoutContent(props.field);
      if (!content) return null;
      if (content.type === 'divider') return h('hr');
      return h(content.type === 'heading' ? content.level : 'p', content.text);
    };
  },
});

export default FormFlowLayoutBlock;
