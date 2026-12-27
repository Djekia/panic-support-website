import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LearningAudio from './LearningAudio';
import { LanguageProvider } from '../i18n/LanguageContext';
import type { ReaderDocument } from '../data/learning';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

const doc: ReaderDocument = {
  id: 'test',
  kind: 'resource',
  title: 'Test',
  subtitle: '',
  sourceLabel: 'Test',
  sections: [
    {
      id: 's1',
      titleEn: 'First',
      titleBn: 'প্রথম',
      paragraphsEn: ['Breathe in. Breathe out.'],
      paragraphsBn: ['শ্বাস নিন। শ্বাস ছাড়ুন।'],
    },
  ],
  mcqSourceEn: [],
  mcqDistractorEn: [],
  mcqSourceBn: [],
  mcqDistractorBn: [],
  mcqFixed: [],
};

class FakeUtterance {
  text: string;
  rate = 1;
  lang = '';
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

describe('LearningAudio', () => {
  const spoken: FakeUtterance[] = [];
  const synth = {
    speak: vi.fn(),
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    getVoices: vi.fn(() => [] as unknown[]),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };

  beforeEach(() => {
    spoken.length = 0;
    synth.speak.mockReset().mockImplementation((u: FakeUtterance) => spoken.push(u));
    synth.cancel.mockReset();
    synth.pause.mockReset();
    synth.resume.mockReset();
    synth.getVoices.mockReset().mockReturnValue([
      { lang: 'bn-BD', default: true, localService: true },
      { lang: 'en-US', default: false, localService: true },
    ]);
    vi.stubGlobal('speechSynthesis', synth);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderAudio(readerLang: 'bn' | 'en', onCurrent = vi.fn()) {
    render(
      <LanguageProvider>
        <LearningAudio doc={doc} readerLang={readerLang} onCurrentChange={onCurrent} />
      </LanguageProvider>,
    );
    return onCurrent;
  }

  it('Bangla mode plays pre-generated MP3 chapter-by-chapter and highlights paragraph', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => btoa('fake-mp3') })));
    URL.createObjectURL = vi.fn(() => 'blob:bn-audio');
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pause = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const onCurrent = renderAudio('bn');
    fireEvent.click(screen.getByRole('button', { name: /Play|চালান/ }));
    const audio = document.querySelector('audio')!;
    await waitFor(() => expect(audio.getAttribute('src')).toMatch(/^blob:/));
    expect(play).toHaveBeenCalled();
    expect(spoken).toHaveLength(0);
    fireEvent.ended(audio);
    await waitFor(() => expect(play.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(onCurrent).toHaveBeenCalledWith('s1:bn:0');
    fireEvent.click(screen.getByRole('button', { name: /Pause|থামান/ }));
    expect(pause).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Resume|আবার চালান/ }));
    expect(play.mock.calls.length).toBeGreaterThanOrEqual(3);
    fireEvent.click(screen.getByRole('button', { name: /Stop|বন্ধ করুন/ }));
    play.mockRestore(); pause.mockRestore();
  });

  it('no Bangla voice on device: Bangla MP3 still plays, no notice', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => btoa('fake-mp3') })));
    URL.createObjectURL = vi.fn(() => 'blob:bn-audio');
    synth.getVoices.mockReturnValue([
      { lang: 'en-US', default: true, localService: true },
    ]);
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    renderAudio('bn');
    expect(screen.queryByText(/no Bangla voice|বাংলা ভয়েস নেই/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Play|চালান/ }));
    await waitFor(() => expect(play).toHaveBeenCalled());
    expect(spoken).toHaveLength(0);
    play.mockRestore();
  });

  it('English mode uses en-US', () => {
    renderAudio('en');
    fireEvent.click(screen.getByRole('button', { name: /Play/ }));
    expect(spoken[0].lang).toBe('en-US');
    expect(spoken[0].text).toContain('First');
  });
});
