// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { describe, expect, it, vi } from 'vitest';

import { GrokTTSEditor } from '@/components/grok-tts-editor';
import { TTSEditor } from '@/components/tts-editor';
import type { TtsEditorProvider } from '@/lib/tts-editor';
import { GROK_EMPTY_WRAPPING_TEXT } from '@/lib/tts-editor';
import { CHARACTERS_LIMIT_GRACE } from '@/lib/ui-constants';
import messages from '@/messages/en.json';

const UNSUPPORTED_GROK_TAG_HIGHLIGHT_CLASSES = [
  'rounded',
  'bg-red-950',
  'px-0.5',
  'text-red-100',
] as const;
const SUPPORTED_GROK_TAG_CHIP_SELECTOR =
  '[data-grok-instant-tag], [data-grok-wrapper-boundary-node]';

const TEST_LIMIT = 5;
// Where `onUpdate` cuts user input, and the threshold over-limit text must
// clear for the no-clamping assertions to mean anything.
const CLAMP_THRESHOLD = TEST_LIMIT + CHARACTERS_LIMIT_GRACE;
const OVER_LIMIT_TEXT = 'A'.repeat(CLAMP_THRESHOLD + 5);

function findEditor() {
  return screen.findByText(
    (_, element) => element?.classList.contains('ProseMirror') ?? false,
  );
}

async function openSuggestionMenu(
  user: ReturnType<typeof userEvent.setup>,
  editor: HTMLElement,
  trigger: '[' | '<',
) {
  await user.click(editor);
  await user.keyboard(trigger === '[' ? '[[' : '<');
}

function getSuggestionDecoration(editor: HTMLElement) {
  return editor.querySelector('[data-decoration-content="Filter..."]');
}

interface EditorProps {
  charactersLimit?: number;
  disabled?: boolean;
  enforceCharactersLimit?: boolean;
  onChange?: (text: string) => void;
  placeholder?: string;
  provider?: TtsEditorProvider;
  selectedGrokLanguage?: string;
  setSelectedGrokLanguage?: (text: string) => void;
  value?: string;
}

type ResolvedEditorProps = Required<EditorProps>;

function editorTree(props: ResolvedEditorProps) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      {props.provider === 'voxtral' ? (
        <TTSEditor
          charactersLimit={props.charactersLimit}
          disabled={props.disabled}
          enforceCharactersLimit={props.enforceCharactersLimit}
          onChange={props.onChange}
          placeholder={props.placeholder}
          provider="voxtral"
          value={props.value}
        />
      ) : (
        <GrokTTSEditor
          charactersLimit={props.charactersLimit}
          enforceCharactersLimit={props.enforceCharactersLimit}
          onChange={props.onChange}
          placeholder={props.placeholder}
          selectedGrokLanguage={props.selectedGrokLanguage}
          setSelectedGrokLanguage={props.setSelectedGrokLanguage}
          value={props.value}
        />
      )}
    </NextIntlClientProvider>
  );
}

function renderEditor({
  provider = 'grok',
  disabled = false,
  charactersLimit = 500,
  enforceCharactersLimit = true,
  onChange = vi.fn(),
  placeholder = messages.generate.textAreaPlaceholder,
  selectedGrokLanguage = 'auto',
  setSelectedGrokLanguage = vi.fn(),
  value = '',
}: EditorProps = {}) {
  const props: ResolvedEditorProps = {
    provider,
    disabled,
    charactersLimit,
    enforceCharactersLimit,
    onChange,
    placeholder,
    selectedGrokLanguage,
    setSelectedGrokLanguage,
    value,
  };
  const rendered = render(editorTree(props));

  return {
    ...rendered,
    // Re-renders against the same resolved props as the initial render, so a
    // test can change one prop without silently dropping the others.
    rerenderWith: (nextProps: EditorProps) =>
      rendered.rerender(editorTree({ ...props, ...nextProps })),
  };
}

// `waitFor` resolves on the first matching call, so it cannot prove a value was
// emitted only once. Settling pending effects first makes the follow-up
// `toHaveBeenCalledTimes` assertion catch a duplicate arriving a tick later.
async function settleEffects() {
  await act(async () => {
    await Promise.resolve();
  });
}

