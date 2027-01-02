import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  createFormStore,
  type FormFlowClient,
  type SubmitSuccess,
} from '@formflowjs/core';
import {
  FormFlowProvider,
  FormFlowField,
  FormFlowHoneypot,
  FormFlowLayoutBlock,
  useFormFlow,
} from './index';
import { demoForm, field, freeFieldsForm } from './__fixtures__/forms';

/** A minimal headless form built from the demo schema for assertions. */
function DemoForm(): ReactNode {
  const f = useFormFlow();
  return (
    <form {...f.getFormProps()}>
      <FormFlowHoneypot />
      <FormFlowField
        name="contact_email"
        render={(field) => (
          <div>
            <label {...field.getLabelProps()}>{field.field.label}</label>
            <input aria-label="email" {...field.getInputProps()} />
            {field.invalid && <span {...field.getErrorProps()}>{field.error}</span>}
          </div>
        )}
      />
      <FormFlowField name="contact_method">
        {(field) => (
          <select aria-label="method" {...field.getSelectProps()}>
            <option value="">--</option>
            {field.field.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
      </FormFlowField>
      <FormFlowField
        name="phone_number"
        render={(field) => <input aria-label="phone" {...field.getInputProps()} />}
      />
      <button type="submit">Submit</button>
      {f.status === 'success' && <p role="status">{f.result?.message}</p>}
    </form>
  );
}

/** A mocked client whose `submit` resolves to a success body. */
function mockClient(overrides: Partial<FormFlowClient> = {}): FormFlowClient {
  const success: SubmitSuccess = {
    success: true,
    message: 'Thanks!',
    redirectUrl: null,
  };
  return {
    getForm: vi.fn(),
    submit: vi.fn(async () => success),
    validateStep: vi.fn(),
    savePartial: vi.fn(),
    loadPartial: vi.fn(),
    ...overrides,
  } as unknown as FormFlowClient;
}

describe('@formflowjs/react', () => {
  it('renders fields and lets the user type (controlled value)', () => {
    const store = createFormStore(demoForm, { client: mockClient() });
    render(
      <FormFlowProvider store={store}>
        <DemoForm />
      </FormFlowProvider>
    );
    const email = screen.getByLabelText('email') as HTMLInputElement;
    fireEvent.change(email, { target: { value: 'a@b.com' } });
    expect(email.value).toBe('a@b.com');
    expect(store.getState().values.contact_email).toBe('a@b.com');
  });

  it('validates on blur and surfaces the required-error with ARIA wiring', async () => {
    const store = createFormStore(demoForm, { client: mockClient() });
    render(
      <FormFlowProvider store={store}>
        <DemoForm />
      </FormFlowProvider>
    );
    const email = screen.getByLabelText('email');
    fireEvent.blur(email);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/required/i);
    // aria-describedby on the input points at the error id.
    expect(email.getAttribute('aria-describedby')).toBe(alert.id);
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAttribute('data-invalid', 'true');
  });

  it('shows/hides a conditional field as its controller changes', () => {
    const store = createFormStore(demoForm, { client: mockClient() });
    render(
      <FormFlowProvider store={store}>
        <DemoForm />
      </FormFlowProvider>
    );
    // Hidden initially (conditional: contact_method === 'phone').
    expect(screen.queryByLabelText('phone')).toBeNull();
    fireEvent.change(screen.getByLabelText('method'), { target: { value: 'phone' } });
    expect(screen.getByLabelText('phone')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('method'), { target: { value: 'email' } });
    expect(screen.queryByLabelText('phone')).toBeNull();
  });

  it('submits via the mocked client and reaches success state', async () => {
    const client = mockClient();
    const store = createFormStore(demoForm, { client });
    render(
      <FormFlowProvider store={store}>
        <DemoForm />
      </FormFlowProvider>
    );
    fireEvent.change(screen.getByLabelText('email'), {
      target: { value: 'user@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Thanks!'));
    expect(client.submit).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe('success');
  });

  it('does not hit the network when validation fails', () => {
    const client = mockClient();
    const store = createFormStore(demoForm, { client });
    render(
      <FormFlowProvider store={store}>
        <DemoForm />
      </FormFlowProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(client.submit).not.toHaveBeenCalled();
    expect(store.getState().status).toBe('error');
  });

  it('renders the honeypot as a hidden, empty, untabbable input', () => {
    const store = createFormStore(demoForm, { client: mockClient() });
    const { container } = render(
      <FormFlowProvider store={store}>
        <DemoForm />
      </FormFlowProvider>
    );
    const hp = container.querySelector('input[name="_gotcha"]') as HTMLInputElement;
    expect(hp).toBeTruthy();
    expect(hp.value).toBe('');
    expect(hp.tabIndex).toBe(-1);
    expect(hp.getAttribute('autocomplete')).toBe('off');
    expect(hp.closest('[aria-hidden="true"]')).toBeTruthy();
  });

  it('throws when a hook is used outside the provider', () => {
    // Silence the expected React error boundary noise.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Bare(): ReactNode {
      useFormFlow();
      return null;
    }
    expect(() => render(<Bare />)).toThrow(/FormFlowProvider/);
    spy.mockRestore();
  });
});

describe('@formflowjs/react layout blocks', () => {
  const schema = {
    ...freeFieldsForm,
    fields: [
      ...freeFieldsForm.fields,
      field({
        type: 'paragraph',
        name: 'note',
        label: 'Paragraph',
        order: 50,
        attributes: { content: '<img src=x onerror="alert(1)"> plain' },
      }),
      field({
        type: 'heading',
        name: 'extra',
        label: 'Extra',
        order: 51,
        attributes: { level: 'h4' },
        conditional: { field: 'full_name', operator: 'equals', value: 'Ada' },
      }),
    ],
  };

  function LayoutForm(): ReactNode {
    const { fieldsWithLayout, fields, setFieldValue } = useFormFlow();
    return (
      <div>
        <span data-testid="inputs">{fields.map((f) => f.name).join(',')}</span>
        {fieldsWithLayout.map((f) =>
          f.type === 'heading' || f.type === 'paragraph' ? (
            <FormFlowLayoutBlock key={f.name} field={f} className="block" />
          ) : (
            <span key={f.name} data-field={f.name} />
          )
        )}
        <button onClick={() => setFieldValue('full_name', 'Ada')}>ada</button>
      </div>
    );
  }

  it('renders headings and paragraphs as text, in order, following visibility', () => {
    const store = createFormStore(schema, { client: mockClient() });
    const { container } = render(
      <FormFlowProvider store={store}>
        <LayoutForm />
      </FormFlowProvider>
    );
    const heading = screen.getByRole('heading', { name: 'Your details' });
    expect(heading.tagName).toBe('H2');
    expect(heading).toHaveClass('block');
    const paragraph = container.querySelector('p.block');
    expect(paragraph?.textContent).toBe('<img src=x onerror="alert(1)"> plain');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Extra' })).toBeNull();
    expect(screen.getByTestId('inputs').textContent).not.toMatch(/section_heading|note/);

    fireEvent.click(screen.getByText('ada'));
    expect(screen.getByRole('heading', { name: 'Extra' }).tagName).toBe('H4');
    // Document order: first heading, inputs, then the paragraph and the new heading.
    const order = Array.from(container.querySelectorAll('h2, h4, p, [data-field]')).map(
      (el) => el.getAttribute('data-field') ?? el.tagName
    );
    expect(order[0]).toBe('H2');
    expect(order.slice(-2)).toEqual(['P', 'H4']);
  });

  it('renders object labels and content as empty text instead of throwing', () => {
    const obj = { evil: 1 } as unknown as string;
    const { container } = render(
      <div>
        <FormFlowLayoutBlock field={field({ type: 'heading', name: 'h', label: obj })} />
        <FormFlowLayoutBlock
          field={field({ type: 'paragraph', name: 'p', label: 'Fallback', attributes: { content: obj } })}
        />
      </div>
    );
    expect(container.innerHTML).toBe('<div><h2></h2><p>Fallback</p></div>');
  });

  it('renders nothing for an input field', () => {
    const { container } = render(<FormFlowLayoutBlock field={freeFieldsForm.fields[1]} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('@formflowjs/react calculated fields', () => {
  const schema = {
    ...freeFieldsForm,
    fields: [
      field({ type: 'number', name: 'qty', label: 'Qty', order: 0 }),
      field({ type: 'number', name: 'price', label: 'Price', order: 1 }),
      field({
        type: 'calculated',
        name: 'total',
        label: 'Total',
        order: 2,
        attributes: { formula: 'qty * price' },
      }),
      field({ type: 'calculated', name: 'legacy', label: 'Legacy', order: 3 }),
    ],
  };

  it('shows the formula result live in a read-only input', () => {
    const store = createFormStore(schema, { client: mockClient() });
    render(
      <FormFlowProvider store={store}>
        {['qty', 'price', 'total', 'legacy'].map((name) => (
          <FormFlowField
            key={name}
            name={name}
            render={(f) => <input aria-label={name} {...f.getInputProps()} />}
          />
        ))}
      </FormFlowProvider>
    );
    const total = screen.getByLabelText('total') as HTMLInputElement;
    expect(total.readOnly).toBe(true);
    expect((screen.getByLabelText('legacy') as HTMLInputElement).readOnly).toBe(false);
    expect(total.value).toBe('0');
    fireEvent.change(screen.getByLabelText('qty'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('price'), { target: { value: '2.5' } });
    expect(total.value).toBe('7.5');
  });
});
