import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Newsletter from '../views/Newsletter';
import { useWeeklyDigestData } from '../hooks/useWeeklyDigestData';

vi.mock('../hooks/useWeeklyDigestData', () => ({
  useWeeklyDigestData: vi.fn(),
}));

vi.mock('../components/LanguageProvider', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

const mockedHook = vi.mocked(useWeeklyDigestData);

describe('Newsletter view', () => {
  beforeEach(() => {
    mockedHook.mockReturnValue({
      gatherings: [],
      rhythms: [],
      prayers: [],
      contacts: [],
      loading: false,
      error: null,
    } as ReturnType<typeof useWeeklyDigestData>);
  });

  it('renders both language previews and switches controls', () => {
    render(<Newsletter />);

    expect(screen.getByRole('heading', { name: 'newsletter.title' })).toBeTruthy();
    expect(screen.getByTitle('newsletter.preview_en')).toBeTruthy();
    expect(screen.getByTitle('newsletter.preview_es')).toBeTruthy();

    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Spring' } });
    const esButton = screen
      .getAllByRole('button')
      .find((button) => button.textContent?.trim() === 'ES');
    expect(esButton).toBeTruthy();
    fireEvent.click(esButton!);
    expect(screen.getByTitle('newsletter.preview_es')).toBeTruthy();

    const bothButton = screen
      .getAllByRole('button')
      .find((button) => button.textContent?.trim() === 'EN + ES');
    expect(bothButton).toBeTruthy();
    fireEvent.click(bothButton!);
    const urlInput = screen.getByPlaceholderText('https://...');
    fireEvent.change(urlInput, { target: { value: 'https://example.test/photo.jpg' } });
    expect((urlInput as HTMLInputElement).value).toBe('https://example.test/photo.jpg');
  });
});