/**
 * A controlled parent that stores whatever the editor emits, the way
 * `audio-generator.tsx` does. The other tests pass a bare mock that never
 * feeds the value back, so only this harness can show that the editor's
 * reconciliation reaches a fixed point instead of driving the parent in a
 * loop — the failure mode this component's `emitUpdate: false` exists to stop.
 */
function ControlledEditorHarness({
  externalValue,
  onChange,
  provider = 'grok',
}: {
  provider?: TtsEditorProvider;
  externalValue: string;
  onChange: (text: string) => void;
}) {
  const [value, setValue] = useState('');

  return (
    <>
      {editorTree({
        provider,
        charactersLimit: 500,
        disabled: false,
        enforceCharactersLimit: true,
        onChange(text) {
          onChange(text);
          setValue(text);
        },
        placeholder: messages.generate.textAreaPlaceholder,
        selectedGrokLanguage: 'auto',
        setSelectedGrokLanguage: vi.fn(),
        value,
      })}
      <button onClick={() => setValue(externalValue)} type="button">
        set external value
      </button>
      <output data-testid="parent-value">{value}</output>
    </>
  );
}

function selectEditorText(editor: HTMLElement, text: string) {
  const paragraph = editor.querySelector('p');

  if (!paragraph) {
    throw new Error('Expected editor to contain a paragraph');
  }

  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  let textNode: Text | null = null;
  let start = -1;

  while (walker.nextNode()) {
    const currentNode = walker.currentNode;

    if (!(currentNode instanceof Text)) {
      continue;
    }

    const currentStart = currentNode.textContent?.indexOf(text) ?? -1;

    if (currentStart >= 0) {
      textNode = currentNode;
      start = currentStart;
      break;
    }
  }

  if (!(textNode instanceof Text)) {
    throw new Error('Expected editor to contain a text node');
  }

  if (start < 0) {
    throw new Error(`Could not find "${text}" in editor`);
  }

  const selection = window.getSelection();
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, start + text.length);

  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent.focus(editor);
  fireEvent.mouseUp(editor);
  document.dispatchEvent(new Event('selectionchange'));
}

function placeCaretAtEnd(editor: HTMLElement) {
  const paragraph = editor.querySelector('p');

  if (!paragraph) {
    throw new Error('Expected editor to contain a paragraph');
  }

  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  range.collapse(false);

  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent.focus(editor);
  fireEvent.mouseUp(editor);
  document.dispatchEvent(new Event('selectionchange'));
}

function pasteIntoEditor(editor: HTMLElement, text: string) {
  fireEvent.focus(editor);

  const clipboardData = {
    getData: (type: string) => (type === 'text/plain' ? text : ''),
    types: ['text/plain'],
  };

  fireEvent.paste(editor, {
    clipboardData,
  });
}

it.each(['grok', 'voxtral'] as const)(
  'keeps rapid edits in the %s editor',
  async (provider) => {
    render(
      <ControlledEditorHarness
        externalValue=""
        onChange={vi.fn()}
        provider={provider}
      />,
    );
    const input = await findEditor();
    const { editor } = input as HTMLElement & { editor: Editor };
    const edits = 'abcdefghij'.repeat(6);
    // Each transaction commits before the next, as during rapid typing.
    act(() => {
      for (const char of edits) {
        flushSync(() => {
          editor.commands.insertContent(char);
        });
      }
    });
    expect(input.textContent).toBe(edits);
    expect(screen.getByTestId('parent-value').textContent).toBe(edits);
    expect(screen.getByTestId('generate-character-count')).toHaveTextContent(
      '60 / 500',
    );
  },
);

