import React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { MdArrowBack, MdVisibility, MdVisibilityOff } from 'react-icons/md';
import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { navigateToLibrary } from '@/utils/nav';
import { LibraryGroupByType } from '@/types/settings';

interface GroupHeaderProps {
  groupBy: LibraryGroupByType;
  groupName: string;
  /** Only meaningful for an author group with Grimmory configured — omitted otherwise. */
  isAuthorHidden?: boolean;
  onToggleAuthorHidden?: () => void;
}

/**
 * Header component displayed when viewing books inside a series or author group.
 * Shows the group type, group name, and a back button to return to the main bookshelf.
 */
const GroupHeader: React.FC<GroupHeaderProps> = ({
  groupBy,
  groupName,
  isAuthorHidden,
  onToggleAuthorHidden,
}) => {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const iconSize = useResponsiveSize(20);

  const handleBack = () => {
    const params = new URLSearchParams(searchParams?.toString());
    // Set `group` to an empty string instead of deleting it. After a cold start
    // the URL inside a series/author folder is just `?group=X` (groupBy comes
    // from settings, not the URL), so deleting `group` would leave an empty
    // search string — and `router.replace('/library')` with an empty search
    // silently no-ops under the Next.js 16.2 static export, leaving the back
    // button dead (#4437). This mirrors the workaround in
    // `handleLibraryNavigation` (see page.tsx, originally #3782/#3832): the
    // resulting `/library?group=` does commit, and the trailing empty `group=`
    // is stripped cosmetically by the cleanup effect in page.tsx.
    params.set('group', '');
    navigateToLibrary(router, params.toString());
  };

  // Get localized label for the group type
  const getGroupTypeLabel = (): string => {
    switch (groupBy) {
      case LibraryGroupByType.Series:
        return _('Series');
      case LibraryGroupByType.Author:
        return _('Author');
      default:
        return _('Group');
    }
  };

  return (
    <div className='flex items-center gap-2 px-4 py-2'>
      <button
        onClick={handleBack}
        className='btn btn-ghost btn-sm h-8 min-h-8 px-2'
        aria-label={_('Back to library')}
      >
        <MdArrowBack size={iconSize} />
      </button>
      <div className='flex items-center gap-2 overflow-hidden'>
        <span className='text-neutral-content text-sm'>{getGroupTypeLabel()}:</span>
        <span className='truncate text-base font-medium'>{groupName}</span>
      </div>
      {onToggleAuthorHidden && (
        <button
          onClick={onToggleAuthorHidden}
          className='btn btn-ghost btn-sm ml-auto h-8 min-h-8 gap-1 px-2'
          aria-label={isAuthorHidden ? _('Unhide Author') : _('Hide Author')}
          title={isAuthorHidden ? _('Unhide Author') : _('Hide Author')}
        >
          {isAuthorHidden ? <MdVisibilityOff size={iconSize} /> : <MdVisibility size={iconSize} />}
          <span className='hidden text-sm sm:inline'>
            {isAuthorHidden ? _('Unhide') : _('Hide')}
          </span>
        </button>
      )}
    </div>
  );
};

export default GroupHeader;
