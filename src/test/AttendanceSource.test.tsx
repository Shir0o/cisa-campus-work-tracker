import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AttendanceSource from '../components/semesterReview/AttendanceSource';

describe('AttendanceSource', () => {
  it('asks for the sheet when none is set, and saves the link and tab', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<AttendanceSource settings={null} state={{ status: 'idle' }} onRead={vi.fn()} onSave={onSave} />);
    expect(screen.queryByRole('button', { name: 'Read the Attendance sheet' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Set the Attendance sheet' }));
    const save = screen.getByRole('button', { name: /save/i });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Attendance sheet link'), { target: { value: 'sheet-id' } });
    fireEvent.change(screen.getByLabelText('Tab with one row per person per meeting'), { target: { value: 'Logs' } });
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ attendanceSheet: 'sheet-id', attendanceTab: 'Logs' }));
    await waitFor(() => expect(screen.queryByLabelText('Attendance sheet link')).toBeNull());
  });

  it('starts from the saved sheet when changing it, and cancels', () => {
    render(
      <AttendanceSource
        settings={{ attendanceSheet: 'saved', attendanceTab: 'Clean Logs' }}
        state={{ status: 'idle' }}
        onRead={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Change the sheet' }));
    expect(screen.getByLabelText('Attendance sheet link')).toHaveValue('saved');
    expect(screen.getByLabelText('Tab with one row per person per meeting')).toHaveValue('Clean Logs');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Attendance sheet link')).toBeNull();
  });

  it('reads the sheet and shows how it went', () => {
    const onRead = vi.fn();
    const settings = { attendanceSheet: 'saved', attendanceTab: 'Clean Logs' };
    const { rerender } = render(
      <AttendanceSource settings={settings} state={{ status: 'idle' }} onRead={onRead} onSave={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Read the Attendance sheet' }));
    expect(onRead).toHaveBeenCalled();

    rerender(<AttendanceSource settings={settings} state={{ status: 'reading' }} onRead={onRead} onSave={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Reading the sheet…' })).toBeDisabled();

    rerender(
      <AttendanceSource
        settings={settings}
        state={{ status: 'read', at: new Date(), unmatched: ['Lee', 'Max'] }}
        onRead={onRead}
        onSave={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Read it again' })).toBeInTheDocument();
    expect(screen.getByText(/2 names in the sheet match no one/)).toHaveTextContent('Lee, Max');

    rerender(
      <AttendanceSource settings={settings} state={{ status: 'failed', reason: 'No access' }} onRead={onRead} onSave={vi.fn()} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't read the sheet: No access");
  });
});
