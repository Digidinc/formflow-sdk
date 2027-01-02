import { describe, expect, it, vi } from 'vitest';
import { getLayoutContent } from './constants';
import { createFormStore } from './store';
import { buildSubmitData } from './serialize';
import type { FormFlowClient } from './client';
import { field, layoutForm } from './__fixtures__/forms';

const client = () =>
  ({ getForm: vi.fn(), submit: vi.fn(), validateStep: vi.fn() }) as unknown as FormFlowClient;

describe('getLayoutContent', () => {
  it('reads heading level and paragraph content', () => {
    expect(getLayoutContent(layoutForm.fields[0])).toEqual({
      type: 'heading',
      level: 'h3',
      text: 'About you',
    });
    expect(getLayoutContent(layoutForm.fields[5])).toEqual({
      type: 'paragraph',
      text: 'We never share your email.',
    });
    expect(getLayoutContent(layoutForm.fields[3])).toEqual({ type: 'divider' });
    expect(getLayoutContent(layoutForm.fields[1])).toBeNull();
  });

  it('falls back like the builder preview when attributes are missing or unsafe', () => {
    // Plugin versions before layout support send no attributes.
    const heading = field({ type: 'heading', name: 'h', label: 'Title' });
    const paragraph = field({ type: 'paragraph', name: 'p', label: 'Label text' });
    expect(getLayoutContent(heading)).toEqual({ type: 'heading', level: 'h2', text: 'Title' });
    expect(getLayoutContent(paragraph)).toEqual({ type: 'paragraph', text: 'Label text' });
    const bad = field({
      type: 'heading',
      name: 'x',
      label: 'X',
      attributes: { level: 'script' as 'h1' },
    });
    expect(getLayoutContent(bad)).toMatchObject({ level: 'h2' });
  });
});

describe('store layout blocks', () => {
  it('keeps the default field lists input-only', () => {
    const store = createFormStore(layoutForm, { client: client() });
    expect(store.getVisibleFields().map((f) => f.name)).toEqual(['plan', 'email']);
    expect(store.getStepFields().map((f) => f.name)).toEqual(['plan']);
    expect(store.getState().visibleFieldNames).toEqual(['plan', 'email']);
  });

  it('includes layout blocks in order and by their own conditional rule', () => {
    const store = createFormStore(layoutForm, { client: client() });
    const names = () => store.getVisibleFields({ includeLayout: true }).map((f) => f.name);
    expect(names()).toEqual(['h_intro', 'plan', 'd', 'email', 'p_note']);
    expect(store.getStepFields(0, { includeLayout: true }).map((f) => f.name)).toEqual([
      'h_intro',
      'plan',
      'd',
    ]);
    // Step order wins over `order` inside a step.
    expect(store.getStepFields(1, { includeLayout: true }).map((f) => f.name)).toEqual([
      'p_note',
      'email',
    ]);

    store.setFieldValue('plan', 'pro');
    expect(names()).toEqual(['h_intro', 'plan', 'h_pro', 'd', 'email', 'p_note']);
    expect(store.getStepFields(0, { includeLayout: true }).map((f) => f.name)).toContain('h_pro');
  });

  it('never validates or submits layout blocks', () => {
    const store = createFormStore(layoutForm, { client: client() });
    expect(Object.keys(store.getState().values).sort()).toEqual(['email', 'plan']);
    expect(Object.keys(store.validateForm().errors)).toEqual(['email']);

    const data = buildSubmitData(layoutForm, { plan: 'pro', email: 'a@b.co', h_pro: 'x' });
    expect(Object.keys(data.json ?? {}).sort()).toEqual(['email', 'plan']);
  });
});

describe('layout blocks never enter state or drafts', () => {
  it('ignores layout names in initial values, setters, reset and drafts', async () => {
    const savePartial = vi.fn(async () => ({ resumeToken: 't', expiresAt: null }));
    const loadPartial = vi.fn(async () => ({ data: { plan: 'pro', h_intro: 'x', p_note: { a: 1 } } }));
    const store = createFormStore(layoutForm, {
      client: { ...client(), savePartial, loadPartial } as unknown as FormFlowClient,
      initialValues: { email: 'a@b.co', h_intro: 'seed', d: 1 },
    });
    const keys = () => Object.keys(store.getState().values).sort();
    expect(keys()).toEqual(['email', 'plan']);

    store.setFieldValue('h_pro', 'x');
    store.setValues({ p_note: 'y', plan: 'free' });
    store.setFieldTouched('h_intro');
    store.setFieldError('d', ['nope']);
    const s = store.getState();
    expect(keys()).toEqual(['email', 'plan']);
    expect(Object.keys(s.dirty)).toEqual(['plan']);
    expect(s.touched).toEqual({});
    expect(s.errors).toEqual({});

    await store.loadPartial('t');
    expect(keys()).toEqual(['email', 'plan']);
    await store.savePartial();
    expect(Object.keys((savePartial.mock.calls[0] as unknown[])[1] as object).sort()).toEqual([
      'email',
      'plan',
    ]);

    store.reset({ h_intro: 'x', plan: 'p' });
    expect(keys()).toEqual(['email', 'plan']);
  });

  it('keeps an input whose name collides with a layout block', () => {
    const schema = {
      ...layoutForm,
      fields: [...layoutForm.fields, field({ type: 'text', name: 'h_intro', label: 'Dup', order: 9 })],
    };
    const store = createFormStore(schema, { client: client() });
    store.setFieldValue('h_intro', 'kept');
    expect(store.getState().values.h_intro).toBe('kept');
  });
});

describe('getLayoutContent with non-string data', () => {
  it('drops object labels and content', () => {
    const obj = { evil: 1 } as unknown as string;
    expect(getLayoutContent(field({ type: 'heading', name: 'h', label: obj }))).toEqual({
      type: 'heading',
      level: 'h2',
      text: '',
    });
    expect(
      getLayoutContent(
        field({ type: 'paragraph', name: 'p', label: obj, attributes: { content: obj } })
      )
    ).toEqual({ type: 'paragraph', text: '' });
    expect(
      getLayoutContent(
        field({ type: 'paragraph', name: 'p', label: 'Label', attributes: { content: obj } })
      )
    ).toEqual({ type: 'paragraph', text: 'Label' });
  });
});