describe('GrokTTSEditor', () => {
  it('renders the editable content area and effects trigger', async () => {
    const onChange = vi.fn();

    renderEditor({ onChange });

    expect(await findEditor()).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('0 / 500')).toBeInTheDocument();
  });

  it('shows Automatic first and English second in the language selector', async () => {
    const user = userEvent.setup();
    renderEditor();

    const trigger = screen.getByRole('combobox');
    expect(trigger).toHaveTextContent(messages.generate.grok.langAutomatic);

    await user.click(trigger);

    const options = await screen.findAllByRole('option');
    const optionLabels = options.map((option) => option.textContent);
    expect(optionLabels.slice(0, 2)).toEqual([
      messages.generate.grok.langAutomatic,
      messages.generate.grok.langEnglish,
    ]);
    expect(optionLabels).toEqual(
      expect.arrayContaining([
        messages.generate.grok.langArabicEgypt,
        messages.generate.grok.langArabicSaudiArabia,
      ]),
    );
  });

  it('renders multiline paragraphs in the ProseMirror editor', async () => {
    const onChange = vi.fn();

    renderEditor({ onChange, value: 'Hello\nworld' });

    const editor = await findEditor();

    expect(editor).toHaveTextContent('Hello');
    expect(editor).toHaveTextContent('world');
  });

  it('renders initial multiline content', async () => {
    const onChange = vi.fn();

    renderEditor({ onChange, value: 'Line one\nLine two' });

    const editor = await findEditor();

    expect(editor).toHaveTextContent('Line one');
    expect(editor).toHaveTextContent('Line two');
    expect(screen.getByText('17 / 500')).toBeInTheDocument();
  });

  it('synchronizes an external value without emitting onChange', async () => {
    const onChange = vi.fn();
    const rendered = renderEditor({ onChange, value: 'Initial value' });
    const editor = await findEditor();

    onChange.mockClear();
    rendered.rerenderWith({ value: 'External value' });

    await waitFor(() => {
      expect(editor).toHaveTextContent('External value');
      expect(screen.getByText('14 / 500')).toBeInTheDocument();
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reports the normalized text when an external value does not survive the editor round trip', async () => {
    const onChange = vi.fn();
    // Serialization strips GROK_EMPTY_WRAPPING_TEXT wherever it appears, so
    // this 11-character value renders as a 10-character document.
    const externalValue = `Hello${GROK_EMPTY_WRAPPING_TEXT}world`;
    const rendered = renderEditor({ onChange, value: 'Initial value' });

    await findEditor();
    onChange.mockClear();
    rendered.rerenderWith({ value: externalValue });

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('Helloworld');
    });
    await settleEffects();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('generate-character-count')).toHaveTextContent(
      '10 / 500',
    );
  });

  it('settles after one emission when a controlled parent stores the result', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ControlledEditorHarness
        externalValue={`Hello${GROK_EMPTY_WRAPPING_TEXT}world`}
        onChange={onChange}
      />,
    );

    await findEditor();
    await user.click(
      screen.getByRole('button', { name: 'set external value' }),
    );

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('Helloworld');
    });
    await settleEffects();

    // The parent now holds exactly what the editor contains, so the next pass
    // takes the `current === value` early return rather than emitting again.
    // A second emission here would mean the reconciliation never converges.
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('parent-value')).toHaveTextContent('Helloworld');
    expect(screen.getByTestId('generate-character-count')).toHaveTextContent(
      '10 / 500',
    );
  });

  // External over-limit text stays visible until the user edits it.
  it('applies an over-limit external value without clamping it', async () => {
    const onChange = vi.fn();
    const rendered = renderEditor({
      charactersLimit: TEST_LIMIT,
      onChange,
      value: '',
    });
    const editor = await findEditor();

    onChange.mockClear();
    rendered.rerenderWith({ value: OVER_LIMIT_TEXT });

    await waitFor(() => {
      expect(editor).toHaveTextContent(OVER_LIMIT_TEXT);
    });
    await settleEffects();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('generate-character-count')).toHaveTextContent(
      `${OVER_LIMIT_TEXT.length} / ${TEST_LIMIT}`,
    );
  });

  it('clamps typed text after the character limit grace range', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const allowedText = 'A'.repeat(CLAMP_THRESHOLD);

    renderEditor({ charactersLimit: TEST_LIMIT, onChange });

    const editor = await findEditor();
    await user.type(editor, `${allowedText}BBBBB`);

    expect(editor).toHaveTextContent(allowedText);
    expect(onChange).toHaveBeenCalledWith(allowedText);
    expect(
      onChange.mock.calls.every(([text]) => text.length <= CLAMP_THRESHOLD),
    ).toBe(true);
    expect(screen.getByTestId('generate-character-count')).toHaveTextContent(
      `${CLAMP_THRESHOLD} / ${TEST_LIMIT}`,
    );
    expect(screen.getByTestId('generate-character-count')).toHaveClass(
      'text-red-500',
    );
  });

  it('clamps over-limit text on the first edit after enforcement resumes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const longText = `${'A'.repeat(CLAMP_THRESHOLD + 4)}Z`;
    const rendered = renderEditor({
      charactersLimit: TEST_LIMIT,
      enforceCharactersLimit: false,
      onChange,
      value: longText,
    });
    const editor = await findEditor();

    rendered.rerenderWith({ enforceCharactersLimit: true });

    expect(editor).toHaveTextContent(longText);
    expect(screen.getByTestId('generate-character-count')).toHaveTextContent(
      `${longText.length} / ${TEST_LIMIT}`,
    );

    editor.focus();
    selectEditorText(editor, 'Z');
    await user.keyboard('{Backspace}');

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('A'.repeat(CLAMP_THRESHOLD));
    });
    expect(editor).toHaveTextContent('A'.repeat(CLAMP_THRESHOLD));
  });

  it('emits one clamped value when pasted text exceeds the character limit', async () => {
    const onChange = vi.fn();
    const pastedText = OVER_LIMIT_TEXT;
    const clampedText = 'A'.repeat(CLAMP_THRESHOLD);

    renderEditor({ charactersLimit: TEST_LIMIT, onChange });

    const editor = await findEditor();
    onChange.mockClear();
    pasteIntoEditor(editor, pastedText);

    await waitFor(() => {
      expect(editor).toHaveTextContent(clampedText);
      expect(onChange).toHaveBeenCalledWith(clampedText);
    });
    await settleEffects();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it.each(['\n', '\r\n', '\r'])(
    'normalizes %j line endings while pasting Grok tags',
    async (lineEnding) => {
      const onChange = vi.fn();
      const pastedText = 'First line\n[pause]\n<soft>Third line</soft>';

      renderEditor({ onChange });

      const editor = await findEditor();

      pasteIntoEditor(editor, pastedText.replaceAll('\n', lineEnding));

      await waitFor(() => {
        expect(onChange).toHaveBeenLastCalledWith(pastedText);
      });
      expect(
        Array.from(editor.querySelectorAll('p')).map(
          (paragraph) => paragraph.textContent,
        ),
      ).toEqual(['First line', '[pause]', '<soft>Third line</soft>']);
      expect(
        editor.querySelectorAll(SUPPORTED_GROK_TAG_CHIP_SELECTOR),
      ).toHaveLength(3);
    },
  );

  it('opens the effects popover and shows available effect actions', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );

    expect(
      await screen.findByRole('heading', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /\[laugh\]/i }),
    ).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('inserts an instant tag via the effects popover', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /\[pause\]/i }));

    expect(onChange).toHaveBeenCalledWith('[pause]');
  });

  it('hides the placeholder once typing begins', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    expect(
      screen.getByRole('textbox', {
        name: messages.generate.textAreaPlaceholder,
      }),
    ).toBeInTheDocument();

    await user.type(editor, 'Hello');

    expect(
      screen.queryByText(messages.generate.textAreaPlaceholder),
    ).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('Hello');
  });

  it('allows text beyond the character limit when limit enforcement is disabled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const longText = 'A'.repeat(20);

    renderEditor({
      charactersLimit: 5,
      enforceCharactersLimit: false,
      onChange,
    });

    const editor = await findEditor();
    await user.type(editor, longText);

    expect(onChange).toHaveBeenLastCalledWith(longText);
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  it('inserts an instant tag at the current caret position', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange, value: 'Hello' });

    const editor = await findEditor();

    placeCaretAtEnd(editor);

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /\[pause\]/i }));

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('Hello[pause]');
    });
  });

  it('replaces the current selection when inserting an instant tag', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange, value: 'Hello world' });

    const editor = await findEditor();

    selectEditorText(editor, 'world');

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /\[pause\]/i }));

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('Hello [pause]');
    });
  });

  it('clamps a saved selection after external value changes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const rendered = renderEditor({ onChange, value: 'Hello world' });

    const editor = await findEditor();
    selectEditorText(editor, 'world');

    rendered.rerenderWith({ value: 'Hi' });

    await waitFor(() => {
      expect(editor).toHaveTextContent('Hi');
    });

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /\[pause\]/i }));

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('Hi[pause]');
    });
  });

  it('wraps selected text with a wrapping tag', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange, value: 'Hello' });

    const editor = await screen.findByText(
      (_, element) => element?.classList.contains('ProseMirror') ?? false,
    );

    selectEditorText(editor, 'Hello');

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /<soft>/i }));

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('<soft>Hello</soft>');
    });
    expect(screen.getByText('<soft>')).toBeInTheDocument();
    expect(screen.getByText('</soft>')).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', {
          name: messages.generate.grok.wrappingEffectPlaceholder,
        }),
      ).not.toBeInTheDocument();
    });
  });

  it('inserts an empty wrapper pair when no text is selected', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /<soft>/i }));

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('<soft></soft>');
    });
    expect(screen.getByText('<soft>')).toBeInTheDocument();
    expect(screen.getByText('</soft>')).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', {
          name: messages.generate.grok.wrappingEffectPlaceholder,
        }),
      ).not.toBeInTheDocument();
    });
  });

  it('keeps wrapper boundaries visible when typing multiple characters after inserting an empty wrapper', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await user.click(
      screen.getByRole('button', {
        name: messages.generate.grok.inlineEffectPlaceholder,
      }),
    );
    await user.click(await screen.findByRole('button', { name: /<soft>/i }));
    const paragraph = editor.querySelector('p');

    if (!(paragraph instanceof HTMLElement)) {
      throw new Error('Expected editor paragraph to be rendered');
    }

    await user.click(paragraph);
    placeCaretAtEnd(editor);
    await user.keyboard('ab');

    await waitFor(() => {
      expect(onChange).toHaveBeenCalled();
    });
    expect(onChange).toHaveBeenCalledWith('<soft></soft>');

    await waitFor(() => {
      const serializedCalls = onChange.mock.calls.map(([value]) => value);
      expect(
        serializedCalls.some(
          (value) =>
            value === '<soft>ab</soft>' ||
            value === '<soft></soft>ab' ||
            value === 'ab<soft></soft>',
        ),
      ).toBe(true);
    });

    expect(screen.getByText('<soft>')).toBeInTheDocument();
    expect(screen.getByText('</soft>')).toBeInTheDocument();
  });

  it('opens the instant tag suggestion menu when typing [', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await openSuggestionMenu(user, editor, '[');

    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'pause' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'laugh' })).toBeInTheDocument();
  });

  it('inserts an instant tag from the [ suggestion menu', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await openSuggestionMenu(user, editor, '[');
    await user.click(await screen.findByRole('button', { name: 'pause' }));

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('[pause]');
    });
  });

  it('opens the wrapping tag suggestion menu when typing <', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await openSuggestionMenu(user, editor, '<');

    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'soft' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'whisper' })).toBeInTheDocument();
  });

  it('wraps selected text from the < suggestion menu', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange, value: 'Hello' });

    const editor = await findEditor();

    placeCaretAtEnd(editor);
    await openSuggestionMenu(user, editor, '<');
    await user.click(await screen.findByRole('button', { name: 'soft' }));

    await waitFor(() => {
      expect(onChange).toHaveBeenLastCalledWith('<soft></soft>Hello');
    });
    expect(screen.getByText('<soft>')).toBeInTheDocument();
    expect(screen.getByText('</soft>')).toBeInTheDocument();
  });

  it('dismisses the [ suggestion menu and Filter decoration on Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await openSuggestionMenu(user, editor, '[');

    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox).getByRole('button', { name: 'pause' }),
    ).toBeInTheDocument();
    expect(getSuggestionDecoration(editor)).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(getSuggestionDecoration(editor)).not.toBeInTheDocument();
    expect(editor).toHaveTextContent('[');
    expect(onChange).toHaveBeenLastCalledWith('[');
  });

  it('dismisses the < suggestion menu and Filter decoration on Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await openSuggestionMenu(user, editor, '<');

    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox).getByRole('button', { name: 'soft' }),
    ).toBeInTheDocument();
    expect(getSuggestionDecoration(editor)).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(getSuggestionDecoration(editor)).not.toBeInTheDocument();
    expect(editor).toHaveTextContent('<');
    expect(onChange).toHaveBeenLastCalledWith('<');
  });

  it('keeps page focus in the suggestion menu when navigating with ArrowDown', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();
    const scrollToSpy = vi
      .spyOn(window, 'scrollTo')
      .mockImplementation(() => undefined);

    await openSuggestionMenu(user, editor, '[');

    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox).getByRole('button', { name: 'pause' }),
    ).toBeInTheDocument();

    await user.keyboard('{ArrowDown}');

    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(scrollToSpy).not.toHaveBeenCalled();

    scrollToSpy.mockRestore();
  });

  it('auto-closes the [ suggestion menu when typing ]', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await openSuggestionMenu(user, editor, '[');

    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    expect(getSuggestionDecoration(editor)).toBeInTheDocument();

    await user.keyboard('unknown-tag]');

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(getSuggestionDecoration(editor)).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('[unknown-tag]');
  });

  it('auto-closes the < suggestion menu when typing >', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await openSuggestionMenu(user, editor, '<');

    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    expect(getSuggestionDecoration(editor)).toBeInTheDocument();

    await user.keyboard('mystery>');

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(getSuggestionDecoration(editor)).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('<mystery>');
  });

  it('visually highlights unsupported Grok tags in dark red', async () => {
    const onChange = vi.fn();

    renderEditor({
      onChange,
      value: 'Hello [unknown-tag] <mystery>world</mystery>',
    });

    const editor = await findEditor();

    expect(editor).toHaveTextContent(
      'Hello [unknown-tag] <mystery>world</mystery>',
    );

    const highlightedTags = Array.from(editor.querySelectorAll('span')).filter(
      (element) =>
        UNSUPPORTED_GROK_TAG_HIGHLIGHT_CLASSES.every((className) =>
          element.classList.contains(className),
        ),
    );

    expect(highlightedTags).toHaveLength(3);
    expect(
      Array.from(highlightedTags).map((element) => element.textContent),
    ).toEqual(['[unknown-tag]', '<mystery>', '</mystery>']);
  });

  it('keeps the [ suggestion flow active while narrowing to a supported instant tag', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await user.click(editor);
    await user.keyboard('Hello ');
    await user.keyboard('{[}breath');

    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox).getByRole('button', { name: 'breath' }),
    ).toBeInTheDocument();
    expect(getSuggestionDecoration(editor)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('Hello [breath');
  });

  it('auto-converts a completed supported instant tag when typing the closing bracket', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await user.click(editor);
    await user.keyboard('Hello ');
    await user.keyboard('{[}breath');
    await user.keyboard('{]}');

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(getSuggestionDecoration(editor)).not.toBeInTheDocument();
    expect(
      editor.querySelector('[data-grok-instant-tag][tag="[breath]"]'),
    ).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('Hello [breath]');
  });

  it('shows the < suggestion menu for a partial wrapper query typed after <', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await user.click(editor);
    await user.keyboard('Hello <emphasis');

    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox).getByRole('button', { name: 'emphasis' }),
    ).toBeInTheDocument();
    expect(getSuggestionDecoration(editor)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('Hello <emphasis');
  });

  it('auto-converts a completed standalone opening wrapper tag when typing >', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = vi.fn();

    renderEditor({ onChange });

    const editor = await findEditor();

    await user.click(editor);
    await user.keyboard('Hello <emphasis');
    await user.keyboard('>');

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(getSuggestionDecoration(editor)).not.toBeInTheDocument();
    expect(
      editor.querySelector(
        '[data-grok-wrapper-boundary-node][data-grok-wrapper-boundary-kind="open"][data-grok-wrapper-open-tag="<emphasis>"]',
      ),
    ).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith('Hello <emphasis>');
  });

  it.each([
    {
      closingKey: '{]}',
      completeText: 'Hello [breath]',
      name: 'instant tag',
      partialText: 'Hello [breath',
      selector: '[data-grok-instant-tag][tag="[breath]"]',
    },
    {
      closingKey: '>',
      completeText: 'Hello <emphasis>',
      name: 'wrapper tag',
      partialText: 'Hello <emphasis',
      selector:
        '[data-grok-wrapper-boundary-node][data-grok-wrapper-boundary-kind="open"][data-grok-wrapper-open-tag="<emphasis>"]',
    },
  ])(
    'undoes and redoes $name conversion',
    async ({ closingKey, completeText, partialText, selector }) => {
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      const onChange = vi.fn();

      renderEditor({ onChange, value: partialText });

      const editor = await findEditor();

      await user.click(editor);
      placeCaretAtEnd(editor);
      await user.keyboard(closingKey);

      await waitFor(() => {
        expect(editor.querySelector(selector)).toBeInTheDocument();
        expect(onChange).toHaveBeenLastCalledWith(completeText);
      });

      await user.keyboard('{Control>}z{/Control}');

      await waitFor(() => {
        expect(editor.querySelector(selector)).not.toBeInTheDocument();
        expect(onChange).toHaveBeenLastCalledWith(partialText);
      });

      await user.keyboard('{Control>}y{/Control}');

      await waitFor(() => {
        expect(editor.querySelector(selector)).toBeInTheDocument();
        expect(onChange).toHaveBeenLastCalledWith(completeText);
      });
    },
  );

  it('does not open the < suggestion flow when typing < before existing partial wrapper text', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onChange = vi.fn();

    renderEditor({ onChange, value: 'emphasis>' });

    const editor = await findEditor();

    placeCaretAtEnd(editor);
    await user.keyboard(
      '{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}',
    );
    await user.keyboard('<');

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(getSuggestionDecoration(editor)).not.toBeInTheDocument();
  });

  it('auto-converts pasted supported Grok tags into chips', async () => {
    const onChange = vi.fn();
    const pastedText =
      '<soft>Oh baby... </soft> [inhale] [sigh] <build-intensity>yes</build-intensity>';

    renderEditor({ onChange });

    const editor = await findEditor();

    pasteIntoEditor(editor, pastedText);

    await waitFor(() => {
      expect(
        editor.querySelectorAll(SUPPORTED_GROK_TAG_CHIP_SELECTOR),
      ).toHaveLength(6);
    });

    expect(
      editor.querySelector(
        '[data-grok-wrapper-boundary-node][data-grok-wrapper-boundary-kind="open"][data-grok-wrapper-open-tag="<soft>"]',
      ),
    ).toBeInTheDocument();
    expect(
      editor.querySelector(
        '[data-grok-wrapper-boundary-node][data-grok-wrapper-boundary-kind="close"][data-grok-wrapper-close-tag="</soft>"]',
      ),
    ).toBeInTheDocument();
    expect(
      editor.querySelector('[data-grok-instant-tag][tag="[inhale]"]'),
    ).toBeInTheDocument();
    expect(
      editor.querySelector('[data-grok-instant-tag][tag="[sigh]"]'),
    ).toBeInTheDocument();
    expect(
      editor.querySelector(
        '[data-grok-wrapper-boundary-node][data-grok-wrapper-boundary-kind="open"][data-grok-wrapper-open-tag="<build-intensity>"]',
      ),
    ).toBeInTheDocument();
    expect(
      editor.querySelector(
        '[data-grok-wrapper-boundary-node][data-grok-wrapper-boundary-kind="close"][data-grok-wrapper-close-tag="</build-intensity>"]',
      ),
    ).toBeInTheDocument();
    expect(editor).toHaveTextContent(
      '<soft>Oh baby... </soft> [inhale] [sigh] <build-intensity>yes</build-intensity>',
    );
  });
});

