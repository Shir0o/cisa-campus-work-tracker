import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import React from 'react';
import MenuSelect from '../components/ui/MenuSelect';

const options = [
  { value: 'all', label: 'All stages' },
  { value: 'regular', label: 'Regular' },
  { value: 'paused', label: 'Paused', disabled: true },
  { value: 'archived', label: 'Archived' },
];

function setup(props: Partial<React.ComponentProps<typeof MenuSelect>> = {}) {
  const onChange = vi.fn();
  render(
    <MenuSelect
      ariaLabel="Stage"
      value="all"
      options={options}
      onChange={onChange}
      {...props}
    />
  );
  return { onChange, trigger: screen.getByRole('combobox', { name: 'Stage' }) };
}

describe('MenuSelect', () => {
  it('shows the selected option and opens the option list', () => {
    const { trigger } = setup();

    expect(trigger).toHaveTextContent('All stages');
    fireEvent.click(trigger);

    expect(screen.getByRole('listbox', { name: 'Stage' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Regular' })).toBeInTheDocument();
  });

  it('chooses an option and closes the list', () => {
    const { onChange, trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: 'Regular' }));

    expect(onChange).toHaveBeenCalledWith('regular');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('supports arrow keys and Enter', () => {
    const { onChange, trigger } = setup();
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');

    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('regular');
  });

  it('moves focus into the listbox when opened from the keyboard', () => {
    const { onChange, trigger } = setup();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const list = screen.getByRole('listbox');
    expect(list).toHaveFocus();

    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('regular');
  });

  it('does not let Escape bubble out of the listbox', () => {
    const onChange = vi.fn();
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <MenuSelect
          ariaLabel="Stage"
          value="all"
          options={options}
          onChange={onChange}
        />
      </div>
    );

    fireEvent.click(screen.getByRole('combobox', { name: 'Stage' }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });

    expect(parentKeyDown).not.toHaveBeenCalled();
  });

  it('supports Home, End and choosing the hovered option', () => {
    const { onChange, trigger } = setup();
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');

    fireEvent.keyDown(list, { key: 'End' });
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('archived');

    fireEvent.click(trigger);
    fireEvent.mouseEnter(screen.getByRole('option', { name: 'Regular' }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('regular');
  });

  it('opens with ArrowUp and navigates back to Home', () => {
    const { onChange, trigger } = setup();
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });

    const list = screen.getByRole('listbox');
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    fireEvent.keyDown(list, { key: 'Home' });
    fireEvent.keyDown(list, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('all');
  });

  it('handles Enter and Escape on the trigger while open', () => {
    const { onChange, trigger } = setup();

    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('all');

    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('closes on Tab', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Tab' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('chooses the active option with Space', () => {
    const { onChange, trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: ' ' });
    expect(onChange).toHaveBeenCalledWith('all');
  });

  it('closes on a page scroll but not when its own list scrolls', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');

    fireEvent.scroll(list);
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    fireEvent.scroll(window);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('handles an empty option list', () => {
    const { trigger } = setup({ options: [] });
    fireEvent.click(trigger);
    const list = screen.getByRole('listbox');

    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('does not open when disabled', () => {
    const { trigger } = setup({ disabled: true });
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('closes on Escape and outside click', () => {
    const { trigger } = setup();

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('does not choose a disabled option', () => {
    const { onChange, trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: 'Paused' }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders a placeholder when nothing is selected', () => {
    const { trigger } = setup({ value: 'missing', placeholder: 'Choose a stage' });
    expect(trigger).toHaveTextContent('Choose a stage');
  });
});
