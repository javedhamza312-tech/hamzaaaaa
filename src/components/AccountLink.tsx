import React from 'react';
import { useBook } from '../context/BookContext';

/**
 * An account name that opens the account screen. Shown as plain text when no account matches.
 * A span, not a button, so it can sit inside a row that is itself a button.
 */
export const AccountLink: React.FC<{
  name: string;
  id?: string;
  /** E.g. close the dialog the name is shown in. */
  onOpen?: () => void;
}> = ({ name, id, onOpen }) => {
  const { accountsById, accountIdByName, openAccount } = useBook();
  const target = id && accountsById.has(id) ? id : accountIdByName.get(name);
  if (!target) return <>{name}</>;

  const open = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onOpen?.();
    openAccount(target);
  };

  return (
    <span
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter') open(e);
      }}
      className="cursor-pointer underline decoration-dotted decoration-slate-400 underline-offset-2 hover:text-[#087C46]"
    >
      {name}
    </span>
  );
};