describe('Voxtral TTSEditor', () => {
  it('preserves unsupported tags when pasting HTML chips from Grok', async () => {
    const onChange = vi.fn();
    renderEditor({ provider: 'voxtral', onChange });
    const editor = await findEditor();
    fireEvent.focus(editor);
    fireEvent.paste(editor, {
      clipboardData: {
        getData: (type: string) =>
          type === 'text/html'
            ? '<p><span data-grok-instant-tag="" tag="[long-pause]">[long-pause]</span> Hello</p>'
            : '[long-pause] Hello',
        types: ['text/plain', 'text/html'],
      },
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith('[long-pause] Hello'),
    );
    expect(
      editor.querySelector('[data-grok-instant-tag]'),
    ).not.toBeInTheDocument();
  });

  it('shows Voxtral groups without Grok language or wrapper controls', async () => {
    const user = userEvent.setup();
    renderEditor({ provider: 'voxtral' });
    await findEditor();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: messages.ttsEditor.effects }),
    );
    for (const name of [
      messages.ttsEditor.emotions,
      messages.ttsEditor.pace,
      messages.ttsEditor.pauses,
      messages.ttsEditor.vocalSounds,
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(
      screen.getByRole('button', { name: '[emotion=sarcastic]' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '[pace=very-slow]' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '[throat clearing]' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '[pause=long]' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '[long-pause]' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', {
        name: messages.generate.grok.wrappingEffectPlaceholder,
      }),
    ).not.toBeInTheDocument();
  });

  it.each(['\n', '\r\n', '\r'])(
    'normalizes %j line endings while pasting Voxtral tags',
    async (lineEnding) => {
      const onChange = vi.fn();
      const text =
        "[emotion=sarcastic] I don't need diamonds, darling.\n[pace=slow][sigh] I need stable Wi-Fi and a nap";
      renderEditor({ provider: 'voxtral', onChange });
      const editor = await findEditor();
      pasteIntoEditor(editor, text.replaceAll('\n', lineEnding));
      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(text));
      expect(editor.querySelectorAll('[data-grok-instant-tag]')).toHaveLength(
        3,
      );
    },
  );

  it('inserts an emotion at the caret without a closing tag', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderEditor({ provider: 'voxtral', onChange, value: 'Hello ' });
    const editor = await findEditor();
    placeCaretAtEnd(editor);
    await user.click(
      screen.getByRole('button', { name: messages.ttsEditor.effects }),
    );
    await user.click(
      screen.getByRole('button', { name: '[emotion=sarcastic]' }),
    );
    expect(onChange).toHaveBeenLastCalledWith('Hello [emotion=sarcastic]');
  });

  it('filters autocomplete by the full emotion syntax', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderEditor({ provider: 'voxtral', onChange });
    const editor = await findEditor();
    await openSuggestionMenu(user, editor, '[');
    await user.keyboard('emotion=sarc');
    await user.click(
      await screen.findByRole('button', { name: 'emotion=sarcastic' }),
    );
    expect(onChange).toHaveBeenLastCalledWith('[emotion=sarcastic]');
  });

  it('does not insert a tag that exceeds the character limit', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderEditor({ provider: 'voxtral', onChange, charactersLimit: 10 });
    await findEditor();
    await user.click(
      screen.getByRole('button', { name: messages.ttsEditor.effects }),
    );
    await user.click(
      screen.getByRole('button', { name: '[emotion=sarcastic]' }),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it('disables editing and tag insertion while generation is pending', async () => {
    renderEditor({ provider: 'voxtral', disabled: true });
    const editor = await findEditor();
    await waitFor(() =>
      expect(editor).toHaveAttribute('contenteditable', 'false'),
    );
    expect(
      screen.getByRole('button', { name: messages.ttsEditor.effects }),
    ).toBeDisabled();
  });

  it('reconfigures tags when switching providers without losing input', async () => {
    const text = '[emotion=sarcastic] Hi [pause]';
    const { rerenderWith } = renderEditor({ provider: 'voxtral', value: text });
    let editor = await findEditor();
    expect(editor.querySelectorAll('[data-grok-instant-tag]')).toHaveLength(2);
    rerenderWith({ provider: 'grok', value: text });
    editor = await findEditor();
    expect(editor).toHaveTextContent(text);
    expect(editor.querySelector('[data-grok-instant-tag]')).toHaveTextContent(
      '[pause]',
    );
  });
});
