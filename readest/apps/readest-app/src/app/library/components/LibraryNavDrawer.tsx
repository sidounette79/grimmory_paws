import clsx from 'clsx';
import * as React from 'react';
import Image from 'next/image';
import { useRouter, usePathname } from 'next/navigation';
import {
  MdOutlineAutoStories,
  MdOutlineLibraryBooks,
  MdOutlineNewReleases,
  MdOutlineDoneAll,
  MdOutlinePerson,
  MdOutlineCollectionsBookmark,
  MdOutlineFileDownload,
  MdOutlineDeleteOutline,
  MdOutlineSettings,
  MdClose,
} from 'react-icons/md';

import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useEnv } from '@/context/EnvContext';
import { useThemeStore } from '@/store/themeStore';
import { Overlay } from '@/components/Overlay';

interface NavItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  params: Record<string, string | null>;
}

interface LibraryNavDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
}

const LibraryNavDrawer: React.FC<LibraryNavDrawerProps> = ({ isOpen, onClose, onOpenSettings }) => {
  const _ = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const iconSize = useResponsiveSize(20);
  const isCompact = iconSize === 20;
  const { appService } = useEnv();
  const { safeAreaInsets: insets, systemUIVisible, statusBarHeight } = useThemeStore();

  const navigate = (params: Record<string, string | null>) => {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== null) search.set(key, value);
    });
    // "Livres et documents" (all params null) builds a fully empty query.
    // Next.js 16.2 static export silently no-ops a same-pathname push whose
    // search string is empty (readest/readest#3782, #4437 — same bug
    // page.tsx's handleLibraryNavigation already works around): from
    // /library?status=reading, the very first click here did nothing, and
    // only worked after an intermediate navigation to a non-empty query.
    // Force a non-empty search the same way — `group=` — the existing
    // cleanup effect in page.tsx already strips a stray empty `group=` from
    // the URL cosmetically afterward, so this is invisible once it lands.
    if (!search.toString()) {
      search.set('group', '');
    }
    const query = search.toString();
    router.push(`${pathname}?${query}`);
    onClose();
  };

  const items: NavItem[] = [
    {
      key: 'up-next',
      label: _('Reading List'),
      icon: <MdOutlineAutoStories size={iconSize} />,
      params: { status: 'up-next', groupBy: null, group: null },
    },
    {
      key: 'recent',
      label: _('Recently Added'),
      icon: <MdOutlineNewReleases size={iconSize} />,
      params: { status: 'recent', groupBy: null, group: null },
    },
    {
      key: 'all',
      label: _('Books and Documents'),
      icon: <MdOutlineLibraryBooks size={iconSize} />,
      params: { status: null, groupBy: null, group: null },
    },
    {
      key: 'finished',
      label: _('Already Read'),
      icon: <MdOutlineDoneAll size={iconSize} />,
      params: { status: 'finished', groupBy: null, group: null },
    },
    {
      key: 'authors',
      label: _('Authors'),
      icon: <MdOutlinePerson size={iconSize} />,
      params: { status: null, groupBy: 'author', group: null },
    },
    {
      key: 'series',
      label: _('Series'),
      icon: <MdOutlineCollectionsBookmark size={iconSize} />,
      params: { status: null, groupBy: 'series', group: null },
    },
    {
      key: 'downloaded',
      label: _('Downloads'),
      icon: <MdOutlineFileDownload size={iconSize} />,
      params: { status: 'downloaded', groupBy: null, group: null },
    },
    {
      key: 'trash',
      label: _('Trash'),
      icon: <MdOutlineDeleteOutline size={iconSize} />,
      params: { status: 'trash', groupBy: null, group: null },
    },
  ];

  if (!isOpen) return null;

  return (
    <>
      <Overlay onDismiss={onClose} />
      <div
        className={clsx(
          'library-nav-drawer fixed left-0 top-0 z-50 h-full w-72 max-w-[80vw]',
          'bg-base-200 shadow-xl',
          'flex flex-col overflow-y-auto',
        )}
      >
        <div
          className='flex items-center justify-between p-4'
          style={{
            marginTop: appService?.hasSafeAreaInset
              ? `max(${insets?.top ?? 0}px, ${systemUIVisible ? statusBarHeight : 0}px)`
              : '0px',
          }}
        >
          <span className={clsx('font-semibold', isCompact ? 'text-lg' : 'text-xl')}>
            Boubou Books
          </span>
          <button
            aria-label={_('Close Menu')}
            className='btn btn-ghost btn-sm h-8 min-h-8 w-8 p-0'
            onClick={onClose}
          >
            <MdClose size={iconSize} />
          </button>
        </div>
        <div className='flex flex-1 flex-col gap-1 px-2'>
          {items.map((item) => (
            <button
              key={item.key}
              className={clsx(
                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-left',
                'hover:bg-base-300 transition-colors',
              )}
              onClick={() => navigate(item.params)}
            >
              {item.icon}
              <span className={isCompact ? 'text-sm' : 'text-base'}>{item.label}</span>
            </button>
          ))}
        </div>
        <div className='flex w-full items-center justify-center px-5 py-4'>
          <div className='mx-auto flex aspect-square w-44 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white'>
            <Image
              src='/icon.png'
              alt='Boubou Books'
              width={512}
              height={512}
              draggable={false}
              className='h-full w-full object-contain select-none'
            />
          </div>
        </div>
        <div className='border-base-content/10 border-t p-2'>
          <button
            className={clsx(
              'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left',
              'hover:bg-base-300 transition-colors',
            )}
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
          >
            <MdOutlineSettings size={iconSize} />
            <span className={isCompact ? 'text-sm' : 'text-base'}>{_('Settings')}</span>
          </button>
        </div>
      </div>
    </>
  );
};

export default LibraryNavDrawer;
