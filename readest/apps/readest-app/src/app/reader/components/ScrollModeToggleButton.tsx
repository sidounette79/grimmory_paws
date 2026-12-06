import clsx from 'clsx';
import * as React from 'react';
import { MdViewAgenda, MdSwapVert } from 'react-icons/md';

import { useReaderStore } from '@/store/readerStore';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { saveViewSettings } from '@/helpers/settings';
import { getMaxInlineSize } from '@/utils/config';
import { getStyles } from '@/utils/style';

interface ScrollModeToggleButtonProps {
  bookKey: string;
}

const ScrollModeToggleButton: React.FC<ScrollModeToggleButtonProps> = ({ bookKey }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { getView, getViewSettings, setViewSettings } = useReaderStore();

  const viewSettings = getViewSettings(bookKey);
  if (!viewSettings) return null;

  const isScrolled = viewSettings.scrolled;

  const toggleScrollMode = () => {
    const nextScrolled = !isScrolled;
    viewSettings.scrolled = nextScrolled;
    getView(bookKey)?.renderer.setAttribute('flow', nextScrolled ? 'scrolled' : 'paginated');
    getView(bookKey)?.renderer.setAttribute(
      'max-inline-size',
      `${getMaxInlineSize(viewSettings)}px`,
    );
    getView(bookKey)?.renderer.setStyles?.(getStyles(viewSettings));
    setViewSettings(bookKey, viewSettings);
    saveViewSettings(envConfig, bookKey, 'scrolled', nextScrolled, false, false);
  };

  return (
    <button
      aria-label={isScrolled ? _('Switch to Paginated Mode') : _('Switch to Scrolled Mode')}
      className={clsx(
        'absolute bottom-16 left-4 z-10',
        'flex items-center justify-center rounded-full p-2',
        'bg-base-200/80 shadow-md backdrop-blur-sm',
        'hover:bg-base-300 transition-colors',
      )}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        toggleScrollMode();
      }}
    >
      {isScrolled ? <MdViewAgenda size={20} /> : <MdSwapVert size={20} />}
    </button>
  );
};

export default ScrollModeToggleButton;
