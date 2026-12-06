import clsx from 'clsx';
import { MdLink, MdMenuBook, MdSearch } from 'react-icons/md';
import { LuLibraryBig } from 'react-icons/lu';
import { IoFileTray } from 'react-icons/io5';
import { useTranslation } from '@/hooks/useTranslation';
import MenuItem from '@/components/MenuItem';
import Menu from '@/components/Menu';

export interface ImportMenuProps {
  menuClassName?: string;
  setIsDropdownOpen?: (open: boolean) => void;
  onImportBooksFromFiles: () => void;
  onImportBooksFromDirectory?: () => void;
  onImportBookFromUrl?: () => void;
  onImportBookFromNovelUrl?: () => void;
  onOpenCatalogManager: () => void;
  onOpenFeeds: () => void;
  onOpenGrimmory?: () => void;
  onOpenBookRequest?: () => void;
}

const ImportMenu: React.FC<ImportMenuProps> = ({
  menuClassName,
  setIsDropdownOpen,
  onImportBooksFromFiles,
  onImportBooksFromDirectory,
  onImportBookFromUrl,
  onImportBookFromNovelUrl,
  onOpenGrimmory,
  onOpenBookRequest,
}) => {
  const _ = useTranslation();

  const handleImportFromFiles = () => {
    onImportBooksFromFiles();
    setIsDropdownOpen?.(false);
  };

  const handleImportFromDirectory = () => {
    onImportBooksFromDirectory?.();
    setIsDropdownOpen?.(false);
  };

  const handleImportFromUrl = () => {
    onImportBookFromUrl?.();
    setIsDropdownOpen?.(false);
  };

  const handleImportFromNovelUrl = () => {
    onImportBookFromNovelUrl?.();
    setIsDropdownOpen?.(false);
  };

  const handleOpenGrimmory = () => {
    onOpenGrimmory?.();
    setIsDropdownOpen?.(false);
  };

  const handleOpenBookRequest = () => {
    onOpenBookRequest?.();
    setIsDropdownOpen?.(false);
  };

  return (
    <Menu
      className={clsx(
        'dropdown-content bg-base-100 rounded-box !relative z-[1] mt-3 p-2 shadow',
        menuClassName,
      )}
      onCancel={() => setIsDropdownOpen?.(false)}
    >
      <MenuItem
        label={_('From Local File')}
        Icon={<IoFileTray className='h-5 w-5' />}
        onClick={handleImportFromFiles}
      />
      {onImportBooksFromDirectory && (
        <MenuItem
          label={_('From Directory')}
          Icon={<IoFileTray className='h-5 w-5' />}
          onClick={handleImportFromDirectory}
        />
      )}
      {onImportBookFromUrl && (
        <MenuItem
          label={_('From Web URL')}
          Icon={<MdLink className='h-5 w-5' />}
          onClick={handleImportFromUrl}
        />
      )}
      {onImportBookFromNovelUrl && (
        <MenuItem
          label={_('From Web Novel')}
          Icon={<MdMenuBook className='h-5 w-5' />}
          onClick={handleImportFromNovelUrl}
        />
      )}
      {/* 21.08: hidden at Sid's request — book intake goes through Grimmory
          now, not OPDS/feeds. Handlers/props left wired (onOpenFeeds,
          onOpenCatalogManager) so this is a one-line revert, not a rebuild. */}
      {onOpenGrimmory && (
        <MenuItem
          label={_('Nala Biblio')}
          Icon={<LuLibraryBig className='h-5 w-5' />}
          onClick={handleOpenGrimmory}
        />
      )}
      {onOpenBookRequest && (
        <MenuItem
          label={_('Search & Request Books')}
          Icon={<MdSearch className='h-5 w-5' />}
          onClick={handleOpenBookRequest}
        />
      )}
    </Menu>
  );
};

export default ImportMenu;
