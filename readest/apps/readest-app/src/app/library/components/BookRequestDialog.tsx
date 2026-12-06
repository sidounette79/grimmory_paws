import { clsx } from 'clsx';
import { useTranslation } from '@/hooks/useTranslation';
import Dialog from '@/components/Dialog';
import BookRequestSearch from './BookRequestSearch';

interface BookRequestDialogProps {
  onClose: () => void;
}

export function BookRequestDialog({ onClose }: BookRequestDialogProps) {
  const _ = useTranslation();
  return (
    <Dialog
      isOpen={true}
      title={_('Search & Request Books')}
      onClose={onClose}
      bgClassName={'sm:!bg-black/75'}
      boxClassName='sm:min-w-[520px] sm:w-3/4 sm:h-[85%] sm:!max-w-screen-sm'
    >
      <div className={clsx('bg-base-100 relative flex flex-col overflow-y-auto pb-4')}>
        <BookRequestSearch />
      </div>
    </Dialog>
  );
}
